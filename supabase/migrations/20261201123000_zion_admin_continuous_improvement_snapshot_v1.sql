-- ZION-ADM | Intelligence | Continuous improvement v1.
-- Read-only aggregation of existing diagnostic authorities.
-- No operational changes or automatic remediation.

CREATE FUNCTION public.read_zion_admin_continuous_improvement_snapshot_by_system(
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
    v_current_at timestamptz := statement_timestamp();
    v_period_lower timestamptz;
    v_period_upper timestamptz;
    v_period_window boolean;
    v_operational_activation timestamptz;
    v_expected_store_count bigint;
BEGIN
    -- Central authority owns scope, inventory and period.

    v_base :=
        public.read_zion_admin_intelligence_snapshot_by_system(
            p_store_id,
            p_start_date,
            p_end_date_exclusive,
            ARRAY['diagnostic_occurrences']::text[],
            p_as_of
        );

    v_expected_store_count :=
        (v_base ->> 'eligibleStoreCount')::bigint;

    IF v_expected_store_count IS NULL
       OR v_expected_store_count < 0
       OR p_as_of IS NULL
       OR NOT isfinite(p_as_of)
       OR p_as_of > v_current_at
    THEN
        RAISE EXCEPTION
            'ZION_CONTINUOUS_IMPROVEMENT_INVALID_BASE';
    END IF;

    IF p_start_date IS NOT NULL THEN
        v_period_lower :=
            p_start_date::timestamp
                AT TIME ZONE 'America/Sao_Paulo';
    END IF;

    v_period_upper := least(
        p_as_of,
        p_end_date_exclusive::timestamp
            AT TIME ZONE 'America/Sao_Paulo'
    );

    v_period_window :=
        v_period_lower IS NULL
        OR v_period_lower < v_period_upper;

    SELECT a.activated_at
    INTO v_operational_activation
    FROM public.zion_admin_diagnostic_operational_capture_activation a
    WHERE a.singleton IS TRUE
      AND isfinite(a.activated_at)
      AND a.activated_at <= v_current_at;

    WITH

    -- Exact central store observation windows.

    windows AS MATERIALIZED (
        SELECT
            (c.value ->> 'storeId')::uuid AS store_id,
            (c.value ->> 'organizationId')::uuid AS organization_id,
            (c.value ->> 'observedFrom')::timestamptz AS lower_at,
            (c.value ->> 'observedUntil')::timestamptz AS upper_at,
            (
                (c.value ->> 'observedFrom')::timestamptz <
                (c.value ->> 'observedUntil')::timestamptz
            ) AS has_window,
            'store:' || (c.value ->> 'storeId') AS bucket
        FROM jsonb_array_elements(v_base -> 'batches') b(value)
        CROSS JOIN LATERAL
            jsonb_array_elements(b.value -> 'cells') c(value)
    ),

    -- Organization and system incidents are global-only.
    -- They must never be replicated into store totals.

    scope_windows AS MATERIALIZED (
        SELECT
            w.bucket,
            'store'::text AS scope_kind,
            w.store_id,
            w.organization_id,
            w.lower_at,
            w.upper_at,
            w.has_window
        FROM windows w

        UNION ALL

        SELECT
            'organization_only',
            'organization',
            NULL::uuid,
            NULL::uuid,
            v_period_lower,
            v_period_upper,
            v_period_window
        WHERE p_store_id IS NULL

        UNION ALL

        SELECT
            'system_only',
            'system',
            NULL::uuid,
            NULL::uuid,
            v_period_lower,
            v_period_upper,
            v_period_window
        WHERE p_store_id IS NULL
    ),

    buckets AS MATERIALIZED (
        SELECT
            bucket,
            has_window,
            true AS has_current_scope
        FROM scope_windows

        UNION ALL

        SELECT
            'store_total',
            EXISTS (
                SELECT 1 FROM windows WHERE has_window
            ),
            EXISTS (
                SELECT 1 FROM windows
            )

        UNION ALL

        SELECT
            'all_included',
            v_period_window,
            true
        WHERE p_store_id IS NULL
    ),

    -- Use only structured fields needed for aggregation.
    -- Never project diagnostic payloads, text descriptions,
    -- source record IDs, incident keys or actor identities.

    assigned_incidents AS MATERIALIZED (
        SELECT
            i.id,
            i.store_id,
            i.organization_id,
            i.status,
            i.severity,
            i.cause_confidence,
            i.created_at,
            i.first_seen_at,
            i.last_seen_at,
            i.resolved_at,
            sw.bucket,
            sw.scope_kind,
            sw.lower_at,
            sw.upper_at,
            sw.has_window,

            CASE
                WHEN i.category IN (
                    'ai_run_error',
                    'client_browser_failure',
                    'operational_queue_failure',
                    'backend_failure',
                    'backend_api_failure'
                )
                THEN i.category
                ELSE 'other'
            END AS category,

            CASE
                WHEN i.component IN (
                    'sales_ai',
                    'assistant_ai',
                    'ai_origin_unknown',
                    'whatsapp_inbox',
                    'sales_ai_queue',
                    'sales_action_queue',
                    'client_browser',
                    'backend_api'
                )
                THEN i.component
                ELSE 'other'
            END AS component

        FROM scope_windows sw

        JOIN public.zion_admin_diagnostic_incidents i
          ON i.scope = sw.scope_kind

         AND (
            (
                sw.scope_kind = 'store'
                AND i.store_id = sw.store_id
                AND i.organization_id = sw.organization_id
            )
            OR
            (
                sw.scope_kind = 'organization'
                AND i.store_id IS NULL
                AND EXISTS (
                    SELECT 1
                    FROM public.organizations org
                    WHERE org.id = i.organization_id
                )
            )
            OR
            (
                sw.scope_kind = 'system'
                AND i.store_id IS NULL
                AND i.organization_id IS NULL
            )
         )
    ),

    -- Expand the same evidence into disjoint primary
    -- scopes and explicit aggregate buckets.

    incidents AS MATERIALIZED (
        SELECT
            a.*,
            x.target_bucket
        FROM assigned_incidents a
        CROSS JOIN LATERAL (
            VALUES
                (a.bucket, true),
                (
                    'store_total'::text,
                    a.scope_kind = 'store'
                ),
                (
                    'all_included'::text,
                    p_store_id IS NULL
                )
        ) x(target_bucket, include_row)
        WHERE x.include_row
    ),

    -- Historical occurrence counts follow the existing
    -- central authority: occurred_at, not captured_at.
    -- A capture clock inversion does not erase an event.

    occurrences AS MATERIALIZED (
        SELECT
            i.target_bucket AS bucket,
            i.id AS incident_id,
            i.store_id,
            i.category,
            i.component,

            CASE
                WHEN o.source_system IN (
                    'ai_runs',
                    'backend_api',
                    'client_browser',
                    'channel_whatsapp_inbox',
                    'ai_run_queue',
                    'ai_sales_action_queue'
                )
                THEN o.source_system
                ELSE 'other'
            END AS source,

            o.occurred_at,
            o.captured_at

        FROM incidents i
        JOIN public.zion_admin_diagnostic_occurrences o
          ON o.incident_id = i.id

        WHERE i.has_window
          AND isfinite(o.occurred_at)
          AND (
              i.lower_at IS NULL
              OR o.occurred_at >= i.lower_at
          )
          AND o.occurred_at < i.upper_at
    ),

    period_incidents AS MATERIALIZED (
        SELECT
            bucket,
            incident_id,
            store_id,
            category,
            component,
            count(*) AS occurrence_count
        FROM occurrences
        GROUP BY
            bucket,
            incident_id,
            store_id,
            category,
            component
    ),

    occurrence_totals AS (
        SELECT
            bucket,
            count(*) AS occurrence_records,

            count(*) FILTER (
                WHERE isfinite(captured_at)
                  AND captured_at < occurred_at
            ) AS capture_clock_inversions,

            count(*) FILTER (
                WHERE NOT isfinite(captured_at)
            ) AS invalid_capture_timestamps

        FROM occurrences
        GROUP BY bucket
    ),

    period_totals AS (
        SELECT
            bucket,
            count(*) AS distinct_incidents,

            count(*) FILTER (
                WHERE occurrence_count = 1
            ) AS single_occurrence_incidents,

            count(*) FILTER (
                WHERE occurrence_count >= 2
            ) AS repeated_occurrence_incidents,

            sum(occurrence_count - 1)
                AS additional_occurrences,

            max(occurrence_count)
                AS maximum_occurrences,

            count(DISTINCT store_id)
                AS directly_affected_stores

        FROM period_incidents
        GROUP BY bucket
    ),

    -- Category and component breadth use distinct stores.
    -- Source groups may share incidents, so their distinct
    -- incident counts must not be summed across sources.

    dimensions AS (
        SELECT
            bucket,
            'category'::text AS dimension,
            category AS code,
            incident_id,
            store_id
        FROM occurrences

        UNION ALL

        SELECT
            bucket,
            'component',
            component,
            incident_id,
            store_id
        FROM occurrences

        UNION ALL

        SELECT
            bucket,
            'source',
            source,
            incident_id,
            store_id
        FROM occurrences
    ),

    dimension_counts AS (
        SELECT
            bucket,
            dimension,
            code,
            count(*) AS occurrence_records,
            count(DISTINCT incident_id) AS distinct_incidents,
            count(DISTINCT store_id) AS directly_affected_stores
        FROM dimensions
        GROUP BY bucket, dimension, code
    ),

    dimension_payloads AS (
        SELECT
            bucket,
            dimension,
            jsonb_agg(
                jsonb_build_object(
                    'code', code,
                    'occurrenceRecords', occurrence_records,
                    'distinctIncidents', distinct_incidents,
                    'directlyAffectedStores', directly_affected_stores
                )
                ORDER BY code
            ) AS payload
        FROM dimension_counts
        GROUP BY bucket, dimension
    ),

    -- Current incident projection is deliberately
    -- independent of the selected historical period.

    current_incidents AS MATERIALIZED (
        SELECT
            i.*,

            (
                isfinite(i.created_at)
                AND isfinite(i.first_seen_at)
                AND isfinite(i.last_seen_at)
                AND i.created_at <= v_current_at
                AND i.first_seen_at <= i.last_seen_at
                AND i.last_seen_at <= v_current_at
            ) IS TRUE AS valid_dates

        FROM incidents i
    ),

    current_totals AS (
        SELECT
            target_bucket AS bucket,

            count(*) AS current_records,

            count(*) FILTER (
                WHERE NOT valid_dates
            ) AS excluded_invalid_date_records,

            count(*) FILTER (
                WHERE valid_dates
            ) AS included_records,

            count(*) FILTER (
                WHERE valid_dates AND status = 'open'
            ) AS open_records,

            count(*) FILTER (
                WHERE valid_dates AND status = 'investigating'
            ) AS investigating_records,

            count(*) FILTER (
                WHERE valid_dates AND status = 'resolved'
            ) AS resolved_records,

            count(*) FILTER (
                WHERE valid_dates
                  AND status IN ('open', 'investigating')
            ) AS non_resolved_records,

            count(*) FILTER (
                WHERE valid_dates
                  AND status IN ('open', 'investigating')
                  AND severity = 'critical'
            ) AS non_resolved_critical_records,

            count(*) FILTER (
                WHERE valid_dates
                  AND status IN ('open', 'investigating')
                  AND first_seen_at <=
                      v_current_at - interval '30 days'
            ) AS non_resolved_at_least_30_days,

            count(*) FILTER (
                WHERE valid_dates AND severity = 'info'
            ) AS info_records,

            count(*) FILTER (
                WHERE valid_dates AND severity = 'warning'
            ) AS warning_records,

            count(*) FILTER (
                WHERE valid_dates AND severity = 'error'
            ) AS error_records,

            count(*) FILTER (
                WHERE valid_dates AND severity = 'critical'
            ) AS critical_records,

            count(*) FILTER (
                WHERE valid_dates
                  AND cause_confidence = 'confirmed'
            ) AS confirmed_cause_records,

            count(*) FILTER (
                WHERE valid_dates
                  AND cause_confidence = 'hypothesis'
            ) AS hypothesis_cause_records,

            count(*) FILTER (
                WHERE valid_dates
                  AND cause_confidence = 'unknown'
            ) AS unknown_cause_records,

            count(*) FILTER (
                WHERE valid_dates
                  AND status = 'resolved'
                  AND resolved_at IS NOT NULL
                  AND isfinite(resolved_at)
                  AND resolved_at >= first_seen_at
                  AND resolved_at <= v_current_at
            ) AS resolved_valid_timestamp_records,

            count(*) FILTER (
                WHERE valid_dates
                  AND status = 'resolved'
                  AND (
                      resolved_at IS NULL
                      OR NOT isfinite(resolved_at)
                      OR resolved_at < first_seen_at
                      OR resolved_at > v_current_at
                  )
            ) AS resolved_invalid_timestamp_records,

            count(*) FILTER (
                WHERE valid_dates
                  AND status <> 'resolved'
                  AND resolved_at IS NOT NULL
            ) AS non_resolved_with_resolution_timestamp,

            count(DISTINCT store_id) FILTER (
                WHERE valid_dates
                  AND status IN ('open', 'investigating')
            ) AS stores_with_non_resolved_records,

            sum(
                floor(
                    extract(
                        epoch FROM
                        v_current_at - first_seen_at
                    )
                )::bigint
            ) FILTER (
                WHERE valid_dates
                  AND status IN ('open', 'investigating')
            ) AS non_resolved_age_sum_seconds,

            max(
                floor(
                    extract(
                        epoch FROM
                        v_current_at - first_seen_at
                    )
                )::bigint
            ) FILTER (
                WHERE valid_dates
                  AND status IN ('open', 'investigating')
            ) AS non_resolved_max_age_seconds

        FROM current_incidents
        GROUP BY target_bucket
    ),

    -- Historical transitions are counted by history
    -- recording time, never inferred from current status.

    history_rows AS MATERIALIZED (
        SELECT
            i.target_bucket AS bucket,
            i.id AS incident_id,
            h.event_kind,
            h.previous_status,
            h.new_status

        FROM incidents i
        JOIN public.zion_admin_diagnostic_history h
          ON h.incident_id = i.id

        WHERE i.has_window
          AND isfinite(h.created_at)
          AND (
              i.lower_at IS NULL
              OR h.created_at >= i.lower_at
          )
          AND h.created_at < i.upper_at
    ),

    history_classified AS (
        SELECT
            h.*,

            CASE
                WHEN event_kind = 'created'
                     AND previous_status IS NULL
                     AND new_status = 'open'
                THEN 'creation'

                WHEN event_kind = 'operational_recovery_confirmed'
                THEN 'recovery_evidence'

                WHEN previous_status IN ('open', 'investigating')
                     AND new_status = 'resolved'
                THEN 'resolution_transition'

                WHEN previous_status = 'resolved'
                     AND new_status IN ('open', 'investigating')
                THEN 'reopening_transition'

                WHEN previous_status IN ('open', 'investigating')
                     AND new_status IN ('open', 'investigating')
                     AND previous_status <> new_status
                THEN 'investigation_transition'

                WHEN event_kind = 'operational_incident_resolved'
                     AND previous_status = 'resolved'
                     AND new_status = 'resolved'
                THEN 'resolution_refresh'

                ELSE 'other'
            END AS history_class

        FROM history_rows h
    ),

    history_totals AS (
        SELECT
            bucket,
            count(*) AS history_records,
            count(DISTINCT incident_id) AS incidents_with_history,

            count(*) FILTER (
                WHERE history_class = 'creation'
            ) AS creation_records,

            count(*) FILTER (
                WHERE history_class = 'resolution_transition'
            ) AS resolution_transitions,

            count(*) FILTER (
                WHERE history_class = 'reopening_transition'
            ) AS reopening_transitions,

            count(*) FILTER (
                WHERE history_class = 'investigation_transition'
            ) AS investigation_transitions,

            count(*) FILTER (
                WHERE history_class = 'recovery_evidence'
            ) AS recovery_evidence_history_records,

            count(*) FILTER (
                WHERE history_class = 'resolution_refresh'
            ) AS resolution_refresh_records,

            count(*) FILTER (
                WHERE history_class = 'other'
            ) AS other_history_records,

            count(DISTINCT incident_id) FILTER (
                WHERE history_class = 'resolution_transition'
            ) AS distinct_resolved_incidents,

            count(DISTINCT incident_id) FILTER (
                WHERE history_class = 'reopening_transition'
            ) AS distinct_reopened_incidents

        FROM history_classified
        GROUP BY bucket
    ),

    -- Operational failures are a separate event authority.
    -- They must not be added to diagnostic occurrences.

    failure_cohort AS MATERIALIZED (
        SELECT
            w.bucket,
            w.upper_at,
            f.id,
            f.source_system,
            f.source_record_id,
            f.organization_id,
            f.store_id,
            f.failure_code,
            f.captured_at

        FROM windows w
        JOIN public.zion_admin_diagnostic_operational_failure_events f
          ON f.store_id = w.store_id
         AND f.organization_id = w.organization_id

        WHERE w.has_window
          AND v_operational_activation IS NOT NULL
          AND isfinite(f.captured_at)
          AND f.captured_at >= v_operational_activation
          AND f.captured_at >= w.lower_at
          AND f.captured_at < w.upper_at
    ),

    -- Match the existing recovery semantics:
    -- same operation, same source, same scope, same code.
    -- Recovery evidence is bounded by the historical
    -- cutoff, including its actual recording timestamp.

    recovery_candidates AS MATERIALIZED (
        SELECT
            f.id AS failure_event_id,
            f.source_system,
            f.source_record_id,
            f.organization_id,
            f.store_id,
            f.failure_code,
            f.captured_at,
            r.processed_at,
            r.recorded_at

        FROM public.zion_admin_diagnostic_operational_failure_events f

        JOIN public.zion_admin_diagnostic_operational_recovery_events r
          ON r.failure_event_id = f.id

        JOIN windows w
          ON w.store_id = f.store_id
         AND w.organization_id = f.organization_id

        WHERE v_operational_activation IS NOT NULL
          AND isfinite(f.captured_at)
          AND f.captured_at >= v_operational_activation
          AND isfinite(r.processed_at)
          AND isfinite(r.recorded_at)
          AND r.processed_at > f.captured_at
          AND r.processed_at <= r.recorded_at
          AND r.recorded_at < w.upper_at
          AND (
              (
                  f.source_system = 'channel_whatsapp_inbox'
                  AND f.failure_code = 'whatsapp_status_failed_final'
                  AND r.evidence_kind IN (
                      'whatsapp_status_applied',
                      'whatsapp_quote_status_reconciled'
                  )
              )
              OR
              (
                  f.source_system = 'channel_whatsapp_inbox'
                  AND f.failure_code = 'whatsapp_sales_ai_failed_final'
                  AND r.evidence_kind =
                      'whatsapp_sales_ai_reply_persisted'
              )
              OR
              (
                  f.source_system = 'ai_run_queue'
                  AND f.failure_code = 'ai_run_queue_failed_final'
                  AND r.evidence_kind IN (
                      'ai_queue_reply_persisted',
                      'ai_queue_recovery_completed'
                  )
              )
              OR
              (
                  f.source_system = 'ai_sales_action_queue'
                  AND f.failure_code = 'sales_action_processing_failed'
                  AND r.evidence_kind =
                      'sales_action_message_persisted'
              )
          )
    ),

    recovery_classified AS MATERIALIZED (
        SELECT
            f.bucket,
            f.id,
            f.source_system,
            f.failure_code,

            EXISTS (
                SELECT 1
                FROM recovery_candidates r
                WHERE r.failure_event_id = f.id
                  AND r.recorded_at < f.upper_at
            ) AS direct_evidence,

            EXISTS (
                SELECT 1
                FROM recovery_candidates r
                WHERE r.source_system = f.source_system
                  AND r.source_record_id = f.source_record_id
                  AND r.organization_id = f.organization_id
                  AND r.store_id = f.store_id
                  AND r.failure_code = f.failure_code
                  AND r.captured_at >= f.captured_at
                  AND r.recorded_at < f.upper_at
            ) AS covered_by_evidence

        FROM failure_cohort f
    ),

    recovery_expanded AS (
        SELECT
            bucket,
            id,
            source_system,
            failure_code,
            direct_evidence,
            covered_by_evidence
        FROM recovery_classified

        UNION ALL

        SELECT
            'store_total',
            id,
            source_system,
            failure_code,
            direct_evidence,
            covered_by_evidence
        FROM recovery_classified
    ),

    recovery_totals AS (
        SELECT
            bucket,
            count(*) AS failure_records,

            count(*) FILTER (
                WHERE direct_evidence
            ) AS direct_recovery_records,

            count(*) FILTER (
                WHERE covered_by_evidence
                  AND NOT direct_evidence
            ) AS indirectly_covered_records,

            count(*) FILTER (
                WHERE covered_by_evidence
            ) AS covered_records,

            count(*) FILTER (
                WHERE NOT covered_by_evidence
            ) AS without_recovery_evidence

        FROM recovery_expanded
        GROUP BY bucket
    ),

    recovery_groups AS (
        SELECT
            bucket,
            source_system,
            failure_code,
            count(*) AS failure_records,

            count(*) FILTER (
                WHERE direct_evidence
            ) AS direct_recovery_records,

            count(*) FILTER (
                WHERE covered_by_evidence
                  AND NOT direct_evidence
            ) AS indirectly_covered_records,

            count(*) FILTER (
                WHERE covered_by_evidence
            ) AS covered_records,

            count(*) FILTER (
                WHERE NOT covered_by_evidence
            ) AS without_recovery_evidence

        FROM recovery_expanded
        GROUP BY bucket, source_system, failure_code
    ),

    recovery_group_payloads AS (
        SELECT
            bucket,

            jsonb_agg(
                jsonb_build_object(
                    'source', source_system,
                    'failureCode', failure_code,
                    'failureRecords', failure_records,
                    'directRecoveryRecords', direct_recovery_records,
                    'indirectlyCoveredRecords', indirectly_covered_records,
                    'coveredRecords', covered_records,
                    'withoutRecoveryEvidence', without_recovery_evidence
                )
                ORDER BY source_system, failure_code
            ) AS payload

        FROM recovery_groups
        GROUP BY bucket
    ),

    recovery_windows AS (
        SELECT
            w.bucket,
            (
                w.has_window
                AND v_operational_activation IS NOT NULL
                AND w.upper_at > v_operational_activation
            ) AS has_recovery_window
        FROM windows w

        UNION ALL

        SELECT
            'store_total',
            EXISTS (
                SELECT 1
                FROM windows w
                WHERE w.has_window
                  AND v_operational_activation IS NOT NULL
                  AND w.upper_at > v_operational_activation
            )
    ),

    recovery_payloads AS (
        SELECT
            rw.bucket,

            jsonb_build_object(
                'activatedAt', v_operational_activation,
                'hasObservationWindow', rw.has_recovery_window,
                'failureRecords', coalesce(r.failure_records, 0),
                'directRecoveryRecords', coalesce(r.direct_recovery_records, 0),
                'indirectlyCoveredRecords', coalesce(r.indirectly_covered_records, 0),
                'coveredRecords', coalesce(r.covered_records, 0),
                'withoutRecoveryEvidence', coalesce(r.without_recovery_evidence, 0),
                'byFailureCode', coalesce(g.payload, '[]'::jsonb)
            ) AS payload

        FROM recovery_windows rw
        LEFT JOIN recovery_totals r ON r.bucket = rw.bucket
        LEFT JOIN recovery_group_payloads g ON g.bucket = rw.bucket
    ),

    -- Capture pipeline state is global infrastructure
    -- context, not evidence that every failure was captured.

    capture_activation AS (
        SELECT
            'ai_run'::text AS pipeline,

            (
                SELECT a.activated_at
                FROM public.zion_admin_diagnostic_ai_run_capture_activation a
                WHERE a.singleton IS TRUE
                  AND a.activated_at IS NOT NULL
                  AND isfinite(a.activated_at)
                  AND a.activated_at <= v_current_at
            ) AS activated_at

        WHERE p_store_id IS NULL

        UNION ALL

        SELECT
            'operational',
            v_operational_activation
        WHERE p_store_id IS NULL
    ),

    capture_attempts AS MATERIALIZED (
        SELECT
            'ai_run'::text AS pipeline,
            state,
            attempt_count,
            next_attempt_at,
            created_at,
            updated_at

        FROM public.zion_admin_diagnostic_ai_run_capture_attempts
        WHERE p_store_id IS NULL

        UNION ALL

        SELECT
            'operational',
            state,
            attempt_count,
            next_attempt_at,
            created_at,
            updated_at

        FROM public.zion_admin_diagnostic_operational_capture_attempts
        WHERE p_store_id IS NULL
    ),

    capture_attempt_totals AS (
        SELECT
            a.pipeline,
            count(*) AS attempt_records,

            count(*) FILTER (
                WHERE state = 'pending'
            ) AS pending_records,

            count(*) FILTER (
                WHERE state = 'retryable_failed'
            ) AS retryable_failed_records,

            count(*) FILTER (
                WHERE state = 'registered'
            ) AS registered_records,

            count(*) FILTER (
                WHERE state = 'needs_review'
            ) AS needs_review_records,

            count(*) FILTER (
                WHERE state = 'no_longer_eligible'
            ) AS no_longer_eligible_records,

            count(*) FILTER (
                WHERE state IN ('pending', 'retryable_failed')
                  AND next_attempt_at IS NOT NULL
                  AND isfinite(next_attempt_at)
                  AND next_attempt_at <= v_current_at
            ) AS due_records,

            coalesce(sum(attempt_count), 0)
                AS recorded_attempt_counter_total

        FROM capture_attempts a

        WHERE isfinite(created_at)
          AND isfinite(updated_at)
          AND created_at <= updated_at
          AND updated_at <= v_current_at

        GROUP BY a.pipeline
    ),

    capture_exclusions AS (
        SELECT
            pipeline,

            count(*) FILTER (
                WHERE NOT isfinite(created_at)
                   OR NOT isfinite(updated_at)
                   OR created_at > updated_at
                   OR updated_at > v_current_at
            ) AS excluded_timestamp_records

        FROM capture_attempts
        GROUP BY pipeline
    ),

    capture_history AS (
        SELECT
            'ai_run'::text AS pipeline,
            new_state,
            created_at

        FROM public.zion_admin_diagnostic_ai_run_capture_history
        WHERE p_store_id IS NULL

        UNION ALL

        SELECT
            'operational',
            new_state,
            created_at

        FROM public.zion_admin_diagnostic_operational_capture_history
        WHERE p_store_id IS NULL
    ),

    capture_history_totals AS (
        SELECT
            h.pipeline,

            count(*) AS history_records,

            count(*) FILTER (
                WHERE new_state = 'registered'
            ) AS registered_state_records,

            count(*) FILTER (
                WHERE new_state = 'retryable_failed'
            ) AS retryable_failed_state_records,

            count(*) FILTER (
                WHERE new_state = 'needs_review'
            ) AS needs_review_state_records

        FROM capture_history h

        WHERE v_period_window
          AND isfinite(h.created_at)
          AND (
              v_period_lower IS NULL
              OR h.created_at >= v_period_lower
          )
          AND h.created_at < v_period_upper

        GROUP BY h.pipeline
    ),

    capture_payload AS (
        SELECT
            coalesce(
                jsonb_object_agg(
                    a.pipeline,

                    jsonb_build_object(
                        'activatedAt', a.activated_at,
                        'hasRequestedPeriodWindow', v_period_window,

                        'current', jsonb_build_object(
                            'attemptRecords', coalesce(c.attempt_records, 0),
                            'pendingRecords', coalesce(c.pending_records, 0),
                            'retryableFailedRecords', coalesce(c.retryable_failed_records, 0),
                            'registeredRecords', coalesce(c.registered_records, 0),
                            'needsReviewRecords', coalesce(c.needs_review_records, 0),
                            'noLongerEligibleRecords', coalesce(c.no_longer_eligible_records, 0),
                            'dueRecords', coalesce(c.due_records, 0),
                            'recordedAttemptCounterTotal', coalesce(c.recorded_attempt_counter_total, 0),
                            'excludedTimestampRecords', coalesce(e.excluded_timestamp_records, 0)
                        ),

                        'historical', jsonb_build_object(
                            'historyRecords', coalesce(h.history_records, 0),
                            'registeredStateRecords', coalesce(h.registered_state_records, 0),
                            'retryableFailedStateRecords', coalesce(h.retryable_failed_state_records, 0),
                            'needsReviewStateRecords', coalesce(h.needs_review_state_records, 0)
                        )
                    )
                ),
                '{}'::jsonb
            ) AS payload

        FROM capture_activation a

        LEFT JOIN capture_attempt_totals c
          ON c.pipeline = a.pipeline

        LEFT JOIN capture_exclusions e
          ON e.pipeline = a.pipeline

        LEFT JOIN capture_history_totals h
          ON h.pipeline = a.pipeline
    ),

    -- Fixed public schema. No raw diagnostic data.

    bucket_payloads AS MATERIALIZED (
        SELECT
            b.bucket,

            jsonb_build_object(
                'hasObservationWindow', b.has_window,
                'hasCurrentScope', b.has_current_scope,

                'historical', jsonb_build_object(
                    'occurrenceRecords', coalesce(o.occurrence_records, 0),
                    'distinctIncidents', coalesce(p.distinct_incidents, 0),
                    'singleOccurrenceIncidents', coalesce(p.single_occurrence_incidents, 0),
                    'repeatedOccurrenceIncidents', coalesce(p.repeated_occurrence_incidents, 0),
                    'additionalOccurrences', coalesce(p.additional_occurrences, 0),
                    'maximumOccurrencesPerIncident', coalesce(p.maximum_occurrences, 0),
                    'directlyAffectedStores', coalesce(p.directly_affected_stores, 0),
                    'captureClockInversions', coalesce(o.capture_clock_inversions, 0),
                    'invalidCaptureTimestamps', coalesce(o.invalid_capture_timestamps, 0),
                    'byCategory', coalesce(dc.payload, '[]'::jsonb),
                    'byComponent', coalesce(dm.payload, '[]'::jsonb),
                    'bySource', coalesce(ds.payload, '[]'::jsonb)
                ),

                'current', jsonb_build_object(
                    'currentRecords', coalesce(c.current_records, 0),
                    'excludedInvalidDateRecords', coalesce(c.excluded_invalid_date_records, 0),
                    'includedRecords', coalesce(c.included_records, 0),
                    'openRecords', coalesce(c.open_records, 0),
                    'investigatingRecords', coalesce(c.investigating_records, 0),
                    'resolvedRecords', coalesce(c.resolved_records, 0),
                    'nonResolvedRecords', coalesce(c.non_resolved_records, 0),
                    'nonResolvedCriticalRecords', coalesce(c.non_resolved_critical_records, 0),
                    'nonResolvedAtLeast30Days', coalesce(c.non_resolved_at_least_30_days, 0),
                    'infoRecords', coalesce(c.info_records, 0),
                    'warningRecords', coalesce(c.warning_records, 0),
                    'errorRecords', coalesce(c.error_records, 0),
                    'criticalRecords', coalesce(c.critical_records, 0),
                    'confirmedCauseRecords', coalesce(c.confirmed_cause_records, 0),
                    'hypothesisCauseRecords', coalesce(c.hypothesis_cause_records, 0),
                    'unknownCauseRecords', coalesce(c.unknown_cause_records, 0),
                    'resolvedValidTimestampRecords', coalesce(c.resolved_valid_timestamp_records, 0),
                    'resolvedInvalidTimestampRecords', coalesce(c.resolved_invalid_timestamp_records, 0),
                    'nonResolvedWithResolutionTimestamp', coalesce(c.non_resolved_with_resolution_timestamp, 0),
                    'storesWithNonResolvedRecords', coalesce(c.stores_with_non_resolved_records, 0),
                    'nonResolvedAgeSumSeconds', coalesce(c.non_resolved_age_sum_seconds, 0),
                    'nonResolvedMaxAgeSeconds', c.non_resolved_max_age_seconds
                ),

                'history', jsonb_build_object(
                    'historyRecords', coalesce(h.history_records, 0),
                    'incidentsWithHistory', coalesce(h.incidents_with_history, 0),
                    'creationRecords', coalesce(h.creation_records, 0),
                    'resolutionTransitions', coalesce(h.resolution_transitions, 0),
                    'reopeningTransitions', coalesce(h.reopening_transitions, 0),
                    'investigationTransitions', coalesce(h.investigation_transitions, 0),
                    'recoveryEvidenceHistoryRecords', coalesce(h.recovery_evidence_history_records, 0),
                    'resolutionRefreshRecords', coalesce(h.resolution_refresh_records, 0),
                    'otherHistoryRecords', coalesce(h.other_history_records, 0),
                    'distinctResolvedIncidents', coalesce(h.distinct_resolved_incidents, 0),
                    'distinctReopenedIncidents', coalesce(h.distinct_reopened_incidents, 0)
                )
            ) AS payload

        FROM buckets b

        LEFT JOIN occurrence_totals o ON o.bucket = b.bucket
        LEFT JOIN period_totals p ON p.bucket = b.bucket
        LEFT JOIN current_totals c ON c.bucket = b.bucket
        LEFT JOIN history_totals h ON h.bucket = b.bucket

        LEFT JOIN dimension_payloads dc
          ON dc.bucket = b.bucket
         AND dc.dimension = 'category'

        LEFT JOIN dimension_payloads dm
          ON dm.bucket = b.bucket
         AND dm.dimension = 'component'

        LEFT JOIN dimension_payloads ds
          ON ds.bucket = b.bucket
         AND ds.dimension = 'source'
    ),

    store_payload AS (
        SELECT
            coalesce(
                jsonb_agg(
                    jsonb_build_object(
                        'storeId', w.store_id,
                        'organizationId', w.organization_id,
                        'observedFrom', w.lower_at,
                        'observedUntil', w.upper_at
                    )
                    || b.payload
                    || jsonb_build_object(
                        'operationalRecovery', r.payload
                    )
                    ORDER BY w.store_id
                ),
                '[]'::jsonb
            ) AS payload

        FROM windows w

        JOIN bucket_payloads b
          ON b.bucket = w.bucket

        JOIN recovery_payloads r
          ON r.bucket = w.bucket
    ),

    global_only_payload AS (
        SELECT
            CASE
                WHEN p_store_id IS NULL
                THEN jsonb_build_object(
                    'hasRequestedPeriodWindow', v_period_window,

                    'organizationOnly', (
                        SELECT b.payload
                        FROM bucket_payloads b
                        WHERE b.bucket = 'organization_only'
                    ),

                    'systemOnly', (
                        SELECT b.payload
                        FROM bucket_payloads b
                        WHERE b.bucket = 'system_only'
                    ),

                    'allIncludedDiagnostics', (
                        SELECT b.payload
                        FROM bucket_payloads b
                        WHERE b.bucket = 'all_included'
                    )
                )

                ELSE NULL
            END AS payload
    ),

    deferred_metrics AS (
        SELECT
            jsonb_object_agg(
                d.metric_id,

                jsonb_build_object(
                    'value', NULL,
                    'availability', 'unavailable',
                    'reason', d.reason
                )
            ) AS payload

        FROM (
            VALUES
                (
                    'storeSatisfaction',
                    'NO_CANONICAL_SATISFACTION_EVIDENCE'
                ),
                (
                    'featureRequests',
                    'NO_VERIFIED_FEATURE_REQUEST_AUTHORITY'
                ),
                (
                    'perceivedProductQuality',
                    'NO_CANONICAL_USER_FEEDBACK'
                ),
                (
                    'financialImpactOfFailures',
                    'NO_CANONICAL_FINANCIAL_IMPACT_EVIDENCE'
                ),
                (
                    'definitiveImprovementEffectiveness',
                    'NO_VERIFIED_IMPROVEMENT_OUTCOME_AUTHORITY'
                ),
                (
                    'completeDiagnosticCoveragePercent',
                    'NO_VERIFIED_COMPLETE_CAPTURE_COVERAGE'
                ),
                (
                    'crossStoreIdenticalRootCauseCount',
                    'NO_CANONICAL_CROSS_STORE_ROOT_CAUSE_IDENTITY'
                ),
                (
                    'perStoreCapturePipelineHealth',
                    'NO_VERIFIED_COMPLETE_SCOPED_CAPTURE_AUTHORITY'
                ),
                (
                    'currentOperationalImpact',
                    'NO_CANONICAL_CURRENT_IMPACT_PROOF'
                )
        ) d(metric_id, reason)
    )

    SELECT
        jsonb_build_object(
            'schemaVersion', 1,
            'nucleusId', 'continuous_improvement',
            'base', v_base,
            'currentObservedAt', v_current_at,

            'global',
                (
                    SELECT b.payload
                    FROM bucket_payloads b
                    WHERE b.bucket = 'store_total'
                )
                || jsonb_build_object(
                    'operationalRecovery', (
                        SELECT r.payload
                        FROM recovery_payloads r
                        WHERE r.bucket = 'store_total'
                    )
                ),

            'perStore', s.payload,
            'globalOnlyDiagnostics', g.payload,

            'capturePipeline',
                CASE
                    WHEN p_store_id IS NULL THEN cp.payload
                    ELSE NULL
                END,

            'deferredMetrics', d.payload
        )

    INTO v_result

    FROM store_payload s
    CROSS JOIN global_only_payload g
    CROSS JOIN capture_payload cp
    CROSS JOIN deferred_metrics d;

    IF v_result IS NULL
       OR jsonb_typeof(v_result -> 'perStore')
            IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_result -> 'perStore')
            <> v_expected_store_count
       OR jsonb_typeof(v_result -> 'global')
            IS DISTINCT FROM 'object'
    THEN
        RAISE EXCEPTION
            'ZION_CONTINUOUS_IMPROVEMENT_INVALID_POPULATION';
    END IF;

    RETURN v_result;
END;
$function$;

ALTER FUNCTION
    public.read_zion_admin_continuous_improvement_snapshot_by_system(
        uuid, date, date, timestamptz
    )
OWNER TO postgres;

REVOKE ALL ON FUNCTION
    public.read_zion_admin_continuous_improvement_snapshot_by_system(
        uuid, date, date, timestamptz
    )
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.read_zion_admin_continuous_improvement_snapshot_by_system(
        uuid, date, date, timestamptz
    )
TO service_role;
