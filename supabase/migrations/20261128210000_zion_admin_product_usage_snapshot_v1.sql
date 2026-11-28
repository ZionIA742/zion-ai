-- ZION-ADM
-- Block 4 / Product usage nucleus
-- Complementary evidence snapshot v1.
--
-- Recorded operational evidence is not proof of
-- exhaustive usage or human adoption.
--
-- No customer content, individual event identifiers,
-- credentials or financial amounts are returned.

CREATE FUNCTION public.read_zion_admin_product_usage_snapshot_by_system(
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
    v_complementary jsonb;

    v_base_ids constant text[] := ARRAY[
        'leads_created',
        'opportunities_created',
        'quotes_created',
        'quotes_sent_recorded',
        'human_quote_customer_sends',
        'contracts_completed',
        'sales_ai_messages',
        'assistant_messages',
        'assistant_incoming_messages',
        'appointments_created'
    ]::text[];

BEGIN
    -- Reuse the canonical authority for scope,
    -- inventory, date validation and observation bounds.

    v_base :=
        public.read_zion_admin_intelligence_snapshot_by_system(
            p_store_id,
            p_start_date,
            p_end_date_exclusive,
            v_base_ids,
            p_as_of
        );

    IF jsonb_typeof(v_base) IS DISTINCT FROM 'object'
       OR v_base->>'schemaVersion' IS DISTINCT FROM '1'
       OR v_base->>'timezone' IS DISTINCT FROM
            'America/Sao_Paulo'
       OR jsonb_typeof(v_base->'batches')
            IS DISTINCT FROM 'array'
    THEN
        RAISE EXCEPTION
            'INVALID_PRODUCT_USAGE_BASE_SNAPSHOT';
    END IF;

    WITH bounds AS MATERIALIZED (
        SELECT
            (c.value->>'storeId')::uuid AS store_id,

            (c.value->>'organizationId')::uuid
                AS organization_id,

            (c.value->>'observedFrom')::timestamptz
                AS observed_from,

            (c.value->>'observedUntil')::timestamptz
                AS observed_until

        FROM jsonb_array_elements(
            v_base->'batches'
        ) AS b(value)

        CROSS JOIN LATERAL jsonb_array_elements(
            b.value->'cells'
        ) AS c(value)
    ),

    signal_catalog AS (
        SELECT unnest(ARRAY[
            'followup_events_recorded',
            'catalog_quote_items_recorded',
            'whatsapp_incoming_recorded',
            'whatsapp_accepted_recorded',
            'payment_events_recorded',
            'quote_pdf_versions_recorded',
            'contract_pdf_versions_recorded'
        ]::text[]) AS signal
    ),

    source_events AS (
        SELECT
            'followup_events_recorded'::text AS signal,
            organization_id,
            store_id,
            id::text AS event_id,
            created_at AS event_at
        FROM public.commercial_opportunity_followup_events

        UNION ALL

        SELECT
            'catalog_quote_items_recorded',
            i.organization_id,
            i.store_id,
            i.id::text,
            i.created_at

        FROM public.sales_quote_items i

        JOIN public.sales_quotes q
          ON q.id = i.quote_id
         AND q.organization_id = i.organization_id
         AND q.store_id = i.store_id

        WHERE i.catalog_item_id IS NOT NULL
           OR i.pool_id IS NOT NULL

        UNION ALL

        SELECT
            'whatsapp_incoming_recorded',
            organization_id,
            store_id,
            btrim(external_message_id),
            created_at

        FROM public.messages

        WHERE direction = 'incoming'
          AND sender = 'user'
          AND nullif(btrim(external_message_id), '')
                IS NOT NULL
          AND metadata->>'source' =
                'meta_whatsapp_webhook'
          AND metadata->>'channel' = 'whatsapp'

        UNION ALL

        SELECT
            'whatsapp_accepted_recorded',
            organization_id,
            store_id,
            btrim(external_message_id),
            outbound_provider_accepted_at

        FROM public.messages

        WHERE direction = 'outgoing'
          AND metadata->>'external_channel' = 'whatsapp'
          AND nullif(btrim(external_message_id), '')
                IS NOT NULL

        UNION ALL

        SELECT
            'whatsapp_accepted_recorded',
            organization_id,
            store_id,
            btrim(external_message_id),
            provider_accepted_at

        FROM public.human_quote_send_operations

        WHERE status = 'accepted'
          AND recipient_kind IN ('lead', 'phone')
          AND nullif(btrim(external_message_id), '')
                IS NOT NULL

        UNION ALL

        SELECT
            'payment_events_recorded',
            organization_id,
            store_id,
            id::text,
            created_at

        FROM public.commercial_opportunity_payment_events

        WHERE event_type IN ('confirmation', 'reversal')

        UNION ALL

        SELECT
            'quote_pdf_versions_recorded',
            organization_id,
            store_id,
            id::text,
            generated_at

        FROM public.sales_quote_versions

        WHERE store_file_id IS NOT NULL
          AND generated_at IS NOT NULL

        UNION ALL

        SELECT
            'contract_pdf_versions_recorded',
            organization_id,
            store_id,
            id::text,
            generated_at

        FROM public.sales_contract_versions

        WHERE store_file_id IS NOT NULL
          AND generated_at IS NOT NULL
    ),

    -- Restrict evidence to canonical store and
    -- organization identity and the exact time window.

    scoped_events AS (
        SELECT
            e.signal,
            e.organization_id,
            e.store_id,
            e.event_id,
            e.event_at

        FROM source_events e

        JOIN bounds w
          ON w.store_id = e.store_id
         AND w.organization_id = e.organization_id

        WHERE w.observed_from < w.observed_until
          AND e.event_at >= w.observed_from
          AND e.event_at < w.observed_until
          AND e.event_id IS NOT NULL
          AND isfinite(e.event_at)
    ),

    -- Deduplicate only within the same signal,
    -- organization and store.
    --
    -- Different signals are never added together
    -- as if they were independent business actions.

    deduplicated AS MATERIALIZED (
        SELECT
            signal,
            organization_id,
            store_id,
            event_id,

            min(event_at) AS first_event_at,
            max(event_at) AS last_event_at,
            count(*) AS source_rows

        FROM scoped_events

        GROUP BY
            signal,
            organization_id,
            store_id,
            event_id
    ),

    observations AS (
        SELECT
            w.store_id,
            w.organization_id,
            w.observed_from,
            w.observed_until,
            k.signal,

            count(d.event_id) AS event_count,

            count(DISTINCT (
                d.first_event_at
                AT TIME ZONE 'America/Sao_Paulo'
            )::date) AS active_days,

            max(d.last_event_at) AS last_recorded_at,

            coalesce(
                sum(d.source_rows - 1),
                0
            ) AS duplicate_source_rows,

            count(*) FILTER (
                WHERE d.first_event_at <> d.last_event_at
            ) AS timestamp_conflicts

        FROM bounds w

        CROSS JOIN signal_catalog k

        LEFT JOIN deduplicated d
          ON d.store_id = w.store_id
         AND d.organization_id = w.organization_id
         AND d.signal = k.signal

        GROUP BY
            w.store_id,
            w.organization_id,
            w.observed_from,
            w.observed_until,
            k.signal
    ),

    per_signal AS (
        SELECT
            o.store_id,
            o.organization_id,
            o.observed_from,
            o.observed_until,
            o.signal,

            jsonb_build_object(
                'metric',
                CASE
                    WHEN o.observed_from >= o.observed_until
                    THEN jsonb_build_object(
                        'value', NULL,
                        'availability', 'unavailable',
                        'reason', 'NO_OBSERVATION_WINDOW'
                    )

                    ELSE jsonb_build_object(
                        'value', o.event_count,
                        'availability', 'partial',
                        'reason', 'RECORDED_DATA_ONLY'
                    )
                END,

                'activeDays',
                CASE
                    WHEN o.observed_from >= o.observed_until
                    THEN jsonb_build_object(
                        'value', NULL,
                        'availability', 'unavailable',
                        'reason', 'NO_OBSERVATION_WINDOW'
                    )

                    WHEN o.timestamp_conflicts > 0
                    THEN jsonb_build_object(
                        'value', NULL,
                        'availability', 'partial',
                        'reason', 'CONFLICTING_EVENT_TIMESTAMPS'
                    )

                    ELSE jsonb_build_object(
                        'value', o.active_days,
                        'availability', 'partial',
                        'reason', 'RECORDED_DATA_ONLY'
                    )
                END,

                'lastRecordedAt',
                CASE
                    WHEN o.observed_from >= o.observed_until
                      OR o.timestamp_conflicts > 0
                    THEN NULL::timestamptz

                    ELSE o.last_recorded_at
                END,

                'duplicateSourceRows',
                CASE
                    WHEN o.observed_from >= o.observed_until
                    THEN NULL::numeric
                    ELSE o.duplicate_source_rows
                END,

                'timestampConflicts',
                CASE
                    WHEN o.observed_from >= o.observed_until
                    THEN NULL::bigint
                    ELSE o.timestamp_conflicts
                END

            ) AS evidence

        FROM observations o
    ),

    per_store AS (
        SELECT
            store_id,
            organization_id,
            observed_from,
            observed_until,

            jsonb_object_agg(
                signal,
                evidence
                ORDER BY signal
            ) AS signals

        FROM per_signal

        GROUP BY
            store_id,
            organization_id,
            observed_from,
            observed_until
    )

    SELECT coalesce(
        jsonb_agg(
            jsonb_build_object(
                'storeId', store_id,
                'organizationId', organization_id,
                'observedFrom', observed_from,
                'observedUntil', observed_until,
                'signals', signals
            )
            ORDER BY store_id
        ),
        '[]'::jsonb
    )

    INTO v_complementary
    FROM per_store;

    IF jsonb_array_length(v_complementary)
       IS DISTINCT FROM
        (v_base->>'eligibleStoreCount')::integer
    THEN
        RAISE EXCEPTION
            'INCOMPLETE_PRODUCT_USAGE_COMPLEMENTARY_SNAPSHOT';
    END IF;

    RETURN jsonb_build_object(
        'schemaVersion', 1,
        'nucleusId', 'product_usage',
        'base', v_base,
        'complementary', v_complementary
    );
END;
$function$;

ALTER FUNCTION public.read_zion_admin_product_usage_snapshot_by_system(
    uuid, date, date, timestamptz
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.read_zion_admin_product_usage_snapshot_by_system(
    uuid, date, date, timestamptz
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.read_zion_admin_product_usage_snapshot_by_system(
    uuid, date, date, timestamptz
) TO service_role;
