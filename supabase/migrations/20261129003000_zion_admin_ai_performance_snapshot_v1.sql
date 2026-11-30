-- ZION-ADM Intelligence: AI performance nucleus v1.
-- Read-only operational evidence.
-- Creation and completion populations are separate.
-- Recorded statuses are current, not reconstructed historical states.
-- Zero latencies are preserved and counted independently.
-- Global percentiles use pooled observations.
-- Costs retain exact decimal representation.

CREATE FUNCTION public.read_zion_admin_ai_performance_snapshot_by_system(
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
BEGIN
    v_base :=
        public.read_zion_admin_intelligence_snapshot_by_system(
            p_store_id,
            p_start_date,
            p_end_date_exclusive,
            ARRAY[
                'ai_runs_recorded',
                'ai_runs_succeeded',
                'ai_runs_failed',
                'ai_runs_with_cost',
                'ai_tokens_total',
                'sales_ai_messages',
                'assistant_messages',
                'assistant_incoming_messages'
            ]::text[],
            p_as_of
        );

    IF jsonb_typeof(v_base) IS DISTINCT FROM 'object'
       OR v_base->>'schemaVersion' IS DISTINCT FROM '1'
       OR v_base->>'timezone' IS DISTINCT FROM 'America/Sao_Paulo'
       OR jsonb_typeof(v_base->'batches') IS DISTINCT FROM 'array'
    THEN
        RAISE EXCEPTION 'INVALID_AI_PERFORMANCE_BASE_SNAPSHOT';
    END IF;

    WITH bounds AS MATERIALIZED (
        SELECT
            (c.cell->>'storeId')::uuid AS store_id,
            (c.cell->>'organizationId')::uuid AS organization_id,
            (c.cell->>'observedFrom')::timestamptz AS observed_from,
            (c.cell->>'observedUntil')::timestamptz AS observed_until

        FROM jsonb_array_elements(
            v_base->'batches'
        ) AS b(batch)

        CROSS JOIN LATERAL jsonb_array_elements(
            b.batch->'cells'
        ) AS c(cell)
    ),

    class_ids AS (
        SELECT *
        FROM (
            VALUES
                (0, 'all'),
                (1, 'sales_explicit_type'),
                (2, 'assistant_explicit'),
                (3, 'sales_other_marker'),
                (4, 'sales_capture_only'),
                (5, 'assistant_capture_only'),
                (6, 'conflicting_markers'),
                (7, 'unclassified')
        ) AS v(sort_order, evidence_class)
    ),

    observations AS MATERIALIZED (
        SELECT
            b.store_id,
            r.status,
            r.created_at,
            r.finished_at,
            r.latency_ms,
            r.tokens_prompt,
            r.tokens_completion,
            r.cost_usd,

            COALESCE(
                r.created_at >= b.observed_from
                AND r.created_at < b.observed_until
                AND isfinite(r.created_at),
                false
            ) AS recorded,

            COALESCE(
                r.finished_at >= b.observed_from
                AND r.finished_at < b.observed_until
                AND isfinite(r.finished_at)
                AND r.status IN ('succeeded', 'failed'),
                false
            ) AS completed,

            COALESCE(
                r.input->>'type' = 'assistant_chat',
                false
            ) AS assistant_type,

            COALESCE(
                r.input->>'usage_capture_source'
                    = 'assistant-reply-route',
                false
            ) AS assistant_capture,

            COALESCE(
                r.input->>'type' = 'ai_sales_decision',
                false
            ) AS sales_type,

            COALESCE(
                r.input->>'kind' = 'ai_sales_decision'
                OR r.input->>'source' = 'ai_sales_decision',
                false
            ) AS sales_other,

            COALESCE(
                r.input #>> '{usage_metadata,usage_capture_source}'
                    = 'generate-and-save-ai-sales-reply',
                false
            ) AS sales_capture,

            COALESCE(
                r.cost_usd >= 0
                AND r.cost_usd::text NOT IN (
                    'NaN', 'Infinity', '-Infinity'
                ),
                false
            ) AS valid_cost,

            COALESCE(
                r.tokens_prompt >= 0
                AND r.tokens_completion >= 0,
                false
            ) AS valid_tokens

        FROM bounds b

        JOIN public.ai_runs r
          ON r.store_id = b.store_id
         AND r.organization_id = b.organization_id

        WHERE b.observed_from < b.observed_until

          AND (
              (
                  r.created_at >= b.observed_from
                  AND r.created_at < b.observed_until
              )
              OR (
                  r.finished_at >= b.observed_from
                  AND r.finished_at < b.observed_until
                  AND r.status IN ('succeeded', 'failed')
              )
          )
    ),

    classified AS MATERIALIZED (
        SELECT
            o.*,

            CASE
                WHEN (
                    assistant_type OR assistant_capture
                ) AND (
                    sales_type OR sales_other OR sales_capture
                )
                    THEN 'conflicting_markers'
                WHEN assistant_type
                    THEN 'assistant_explicit'
                WHEN assistant_capture
                    THEN 'assistant_capture_only'
                WHEN sales_type
                    THEN 'sales_explicit_type'
                WHEN sales_other
                    THEN 'sales_other_marker'
                WHEN sales_capture
                    THEN 'sales_capture_only'
                ELSE 'unclassified'
            END AS evidence_class

        FROM observations o
    ),

    expanded AS (
        SELECT
            scope_key.scope_store_id,
            class_key.scope_class,
            c.*

        FROM classified c

        CROSS JOIN LATERAL (
            VALUES (c.store_id), (NULL::uuid)
        ) AS scope_key(scope_store_id)

        CROSS JOIN LATERAL (
            VALUES (c.evidence_class), ('all'::text)
        ) AS class_key(scope_class)
    ),

    totals AS (
        SELECT
            scope_store_id,
            scope_class,

            count(*) FILTER (
                WHERE recorded
            ) AS recorded_runs,

            count(*) FILTER (
                WHERE recorded AND status = 'succeeded'
            ) AS recorded_succeeded,

            count(*) FILTER (
                WHERE recorded AND status = 'failed'
            ) AS recorded_failed,

            count(*) FILTER (
                WHERE recorded
                  AND status IN ('queued', 'running')
            ) AS recorded_queued_running,

            count(*) FILTER (
                WHERE recorded
                  AND (
                      status IS NULL
                      OR status NOT IN (
                          'succeeded', 'failed', 'queued', 'running'
                      )
                  )
            ) AS recorded_other_status,

            count(*) FILTER (
                WHERE recorded
                  AND status IN ('succeeded', 'failed')
                  AND (
                      finished_at IS NULL
                      OR NOT isfinite(finished_at)
                  )
            ) AS terminal_without_finished_at,

            count(*) FILTER (
                WHERE recorded AND sales_capture
            ) AS sales_capture_records,

            count(*) FILTER (
                WHERE recorded AND assistant_capture
            ) AS assistant_capture_records,

            count(*) FILTER (
                WHERE recorded AND valid_cost
            ) AS cost_samples,

            sum(cost_usd) FILTER (
                WHERE recorded AND valid_cost
            ) AS cost_usd,

            count(*) FILTER (
                WHERE recorded AND valid_tokens
            ) AS token_samples,

            sum(tokens_prompt::bigint) FILTER (
                WHERE recorded AND valid_tokens
            ) AS input_tokens,

            sum(tokens_completion::bigint) FILTER (
                WHERE recorded AND valid_tokens
            ) AS output_tokens,

            count(*) FILTER (
                WHERE completed AND status = 'succeeded'
            ) AS completed_succeeded,

            count(*) FILTER (
                WHERE completed AND status = 'failed'
            ) AS completed_failed,

            count(*) FILTER (
                WHERE completed
                  AND status = 'succeeded'
                  AND latency_ms >= 0
            ) AS latency_samples,

            count(*) FILTER (
                WHERE completed
                  AND status = 'succeeded'
                  AND latency_ms = 0
            ) AS zero_latency_samples,

            count(*) FILTER (
                WHERE completed
                  AND status = 'succeeded'
                  AND latency_ms > 0
            ) AS positive_latency_samples,

            sum(latency_ms::bigint) FILTER (
                WHERE completed
                  AND status = 'succeeded'
                  AND latency_ms >= 0
            ) AS latency_sum_ms,

            percentile_disc(0.50)
                WITHIN GROUP (ORDER BY latency_ms)
                FILTER (
                    WHERE completed
                      AND status = 'succeeded'
                      AND latency_ms >= 0
                ) AS latency_p50_ms,

            percentile_disc(0.95)
                WITHIN GROUP (ORDER BY latency_ms)
                FILTER (
                    WHERE completed
                      AND status = 'succeeded'
                      AND latency_ms >= 0
                ) AS latency_p95_ms,

            sum(latency_ms::bigint) FILTER (
                WHERE completed
                  AND status = 'succeeded'
                  AND latency_ms > 0
            ) AS positive_latency_sum_ms,

            percentile_disc(0.50)
                WITHIN GROUP (ORDER BY latency_ms)
                FILTER (
                    WHERE completed
                      AND status = 'succeeded'
                      AND latency_ms > 0
                ) AS positive_latency_p50_ms,

            percentile_disc(0.95)
                WITHIN GROUP (ORDER BY latency_ms)
                FILTER (
                    WHERE completed
                      AND status = 'succeeded'
                      AND latency_ms > 0
                ) AS positive_latency_p95_ms

        FROM expanded

        GROUP BY scope_store_id, scope_class
    ),

    scope_inventory AS (
        SELECT
            store_id,
            organization_id,
            observed_from,
            observed_until,
            observed_from < observed_until
                AS has_observation_window

        FROM bounds

        UNION ALL

        SELECT
            NULL::uuid,
            NULL::uuid,
            NULL::timestamptz,
            NULL::timestamptz,

            EXISTS (
                SELECT 1
                FROM bounds
                WHERE observed_from < observed_until
            )
    ),

    scope_groups AS (
        SELECT
            s.store_id,
            s.organization_id,
            s.observed_from,
            s.observed_until,
            s.has_observation_window,

            jsonb_agg(
                jsonb_build_object(
                    'evidenceClass', k.evidence_class,

                    'recordedRuns',
                        coalesce(t.recorded_runs, 0),

                    'recordedSucceeded',
                        coalesce(t.recorded_succeeded, 0),

                    'recordedFailed',
                        coalesce(t.recorded_failed, 0),

                    'recordedQueuedOrRunning',
                        coalesce(t.recorded_queued_running, 0),

                    'recordedOtherStatus',
                        coalesce(t.recorded_other_status, 0),

                    'terminalWithoutFinishedAt',
                        coalesce(t.terminal_without_finished_at, 0),

                    'salesCaptureRecords',
                        coalesce(t.sales_capture_records, 0),

                    'assistantCaptureRecords',
                        coalesce(t.assistant_capture_records, 0),

                    'costSamples',
                        coalesce(t.cost_samples, 0),

                    'costUsd', t.cost_usd::text,

                    'tokenSamples',
                        coalesce(t.token_samples, 0),

                    'inputTokens', t.input_tokens,
                    'outputTokens', t.output_tokens,

                    'completedSucceeded',
                        coalesce(t.completed_succeeded, 0),

                    'completedFailed',
                        coalesce(t.completed_failed, 0),

                    'latencySamples',
                        coalesce(t.latency_samples, 0),

                    'zeroLatencySamples',
                        coalesce(t.zero_latency_samples, 0),

                    'positiveLatencySamples',
                        coalesce(t.positive_latency_samples, 0),

                    'latencySumMs', t.latency_sum_ms,
                    'latencyP50Ms', t.latency_p50_ms,
                    'latencyP95Ms', t.latency_p95_ms,

                    'positiveLatencySumMs',
                        t.positive_latency_sum_ms,

                    'positiveLatencyP50Ms',
                        t.positive_latency_p50_ms,

                    'positiveLatencyP95Ms',
                        t.positive_latency_p95_ms
                )
                ORDER BY k.sort_order
            ) AS evidence_groups

        FROM scope_inventory s

        CROSS JOIN class_ids k

        LEFT JOIN totals t
          ON t.scope_store_id IS NOT DISTINCT FROM s.store_id
         AND t.scope_class = k.evidence_class

        GROUP BY
            s.store_id,
            s.organization_id,
            s.observed_from,
            s.observed_until,
            s.has_observation_window
    )

    SELECT jsonb_build_object(
        'schemaVersion', 1,
        'nucleusId', 'ai_performance',
        'base', v_base,

        'global', (
            SELECT jsonb_build_object(
                'hasObservationWindow',
                    g.has_observation_window,
                'groups',
                    g.evidence_groups
            )
            FROM scope_groups g
            WHERE g.store_id IS NULL
        ),

        'perStore', coalesce(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'storeId', g.store_id,
                        'organizationId', g.organization_id,
                        'observedFrom', g.observed_from,
                        'observedUntil', g.observed_until,
                        'hasObservationWindow',
                            g.has_observation_window,
                        'groups', g.evidence_groups
                    )
                    ORDER BY g.store_id
                )
                FROM scope_groups g
                WHERE g.store_id IS NOT NULL
            ),
            '[]'::jsonb
        )
    )
    INTO v_result;

    IF jsonb_array_length(v_result->'perStore')
        IS DISTINCT FROM
        (v_base->>'eligibleStoreCount')::integer
    THEN
        RAISE EXCEPTION 'INVALID_AI_PERFORMANCE_STORE_CARDINALITY';
    END IF;

    RETURN v_result;
END;
$function$;

ALTER FUNCTION public.read_zion_admin_ai_performance_snapshot_by_system(
    uuid, date, date, timestamptz
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.read_zion_admin_ai_performance_snapshot_by_system(
    uuid, date, date, timestamptz
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.read_zion_admin_ai_performance_snapshot_by_system(
    uuid, date, date, timestamptz
) TO service_role;
