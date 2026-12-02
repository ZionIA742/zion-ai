BEGIN;
-- Upgrade the one existing history writer. No data backfill or new tables.
LOCK TABLE public.zion_admin_insight_history_heads, public.zion_admin_insight_history_events IN ACCESS EXCLUSIVE MODE;
DO $empty$
BEGIN
  IF EXISTS (SELECT 1 FROM public.zion_admin_insight_history_heads)
     OR EXISTS (SELECT 1 FROM public.zion_admin_insight_history_events) THEN
    RAISE EXCEPTION 'ZION_INSIGHT_LIFECYCLE_REQUIRES_EMPTY_V1';
  END IF;
END;
$empty$;
ALTER TABLE public.zion_admin_insight_history_heads ADD CONSTRAINT zion_insight_head_lifecycle_contract
  CHECK ((jsonb_typeof(head->'lifecycle')='object' AND head#>'{lifecycle,schemaVersion}'='1'::jsonb
          AND head#>>'{lifecycle,identity}'=identity
          AND head#>>'{lifecycle,latestObservedAt}'=head->>'latestObservedAt') IS TRUE);
ALTER TABLE public.zion_admin_insight_history_events DROP CONSTRAINT zion_insight_event_contract;
ALTER TABLE public.zion_admin_insight_history_events ADD CONSTRAINT zion_insight_event_contract
  CHECK ((jsonb_typeof(event)='object' AND event->'schemaVersion'='1'::jsonb AND event->>'identity'=identity
    AND event->>'evolution' IN ('new','persistent','aggravated','improved','evidence_insufficient','condition_not_met','normalized','recurring')) IS TRUE);

CREATE OR REPLACE FUNCTION public.apply_zion_admin_insight_history_by_system(
    p_plan jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_change jsonb;
    v_next jsonb;
    v_event jsonb;
    v_observation jsonb;
    v_decision jsonb;
    v_scope jsonb;
    v_run_scope jsonb;

    v_identity text;
    v_scope_key text;
    v_store_id uuid;

    v_clock_text text;
    v_clock timestamptz;
    v_day date;

    v_expected jsonb;
    v_previous_severity jsonb;
    v_state text;
    v_severity text;
    v_evolution text;
    v_lifecycle jsonb;
    v_problem boolean;
    v_clear boolean;
    v_rules jsonb;
    v_member jsonb;
    v_rule jsonb;
    v_winner jsonb;
    v_suppressed_rules jsonb;
    v_seen text[];
    v_count bigint;

    v_old public.zion_admin_insight_history_heads%ROWTYPE;
    v_old_event jsonb;

    v_exists boolean;
    v_event_exists boolean;
    v_suppress boolean;

    v_created integer := 0;
    v_updated integer := 0;
    v_appended integer := 0;
    v_replayed integer := 0;
    v_suppressed integer := 0;

BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'ZION_INSIGHT_SERVICE_ROLE_REQUIRED'
            USING ERRCODE = '42501';
    END IF;

    IF jsonb_typeof(p_plan) IS DISTINCT FROM 'object'
       OR p_plan->'schemaVersion' IS DISTINCT FROM '1'::jsonb
       OR p_plan->'catalogVersion' IS DISTINCT FROM '1'::jsonb
       OR jsonb_typeof(p_plan->'changes') IS DISTINCT FROM 'array'
       OR jsonb_typeof(p_plan->'scope') IS DISTINCT FROM 'object'
       OR jsonb_typeof(p_plan->'observedAt') IS DISTINCT FROM 'string'
       OR jsonb_typeof(p_plan->'observedDay') IS DISTINCT FROM 'string'
    THEN
        RAISE EXCEPTION 'ZION_INSIGHT_INVALID_PLAN';
    END IF;

    -- Reject oversized plans explicitly; never silently truncate.
    IF octet_length(p_plan::text) > 16777216 THEN
        RAISE EXCEPTION 'ZION_INSIGHT_PLAN_TOO_LARGE';
    END IF;

    v_run_scope := p_plan->'scope';

    IF v_run_scope IS DISTINCT FROM
        '{"kind":"global"}'::jsonb
    THEN
        IF v_run_scope->>'kind' IS DISTINCT FROM 'store'
           OR jsonb_typeof(v_run_scope->'storeId')
                IS DISTINCT FROM 'string'
           OR NOT COALESCE(
                (v_run_scope->>'storeId') ~
                '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
                false
           )
           OR v_run_scope IS DISTINCT FROM jsonb_build_object(
                'kind','store',
                'storeId',v_run_scope->>'storeId'
           )
        THEN
            RAISE EXCEPTION 'ZION_INSIGHT_INVALID_RUN_SCOPE';
        END IF;
    END IF;

    v_clock_text := p_plan->>'observedAt';

    IF NOT COALESCE(
        v_clock_text ~
        '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$',
        false
    ) THEN
        RAISE EXCEPTION 'ZION_INSIGHT_INVALID_CLOCK';
    END IF;

    v_clock := v_clock_text::timestamptz;

    IF to_char(
        v_clock AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
    ) IS DISTINCT FROM v_clock_text
       OR v_clock > clock_timestamp()
    THEN
        RAISE EXCEPTION 'ZION_INSIGHT_INVALID_CLOCK';
    END IF;

    v_day :=
        (v_clock AT TIME ZONE 'America/Sao_Paulo')::date;

    IF p_plan->>'observedDay' IS DISTINCT FROM
        to_char(v_day,'YYYY-MM-DD')
    THEN
        RAISE EXCEPTION 'ZION_INSIGHT_DAY_MISMATCH';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_plan->'changes') AS c(value)
        GROUP BY c.value->>'identity'
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'ZION_INSIGHT_DUPLICATE_PLAN_IDENTITY';
    END IF;

    -- All global and individual writes share this lock.
    -- The lock is released automatically on commit or rollback.
    PERFORM pg_advisory_xact_lock(
        hashtextextended('zion_admin_insight_history_v1',0)
    );

    FOR v_change IN
        SELECT c.value
        FROM jsonb_array_elements(p_plan->'changes') AS c(value)
        ORDER BY (c.value->>'identity') COLLATE "C"
    LOOP
        IF jsonb_typeof(v_change) IS DISTINCT FROM 'object'
           OR NOT (
                v_change ?& ARRAY[
                    'identity',
                    'expectedLatestObservedAt',
                    'next',
                    'event'
                ]
           )
           OR jsonb_typeof(v_change->'identity')
                IS DISTINCT FROM 'string'
           OR jsonb_typeof(v_change->'next')
                IS DISTINCT FROM 'object'
           OR jsonb_typeof(v_change->'event')
                NOT IN ('object','null')
           OR jsonb_typeof(v_change->'expectedLatestObservedAt')
                NOT IN ('string','null')
        THEN
            RAISE EXCEPTION 'ZION_INSIGHT_INVALID_CHANGE';
        END IF;

        v_identity := v_change->>'identity';
        v_expected := v_change->'expectedLatestObservedAt';
        v_next := v_change->'next';
        v_event := v_change->'event';

        IF NOT (v_next ?& ARRAY['schemaVersion','identity','scope','firstIdentifiedAt','latestObservedAt','latestObservedDay','lastTriggeredAt','lastTriggeredSeverity','latestObservation','lifecycle'])
           OR (SELECT count(*) FROM jsonb_object_keys(v_next))<>10 THEN
            RAISE EXCEPTION 'ZION_INSIGHT_INVALID_HEAD_FIELDS';
        END IF;
        v_observation := v_next->'latestObservation';

        v_decision :=
            v_observation #> '{presentation,classification}';

        v_scope := v_next->'scope';

        IF jsonb_typeof(v_observation) IS DISTINCT FROM 'object'
           OR jsonb_typeof(v_decision) IS DISTINCT FROM 'object'
           OR jsonb_typeof(v_observation->'evaluations')
                IS DISTINCT FROM 'array'
           OR jsonb_typeof(v_observation->'suppressedTriggeredRuleIds')
                IS DISTINCT FROM 'array'
           OR v_next->'schemaVersion' IS DISTINCT FROM '1'::jsonb
           OR v_next->>'identity' IS DISTINCT FROM v_identity
           OR v_decision->>'identity' IS DISTINCT FROM v_identity
           OR v_decision->'scope' IS DISTINCT FROM v_scope
           OR v_next->>'latestObservedAt'
                IS DISTINCT FROM v_clock_text
           OR v_next->>'latestObservedDay'
                IS DISTINCT FROM to_char(v_day,'YYYY-MM-DD')
           OR v_decision->'catalogVersion'
                IS DISTINCT FROM '1'::jsonb
           OR v_decision->'ruleVersion'
                IS DISTINCT FROM '1'::jsonb
           OR v_observation #> '{presentation,presentationVersion}'
                IS DISTINCT FROM '1'::jsonb
        THEN
            RAISE EXCEPTION 'ZION_INSIGHT_INVALID_HEAD_CONTRACT';
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM jsonb_array_elements(
                v_observation->'evaluations'
            ) AS e(value)
            WHERE e.value = v_decision
        ) THEN
            RAISE EXCEPTION 'ZION_INSIGHT_SELECTED_EVIDENCE_MISSING';
        END IF;

        IF v_scope = '{"kind":"global"}'::jsonb THEN
            v_store_id := NULL;
            v_scope_key := 'global';

        ELSIF v_scope->>'kind' = 'store'
            AND COALESCE(
                (v_scope->>'storeId') ~
                '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
                false
            )
            AND v_scope = jsonb_build_object(
                'kind','store',
                'storeId',v_scope->>'storeId'
            )
        THEN
            v_store_id := (v_scope->>'storeId')::uuid;
            v_scope_key := 'store:' || v_store_id::text;

            IF NOT EXISTS (
                SELECT 1
                FROM public.stores AS s
                WHERE s.id = v_store_id
            ) THEN
                RAISE EXCEPTION 'ZION_INSIGHT_UNKNOWN_STORE';
            END IF;
        ELSE
            RAISE EXCEPTION 'ZION_INSIGHT_INVALID_SCOPE';
        END IF;

        IF v_run_scope->>'kind' = 'store'
           AND v_scope IS DISTINCT FROM v_run_scope
        THEN
            RAISE EXCEPTION 'ZION_INSIGHT_SCOPE_LEAK';
        END IF;

        IF jsonb_typeof(v_decision->'nucleusId')
                IS DISTINCT FROM 'string'
           OR jsonb_typeof(v_decision->'family')
                IS DISTINCT FROM 'string'
           OR jsonb_typeof(v_decision->'entityKey')
                IS DISTINCT FROM 'string'
           OR length(v_decision->>'entityKey')
                NOT BETWEEN 1 AND 200
           OR v_identity::jsonb IS DISTINCT FROM
                jsonb_build_array(
                    v_decision->>'nucleusId',
                    v_decision->>'family',
                    v_scope_key,
                    v_decision->>'entityKey'
                )
        THEN
            RAISE EXCEPTION 'ZION_INSIGHT_IDENTITY_MISMATCH';
        END IF;

        v_state := v_decision->>'state';
        v_severity := v_decision->>'severity';

        IF v_state IS NULL
           OR v_state NOT IN (
                'triggered',
                'not_triggered',
                'insufficient_evidence'
           )
        THEN
            RAISE EXCEPTION 'ZION_INSIGHT_INVALID_STATE';
        END IF;

        IF v_state = 'triggered' THEN
            IF v_severity IS NULL
               OR v_severity NOT IN (
                    'critical','attention','opportunity','positive'
               )
               OR v_decision->>'reason'
                    IS DISTINCT FROM 'RULE_CONDITION_MET'
               OR jsonb_typeof(v_decision->'evidenceValues')
                    IS DISTINCT FROM 'object'
               OR v_observation #>
                    '{presentation,recommendation,automaticExecution}'
                    IS DISTINCT FROM 'false'::jsonb
               OR v_observation #>
                    '{presentation,recommendation,humanDecisionRequired}'
                    IS DISTINCT FROM 'true'::jsonb
               OR v_decision->>'ruleId' = 'M03'
            THEN
                RAISE EXCEPTION 'ZION_INSIGHT_INVALID_FINDING';
            END IF;
        ELSE
            IF v_decision->'severity'
                    IS DISTINCT FROM 'null'::jsonb
               OR v_observation #>
                    '{presentation,recommendation}'
                    IS DISTINCT FROM 'null'::jsonb
            THEN
                RAISE EXCEPTION 'ZION_INSIGHT_INVALID_NON_FINDING';
            END IF;
        END IF;

        -- Validate full catalog family metadata; classification evidence remains trusted server input.
        SELECT COALESCE(jsonb_object_agg(r.id,jsonb_build_object('severity',r.severity)),'{}'::jsonb),
               bool_and(r.severity IN ('attention','critical'))
          INTO v_rules,v_problem
          FROM (VALUES
                ('U01','product_usage','feature_recorded_activity_absence','opportunity','store'),
                ('U02','product_usage','feature_recorded_recurring_activity','positive','store'),
                ('U03','product_usage','feature_recorded_activity_decrease','attention','both'),
                ('IA01','ai_performance','ai_technical_failure_rate','attention','both'),
                ('IA02','ai_performance','ai_technical_failure_rate','critical','both'),
                ('IA03','ai_performance','ai_technical_success_rate','positive','both'),
                ('Q01','conversation_quality','overdue_active_commitments','attention','both'),
                ('Q02','conversation_quality','human_control_flag_lease_mismatch','attention','both'),
                ('Q03','conversation_quality','sales_ai_high_recorded_acceptance_latency','attention','both'),
                ('C01','commercial_performance','commercial_activity_without_enabled_goal','opportunity','store'),
                ('C02','commercial_performance','enabled_goal_invalid_amount','attention','both'),
                ('C03','commercial_performance','human_lead_quote_acceptance_growth','positive','both'),
                ('S01','security','repeated_otp_reference_failures','attention','both'),
                ('S02','security','invalid_administrative_audit_scope','attention','global'),
                ('S03','security','high_recorded_otp_failure_share','attention','both'),
                ('M01','continuous_improvement','critical_nonresolved_incidents','critical','both'),
                ('M02','continuous_improvement','aged_nonresolved_incidents','attention','both'),
                ('M03','continuous_improvement','diagnostic_occurrence_growth','attention','both'),
                ('W01','whatsapp_meta','aged_claimable_whatsapp_inbox','attention','both'),
                ('W02','whatsapp_meta','uncertain_commercial_whatsapp_delivery','attention','both'),
                ('W03','whatsapp_meta','whatsapp_inbox_inconsistent_claim','attention','both')
          ) AS r(id,nucleus,family,severity,scope)
         WHERE r.nucleus=v_decision->>'nucleusId' AND r.family=v_decision->>'family'
           AND r.scope IN ('both',v_scope->>'kind');
        IF v_rules='{}'::jsonb OR v_problem IS NULL THEN
            RAISE EXCEPTION 'ZION_INSIGHT_UNKNOWN_FAMILY';
        END IF;
        v_seen := ARRAY[]::text[];
        v_clear := true;
        FOR v_member IN SELECT value FROM jsonb_array_elements(v_observation->'evaluations') LOOP
            v_rule := v_rules->(v_member->>'ruleId');
            IF v_rule IS NULL OR (v_member->>'ruleId')=ANY(v_seen)
               OR v_member->>'identity' IS DISTINCT FROM v_identity
               OR v_member->'scope' IS DISTINCT FROM v_scope
               OR v_member->'nucleusId' IS DISTINCT FROM v_decision->'nucleusId'
               OR v_member->'family' IS DISTINCT FROM v_decision->'family'
               OR v_member->'entityKey' IS DISTINCT FROM v_decision->'entityKey'
               OR v_member->'catalogVersion' IS DISTINCT FROM '1'::jsonb
               OR v_member->'ruleVersion' IS DISTINCT FROM '1'::jsonb
               OR COALESCE(v_member->>'state','') NOT IN ('triggered','not_triggered','insufficient_evidence')
               OR (v_member->>'state'='triggered' AND (
                   v_member->'severity' IS DISTINCT FROM v_rule->'severity'
                   OR v_member->>'reason' IS DISTINCT FROM 'RULE_CONDITION_MET'
                   OR jsonb_typeof(v_member->'evidenceValues') IS DISTINCT FROM 'object'
                   OR v_member->>'ruleId'='M03'))
               OR (v_member->>'state'<>'triggered' AND v_member->'severity' IS DISTINCT FROM 'null'::jsonb)
            THEN RAISE EXCEPTION 'ZION_INSIGHT_INVALID_FAMILY_MEMBER'; END IF;
            v_seen := array_append(v_seen,v_member->>'ruleId');
            IF v_member->>'state' IS DISTINCT FROM 'not_triggered'
               OR v_member->>'reason' IS DISTINCT FROM 'RULE_CONDITION_NOT_MET'
               OR jsonb_typeof(v_member->'evidenceValues') IS DISTINCT FROM 'object'
               OR v_member->'evidenceValues'='{}'::jsonb THEN v_clear:=false; END IF;
        END LOOP;
        IF cardinality(v_seen)<>(SELECT count(*) FROM jsonb_object_keys(v_rules)) THEN
            RAISE EXCEPTION 'ZION_INSIGHT_INCOMPLETE_FAMILY';
        END IF;
        SELECT e.value INTO v_winner FROM jsonb_array_elements(v_observation->'evaluations') e(value)
        ORDER BY CASE e.value->>'state' WHEN 'triggered' THEN 1 WHEN 'insufficient_evidence' THEN 2 ELSE 3 END,
          CASE e.value->>'severity' WHEN 'critical' THEN 1 WHEN 'attention' THEN 2 WHEN 'opportunity' THEN 3 WHEN 'positive' THEN 4 ELSE 5 END,
          (e.value->>'ruleId') COLLATE "C" LIMIT 1;
        SELECT COALESCE(jsonb_agg(e.value->'ruleId' ORDER BY (e.value->>'ruleId') COLLATE "C"),'[]'::jsonb)
        INTO v_suppressed_rules FROM jsonb_array_elements(v_observation->'evaluations') e(value)
        WHERE e.value->>'state'='triggered' AND e.value->>'ruleId'<>v_winner->>'ruleId';
        IF v_decision IS DISTINCT FROM v_winner OR v_observation->'suppressedTriggeredRuleIds' IS DISTINCT FROM v_suppressed_rules THEN
          RAISE EXCEPTION 'ZION_INSIGHT_FAMILY_WINNER_MISMATCH';
        END IF;
        IF v_state='not_triggered' AND NOT v_clear THEN
          RAISE EXCEPTION 'ZION_INSIGHT_UNPROVEN_NEGATIVE';
        END IF;

        SELECT h.*
        INTO v_old
        FROM public.zion_admin_insight_history_heads AS h
        WHERE h.identity = v_identity
        FOR UPDATE;

        v_exists := FOUND;

        IF v_exists THEN
            IF v_old.store_id IS DISTINCT FROM v_store_id THEN
                RAISE EXCEPTION 'ZION_INSIGHT_STORED_SCOPE_MISMATCH';
            END IF;

            IF v_clock < v_old.latest_observed_at THEN
                RAISE EXCEPTION 'ZION_INSIGHT_STALE_OBSERVATION';
            END IF;

            IF v_clock = v_old.latest_observed_at THEN
                IF v_old.head IS DISTINCT FROM v_next THEN
                    RAISE EXCEPTION 'ZION_INSIGHT_CONFLICTING_REPLAY';
                END IF;

                SELECT e.event
                INTO v_old_event
                FROM public.zion_admin_insight_history_events AS e
                WHERE e.identity = v_identity
                  AND e.observed_at = v_clock;

                v_event_exists := FOUND;

                IF v_event = 'null'::jsonb THEN
                    IF v_event_exists THEN
                        RAISE EXCEPTION 'ZION_INSIGHT_REPLAY_EVENT_MISMATCH';
                    END IF;
                ELSE
                    IF NOT v_event_exists
                       OR v_old_event IS DISTINCT FROM v_event
                    THEN
                        RAISE EXCEPTION 'ZION_INSIGHT_REPLAY_EVENT_MISMATCH';
                    END IF;
                END IF;

                v_replayed := v_replayed + 1;
                CONTINUE;
            END IF;

            -- Compare-and-swap: never overwrite a newer head
            -- produced after the application loaded its state.
            IF v_expected IS DISTINCT FROM
                (v_old.head->'latestObservedAt')
            THEN
                RAISE EXCEPTION 'ZION_INSIGHT_VERSION_CONFLICT';
            END IF;

            IF v_next->'firstIdentifiedAt' IS DISTINCT FROM
                (v_old.head->'firstIdentifiedAt')
            THEN
                RAISE EXCEPTION 'ZION_INSIGHT_FIRST_IDENTIFICATION_CHANGED';
            END IF;

            v_previous_severity :=
                v_old.head->'lastTriggeredSeverity';

            v_suppress :=
                v_old.head->>'latestObservedDay' =
                    to_char(v_day,'YYYY-MM-DD')
                AND v_old.head->'latestObservation' =
                    v_observation;
        ELSE
            IF v_expected IS DISTINCT FROM 'null'::jsonb
               OR v_state IS DISTINCT FROM 'triggered'
               OR v_next->>'firstIdentifiedAt'
                    IS DISTINCT FROM v_clock_text
            THEN
                RAISE EXCEPTION 'ZION_INSIGHT_INVALID_INITIAL_HEAD';
            END IF;

            v_previous_severity := 'null'::jsonb;
            v_suppress := false;
        END IF;

        -- Preserve the engine's last confirmed severity.
        -- Lifecycle transitions are independently verified below.
        IF v_state = 'triggered' THEN
            IF v_next->>'lastTriggeredAt'
                    IS DISTINCT FROM v_clock_text
               OR v_next->>'lastTriggeredSeverity'
                    IS DISTINCT FROM v_severity
            THEN
                RAISE EXCEPTION 'ZION_INSIGHT_TRIGGERED_HEAD_MISMATCH';
            END IF;

            IF NOT v_exists THEN
                v_evolution := 'new';

            ELSIF v_previous_severity = '"attention"'::jsonb
                AND v_severity = 'critical'
            THEN
                v_evolution := 'aggravated';

            ELSIF v_previous_severity = '"critical"'::jsonb
                AND v_severity = 'attention'
            THEN
                v_evolution := 'improved';

            ELSIF v_previous_severity = to_jsonb(v_severity) THEN
                v_evolution := 'persistent';

            ELSE
                RAISE EXCEPTION 'ZION_INSIGHT_INVALID_SEVERITY_TRANSITION';
            END IF;
        ELSE
            IF NOT v_exists
               OR v_next->'lastTriggeredAt'
                    IS DISTINCT FROM
                    (v_old.head->'lastTriggeredAt')
               OR v_next->'lastTriggeredSeverity'
                    IS DISTINCT FROM
                    (v_old.head->'lastTriggeredSeverity')
            THEN
                RAISE EXCEPTION 'ZION_INSIGHT_UNAUTHORIZED_RESOLUTION';
            END IF;

            v_evolution :=
                CASE v_state
                    WHEN 'insufficient_evidence'
                        THEN 'evidence_insufficient'
                    ELSE 'condition_not_met'
                END;
        END IF;

        -- Derive expected lifecycle solely from the persisted head and current trusted evidence.
        IF NOT v_exists THEN
            v_lifecycle := jsonb_build_object('schemaVersion',1,'identity',v_identity,
                'status',CASE WHEN v_problem THEN 'active' ELSE 'not_applicable' END,
                'latestObservedAt',v_clock_text,'lastNormalizedAt',NULL::text,
                'lastRecurredAt',NULL::text,'recurrenceCount',0);
        ELSE
            v_lifecycle := v_old.head->'lifecycle';
            IF jsonb_typeof(v_lifecycle) IS DISTINCT FROM 'object'
               OR v_lifecycle->>'identity' IS DISTINCT FROM v_identity
               OR v_lifecycle->>'latestObservedAt' IS DISTINCT FROM v_old.head->>'latestObservedAt'
            THEN RAISE EXCEPTION 'ZION_INSIGHT_INVALID_PRIOR_LIFECYCLE'; END IF;
            v_lifecycle := v_lifecycle || jsonb_build_object('latestObservedAt',v_clock_text);
            IF v_problem AND v_lifecycle->>'status'='active' AND v_clear THEN
                v_lifecycle := v_lifecycle || jsonb_build_object('status','normalized','lastNormalizedAt',v_clock_text);
                v_evolution := 'normalized';
            ELSIF v_problem AND v_lifecycle->>'status'='normalized' AND v_state='triggered' THEN
                v_count := (v_lifecycle->>'recurrenceCount')::bigint;
                IF v_count IS NULL OR v_count NOT BETWEEN 0 AND 9007199254740990 THEN
                    RAISE EXCEPTION 'ZION_INSIGHT_INVALID_RECURRENCE_COUNTER';
                END IF;
                v_lifecycle := v_lifecycle || jsonb_build_object('status','active','lastRecurredAt',v_clock_text,'recurrenceCount',v_count+1);
                v_evolution := 'recurring';
            END IF;
        END IF;
        IF v_next->'lifecycle' IS DISTINCT FROM v_lifecycle THEN
            RAISE EXCEPTION 'ZION_INSIGHT_LIFECYCLE_MISMATCH';
        END IF;
        IF v_evolution IN ('normalized','recurring') AND v_suppress THEN
            RAISE EXCEPTION 'ZION_INSIGHT_SUPPRESSED_LIFECYCLE_TRANSITION';
        END IF;

        IF v_suppress THEN
            IF v_event IS DISTINCT FROM 'null'::jsonb THEN
                RAISE EXCEPTION 'ZION_INSIGHT_REDUNDANT_EVENT';
            END IF;
        ELSE
            IF jsonb_typeof(v_event) IS DISTINCT FROM 'object'
               OR v_event->'schemaVersion'
                    IS DISTINCT FROM '1'::jsonb
               OR v_event->>'identity'
                    IS DISTINCT FROM v_identity
               OR v_event->>'observedAt'
                    IS DISTINCT FROM v_clock_text
               OR v_event->>'observedDay'
                    IS DISTINCT FROM to_char(v_day,'YYYY-MM-DD')
               OR v_event->>'evolution'
                    IS DISTINCT FROM v_evolution
               OR v_event->'previousTriggeredSeverity'
                    IS DISTINCT FROM v_previous_severity
               OR v_event->'observation'
                    IS DISTINCT FROM v_observation
               OR (v_event->>'eventKey')::jsonb
                    IS DISTINCT FROM jsonb_build_array(
                        v_identity,v_clock_text
                    )
            THEN
                RAISE EXCEPTION 'ZION_INSIGHT_INVALID_EVENT_CONTRACT';
            END IF;
        END IF;

        IF v_exists THEN
            UPDATE public.zion_admin_insight_history_heads
            SET
                latest_observed_at = v_clock,
                head = v_next
            WHERE identity = v_identity
              AND latest_observed_at = v_old.latest_observed_at;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'ZION_INSIGHT_VERSION_CONFLICT';
            END IF;

            v_updated := v_updated + 1;
        ELSE
            INSERT INTO public.zion_admin_insight_history_heads (
                identity,
                store_id,
                latest_observed_at,
                head
            )
            VALUES (
                v_identity,
                v_store_id,
                v_clock,
                v_next
            );

            v_created := v_created + 1;
        END IF;

        IF v_suppress THEN
            v_suppressed := v_suppressed + 1;
        ELSE
            INSERT INTO public.zion_admin_insight_history_events (
                identity,
                observed_at,
                observed_day,
                event
            )
            VALUES (
                v_identity,
                v_clock,
                v_day,
                v_event
            );

            v_appended := v_appended + 1;
        END IF;
    END LOOP;

    -- No exception handler may swallow a failed write.
    -- Any exception aborts this complete RPC transaction.
    RETURN jsonb_build_object(
        'schemaVersion',1,
        'observedAt',v_clock_text,
        'createdIdentities',v_created,
        'updatedHeads',v_updated,
        'appendedEvents',v_appended,
        'exactReplays',v_replayed,
        'sameDayEventsSuppressed',v_suppressed
    );
END;
$function$;

ALTER FUNCTION public.apply_zion_admin_insight_history_by_system(jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.apply_zion_admin_insight_history_by_system(jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.apply_zion_admin_insight_history_by_system(jsonb) TO service_role;
COMMIT;
