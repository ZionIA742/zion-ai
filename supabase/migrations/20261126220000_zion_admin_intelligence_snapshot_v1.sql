-- ZION-ADM Block 4 / Intelligence snapshot v1.
-- Read-only inventory and comparison batches.
-- Existing Block 3 authority remains unchanged.
-- Authorization is enforced by the server caller.

CREATE FUNCTION public.read_zion_admin_intelligence_snapshot_by_system(
    p_store_id uuid,
    p_start_date date,
    p_end_date_exclusive date,
    p_metric_ids text[],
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
    v_allowed CONSTANT text[] := ARRAY[
        'leads_created',
        'opportunities_created',
        'quotes_created',
        'quotes_sent_recorded',
        'human_quote_customer_sends',
        'contracts_completed',
        'sales_ai_messages',
        'assistant_messages',
        'assistant_incoming_messages',
        'operational_tasks_created',
        'appointments_created',
        'diagnostic_occurrences',
        'ai_runs_recorded',
        'ai_runs_succeeded',
        'ai_runs_failed',
        'ai_runs_with_cost',
        'ai_tokens_total',
        'payment_confirmed_cents',
        'payment_reversed_cents',
        'payment_net_cents'
    ];

    v_today date;
    v_start date;

    v_inventory jsonb;
    v_cells jsonb := '[]'::jsonb;
    v_batches jsonb := '[]'::jsonb;

    v_batch jsonb;
    v_response jsonb;

    v_total integer;
    v_offset integer := 0;
BEGIN
    IF p_as_of IS NULL
       OR NOT isfinite(p_as_of)
       OR p_as_of > statement_timestamp()
    THEN
        RAISE EXCEPTION 'INVALID_INTELLIGENCE_CLOCK'
            USING ERRCODE = '22023';
    END IF;

    v_today :=
        (p_as_of AT TIME ZONE 'America/Sao_Paulo')::date;

    IF p_end_date_exclusive IS NULL
       OR NOT isfinite(p_end_date_exclusive)
       OR p_end_date_exclusive > v_today + 1
       OR p_end_date_exclusive < DATE '0001-01-02'
       OR p_end_date_exclusive > DATE '9999-12-31'
    THEN
        RAISE EXCEPTION 'INVALID_INTELLIGENCE_PERIOD_END'
            USING ERRCODE = '22023';
    END IF;

    IF p_start_date IS NOT NULL THEN
        IF NOT isfinite(p_start_date)
           OR p_start_date < DATE '0001-01-01'
           OR p_start_date >= p_end_date_exclusive
        THEN
            RAISE EXCEPTION 'INVALID_INTELLIGENCE_PERIOD_START'
                USING ERRCODE = '22023';
        END IF;
    ELSE
        -- NULL start represents the all-time preset only.
        IF p_end_date_exclusive <> v_today + 1 THEN
            RAISE EXCEPTION 'INVALID_INTELLIGENCE_ALL_TIME_END'
                USING ERRCODE = '22023';
        END IF;
    END IF;

    IF p_metric_ids IS NULL
       OR coalesce(cardinality(p_metric_ids), 0) = 0
       OR array_ndims(p_metric_ids) IS DISTINCT FROM 1
       OR cardinality(p_metric_ids) > cardinality(v_allowed)
       OR EXISTS (
           SELECT 1
           FROM unnest(p_metric_ids) AS m(id)
           WHERE m.id IS NULL
              OR NOT (m.id = ANY(v_allowed))
       )
       OR (
           SELECT count(DISTINCT m.id)
           FROM unnest(p_metric_ids) AS m(id)
       ) <> cardinality(p_metric_ids)
    THEN
        RAISE EXCEPTION 'INVALID_INTELLIGENCE_METRICS'
            USING ERRCODE = '22023';
    END IF;

    -- Fail closed if the selected inventory is malformed.
    IF EXISTS (
        SELECT 1
        FROM public.stores AS s
        WHERE (p_store_id IS NULL OR s.id = p_store_id)
          AND (
              s.id IS NULL
              OR s.organization_id IS NULL
              OR s.created_at IS NULL
              OR NOT isfinite(s.created_at)
          )
    )
    THEN
        RAISE EXCEPTION 'INVALID_INTELLIGENCE_STORE_INVENTORY';
    END IF;

    -- No pagination, no silent truncation, no status filter.
    -- Stores created after asOf remain in the inventory,
    -- but are excluded from historical observation cells.
    SELECT coalesce(
        jsonb_agg(
            jsonb_build_object(
                'storeId', s.id,
                'organizationId', s.organization_id,
                'createdAt', s.created_at
            )
            ORDER BY s.id
        ),
        '[]'::jsonb
    )
    INTO v_inventory
    FROM public.stores AS s
    WHERE p_store_id IS NULL OR s.id = p_store_id;

    IF p_store_id IS NOT NULL
       AND jsonb_array_length(v_inventory) <> 1
    THEN
        RAISE EXCEPTION 'UNKNOWN_INTELLIGENCE_STORE'
            USING ERRCODE = '22023';
    END IF;

    v_start := p_start_date;

    IF v_start IS NULL THEN
        SELECT min(
            (
                (r.item->>'createdAt')::timestamptz
                AT TIME ZONE 'America/Sao_Paulo'
            )::date
        )
        INTO v_start
        FROM jsonb_array_elements(v_inventory) AS r(item)
        WHERE (r.item->>'createdAt')::timestamptz <= p_as_of;
    END IF;

    IF v_start IS NOT NULL THEN
        IF v_start >= p_end_date_exclusive
           OR v_start < DATE '0001-01-01'
        THEN
            RAISE EXCEPTION 'INVALID_INTELLIGENCE_RESOLVED_RANGE'
                USING ERRCODE = '22023';
        END IF;

        SELECT coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'storeId', r.item->>'storeId',
                    'startDate', v_start,
                    'endDateExclusive', p_end_date_exclusive
                )
                ORDER BY r.ord
            ),
            '[]'::jsonb
        )
        INTO v_cells
        FROM jsonb_array_elements(v_inventory)
             WITH ORDINALITY AS r(item, ord)
        WHERE (r.item->>'createdAt')::timestamptz <= p_as_of;
    END IF;

    v_total := jsonb_array_length(v_cells);

    -- Every nested reader executes under the same stable
    -- statement snapshot. The existing limit remains 50
    -- cells per invocation, not 50 stores per analysis.
    WHILE v_offset < v_total LOOP
        SELECT jsonb_agg(r.item ORDER BY r.ord)
        INTO v_batch
        FROM jsonb_array_elements(v_cells)
             WITH ORDINALITY AS r(item, ord)
        WHERE r.ord > v_offset
          AND r.ord <= v_offset + 50;

        IF v_batch IS NULL
           OR jsonb_array_length(v_batch) NOT BETWEEN 1 AND 50
        THEN
            RAISE EXCEPTION 'INVALID_INTELLIGENCE_INTERNAL_BATCH';
        END IF;

        v_response :=
            public.read_zion_admin_comparison_metrics_by_system(
                v_batch,
                p_metric_ids,
                p_as_of
            );

        IF jsonb_typeof(v_response) IS DISTINCT FROM 'object'
           OR jsonb_typeof(v_response->'cells')
                IS DISTINCT FROM 'array'
        THEN
            RAISE EXCEPTION 'INVALID_INTELLIGENCE_BATCH_RESPONSE';
        END IF;

        IF jsonb_array_length(v_response->'cells')
           <> jsonb_array_length(v_batch)
        THEN
            RAISE EXCEPTION 'INCOMPLETE_INTELLIGENCE_BATCH_RESPONSE';
        END IF;

        v_batches :=
            v_batches || jsonb_build_array(v_response);

        v_offset :=
            v_offset + jsonb_array_length(v_batch);
    END LOOP;

    RETURN jsonb_build_object(
        'schemaVersion', 1,
        'timezone', 'America/Sao_Paulo',
        'asOf', p_as_of,
        'scope', CASE
            WHEN p_store_id IS NULL THEN
                jsonb_build_object('kind', 'global')
            ELSE
                jsonb_build_object(
                    'kind', 'store',
                    'storeId', p_store_id
                )
        END,
        'period', jsonb_build_object(
            'startDate', v_start,
            'endDateExclusive', p_end_date_exclusive
        ),
        'inventory', jsonb_build_object(
            'complete', true,
            'stores', v_inventory
        ),
        'selectedStoreCount',
            jsonb_array_length(v_inventory),
        'eligibleStoreCount', v_total,
        'batches', v_batches
    );
END;
$function$;

ALTER FUNCTION public.read_zion_admin_intelligence_snapshot_by_system(
    uuid, date, date, text[], timestamptz
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.read_zion_admin_intelligence_snapshot_by_system(
    uuid, date, date, text[], timestamptz
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.read_zion_admin_intelligence_snapshot_by_system(
    uuid, date, date, text[], timestamptz
) TO service_role;
