CREATE OR REPLACE FUNCTION public.read_zion_admin_conversation_quality_snapshot_by_system(
    p_store_id uuid,
    p_start_date date,
    p_end_date_exclusive date,
    p_as_of timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $function$
DECLARE
    v_base jsonb;
    v_result jsonb;

    -- Current mutable projections are observed at query time.
    -- They are not historical reconstructions at p_as_of.
    v_current_at timestamptz := statement_timestamp();

BEGIN
    v_base :=
        public.read_zion_admin_intelligence_snapshot_by_system(
            p_store_id,
            p_start_date,
            p_end_date_exclusive,
            ARRAY[
                'sales_ai_messages',
                'assistant_messages',
                'assistant_incoming_messages'
            ]::text[],
            p_as_of
        );

    WITH
    bounds AS MATERIALIZED (
        SELECT
            (c.cell->>'storeId')::uuid AS store_id,
            (c.cell->>'organizationId')::uuid AS organization_id,
            (c.cell->>'observedFrom')::timestamptz AS lower_at,
            (c.cell->>'observedUntil')::timestamptz AS upper_at,
            s.created_at AS store_created_at

        FROM jsonb_array_elements(
            v_base->'batches'
        ) b(batch)

        CROSS JOIN LATERAL jsonb_array_elements(
            b.batch->'cells'
        ) c(cell)

        JOIN public.stores s
          ON s.id = (c.cell->>'storeId')::uuid
         AND s.organization_id =
             (c.cell->>'organizationId')::uuid
    ),

    scopes AS (
        SELECT
            NULL::uuid AS store_id,
            NULL::uuid AS organization_id,
            NULL::timestamptz AS lower_at,
            NULL::timestamptz AS upper_at,
            EXISTS (
                SELECT 1
                FROM bounds
                WHERE lower_at < upper_at
            ) AS has_window

        UNION ALL

        SELECT
            b.store_id,
            b.organization_id,
            b.lower_at,
            b.upper_at,
            b.lower_at < b.upper_at

        FROM bounds b
    ),

    conversation_scope AS MATERIALIZED (
        SELECT
            c.id AS conversation_id,
            c.organization_id,
            b.store_id,
            b.store_created_at,
            b.lower_at,
            b.upper_at,
            c.created_at,
            c.status,
            c.is_human_active,
            c.last_message_at,
            c.last_message_direction,
            c.last_message_sender

        FROM bounds b

        JOIN public.leads l
          ON l.organization_id = b.organization_id
         AND l.store_id = b.store_id

        JOIN public.conversations c
          ON c.lead_id = l.id
         AND c.organization_id = b.organization_id

        WHERE isfinite(c.created_at)
          AND c.created_at >= b.store_created_at
          AND c.created_at <= v_current_at
    ),

    message_source AS MATERIALIZED (
        SELECT
            m.id,
            m.organization_id,
            m.store_id,
            m.conversation_id,
            m.direction,
            m.sender,
            m.created_at,
            m.deleted_at,
            m.commercial_context_capture_state,

            c.lower_at,
            c.upper_at,

            (
                m.deleted_at IS NULL
            ) AS retained,

            coalesce(
                m.direction = 'outgoing'
                AND m.sender IN ('ai', 'human')
                AND m.outbound_delivery_state = 'sent'
                AND nullif(btrim(m.external_message_id), '')
                    IS NOT NULL
                AND isfinite(m.outbound_provider_accepted_at)
                AND m.outbound_provider_accepted_at >= m.created_at
                AND m.outbound_provider_accepted_at <= v_current_at,
                false
            ) AS accepted,

            m.outbound_provider_accepted_at AS accepted_at

        FROM conversation_scope c

        JOIN public.messages m
          ON m.conversation_id = c.conversation_id
         AND m.organization_id = c.organization_id
         AND m.store_id = c.store_id

        WHERE isfinite(m.created_at)
          AND m.created_at >= c.store_created_at
          AND m.created_at >= c.created_at
          AND m.created_at <= v_current_at
    ),

    period_messages AS MATERIALIZED (
        SELECT *
        FROM message_source m
        WHERE m.lower_at < m.upper_at
          AND m.created_at >= m.lower_at
          AND m.created_at < m.upper_at
    ),

    -- Cohort: reply sets created inside the selected period.
    -- Only an explicit, scoped, confirmed pair can be measured.
    sales_pairs AS MATERIALIZED (
        SELECT
            r.id,
            r.store_id,

            coalesce(
                a.id IS NOT NULL
                AND t.id IS NOT NULL
                AND a.direction = 'incoming'
                AND a.sender = 'user'
                AND t.direction = 'outgoing'
                AND t.sender = 'ai'
                AND t.message_type = 'text'
                AND a.deleted_at IS NULL
                AND t.deleted_at IS NULL
                AND a.conversation_session_id IS NOT NULL
                AND a.conversation_session_id =
                    t.conversation_session_id
                AND t.metadata->>'p19a_response_set_id' =
                    r.id::text
                AND t.metadata->>'p19a_response_set_anchor_message_id' =
                    r.anchor_message_id::text
                AND r.materialization_state = 'confirmed'
                AND isfinite(r.confirmed_at)
                AND isfinite(a.created_at)
                AND isfinite(t.created_at)
                AND a.created_at >= c.store_created_at
                AND a.created_at >= c.created_at
                AND r.created_at >= a.created_at
                AND t.created_at >= a.created_at
                AND r.confirmed_at >= r.created_at
                AND r.confirmed_at >= t.created_at
                AND r.confirmed_at < c.upper_at
                AND t.created_at < c.upper_at,
                false
            ) AS valid_pair,

            a.created_at AS anchor_at,
            t.created_at AS reply_at,
            t.outbound_provider_accepted_at AS accepted_at,
            t.outbound_delivery_state AS delivery_state,
            t.delivered_at,
            t.read_at,

            nullif(btrim(t.external_message_id), '')
                IS NOT NULL AS has_external_id,

            c.upper_at

        FROM conversation_scope c

        JOIN public.p19a_sales_ai_reply_sets r
          ON r.conversation_id = c.conversation_id
         AND r.organization_id = c.organization_id
         AND r.store_id = c.store_id

        LEFT JOIN public.messages a
          ON a.id = r.anchor_message_id
         AND a.organization_id = r.organization_id
         AND a.store_id = r.store_id
         AND a.conversation_id = r.conversation_id

        LEFT JOIN public.messages t
          ON t.id = r.text_message_id
         AND t.organization_id = r.organization_id
         AND t.store_id = r.store_id
         AND t.conversation_id = r.conversation_id

        WHERE c.lower_at < c.upper_at
          AND isfinite(r.created_at)
          AND r.created_at >= c.lower_at
          AND r.created_at < c.upper_at
    ),

    sales_evidence AS MATERIALIZED (
        SELECT
            p.*,

            CASE
                WHEN p.valid_pair
                 AND p.delivery_state = 'sent'
                 AND p.has_external_id
                 AND isfinite(p.accepted_at)
                 AND p.accepted_at >= p.reply_at
                 AND p.accepted_at >= p.anchor_at
                 AND p.accepted_at < p.upper_at

                THEN round(
                    extract(epoch FROM (
                        p.accepted_at - p.anchor_at
                    )) * 1000
                )

                ELSE NULL
            END AS latency_ms

        FROM sales_pairs p
    ),

    -- Assistant response records: only explicitly referenced
    -- same-thread human messages, not nearest-message guesses.
    assistant_evidence AS MATERIALIZED (
        SELECT
            a.id,
            a.store_id,
            a.metadata ? 'source_external_message_id'
                AS has_reference_key,

            nullif(
                btrim(a.metadata->>'source_external_message_id'),
                ''
            ) IS NOT NULL AS has_reference,

            h.id AS matched_request_id,

            CASE
                WHEN h.id IS NOT NULL
                 AND isfinite(h.created_at)
                 AND h.created_at >= b.store_created_at
                 AND h.created_at >= t.created_at
                 AND a.created_at >= h.created_at

                THEN round(
                    extract(epoch FROM (
                        a.created_at - h.created_at
                    )) * 1000
                )

                ELSE NULL
            END AS latency_ms

        FROM bounds b

        JOIN public.store_assistant_messages a
          ON a.organization_id = b.organization_id
         AND a.store_id = b.store_id

        JOIN public.store_assistant_threads t
          ON t.id = a.thread_id
         AND t.organization_id = a.organization_id
         AND t.store_id = a.store_id

        LEFT JOIN public.store_assistant_messages h
          ON h.organization_id = a.organization_id
         AND h.store_id = a.store_id
         AND h.thread_id = a.thread_id
         AND h.direction = 'incoming'
         AND h.sender = 'human'
         AND h.sender_role = 'store_responsible'
         AND (
              btrim(a.metadata->>'source_external_message_id') =
                  h.id::text
              OR
              btrim(a.metadata->>'source_external_message_id') =
                  'panel:' || h.id::text
         )

        WHERE b.lower_at < b.upper_at
          AND a.direction = 'outgoing'
          AND a.sender = 'assistant'
          AND a.sender_role = 'assistant_operational'
          AND isfinite(a.created_at)
          AND a.created_at >= t.created_at
          AND a.created_at >= b.lower_at
          AND a.created_at < b.upper_at
    ),

    -- Reuse the same recorded-event definition already
    -- established by the comparison SQL authority.
    takeover_events AS MATERIALIZED (
        SELECT
            e.store_id,
            e.conversation_id

        FROM bounds b

        JOIN public.state_transition_log e
          ON e.organization_id = b.organization_id
         AND e.store_id = b.store_id

        WHERE b.lower_at < b.upper_at
          AND e.created_at >= b.lower_at
          AND e.created_at < b.upper_at
          AND e.to_state = 'humano_assumiu'
          AND e.from_state IS DISTINCT FROM e.to_state
          AND e.actor_type = 'human'
    ),

    commitment_source AS MATERIALIZED (
        SELECT
            h.id,
            h.store_id,
            h.status,
            h.created_at,
            h.updated_at,
            h.due_at,
            h.revision,
            h.fulfilled_at,
            h.cancelled_at,
            h.expired_at,

            c.lower_at,
            c.upper_at,

            coalesce(
                m.id IS NOT NULL
                AND isfinite(h.created_at)
                AND isfinite(h.due_at)
                AND h.created_at >= c.store_created_at
                AND h.created_at >= c.created_at
                AND h.due_at > h.created_at
                AND h.created_at <= v_current_at,
                false
            ) AS valid_evidence

        FROM conversation_scope c

        JOIN public.conversation_human_response_commitments h
          ON h.conversation_id = c.conversation_id
         AND h.organization_id = c.organization_id
         AND h.store_id = c.store_id

        LEFT JOIN public.messages m
          ON m.id = h.source_message_id
         AND m.organization_id = h.organization_id
         AND m.store_id = h.store_id
         AND m.conversation_id = h.conversation_id
    ),

    current_timeline AS MATERIALIZED (
        SELECT
            c.conversation_id,
            c.store_id,
            c.status,
            c.is_human_active,
            c.last_message_at,
            c.last_message_direction,
            c.last_message_sender,

            max(m.created_at) FILTER (
                WHERE m.retained
            ) AS latest_recorded_at,

            max(m.created_at) FILTER (
                WHERE m.retained
                  AND m.direction = 'incoming'
                  AND m.sender = 'user'
            ) AS latest_customer_at,

            max(m.created_at) FILTER (
                WHERE m.retained
                  AND m.direction = 'outgoing'
                  AND m.sender IN ('ai', 'human')
            ) AS latest_outgoing_at,

            max(m.accepted_at) FILTER (
                WHERE m.retained AND m.accepted
            ) AS latest_accepted_at

        FROM conversation_scope c

        LEFT JOIN message_source m
          ON m.conversation_id = c.conversation_id
         AND m.organization_id = c.organization_id
         AND m.store_id = c.store_id

        GROUP BY
            c.conversation_id,
            c.store_id,
            c.status,
            c.is_human_active,
            c.last_message_at,
            c.last_message_direction,
            c.last_message_sender
    ),

    current_evidence AS MATERIALIZED (
        SELECT
            t.*,

            h.conversation_id IS NOT NULL AS has_scoped_lease,

            (
                h.conversation_id IS NOT NULL
                AND h.released_at IS NULL
            ) AS unreleased_lease,

            coalesce(h.hard_hold, false) AS hard_hold,

            (
                t.is_human_active
                OR t.status = 'humano_assumiu'
            ) AS human_flag,

            (
                t.latest_customer_at IS NOT NULL
                AND (
                    t.latest_outgoing_at IS NULL
                    OR t.latest_customer_at >
                       t.latest_outgoing_at
                )
            ) AS waiting_signal,

            (
                t.latest_customer_at IS NOT NULL
                AND (
                    t.latest_accepted_at IS NULL
                    OR t.latest_customer_at >
                       t.latest_accepted_at
                )
            ) AS missing_later_acceptance_evidence,

            coalesce(
                h.conversation_id IS NOT NULL
                AND (
                    NOT isfinite(h.takeover_started_at)
                    OR NOT isfinite(h.last_human_activity_at)
                    OR h.last_human_activity_at <
                       h.takeover_started_at
                    OR h.takeover_started_at > v_current_at
                    OR h.last_human_activity_at > v_current_at
                    OR (
                        h.released_at IS NOT NULL
                        AND (
                            NOT isfinite(h.released_at)
                            OR h.released_at <
                               h.takeover_started_at
                            OR h.released_at > v_current_at
                        )
                    )
                ),
                false
            ) AS invalid_lease_chronology

        FROM current_timeline t

        JOIN conversation_scope c
          ON c.conversation_id = t.conversation_id
         AND c.store_id = t.store_id

        LEFT JOIN public.conversation_human_takeover_leases h
          ON h.conversation_id = c.conversation_id
         AND h.organization_id = c.organization_id
         AND h.store_id = c.store_id
    ),

    snapshots AS (
        SELECT
            k.store_id,
            k.organization_id,
            k.lower_at,
            k.upper_at,

            jsonb_build_object(
                'hasObservationWindow', k.has_window,

                'historical',
                jsonb_build_object(
                    'messages', msg.data,
                    'salesReplies', sales.data,
                    'assistantReplies', assistant.data,
                    'humanTakeovers', takeovers.data,
                    'commitments', commitments.data
                ),

                'current',
                jsonb_build_object(
                    'conversations', current_control.data,
                    'commitments', current_commitments.data
                )
            ) AS data

        FROM scopes k

        CROSS JOIN LATERAL (
            SELECT jsonb_build_object(
                'recorded', count(*),

                'deletedRecords', count(*) FILTER (
                    WHERE NOT m.retained
                ),

                'retainedRecords', count(*) FILTER (
                    WHERE m.retained
                ),

                'customerIncoming', count(*) FILTER (
                    WHERE m.retained
                      AND m.direction = 'incoming'
                      AND m.sender = 'user'
                ),

                'salesAiOutgoing', count(*) FILTER (
                    WHERE m.retained
                      AND m.direction = 'outgoing'
                      AND m.sender = 'ai'
                ),

                'humanOutgoing', count(*) FILTER (
                    WHERE m.retained
                      AND m.direction = 'outgoing'
                      AND m.sender = 'human'
                ),

                'otherSenderDirection', count(*) FILTER (
                    WHERE m.retained
                      AND NOT (
                          (
                              m.direction = 'incoming'
                              AND m.sender = 'user'
                          )
                          OR
                          (
                              m.direction = 'outgoing'
                              AND m.sender IN ('ai', 'human')
                          )
                      )
                ),

                'capturedContext', count(*) FILTER (
                    WHERE m.retained
                      AND m.commercial_context_capture_state =
                          'captured'
                ),

                'legacyUnknownContext', count(*) FILTER (
                    WHERE m.retained
                      AND m.commercial_context_capture_state =
                          'legacy_unknown'
                ),

                'pendingContext', count(*) FILTER (
                    WHERE m.retained
                      AND m.commercial_context_capture_state =
                          'pending_context'
                ),

                'noActiveSession', count(*) FILTER (
                    WHERE m.retained
                      AND m.commercial_context_capture_state =
                          'no_active_session'
                ),

                'aiProviderAccepted', count(*) FILTER (
                    WHERE m.retained
                      AND m.sender = 'ai'
                      AND m.accepted
                      AND m.accepted_at < m.upper_at
                ),

                'humanProviderAccepted', count(*) FILTER (
                    WHERE m.retained
                      AND m.sender = 'human'
                      AND m.accepted
                      AND m.accepted_at < m.upper_at
                )
            ) AS data

            FROM period_messages m

            WHERE k.store_id IS NULL
               OR m.store_id = k.store_id
        ) msg

        CROSS JOIN LATERAL (
            SELECT jsonb_build_object(
                'recordedSets', count(*),

                'validPairs', count(*) FILTER (
                    WHERE s.valid_pair
                ),

                'invalidOrIncompletePairs', count(*) FILTER (
                    WHERE NOT s.valid_pair
                ),

                'providerAcceptedPairs', count(s.latency_ms),

                'pairsWithoutAcceptanceEvidence',
                    count(*) FILTER (
                        WHERE s.valid_pair
                          AND s.latency_ms IS NULL
                    ),

                'pairsWithDeliveryTimestamp', count(*) FILTER (
                    WHERE s.valid_pair
                      AND isfinite(s.delivered_at)
                      AND s.delivered_at >= s.reply_at
                      AND s.delivered_at < s.upper_at
                ),

                'pairsWithReadTimestamp', count(*) FILTER (
                    WHERE s.valid_pair
                      AND isfinite(s.read_at)
                      AND isfinite(s.delivered_at)
                      AND s.delivered_at >= s.reply_at
                      AND s.read_at >= s.delivered_at
                      AND s.read_at < s.upper_at
                ),

                'latencySamples', count(s.latency_ms),

                'latencySumMs', sum(s.latency_ms),

                'latencyP50Ms',
                    percentile_disc(0.50)
                    WITHIN GROUP (ORDER BY s.latency_ms),

                'latencyP95Ms',
                    percentile_disc(0.95)
                    WITHIN GROUP (ORDER BY s.latency_ms)
            ) AS data

            FROM sales_evidence s

            WHERE k.store_id IS NULL
               OR s.store_id = k.store_id
        ) sales

        CROSS JOIN LATERAL (
            SELECT jsonb_build_object(
                'outgoingRecords', count(*),

                'referenceKeyRecords', count(*) FILTER (
                    WHERE a.has_reference_key
                ),

                'nonblankReferenceRecords', count(*) FILTER (
                    WHERE a.has_reference
                ),

                'matchedRequestRecords', count(*) FILTER (
                    WHERE a.matched_request_id IS NOT NULL
                ),

                'validLinkedReplyRecords', count(a.latency_ms),

                'distinctMatchedRequests',
                    count(DISTINCT a.matched_request_id)
                    FILTER (
                        WHERE a.latency_ms IS NOT NULL
                    ),

                'latencySamples', count(a.latency_ms),

                'latencySumMs', sum(a.latency_ms),

                'latencyP50Ms',
                    percentile_disc(0.50)
                    WITHIN GROUP (ORDER BY a.latency_ms),

                'latencyP95Ms',
                    percentile_disc(0.95)
                    WITHIN GROUP (ORDER BY a.latency_ms)
            ) AS data

            FROM assistant_evidence a

            WHERE k.store_id IS NULL
               OR a.store_id = k.store_id
        ) assistant

        CROSS JOIN LATERAL (
            SELECT jsonb_build_object(
                'recordedHumanTakeoverEvents',
                    count(*),

                'distinctConversations',
                    count(DISTINCT (
                        e.store_id,
                        e.conversation_id
                    )) FILTER (
                        WHERE e.conversation_id IS NOT NULL
                    )
            ) AS data

            FROM takeover_events e

            WHERE k.store_id IS NULL
               OR e.store_id = k.store_id
        ) takeovers

        CROSS JOIN LATERAL (
            SELECT jsonb_build_object(
                'recordedCommitments', count(*) FILTER (
                    WHERE h.valid_evidence
                      AND h.lower_at < h.upper_at
                      AND h.created_at >= h.lower_at
                      AND h.created_at < h.upper_at
                ),

                'invalidRecordedCommitments', count(*) FILTER (
                    WHERE NOT h.valid_evidence
                      AND h.lower_at < h.upper_at
                      AND h.created_at >= h.lower_at
                      AND h.created_at < h.upper_at
                ),

                'recordedFulfilledTransitions', count(*) FILTER (
                    WHERE h.valid_evidence
                      AND h.status = 'fulfilled'
                      AND isfinite(h.fulfilled_at)
                      AND h.fulfilled_at >= h.created_at
                      AND h.fulfilled_at >= h.lower_at
                      AND h.fulfilled_at < h.upper_at
                ),

                'recordedCancelledTransitions', count(*) FILTER (
                    WHERE h.valid_evidence
                      AND h.status = 'cancelled'
                      AND isfinite(h.cancelled_at)
                      AND h.cancelled_at >= h.created_at
                      AND h.cancelled_at >= h.lower_at
                      AND h.cancelled_at < h.upper_at
                ),

                'recordedExpiredTransitions', count(*) FILTER (
                    WHERE h.valid_evidence
                      AND h.status = 'expired'
                      AND isfinite(h.expired_at)
                      AND h.expired_at >= h.created_at
                      AND h.expired_at >= h.lower_at
                      AND h.expired_at < h.upper_at
                )
            ) AS data

            FROM commitment_source h

            WHERE k.store_id IS NULL
               OR h.store_id = k.store_id
        ) commitments

        CROSS JOIN LATERAL (
            SELECT jsonb_build_object(
                'scopedConversations', count(*),

                'closedConversations', count(*) FILTER (
                    WHERE c.status = 'closed'
                ),

                'withoutEligibleMessages', count(*) FILTER (
                    WHERE c.latest_recorded_at IS NULL
                ),

                'withCustomerMessages', count(*) FILTER (
                    WHERE c.latest_customer_at IS NOT NULL
                ),

                'humanControlFlag', count(*) FILTER (
                    WHERE c.human_flag
                ),

                'leaseRecords', count(*) FILTER (
                    WHERE c.has_scoped_lease
                ),

                'unreleasedLeases', count(*) FILTER (
                    WHERE c.unreleased_lease
                ),

                'releasedLeaseRecords', count(*) FILTER (
                    WHERE c.has_scoped_lease
                      AND NOT c.unreleased_lease
                ),

                'hardHolds', count(*) FILTER (
                    WHERE c.hard_hold
                ),

                'flagAndUnreleasedLease', count(*) FILTER (
                    WHERE c.human_flag
                      AND c.unreleased_lease
                ),

                'flagWithoutUnreleasedLease', count(*) FILTER (
                    WHERE c.human_flag
                      AND NOT c.unreleased_lease
                ),

                'unreleasedLeaseWithoutFlag', count(*) FILTER (
                    WHERE c.unreleased_lease
                      AND NOT c.human_flag
                ),

                'invalidLeaseChronology', count(*) FILTER (
                    WHERE c.invalid_lease_chronology
                ),

                'recordedWaitingSignals', count(*) FILTER (
                    WHERE c.waiting_signal
                ),

                'nonclosedWaitingSignals', count(*) FILTER (
                    WHERE c.waiting_signal
                      AND c.status <> 'closed'
                ),

                'nonclosedWaitingUnderHumanControl',
                    count(*) FILTER (
                        WHERE c.waiting_signal
                          AND c.status <> 'closed'
                          AND (
                              c.human_flag
                              OR c.unreleased_lease
                              OR c.hard_hold
                          )
                    ),

                'missingLaterAcceptanceEvidence',
                    count(*) FILTER (
                        WHERE c.missing_later_acceptance_evidence
                    ),

                'outgoingRecordedWithoutLaterAcceptanceEvidence',
                    count(*) FILTER (
                        WHERE c.missing_later_acceptance_evidence
                          AND c.latest_outgoing_at >
                              c.latest_customer_at
                    ),

                'customerOutgoingTimestampTies',
                    count(*) FILTER (
                        WHERE c.latest_customer_at =
                              c.latest_outgoing_at
                    ),

                'projectionLastTimestampMismatches',
                    count(*) FILTER (
                        WHERE c.last_message_at IS DISTINCT FROM
                              c.latest_recorded_at
                    ),

                'projectionCustomerLast',
                    count(*) FILTER (
                        WHERE c.last_message_direction =
                              'incoming'
                          AND c.last_message_sender = 'user'
                    ),

                'nonclosedWaitingAgeSamples',
                    count(*) FILTER (
                        WHERE c.waiting_signal
                          AND c.status <> 'closed'
                    ),

                'nonclosedWaitingAgeSumMs',
                    sum(
                        CASE
                            WHEN c.waiting_signal
                             AND c.status <> 'closed'
                            THEN round(
                                extract(epoch FROM (
                                    v_current_at -
                                    c.latest_customer_at
                                )) * 1000
                            )
                            ELSE NULL
                        END
                    ),

                'nonclosedLongestWaitingAgeMs',
                    max(
                        CASE
                            WHEN c.waiting_signal
                             AND c.status <> 'closed'
                            THEN round(
                                extract(epoch FROM (
                                    v_current_at -
                                    c.latest_customer_at
                                )) * 1000
                            )
                            ELSE NULL
                        END
                    )
            ) AS data

            FROM current_evidence c

            WHERE k.store_id IS NULL
               OR c.store_id = k.store_id
        ) current_control

        CROSS JOIN LATERAL (
            SELECT jsonb_build_object(
                'recordedCommitments', count(*) FILTER (
                    WHERE h.valid_evidence
                ),

                'invalidEvidenceRecords', count(*) FILTER (
                    WHERE NOT h.valid_evidence
                ),

                'activeCommitments', count(*) FILTER (
                    WHERE h.valid_evidence
                      AND h.status = 'active'
                ),

                'overdueActiveCommitments', count(*) FILTER (
                    WHERE h.valid_evidence
                      AND h.status = 'active'
                      AND h.due_at <= v_current_at
                ),

                'fulfilledCommitmentRecords', count(*) FILTER (
                    WHERE h.valid_evidence
                      AND h.status = 'fulfilled'
                ),

                'cancelledCommitmentRecords', count(*) FILTER (
                    WHERE h.valid_evidence
                      AND h.status = 'cancelled'
                ),

                'expiredCommitmentRecords', count(*) FILTER (
                    WHERE h.valid_evidence
                      AND h.status = 'expired'
                ),

                'amendedCommitmentRecords', count(*) FILTER (
                    WHERE h.valid_evidence
                      AND h.revision > 1
                ),

                'fulfilledMissingValidTimestamp',
                    count(*) FILTER (
                        WHERE h.valid_evidence
                          AND h.status = 'fulfilled'
                          AND (
                              h.fulfilled_at IS NULL
                              OR NOT isfinite(h.fulfilled_at)
                              OR h.fulfilled_at < h.created_at
                              OR h.fulfilled_at > v_current_at
                          )
                    )
            ) AS data

            FROM commitment_source h

            WHERE k.store_id IS NULL
               OR h.store_id = k.store_id
        ) current_commitments
    )

    SELECT jsonb_build_object(
        'schemaVersion', 1,
        'nucleusId', 'conversation_quality',
        'base', v_base,
        'currentObservedAt', v_current_at,

        'global', (
            SELECT x.data
            FROM snapshots x
            WHERE x.store_id IS NULL
        ),

        'perStore', coalesce(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'storeId', x.store_id,
                        'organizationId', x.organization_id,
                        'observedFrom', x.lower_at,
                        'observedUntil', x.upper_at
                    ) || x.data
                    ORDER BY x.store_id
                )

                FROM snapshots x

                WHERE x.store_id IS NOT NULL
            ),
            '[]'::jsonb
        )
    )

    INTO v_result;

    RETURN v_result;
END;
$function$;

ALTER FUNCTION public.read_zion_admin_conversation_quality_snapshot_by_system(
    uuid, date, date, timestamptz
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.read_zion_admin_conversation_quality_snapshot_by_system(
    uuid, date, date, timestamptz
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.read_zion_admin_conversation_quality_snapshot_by_system(
    uuid, date, date, timestamptz
) TO service_role;
