-- ZION-ADM | Intelligence | WhatsApp and Meta | v1
-- Read-only evidence. No operational mutation.
-- Historical evidence and current projections are separate.
-- Canonical comparison metrics are not reimplemented.

CREATE FUNCTION public.read_zion_admin_whatsapp_meta_snapshot_by_system(
    p_store_id uuid,
    p_start_date date,
    p_end_date_exclusive date,
    p_as_of timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_base jsonb;
    v_ci jsonb;
    v_batch jsonb;
    v_comparison_batch jsonb;
    v_comparison_batches jsonb := '[]'::jsonb;
    v_cell jsonb;
    v_store uuid;
    v_org uuid;
    v_from timestamptz;
    v_until timestamptz;
    v_created timestamptz;
    v_now timestamptz := statement_timestamp();
    v_has_window boolean;

    v_history jsonb;
    v_current jsonb;
    v_part jsonb;

    v_per_store jsonb := '[]'::jsonb;
    v_global_history jsonb;
    v_global_current jsonb;
    v_nonstore jsonb;

    v_ci_scope jsonb;
    v_recovery jsonb;
    v_global_recovery jsonb;

    v_period_from timestamptz;
    v_period_until timestamptz;

    v_eligible integer;
    v_observed integer := 0;

    v_metrics constant text[] := ARRAY[
        'whatsapp_events_received',
        'whatsapp_customer_messages_received',
        'whatsapp_provider_accepted',
        'whatsapp_delivered',
        'whatsapp_read',
        'whatsapp_diagnostic_occurrences',
        'whatsapp_send_failures'
    ];

BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION
            'ZION_ADMIN_WHATSAPP_META_SERVICE_ROLE_REQUIRED'
            USING ERRCODE = '42501';
    END IF;

    -- Reuse previously homologated recovery semantics.
    -- No operational recovery function is invoked.
    v_ci :=
        public.read_zion_admin_continuous_improvement_snapshot_by_system(
            p_store_id,
            p_start_date,
            p_end_date_exclusive,
            p_as_of
        );

    -- CI already includes the approved central diagnostic snapshot.
    v_base := v_ci->'base';

    IF jsonb_typeof(v_base->'batches')
            IS DISTINCT FROM 'array'
       OR jsonb_typeof(v_ci->'perStore')
            IS DISTINCT FROM 'array'
    THEN
        RAISE EXCEPTION
            'ZION_ADMIN_WHATSAPP_META_UPSTREAM_CONTRACT_INVALID';
    END IF;

    v_eligible :=
        (v_base->>'eligibleStoreCount')::integer;

    IF v_eligible IS NULL
       OR v_eligible < 0
       OR jsonb_array_length(v_ci->'perStore') <> v_eligible
    THEN
        RAISE EXCEPTION
            'ZION_ADMIN_WHATSAPP_META_POPULATION_MISMATCH';
    END IF;

    -- Keep WhatsApp-specific comparison metrics outside the restricted
    -- central additive metric contract. Preserve exact batch order and scope.
    FOR v_batch IN SELECT value FROM jsonb_array_elements(v_base->'batches')
    LOOP
        v_comparison_batch := public.read_zion_admin_comparison_metrics_by_system(
            (
                SELECT jsonb_agg(jsonb_build_object(
                    'storeId', r.cell->>'storeId',
                    'startDate', r.cell->>'startDate',
                    'endDateExclusive', r.cell->>'endDateExclusive'
                ) ORDER BY r.ord)
                FROM jsonb_array_elements(v_batch->'cells')
                    WITH ORDINALITY AS r(cell,ord)
            ),
            v_metrics,
            p_as_of
        );
        IF jsonb_typeof(v_comparison_batch->'cells') IS DISTINCT FROM 'array'
           OR jsonb_array_length(v_comparison_batch->'cells')
                IS DISTINCT FROM jsonb_array_length(v_batch->'cells')
        THEN
            RAISE EXCEPTION 'ZION_ADMIN_WHATSAPP_META_COMPARISON_BATCH_INVALID';
        END IF;
        v_comparison_batches := v_comparison_batches || jsonb_build_array(v_comparison_batch);
    END LOOP;

    FOR v_cell IN
        SELECT c.value
        FROM jsonb_array_elements(v_base->'batches') b(value)
        CROSS JOIN LATERAL
            jsonb_array_elements(b.value->'cells') c(value)
    LOOP
        v_store := (v_cell->>'storeId')::uuid;
        v_org := (v_cell->>'organizationId')::uuid;

        v_from := (v_cell->>'observedFrom')::timestamptz;
        v_until := (v_cell->>'observedUntil')::timestamptz;

        SELECT s.created_at
        INTO STRICT v_created
        FROM public.stores s
        WHERE s.id = v_store
          AND s.organization_id = v_org;

        IF p_store_id IS NOT NULL
           AND v_store IS DISTINCT FROM p_store_id
        THEN
            RAISE EXCEPTION
                'ZION_ADMIN_WHATSAPP_META_SCOPE_MISMATCH';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM jsonb_array_elements(v_per_store) r(value)
            WHERE r.value->>'storeId' = v_store::text
        ) THEN
            RAISE EXCEPTION
                'ZION_ADMIN_WHATSAPP_META_DUPLICATE_SCOPE';
        END IF;

        v_has_window := coalesce(
            isfinite(v_from)
            AND isfinite(v_until)
            AND v_from < v_until,
            false
        );

        v_history := NULL;
        v_current := '{}'::jsonb;

        -- ==========================================
        -- CURRENT INTEGRATION PROJECTION
        -- ==========================================

        WITH integrations AS (
            SELECT
                lower(btrim(e.status)) AS status,
                e.is_active,
                e.metadata->>'connection_mode' AS mode
            FROM public.external_integrations e
            WHERE e.organization_id = v_org
              AND e.store_id = v_store
              AND e.provider = 'whatsapp'
        ),
        subscription AS (
            SELECT s.status::text AS status
            FROM public.subscriptions s
            WHERE s.organization_id = v_org
        )
        SELECT jsonb_build_object(
            'stores', 1,
            'storesWithIntegration',
                CASE WHEN count(*) > 0 THEN 1 ELSE 0 END,
            'storesWithoutIntegration',
                CASE WHEN count(*) = 0 THEN 1 ELSE 0 END,
            'integrationRecords', count(*),
            'enabledActiveIntegrations',
                count(*) FILTER (
                    WHERE is_active AND status = 'active'
                ),
            'disabledIntegrations',
                count(*) FILTER (WHERE NOT is_active),
            'activeStatusDisabledIntegrations',
                count(*) FILTER (
                    WHERE NOT is_active AND status = 'active'
                ),
            'enabledNonActiveStatusIntegrations',
                count(*) FILTER (
                    WHERE is_active AND status <> 'active'
                ),
            'standardIntegrations',
                count(*) FILTER (WHERE mode = 'standard'),
            'coexistenceIntegrations',
                count(*) FILTER (
                    WHERE mode = 'business_app_coexistence'
                ),
            'unrecordedModeIntegrations',
                count(*) FILTER (WHERE mode IS NULL),
            'otherModeIntegrations',
                count(*) FILTER (
                    WHERE mode NOT IN (
                        'standard','business_app_coexistence'
                    )
                ),
            'enabledStandardIntegrations',
                count(*) FILTER (
                    WHERE is_active AND status = 'active'
                      AND mode = 'standard'
                ),
            'enabledCoexistenceIntegrations',
                count(*) FILTER (
                    WHERE is_active AND status = 'active'
                      AND mode = 'business_app_coexistence'
                ),
            'enabledUnrecordedModeIntegrations',
                count(*) FILTER (
                    WHERE is_active AND status = 'active'
                      AND mode IS NULL
                ),
            'storesWithActiveSubscription',
                CASE WHEN EXISTS (
                    SELECT 1 FROM subscription
                    WHERE status = 'active'
                ) THEN 1 ELSE 0 END,
            'storesWithPastDueSubscription',
                CASE WHEN EXISTS (
                    SELECT 1 FROM subscription
                    WHERE status = 'past_due'
                ) THEN 1 ELSE 0 END,
            'storesWithSuspendedSubscription',
                CASE WHEN EXISTS (
                    SELECT 1 FROM subscription
                    WHERE status = 'suspended'
                ) THEN 1 ELSE 0 END,
            'storesWithCanceledSubscription',
                CASE WHEN EXISTS (
                    SELECT 1 FROM subscription
                    WHERE status = 'canceled'
                ) THEN 1 ELSE 0 END,
            'storesWithoutSubscription',
                CASE WHEN NOT EXISTS (
                    SELECT 1 FROM subscription
                ) THEN 1 ELSE 0 END,
            'storesWithOtherSubscription',
                CASE WHEN EXISTS (
                    SELECT 1 FROM subscription
                    WHERE status NOT IN (
                        'active','past_due','suspended','canceled'
                    )
                ) THEN 1 ELSE 0 END
        )
        INTO v_part
        FROM integrations;

        v_current := v_current || v_part;

        -- ==========================================
        -- CURRENT INBOX CLASSIFICATION
        -- Mirrors installed claim predicate structurally.
        -- Does not acquire locks or execute workers.
        -- ==========================================

        WITH classified AS (
            SELECT
                q.received_at,
                q.attempt_count,
                q.claim_token,
                q.claim_expires_at,
                q.claimed_by,
                CASE
                    WHEN q.payload->>'source'
                        IS DISTINCT FROM 'meta_whatsapp_webhook'
                        THEN 'noncanonical'

                    WHEN q.processed_at IS NOT NULL
                         AND (
                             NOT isfinite(q.processed_at)
                             OR q.processed_at < q.received_at
                             OR q.processed_at > v_now
                         )
                        THEN 'invalid_processed_time'

                    WHEN q.processed_at IS NOT NULL
                         AND q.processing_error IS NULL
                        THEN 'processed_clean'

                    WHEN q.processed_at IS NOT NULL
                        THEN 'processed_with_error'

                    WHEN q.processing_error LIKE
                            'sales_ai_failed_final:%'
                      OR q.processing_error LIKE
                            'whatsapp_status_failed_final:%'
                        THEN 'terminal_error'

                    WHEN q.processing_error IS NOT NULL
                         AND NOT (
                             q.processing_error LIKE
                                 'sales_ai_retryable:%'
                             OR q.processing_error LIKE
                                 'whatsapp_status_retryable:%'
                         )
                        THEN 'other_error'

                    WHEN q.attempt_count < 0
                        THEN 'invalid_attempts'

                    WHEN q.claim_expires_at > v_now
                        THEN 'unexpired_lease'

                    WHEN q.attempt_count >= 3
                        THEN 'attempt_limit'

                    WHEN q.processing_error IS NULL
                        THEN 'claimable_clean'

                    ELSE 'claimable_retryable'
                END AS bucket

            FROM public.channel_whatsapp_inbox q
            WHERE q.organization_id = v_org
              AND q.store_id = v_store
              AND q.provider = 'meta'
              AND isfinite(q.received_at)
              AND q.received_at <= v_now
        )
        SELECT jsonb_build_object(
            'inboxRecords', count(*),
            'inboxNoncanonicalRecords',
                count(*) FILTER (WHERE bucket = 'noncanonical'),
            'inboxInvalidProcessedTimeRecords',
                count(*) FILTER (
                    WHERE bucket = 'invalid_processed_time'
                ),
            'inboxProcessedCleanRecords',
                count(*) FILTER (WHERE bucket = 'processed_clean'),
            'inboxProcessedWithErrorRecords',
                count(*) FILTER (
                    WHERE bucket = 'processed_with_error'
                ),
            'inboxTerminalErrorRecords',
                count(*) FILTER (WHERE bucket = 'terminal_error'),
            'inboxOtherErrorRecords',
                count(*) FILTER (WHERE bucket = 'other_error'),
            'inboxInvalidAttemptRecords',
                count(*) FILTER (WHERE bucket = 'invalid_attempts'),
            'inboxUnexpiredLeaseRecords',
                count(*) FILTER (WHERE bucket = 'unexpired_lease'),
            'inboxAttemptLimitRecords',
                count(*) FILTER (WHERE bucket = 'attempt_limit'),
            'inboxClaimableCleanRecords',
                count(*) FILTER (WHERE bucket = 'claimable_clean'),
            'inboxClaimableRetryableRecords',
                count(*) FILTER (
                    WHERE bucket = 'claimable_retryable'
                ),
            'inboxClaimableOver24HoursRecords',
                count(*) FILTER (
                    WHERE bucket IN (
                        'claimable_clean','claimable_retryable'
                    )
                    AND received_at <= v_now - interval '24 hours'
                ),
            'inboxClaimableAgeSumSeconds',
                coalesce(sum(
                    floor(extract(epoch FROM v_now - received_at))
                ) FILTER (
                    WHERE bucket IN (
                        'claimable_clean','claimable_retryable'
                    )
                ),0),
            'inboxInconsistentClaimRecords',
                count(*) FILTER (
                    WHERE
                        (claim_token IS NULL)
                        <> (claim_expires_at IS NULL)
                    OR
                        (claim_token IS NULL)
                        <> (claimed_by IS NULL)
                ),
            'inboxRecordedAttemptCounterSum',
                coalesce(sum(
                    greatest(attempt_count,0)
                ),0),
            'inboxMultipleAttemptRecords',
                count(*) FILTER (WHERE attempt_count > 1)
        )
        INTO v_part
        FROM classified;

        v_current := v_current || v_part;

        SELECT jsonb_build_object(
            'inboxExcludedReceivedTimestampRecords',
            count(*)
        )
        INTO v_part
        FROM public.channel_whatsapp_inbox q
        WHERE q.organization_id = v_org
          AND q.store_id = v_store
          AND q.provider = 'meta'
          AND (
              NOT isfinite(q.received_at)
              OR q.received_at > v_now
          );

        v_current := v_current || v_part;

        -- ==========================================
        -- CURRENT COMMERCIAL OUTBOUND INTENT
        -- Explicit JSON boolean true; not all outgoing
        -- messages are external send intents.
        -- ==========================================

        SELECT jsonb_build_object(
            'commercialOutboundIntentRecords', count(*),
            'commercialPendingRecords',
                count(*) FILTER (
                    WHERE outbound_delivery_state = 'pending'
                ),
            'commercialProcessingRecords',
                count(*) FILTER (
                    WHERE outbound_delivery_state = 'processing'
                ),
            'commercialTemplateRequiredRecords',
                count(*) FILTER (
                    WHERE outbound_delivery_state = 'template_required'
                ),
            'commercialSentStateRecords',
                count(*) FILTER (
                    WHERE outbound_delivery_state = 'sent'
                ),
            'commercialUncertainRecords',
                count(*) FILTER (
                    WHERE outbound_delivery_state = 'uncertain'
                ),
            'commercialFailedStateRecords',
                count(*) FILTER (
                    WHERE outbound_delivery_state = 'failed'
                ),
            'commercialUnrecordedStateRecords',
                count(*) FILTER (
                    WHERE outbound_delivery_state IS NULL
                ),
            'commercialOtherStateRecords',
                count(*) FILTER (
                    WHERE outbound_delivery_state NOT IN (
                        'pending','processing','template_required',
                        'sent','uncertain','failed'
                    )
                )
        )
        INTO v_part
        FROM public.messages m
        WHERE m.organization_id = v_org
          AND m.store_id = v_store
          AND m.direction = 'outgoing'
          AND m.deleted_at IS NULL
          AND m.metadata @>
              '{"send_external":true,"external_channel":"whatsapp"}'
              ::jsonb
          AND isfinite(m.created_at)
          AND m.created_at <= v_now;

        v_current := v_current || v_part;

        -- ==========================================
        -- CURRENT RESPONSIBLE WHATSAPP EVENTS
        -- Distinct from notifications and panel mirrors.
        -- ==========================================

        SELECT jsonb_build_object(
            'responsibleEventRecords', count(*),
            'responsibleReceivedRecords',
                count(*) FILTER (WHERE status = 'received'),
            'responsibleProcessingRecords',
                count(*) FILTER (WHERE status = 'processing'),
            'responsibleSentRecords',
                count(*) FILTER (WHERE status = 'sent'),
            'responsibleFailedRecords',
                count(*) FILTER (WHERE status = 'failed'),
            'responsibleUncertainRecords',
                count(*) FILTER (WHERE status = 'uncertain'),
            'responsibleReceivedBelowAttemptLimitRecords',
                count(*) FILTER (
                    WHERE status = 'received'
                      AND attempts < max_attempts
                ),
            'responsibleReceivedAtAttemptLimitRecords',
                count(*) FILTER (
                    WHERE status = 'received'
                      AND attempts >= max_attempts
                ),
            'responsibleSentWithResponseIdRecords',
                count(*) FILTER (
                    WHERE status = 'sent'
                      AND nullif(btrim(external_response_id),'')
                          IS NOT NULL
                ),
            'responsibleRecordedAttemptCounterSum',
                coalesce(sum(attempts),0),
            'responsibleInboundLinkRecords',
                count(*) FILTER (
                    WHERE inbound_message_id IS NOT NULL
                ),
            'responsibleAssistantLinkRecords',
                count(*) FILTER (
                    WHERE assistant_message_id IS NOT NULL
                )
        )
        INTO v_part
        FROM public.store_assistant_responsible_whatsapp_events e
        WHERE e.organization_id = v_org
          AND e.store_id = v_store
          AND isfinite(e.created_at)
          AND e.created_at <= v_now;

        v_current := v_current || v_part;

        -- ==========================================
        -- CURRENT EXTERNAL NOTIFICATIONS
        -- Recorded notification state differs from
        -- transport state. Never merge the two.
        -- ==========================================

        SELECT jsonb_build_object(
            'notificationRecords', count(*),
            'notificationSentStateRecords',
                count(*) FILTER (WHERE status = 'sent'),
            'notificationFailedStateRecords',
                count(*) FILTER (WHERE status = 'failed'),
            'notificationCanceledStateRecords',
                count(*) FILTER (
                    WHERE status IN ('cancelled','canceled')
                ),
            'notificationReadyStateRecords',
                count(*) FILTER (
                    WHERE status IN (
                        'materialized','ready_to_send'
                    )
                ),
            'notificationOtherStateRecords',
                count(*) FILTER (
                    WHERE status NOT IN (
                        'sent','failed','cancelled','canceled',
                        'materialized','ready_to_send'
                    )
                ),
            'notificationTransportUncertainRecords',
                count(*) FILTER (WHERE send_status = 'uncertain'),
            'notificationTransportFailedRecords',
                count(*) FILTER (WHERE send_status = 'failed'),
            'notificationTransportSentRecords',
                count(*) FILTER (WHERE send_status = 'sent'),
            'notificationTransportSendingRecords',
                count(*) FILTER (WHERE send_status = 'sending'),
            'notificationTransportPreparedRecords',
                count(*) FILTER (WHERE send_status = 'prepared'),
            'notificationTransportUnrecordedRecords',
                count(*) FILTER (WHERE send_status IS NULL),
            'notificationPanelSyncRecords',
                count(*) FILTER (
                    WHERE notification_type = 'assistant_panel_sync'
                ),
            'notificationRecordedAttemptCounterSum',
                coalesce(sum(greatest(attempts,0)),0)
        )
        INTO v_part
        FROM public.store_responsible_external_notifications n
        WHERE n.organization_id = v_org
          AND n.store_id = v_store
          AND n.channel = 'whatsapp_responsible'
          AND isfinite(n.created_at)
          AND n.created_at <= v_now;

        v_current := v_current || v_part;

        -- ==========================================
        -- CURRENT CONNECTION LIFECYCLE
        -- No reconstruction of historical states.
        -- ==========================================

        SELECT jsonb_build_object(
            'bindingRequestRecords', count(*),
            'bindingOpenStateRecords',
                count(*) FILTER (
                    WHERE status IN (
                        'requested',
                        'awaiting_customer_authorization',
                        'customer_authorizing',
                        'candidate_received',
                        'validating','ready_to_cutover'
                    )
                ),
            'bindingCompletedStateRecords',
                count(*) FILTER (WHERE status = 'completed'),
            'bindingFailedStateRecords',
                count(*) FILTER (WHERE status = 'failed'),
            'bindingCanceledStateRecords',
                count(*) FILTER (WHERE status = 'cancelled'),
            'bindingExpiredStateRecords',
                count(*) FILTER (WHERE status = 'expired')
        )
        INTO v_part
        FROM public.whatsapp_binding_change_requests b
        WHERE b.organization_id = v_org
          AND b.store_id = v_store
          AND b.provider = 'whatsapp'
          AND isfinite(b.created_at)
          AND b.created_at <= v_now;

        v_current := v_current || v_part;

        SELECT jsonb_build_object(
            'numberLinkRecords', count(*),
            'numberLinkIssuedStateRecords',
                count(*) FILTER (WHERE status = 'issued'),
            'numberLinkStartedStateRecords',
                count(*) FILTER (WHERE status = 'started'),
            'numberLinkCompletedStateRecords',
                count(*) FILTER (WHERE status = 'completed'),
            'numberLinkRevokedStateRecords',
                count(*) FILTER (WHERE status = 'revoked'),
            'numberLinkExpiredStateRecords',
                count(*) FILTER (WHERE status = 'expired'),
            'numberLinkOpenPastExpiryRecords',
                count(*) FILTER (
                    WHERE status IN ('issued','started')
                      AND expires_at <= v_now
                )
        )
        INTO v_part
        FROM public.whatsapp_number_change_links l
        WHERE l.organization_id = v_org
          AND l.store_id = v_store
          AND l.provider = 'whatsapp'
          AND isfinite(l.created_at)
          AND l.created_at <= v_now;

        v_current := v_current || v_part;

        -- ==========================================
        -- HISTORICAL OBSERVATION WINDOW
        -- Every duration is accumulated as an integer
        -- millisecond total, with explicit samples.
        -- ==========================================

        IF v_has_window THEN
            v_observed := v_observed + 1;
            v_history := '{}'::jsonb;

            SELECT jsonb_build_object(
                'rawWebhookRecords',count(*)
            )
            INTO v_part
            FROM public.external_webhooks w
            WHERE w.organization_id = v_org
              AND w.store_id = v_store
              AND w.provider = 'meta_whatsapp'
              AND w.created_at >= v_from
              AND w.created_at < v_until;

            v_history := v_history || v_part;

            -- Received cohort. Current projection of
            -- completion evidence before cohort cutoff.
            WITH cohort AS (
                SELECT
                    q.received_at,
                    q.processed_at,
                    q.payload->>'source'
                        = 'meta_whatsapp_webhook' AS canonical,
                    CASE
                        WHEN q.payload->>'event_kind' IN (
                            'message','message_echo','status'
                        ) THEN q.payload->>'event_kind'
                        ELSE 'other'
                    END AS kind
                FROM public.channel_whatsapp_inbox q
                WHERE q.organization_id = v_org
                  AND q.store_id = v_store
                  AND q.provider = 'meta'
                  AND q.received_at >= v_from
                  AND q.received_at < v_until
            ),
            classified AS (
                SELECT *,
                    coalesce(
                        isfinite(processed_at)
                        AND processed_at >= received_at
                        AND processed_at < v_until,
                        false
                    ) AS valid_completion
                FROM cohort
            )
            SELECT jsonb_build_object(
                'inboxReceivedRecords', count(*),
                'inboxCanonicalReceivedRecords',
                    count(*) FILTER (WHERE canonical IS TRUE),
                'inboxOtherReceivedRecords',
                    count(*) FILTER (WHERE canonical IS NOT TRUE),
                'inboxMessageEventRecords',
                    count(*) FILTER (
                        WHERE canonical IS TRUE AND kind = 'message'
                    ),
                'inboxMessageEchoEventRecords',
                    count(*) FILTER (
                        WHERE canonical IS TRUE AND kind = 'message_echo'
                    ),
                'inboxStatusEventRecords',
                    count(*) FILTER (
                        WHERE canonical IS TRUE AND kind = 'status'
                    ),
                'inboxOtherEventKindRecords',
                    count(*) FILTER (
                        WHERE canonical IS TRUE AND kind = 'other'
                    ),
                'inboxCompletionEvidenceRecords',
                    count(*) FILTER (
                        WHERE canonical IS TRUE
                          AND valid_completion
                    ),
                'inboxWithoutCompletionEvidenceRecords',
                    count(*) FILTER (
                        WHERE canonical IS TRUE
                          AND NOT valid_completion
                    ),
                'inboxInvertedCompletionTimeRecords',
                    count(*) FILTER (
                        WHERE canonical IS TRUE
                          AND isfinite(processed_at)
                          AND processed_at < received_at
                    ),
                'inboxCompletionDurationSamples',
                    count(*) FILTER (
                        WHERE canonical IS TRUE AND valid_completion
                    ),
                'inboxCompletionDurationSumMs',
                    coalesce(sum(
                        floor(extract(
                            epoch FROM processed_at - received_at
                        ) * 1000)
                    ) FILTER (
                        WHERE canonical IS TRUE AND valid_completion
                    ),0)
            )
            INTO v_part
            FROM classified;

            v_history := v_history || v_part;

            -- Message-table acceptance cohort only.
            -- Canonical provider acceptance additionally
            -- covers deduplicated human quote operations.
            WITH accepted AS (
                SELECT
                    m.created_at,
                    m.outbound_attempt_started_at AS attempted_at,
                    m.outbound_provider_accepted_at AS accepted_at,
                    m.delivered_at,
                    m.read_at
                FROM public.messages m
                WHERE m.organization_id = v_org
                  AND m.store_id = v_store
                  AND m.direction = 'outgoing'
                  AND m.metadata->>'external_channel' = 'whatsapp'
                  AND nullif(btrim(m.external_message_id),'')
                      IS NOT NULL
                  AND m.outbound_provider_accepted_at >= v_from
                  AND m.outbound_provider_accepted_at < v_until
            ),
            classified AS (
                SELECT *,
                    coalesce(
                        isfinite(delivered_at)
                        AND delivered_at < v_until,
                        false
                    ) AS delivery_seen,
                    coalesce(
                        isfinite(read_at)
                        AND read_at < v_until,
                        false
                    ) AS read_seen,
                    coalesce(
                        isfinite(attempted_at)
                        AND attempted_at <= accepted_at,
                        false
                    ) AS valid_attempt,
                    coalesce(
                        isfinite(created_at)
                        AND isfinite(attempted_at)
                        AND created_at <= attempted_at
                        AND attempted_at <= accepted_at,
                        false
                    ) AS valid_preparation
                FROM accepted
            )
            SELECT jsonb_build_object(
                'messageAcceptanceCohortRecords',count(*),
                'messageAcceptanceCohortDeliveryEvidenceRecords',
                    count(*) FILTER (WHERE delivery_seen),
                'messageAcceptanceCohortReadEvidenceRecords',
                    count(*) FILTER (WHERE read_seen),
                'messageAcceptanceCohortWithoutDeliveryEvidenceRecords',
                    count(*) FILTER (WHERE NOT delivery_seen),
                'messagePreparationDurationSamples',
                    count(*) FILTER (WHERE valid_preparation),
                'messagePreparationDurationSumMs',
                    coalesce(sum(floor(extract(
                        epoch FROM attempted_at - created_at
                    ) * 1000)) FILTER (
                        WHERE valid_preparation
                    ),0),
                'messageAcceptanceDurationSamples',
                    count(*) FILTER (WHERE valid_attempt),
                'messageAcceptanceDurationSumMs',
                    coalesce(sum(floor(extract(
                        epoch FROM accepted_at - attempted_at
                    ) * 1000)) FILTER (
                        WHERE valid_attempt
                    ),0),
                'messageAcceptanceToDeliveryInversionRecords',
                    count(*) FILTER (
                        WHERE delivery_seen
                          AND delivered_at < accepted_at
                    ),
                'messageDeliveryDurationSamples',
                    count(*) FILTER (
                        WHERE delivery_seen
                          AND delivered_at >= accepted_at
                    ),
                'messageDeliveryDurationSumMs',
                    coalesce(sum(floor(extract(
                        epoch FROM delivered_at - accepted_at
                    ) * 1000)) FILTER (
                        WHERE delivery_seen
                          AND delivered_at >= accepted_at
                    ),0),
                'messageDeliveryToReadDurationSamples',
                    count(*) FILTER (
                        WHERE delivery_seen AND read_seen
                          AND read_at >= delivered_at
                    ),
                'messageDeliveryToReadDurationSumMs',
                    coalesce(sum(floor(extract(
                        epoch FROM read_at - delivered_at
                    ) * 1000)) FILTER (
                        WHERE delivery_seen AND read_seen
                          AND read_at >= delivered_at
                    ),0)
            )
            INTO v_part
            FROM classified;

            v_history := v_history || v_part;

            -- Responsible events, counted by registration.
            -- Outbound acceptance evidence is counted
            -- separately using recorded finish timestamp.

            SELECT jsonb_build_object(
                'responsibleEventsRegistered',
                    count(*) FILTER (
                        WHERE created_at >= v_from
                          AND created_at < v_until
                    ),
                'responsibleSentFinishEvidenceRecords',
                    count(*) FILTER (
                        WHERE status = 'sent'
                          AND outbound_status = 'sent'
                          AND nullif(btrim(external_response_id),'')
                              IS NOT NULL
                          AND outbound_finished_at >= v_from
                          AND outbound_finished_at < v_until
                    ),
                'responsibleSendDurationSamples',
                    count(*) FILTER (
                        WHERE status = 'sent'
                          AND outbound_status = 'sent'
                          AND nullif(btrim(external_response_id),'')
                              IS NOT NULL
                          AND outbound_finished_at >= v_from
                          AND outbound_finished_at < v_until
                          AND isfinite(outbound_started_at)
                          AND outbound_finished_at >= outbound_started_at
                    ),
                'responsibleSendDurationSumMs',
                    coalesce(sum(floor(extract(
                        epoch FROM outbound_finished_at
                            - outbound_started_at
                    ) * 1000)) FILTER (
                        WHERE status = 'sent'
                          AND outbound_status = 'sent'
                          AND nullif(btrim(external_response_id),'')
                              IS NOT NULL
                          AND outbound_finished_at >= v_from
                          AND outbound_finished_at < v_until
                          AND isfinite(outbound_started_at)
                          AND outbound_finished_at >= outbound_started_at
                    ),0)
            )
            INTO v_part
            FROM public.store_assistant_responsible_whatsapp_events e
            WHERE e.organization_id = v_org
              AND e.store_id = v_store;

            v_history := v_history || v_part;

            -- Assistant inbound mirror is an independent
            -- source, not an additional physical message.

            SELECT jsonb_build_object(
                'assistantWhatsappInboundMirrorRecords',
                count(*)
            )
            INTO v_part
            FROM public.store_assistant_messages m
            WHERE m.organization_id = v_org
              AND m.store_id = v_store
              AND m.direction = 'incoming'
              AND m.sender_role = 'store_responsible'
              AND m.metadata->>'origin' = 'whatsapp'
              AND nullif(btrim(
                    m.metadata->>'external_message_id'
                  ),'') IS NOT NULL
              AND m.created_at >= v_from
              AND m.created_at < v_until;

            v_history := v_history || v_part;

            -- External notification sent-time cohort.
            WITH cohort AS (
                SELECT
                    n.sent_at,
                    n.delivered_at,
                    n.read_at
                FROM public.store_responsible_external_notifications n
                WHERE n.organization_id = v_org
                  AND n.store_id = v_store
                  AND n.channel = 'whatsapp_responsible'
                  AND nullif(btrim(n.external_message_id),'')
                      IS NOT NULL
                  AND n.sent_at >= v_from
                  AND n.sent_at < v_until
            ),
            classified AS (
                SELECT *,
                    coalesce(
                        isfinite(delivered_at)
                        AND delivered_at < v_until,
                        false
                    ) AS delivery_seen,
                    coalesce(
                        isfinite(read_at)
                        AND read_at < v_until,
                        false
                    ) AS read_seen
                FROM cohort
            )
            SELECT jsonb_build_object(
                'notificationSentCohortRecords', count(*),
                'notificationDeliveryEvidenceRecords',
                    count(*) FILTER (WHERE delivery_seen),
                'notificationReadEvidenceRecords',
                    count(*) FILTER (WHERE read_seen),
                'notificationWithoutDeliveryEvidenceRecords',
                    count(*) FILTER (WHERE NOT delivery_seen),
                'notificationDeliveryTimeInversionRecords',
                    count(*) FILTER (
                        WHERE delivery_seen
                          AND delivered_at < sent_at
                    ),
                'notificationReadTimeInversionRecords',
                    count(*) FILTER (
                        WHERE read_seen
                          AND read_at < sent_at
                    ),
                'notificationDeliveryDurationSamples',
                    count(*) FILTER (
                        WHERE delivery_seen
                          AND delivered_at >= sent_at
                    ),
                'notificationDeliveryDurationSumMs',
                    coalesce(sum(floor(extract(
                        epoch FROM delivered_at - sent_at
                    ) * 1000)) FILTER (
                        WHERE delivery_seen
                          AND delivered_at >= sent_at
                    ),0),
                'notificationReadDurationSamples',
                    count(*) FILTER (
                        WHERE read_seen AND read_at >= sent_at
                    ),
                'notificationReadDurationSumMs',
                    coalesce(sum(floor(extract(
                        epoch FROM read_at - sent_at
                    ) * 1000)) FILTER (
                        WHERE read_seen AND read_at >= sent_at
                    ),0)
            )
            INTO v_part
            FROM classified;

            v_history := v_history || v_part;

            SELECT jsonb_build_object(
                'notificationsRegistered',count(*)
            )
            INTO v_part
            FROM public.store_responsible_external_notifications n
            WHERE n.organization_id = v_org
              AND n.store_id = v_store
              AND n.channel = 'whatsapp_responsible'
              AND n.created_at >= v_from
              AND n.created_at < v_until;

            v_history := v_history || v_part;

            -- Registration evidence, not inferred
            -- transition history or connection uptime.

            SELECT jsonb_build_object(
                'bindingRequestsRegistered',(
                    SELECT count(*)
                    FROM public.whatsapp_binding_change_requests b
                    WHERE b.organization_id = v_org
                      AND b.store_id = v_store
                      AND b.provider = 'whatsapp'
                      AND b.created_at >= v_from
                      AND b.created_at < v_until
                ),
                'numberLinksRegistered',(
                    SELECT count(*)
                    FROM public.whatsapp_number_change_links l
                    WHERE l.organization_id = v_org
                      AND l.store_id = v_store
                      AND l.provider = 'whatsapp'
                      AND l.created_at >= v_from
                      AND l.created_at < v_until
                ),
                'uncertainReviewEventsRegistered',(
                    SELECT count(*)
                    FROM public.i8_whatsapp_uncertain_review_events r
                    WHERE r.organization_id = v_org
                      AND r.store_id = v_store
                      AND r.created_at >= v_from
                      AND r.created_at < v_until
                )
            )
            INTO v_part;

            v_history := v_history || v_part;
        END IF;

        -- ==========================================
        -- CANONICAL OPERATIONAL RECOVERY
        -- Filter previously validated groups.
        -- No reimplementation of recovery matching.
        -- ==========================================

        SELECT r.value
        INTO STRICT v_ci_scope
        FROM jsonb_array_elements(v_ci->'perStore') r(value)
        WHERE r.value->>'storeId' = v_store::text
          AND r.value->>'organizationId' = v_org::text;

        v_recovery := v_ci_scope->'operationalRecovery';

        IF jsonb_typeof(v_recovery->'byFailureCode')
                IS DISTINCT FROM 'array'
           OR jsonb_typeof(v_recovery->'hasObservationWindow')
                IS DISTINCT FROM 'boolean'
        THEN
            RAISE EXCEPTION
                'ZION_ADMIN_WHATSAPP_META_RECOVERY_CONTRACT_INVALID';
        END IF;

        SELECT jsonb_build_object(
            'activatedAt', v_recovery->'activatedAt',
            'hasObservationWindow',
                v_recovery->'hasObservationWindow',
            'byFailureCode',coalesce(
                jsonb_agg(
                    f.value
                    ORDER BY f.value->>'failureCode'
                ) FILTER (
                    WHERE f.value->>'source'
                        = 'channel_whatsapp_inbox'
                      AND f.value->>'failureCode' IN (
                          'whatsapp_sales_ai_failed_final',
                          'whatsapp_status_failed_final'
                      )
                ),'[]'::jsonb
            )
        )
        INTO v_part
        FROM jsonb_array_elements(
            v_recovery->'byFailureCode'
        ) f(value);

        v_per_store := v_per_store || jsonb_build_array(
            jsonb_build_object(
                'storeId',v_store,
                'organizationId',v_org,
                'observedFrom',v_from,
                'observedUntil',v_until,
                'hasObservationWindow',v_has_window,
                'hasCurrentScope',true,
                'historical',v_history,
                'current',v_current,
                'operationalRecovery',v_part
            )
        );
    END LOOP;

    IF jsonb_array_length(v_per_store) <> v_eligible THEN
        RAISE EXCEPTION
            'ZION_ADMIN_WHATSAPP_META_INCOMPLETE_STORE_CELLS';
    END IF;

    -- All fields in historical/current are additive
    -- evidence counts or duration totals.
    -- No averages or distinct organization counts
    -- are summed.

    SELECT jsonb_object_agg(t.key,t.total)
    INTO v_global_history
    FROM (
        SELECT j.key,sum((j.value #>> '{}')::numeric) AS total
        FROM jsonb_array_elements(v_per_store) r(value)
        CROSS JOIN LATERAL jsonb_each(
            CASE
                WHEN jsonb_typeof(r.value->'historical') = 'object'
                    THEN r.value->'historical'
                ELSE '{}'::jsonb
            END
        ) j(key,value)
        GROUP BY j.key
    ) t;

    SELECT jsonb_object_agg(t.key,t.total)
    INTO v_global_current
    FROM (
        SELECT j.key,sum((j.value #>> '{}')::numeric) AS total
        FROM jsonb_array_elements(v_per_store) r(value)
        CROSS JOIN LATERAL
            jsonb_each(r.value->'current') j(key,value)
        GROUP BY j.key
    ) t;

    v_recovery := v_ci->'global'->'operationalRecovery';

    IF jsonb_typeof(v_recovery->'byFailureCode')
            IS DISTINCT FROM 'array'
       OR jsonb_typeof(v_recovery->'hasObservationWindow')
            IS DISTINCT FROM 'boolean'
    THEN
        RAISE EXCEPTION
            'ZION_ADMIN_WHATSAPP_META_GLOBAL_RECOVERY_INVALID';
    END IF;

    SELECT jsonb_build_object(
        'activatedAt',v_recovery->'activatedAt',
        'hasObservationWindow',
            v_recovery->'hasObservationWindow',
        'byFailureCode',coalesce(
            jsonb_agg(
                f.value
                ORDER BY f.value->>'failureCode'
            ) FILTER (
                WHERE f.value->>'source'
                    = 'channel_whatsapp_inbox'
                  AND f.value->>'failureCode' IN (
                      'whatsapp_sales_ai_failed_final',
                      'whatsapp_status_failed_final'
                  )
            ),'[]'::jsonb
        )
    )
    INTO v_global_recovery
    FROM jsonb_array_elements(
        v_recovery->'byFailureCode'
    ) f(value);

    -- ==========================================
    -- GLOBAL-ONLY RAW WEBHOOK ATTRIBUTION
    -- Never assign unattributed rows to a store.
    -- ==========================================

    v_nonstore := NULL;

    IF p_store_id IS NULL THEN
        v_period_from :=
            (v_base->'period'->>'startDate')::date::timestamp
            AT TIME ZONE 'America/Sao_Paulo';

        v_period_until := least(
            (v_base->'period'->>'endDateExclusive')::date::timestamp
            AT TIME ZONE 'America/Sao_Paulo',
            p_as_of
        );

        IF v_period_from IS NOT NULL
           AND v_period_until IS NOT NULL
           AND v_period_from < v_period_until
        THEN
            SELECT jsonb_build_object(
                'hasRequestedPeriodWindow',true,
                'unattributedWebhookRecords',
                    count(*) FILTER (
                        WHERE w.store_id IS NULL
                          AND w.organization_id IS NULL
                    ),
                'organizationOnlyWebhookRecords',
                    count(*) FILTER (
                        WHERE w.store_id IS NULL
                          AND w.organization_id IS NOT NULL
                    ),
                'invalidStoreScopeWebhookRecords',
                    count(*) FILTER (
                        WHERE w.store_id IS NOT NULL
                          AND s.id IS NULL
                    )
            )
            INTO v_nonstore
            FROM public.external_webhooks w
            LEFT JOIN public.stores s
              ON s.id = w.store_id
             AND s.organization_id = w.organization_id
            WHERE w.provider = 'meta_whatsapp'
              AND w.created_at >= v_period_from
              AND w.created_at < v_period_until;
        ELSE
            v_nonstore := jsonb_build_object(
                'hasRequestedPeriodWindow',false,
                'unattributedWebhookRecords',NULL,
                'organizationOnlyWebhookRecords',NULL,
                'invalidStoreScopeWebhookRecords',NULL
            );
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'schemaVersion',1,
        'nucleusId','whatsapp_meta',
        'base',v_base,
        'whatsappComparisonBatches',v_comparison_batches,
        'currentObservedAt',v_now,
        'global',jsonb_build_object(
            'hasObservationWindow',v_observed > 0,
            'hasCurrentScope',v_eligible > 0,
            'historical',v_global_history,
            'current',v_global_current,
            'operationalRecovery',v_global_recovery
        ),
        'perStore',v_per_store,
        'globalOnlyWebhooks',v_nonstore,
        'deferredMetrics',jsonb_build_object(
            'liveMetaConnectivity',jsonb_build_object(
                'value',NULL,'availability','unavailable',
                'reason','NO_VERIFIED_LIVE_META_CONNECTIVITY'
            ),
            'historicalConnectionUptimePercent',jsonb_build_object(
                'value',NULL,'availability','unavailable',
                'reason','NO_COMPLETE_CONNECTION_STATE_HISTORY'
            ),
            'historicalWabaTransitions',jsonb_build_object(
                'value',NULL,'availability','unavailable',
                'reason','NO_INSTALLED_WABA_TRANSITION_AUTHORITY'
            ),
            'completeHistoricalSendFailures',jsonb_build_object(
                'value',NULL,'availability','unavailable',
                'reason','NO_COMPLETE_HISTORICAL_FAILURE_AUTHORITY'
            ),
            'completeWebhookReceptionCoveragePercent',jsonb_build_object(
                'value',NULL,'availability','unavailable',
                'reason','NO_COMPLETE_PROVIDER_EVENT_POPULATION'
            ),
            'providerDeliveryEventCount',jsonb_build_object(
                'value',NULL,'availability','unavailable',
                'reason','NO_INDEPENDENT_DELIVERY_EVENT_AUTHORITY'
            ),
            'verifiedDocumentShareTransport',jsonb_build_object(
                'value',NULL,'availability','unavailable',
                'reason','DEPENDENT_DOCUMENT_SHARE_AUTHORITY_PENDING'
            ),
            'metaAccountQualityRating',jsonb_build_object(
                'value',NULL,'availability','unavailable',
                'reason','NO_VERIFIED_PROVIDER_QUALITY_EVIDENCE'
            ),
            'completePhysicalMessageVolume',jsonb_build_object(
                'value',NULL,'availability','unavailable',
                'reason','NO_COMPLETE_CROSS_SOURCE_MESSAGE_AUTHORITY'
            ),
            'confirmedCurrentCustomerImpact',jsonb_build_object(
                'value',NULL,'availability','unavailable',
                'reason','NO_CANONICAL_CURRENT_IMPACT_PROOF'
            )
        )
    );
END;
$function$;

REVOKE ALL ON FUNCTION
    public.read_zion_admin_whatsapp_meta_snapshot_by_system(
        uuid,date,date,timestamptz
    )
FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION
    public.read_zion_admin_whatsapp_meta_snapshot_by_system(
        uuid,date,date,timestamptz
    )
TO service_role;

COMMENT ON FUNCTION
    public.read_zion_admin_whatsapp_meta_snapshot_by_system(
        uuid,date,date,timestamptz
    )
IS 'ZION-ADM deterministic read-only WhatsApp and Meta evidence v1. Historical observations, current projections and source limitations remain separate.';
