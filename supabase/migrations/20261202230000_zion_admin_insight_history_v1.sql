BEGIN;

-- ZION-ADM: private administrative insight history.
-- No installation-time data capture, scheduling or side effects.
-- The writer accepts only a trusted server-produced v1 history plan.

CREATE TABLE public.zion_admin_insight_history_heads (
    identity text COLLATE "C" PRIMARY KEY,
    store_id uuid,
    latest_observed_at timestamptz NOT NULL,
    head jsonb NOT NULL,

    CONSTRAINT zion_insight_head_identity_size
        CHECK (octet_length(identity) BETWEEN 1 AND 2000),

    CONSTRAINT zion_insight_head_contract
        CHECK (
            (
                jsonb_typeof(head) = 'object'
                AND head->'schemaVersion' = '1'::jsonb
                AND head->>'identity' = identity
            ) IS TRUE
        )
);

-- Also reject logically identical identities encoded
-- with different JSON whitespace or escaping.
CREATE UNIQUE INDEX zion_insight_head_semantic_identity_uq
    ON public.zion_admin_insight_history_heads
    ((identity::jsonb));

CREATE INDEX zion_insight_head_store_identity_idx
    ON public.zion_admin_insight_history_heads
    (store_id, identity);

CREATE TABLE public.zion_admin_insight_history_events (
    identity text COLLATE "C" NOT NULL
        REFERENCES public.zion_admin_insight_history_heads(identity)
        ON DELETE RESTRICT,

    observed_at timestamptz NOT NULL,
    observed_day date NOT NULL,
    event jsonb NOT NULL,

    PRIMARY KEY (identity, observed_at),

    CONSTRAINT zion_insight_event_day
        CHECK (
            observed_day =
                (observed_at AT TIME ZONE
                    'America/Sao_Paulo')::date
        ),

    CONSTRAINT zion_insight_event_contract
        CHECK (
            (
                jsonb_typeof(event) = 'object'
                AND event->'schemaVersion' = '1'::jsonb
                AND event->>'identity' = identity
                AND event->>'evolution' IN (
                    'new',
                    'persistent',
                    'aggravated',
                    'improved',
                    'evidence_insufficient',
                    'condition_not_met'
                )
            ) IS TRUE
        )
);

ALTER TABLE public.zion_admin_insight_history_heads
    OWNER TO postgres;

ALTER TABLE public.zion_admin_insight_history_events
    OWNER TO postgres;

ALTER TABLE public.zion_admin_insight_history_heads
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.zion_admin_insight_history_events
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.zion_admin_insight_history_heads,
    public.zion_admin_insight_history_events
FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.apply_zion_admin_insight_history_by_system(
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
        -- No normalization or recurrence authority in v1.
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

CREATE FUNCTION public.read_zion_admin_insight_history_heads_by_system(
    p_store_id uuid,
    p_after_identity text,
    p_limit integer
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_rows jsonb;
    v_next text;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'ZION_INSIGHT_SERVICE_ROLE_REQUIRED'
            USING ERRCODE = '42501';
    END IF;

    IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 250 THEN
        RAISE EXCEPTION 'ZION_INSIGHT_INVALID_PAGE_LIMIT';
    END IF;

    IF p_after_identity IS NOT NULL
       AND octet_length(p_after_identity) > 2000
    THEN
        RAISE EXCEPTION 'ZION_INSIGHT_INVALID_CURSOR';
    END IF;

    SELECT COALESCE(
        jsonb_agg(q.head ORDER BY q.identity),
        '[]'::jsonb
    )
    INTO v_rows
    FROM (
        SELECT h.identity,h.head
        FROM public.zion_admin_insight_history_heads AS h
        WHERE (
            p_store_id IS NULL
            OR h.store_id = p_store_id
        )
        AND (
            p_after_identity IS NULL
            OR h.identity > p_after_identity COLLATE "C"
        )
        ORDER BY h.identity
        LIMIT (p_limit + 1)
    ) AS q;

    IF jsonb_array_length(v_rows) > p_limit THEN
        v_next := v_rows->(p_limit - 1)->>'identity';
        v_rows := v_rows - p_limit;
    ELSE
        v_next := NULL;
    END IF;

    RETURN jsonb_build_object(
        'schemaVersion',1,
        'storeId',p_store_id,
        'heads',v_rows,
        'nextAfterIdentity',v_next
    );
END;
$function$;

CREATE FUNCTION public.read_zion_admin_insight_history_events_by_system(
    p_identity text,
    p_store_id uuid,
    p_before timestamptz,
    p_limit integer
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_rows jsonb;
    v_next text;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'ZION_INSIGHT_SERVICE_ROLE_REQUIRED'
            USING ERRCODE = '42501';
    END IF;

    IF p_identity IS NULL
       OR octet_length(p_identity) NOT BETWEEN 1 AND 2000
       OR p_limit IS NULL
       OR p_limit NOT BETWEEN 1 AND 250
    THEN
        RAISE EXCEPTION 'ZION_INSIGHT_INVALID_EVENT_REQUEST';
    END IF;

    SELECT COALESCE(
        jsonb_agg(q.event ORDER BY q.observed_at DESC),
        '[]'::jsonb
    )
    INTO v_rows
    FROM (
        SELECT e.observed_at,e.event
        FROM public.zion_admin_insight_history_events AS e
        JOIN public.zion_admin_insight_history_heads AS h
          ON h.identity = e.identity
        WHERE e.identity = p_identity
          AND (
              p_store_id IS NULL
              OR h.store_id = p_store_id
          )
          AND (
              p_before IS NULL
              OR e.observed_at < p_before
          )
        ORDER BY e.observed_at DESC
        LIMIT (p_limit + 1)
    ) AS q;

    IF jsonb_array_length(v_rows) > p_limit THEN
        v_next := v_rows->(p_limit - 1)->>'observedAt';
        v_rows := v_rows - p_limit;
    ELSE
        v_next := NULL;
    END IF;

    RETURN jsonb_build_object(
        'schemaVersion',1,
        'identity',p_identity,
        'storeId',p_store_id,
        'events',v_rows,
        'nextBefore',v_next
    );
END;
$function$;

ALTER FUNCTION
    public.apply_zion_admin_insight_history_by_system(jsonb)
    OWNER TO postgres;

ALTER FUNCTION
    public.read_zion_admin_insight_history_heads_by_system(
        uuid,text,integer
    )
    OWNER TO postgres;

ALTER FUNCTION
    public.read_zion_admin_insight_history_events_by_system(
        text,uuid,timestamptz,integer
    )
    OWNER TO postgres;

REVOKE ALL ON FUNCTION
    public.apply_zion_admin_insight_history_by_system(jsonb),
    public.read_zion_admin_insight_history_heads_by_system(
        uuid,text,integer
    ),
    public.read_zion_admin_insight_history_events_by_system(
        text,uuid,timestamptz,integer
    )
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.apply_zion_admin_insight_history_by_system(jsonb),
    public.read_zion_admin_insight_history_heads_by_system(
        uuid,text,integer
    ),
    public.read_zion_admin_insight_history_events_by_system(
        text,uuid,timestamptz,integer
    )
TO service_role;

COMMENT ON TABLE public.zion_admin_insight_history_heads IS
    'ZION-ADM administrative history heads. No operational authority.';

COMMENT ON TABLE public.zion_admin_insight_history_events IS
    'Append-only insight observations through the trusted v1 writer.';

COMMIT;
