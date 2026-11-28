SET search_path = public, pg_catalog, pg_temp;
SET statement_timeout = '60s';

SELECT set_config('zion.p9_b11_24_run', :'p9_run', false);

DO $check$
DECLARE
    v_marker text := current_setting('zion.p9_b11_24_run');
    v_count integer;
    v_oid oid := 'public.cancel_store_appointment(uuid,uuid,uuid,text)'::regprocedure;
BEGIN
    IF session_user <> 'postgres' THEN
        RAISE EXCEPTION 'POSTGRES_SESSION_REQUIRED';
    END IF;

    IF md5(pg_get_functiondef(v_oid))
        IS DISTINCT FROM '0121a4bae5f0f2fc2c7108fe7674df40' THEN
        RAISE EXCEPTION 'CANONICAL_CANCEL_AUTHORITY_CHANGED';
    END IF;

    IF md5(pg_get_functiondef(
        'public.zion_resolve_request_role_internal()'::regprocedure
    )) IS DISTINCT FROM '6a822ae3b5b055568c739ca88fd12520' THEN
        RAISE EXCEPTION 'ROLE_RESOLVER_CHANGED';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_proc
        WHERE oid = v_oid
          AND pg_get_userbyid(proowner) = 'postgres'
          AND prosecdef
          AND proconfig @> ARRAY[
              'search_path=pg_catalog, public, pg_temp',
              'row_security=off'
          ]
          AND cardinality(proacl) = 3
    ) THEN
        RAISE EXCEPTION 'AUTHORITY_METADATA_MISMATCH';
    END IF;

    IF has_function_privilege('anon', v_oid, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'AUTHORITY_ACL_MISMATCH';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM (VALUES
          ('store_appointments',
           'store_appointments_guard_canonical_completion_status',
           '8a564af2b864bc46807cc70909d32e54'),
          ('store_appointments',
           'store_appointments_guard_technical_visit_commitment',
           'e3116bed7b4056587544b2dee0ac49cd'),
          ('store_appointments',
           'store_appointments_p19a_capacity_guard',
           'da73ebb0b7438cc1638bf0c63c4e0e16'),
          ('store_appointments',
           'store_appointments_validate_commercial_lifecycle_anchor',
           'a9341e229c04e7ba1fe8d6544084e8c2'),
          ('store_appointments',
           'trg_store_appointments_set_updated_at',
           '133fcf9207f28d22d1adfa0221af2280'),
          ('store_assistant_operational_tasks',
           'trg_p9_10_4_d_i4_store_assistant_operational_tasks',
           '5c49933c6cca76e33e289214f52be8ba'),
          ('store_assistant_operational_task_queue',
           'trg_p9_10_4_d_i4_store_assistant_operational_task_queue',
           '5c49933c6cca76e33e289214f52be8ba')
        ) AS expected(table_name, trigger_name, fingerprint)
        LEFT JOIN pg_trigger g
          ON g.tgrelid = to_regclass('public.' || expected.table_name)
         AND g.tgname = expected.trigger_name
        WHERE g.oid IS NULL
           OR g.tgenabled IS DISTINCT FROM 'O'
           OR md5(pg_get_functiondef(g.tgfoid))
              IS DISTINCT FROM expected.fingerprint
    ) THEN
        RAISE EXCEPTION 'CANONICAL_TRIGGER_MISMATCH';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_index
        WHERE indexrelid = to_regclass(
          'public.store_assistant_operational_tasks_handoff_operation_key_uidx'
        )
        AND indisvalid AND indisunique
    ) THEN
        RAISE EXCEPTION 'P9_B11_2_2_INDEX_NOT_PRESERVED';
    END IF;

    SELECT
        (SELECT count(*) FROM public.store_appointments
         WHERE id IN (
           SELECT md5(v_marker || ':appointment:' || i)::uuid
           FROM generate_series(1,2) i
         ))
        +
        (SELECT count(*) FROM public.store_assistant_operational_tasks
         WHERE id IN (
           SELECT md5(v_marker || ':task:' || i)::uuid
           FROM generate_series(1,8) i
         ))
        +
        (SELECT count(*) FROM public.store_assistant_operational_task_queue
         WHERE id IN (
           SELECT md5(v_marker || ':queue:' || i)::uuid
           FROM generate_series(1,8) i
         ))
    INTO v_count;

    IF v_count <> 0 THEN
        RAISE EXCEPTION 'FIXTURE_RESIDUE_FOUND: %', v_count;
    END IF;

    RAISE NOTICE 'CANONICAL_AUTHORITY=PASS';
    RAISE NOTICE 'CANONICAL_ACL=PASS';
    RAISE NOTICE 'CANONICAL_TRIGGERS=PASS';
    RAISE NOTICE 'P9_B11_2_2_INDEX=PASS';
    RAISE NOTICE 'FIXTURE_RESIDUE=0';
END;
$check$;
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

SELECT set_config('request.jwt.claim.role', 'postgres', true);
SELECT set_config('request.jwt.claims', '{"role":"postgres"}', true);

-- BEGIN EXACT MIGRATION BODY
-- ZION P9 B11 2.4
-- A cancelled appointment invalidates only its appointment-bound operational
-- tasks and queues. Completed/cancelled task history is never reopened.



do $preflight$
begin
  if pg_catalog.to_regclass('public.store_appointments') is null
     or pg_catalog.to_regclass('public.store_assistant_operational_tasks') is null
     or pg_catalog.to_regclass('public.store_assistant_operational_task_queue') is null then
    raise exception using
      errcode = 'P0001',
      message = 'precondition failed: appointment and operational task objects are required';
  end if;

  if pg_catalog.to_regprocedure('public.zion_resolve_request_role_internal()') is null then
    raise exception using
      errcode = 'P0001',
      message = 'precondition failed: canonical request-role resolver is required';
  end if;
end;
$preflight$;

create or replace function public.cancel_store_appointment(
  p_appointment_id uuid,
  p_organization_id uuid,
  p_store_id uuid,
  p_cancel_reason text default null::text
)
returns public.store_appointments
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
set row_security = off
as $function$
declare
  v_existing public.store_appointments;
  v_row public.store_appointments;
  v_notes text;
  v_cancelled_at timestamptz;
  v_reason text := NULLIF(pg_catalog.btrim(coalesce(p_cancel_reason, '')), '');
  v_request_role text := public.zion_resolve_request_role_internal();
begin
  if v_request_role = 'authenticated' then
    if auth.uid() is null or not exists (
      select 1
      from public.memberships membership_row
      where membership_row.organization_id = p_organization_id
        and membership_row.user_id = auth.uid()
        and membership_row.is_active is true
    ) then
      raise exception using
        errcode = '42501',
        message = 'cancel_store_appointment scope is not authorized';
    end if;
  elsif v_request_role IS DISTINCT FROM 'service_role'
    and v_request_role IS DISTINCT FROM 'postgres' then
    raise exception using
      errcode = '42501',
      message = 'cancel_store_appointment scope is not authorized';
  end if;

  select *
  into v_existing
  from public.store_appointments
  where id = p_appointment_id
    and organization_id = p_organization_id
    and store_id = p_store_id
  for update;

  if not found then
    raise exception 'Compromisso não encontrado para esta organização/loja.';
  end if;
  if v_existing.status = 'cancelled' then
    raise exception 'Este compromisso já está cancelado.';
  end if;
  if v_existing.status = 'completed' then
    raise exception using
      errcode = '23514',
      message = 'ZION_APPOINTMENT_COMPLETION_REOPEN_REQUIRES_EXPLICIT_CORRECTION_AUTHORITY';
  end if;

  v_notes := coalesce(v_existing.notes, '');
  if v_reason is not null then
    v_notes := case
      when v_notes <> '' then v_notes || E'\n\n[Cancelamento] ' || v_reason
      else '[Cancelamento] ' || v_reason
    end;
  end if;

  v_cancelled_at := pg_catalog.clock_timestamp();
  update public.store_appointments
  set status = 'cancelled', notes = v_notes, updated_at = v_cancelled_at
  where id = p_appointment_id
    and organization_id = p_organization_id
    and store_id = p_store_id
  returning * into v_row;

  update public.store_assistant_operational_task_queue queue_row
  set
    status = 'cancelled',
    processed_at = v_cancelled_at,
    error_text = 'linked_appointment_cancelled',
    result_payload = coalesce(queue_row.result_payload, '{}'::jsonb) ||
      pg_catalog.jsonb_build_object(
        'ok', true,
        'reason', 'appointment_cancelled_task_invalidated',
        'appointment_id', p_appointment_id,
        'cancelled_at', v_cancelled_at,
        'skipped', queue_row.status = 'pending' and coalesce(queue_row.attempts, 0) = 0,
        'sideEffectStatus', case
          when queue_row.status = 'pending' and coalesce(queue_row.attempts, 0) = 0
            then 'not_started'
          else 'may_have_started'
        end
      ),
    updated_at = v_cancelled_at
  where queue_row.organization_id = p_organization_id
    and queue_row.store_id = p_store_id
    and queue_row.status in ('pending', 'processing')
    and exists (
      select 1
      from public.store_assistant_operational_tasks task_row
      where task_row.id = queue_row.task_id
        and task_row.organization_id = p_organization_id
        and task_row.store_id = p_store_id
        and task_row.related_appointment_id = p_appointment_id
        and task_row.task_type in (
          'appointment_create_with_customer',
          'appointment_reschedule_with_customer',
          'appointment_reschedule_find_customer_availability'
        )
        and task_row.status not in ('resolved', 'cancelled', 'failed')
    );

  update public.store_assistant_operational_tasks task_row
  set
    status = 'cancelled',
    cancelled_at = v_cancelled_at,
    error_text = 'linked_appointment_cancelled',
    task_payload = (
      case
        when pg_catalog.jsonb_typeof(task_row.task_payload) = 'object'
          then task_row.task_payload
        else '{}'::jsonb
      end
    ) || pg_catalog.jsonb_build_object(
      'invalidated_by_appointment_status', 'cancelled',
      'invalidated_at', v_cancelled_at,
      'invalidation_reason', 'linked_appointment_cancelled',
      'sideEffectStatus', case
        when exists (
          select 1
          from public.store_assistant_operational_task_queue evidence_queue
          where evidence_queue.task_id = task_row.id
            and evidence_queue.organization_id = p_organization_id
            and evidence_queue.store_id = p_store_id
            and coalesce(evidence_queue.attempts, 0) > 0
        ) then 'may_have_started'
        else 'not_started'
      end
    ),
    updated_at = v_cancelled_at
  where task_row.organization_id = p_organization_id
    and task_row.store_id = p_store_id
    and task_row.related_appointment_id = p_appointment_id
    and task_row.task_type in (
      'appointment_create_with_customer',
      'appointment_reschedule_with_customer',
      'appointment_reschedule_find_customer_availability'
    )
    and task_row.status not in ('resolved', 'cancelled', 'failed');

  return v_row;
end;
$function$;

alter function public.cancel_store_appointment(uuid, uuid, uuid, text)
  owner to postgres;

do $postflight$
declare
  v_definition text := pg_catalog.pg_get_functiondef(
    'public.cancel_store_appointment(uuid,uuid,uuid,text)'::regprocedure
  );
  v_owner text;
  v_security_definer boolean;
  v_config text[];
begin
  select pg_catalog.pg_get_userbyid(p.proowner), p.prosecdef, p.proconfig
    into v_owner, v_security_definer, v_config
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.oid = 'public.cancel_store_appointment(uuid,uuid,uuid,text)'::regprocedure;

  if pg_catalog.strpos(v_definition, 'appointment_cancelled_task_invalidated') = 0
     or pg_catalog.strpos(v_definition, 'related_appointment_id') = 0
     or pg_catalog.strpos(v_definition, 'task_row.status not in') = 0
     or v_owner is distinct from 'postgres'
     or v_security_definer is not true
     or not ('search_path=pg_catalog, public, pg_temp' = any(v_config))
     or has_function_privilege('anon', 'public.cancel_store_appointment(uuid,uuid,uuid,text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.cancel_store_appointment(uuid,uuid,uuid,text)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.cancel_store_appointment(uuid,uuid,uuid,text)', 'EXECUTE') then
    raise exception using
      errcode = 'P0001',
      message = 'postcondition failed: cancellation/task invalidation contract mismatch';
  end if;
end;
$postflight$;




-- END EXACT MIGRATION BODY

CREATE TEMP TABLE p9_b11_24_scope (
    organization_id uuid NOT NULL,
    store_id uuid NOT NULL
) ON COMMIT DROP;

INSERT INTO p9_b11_24_scope
SELECT organization_id, id
FROM public.stores
WHERE organization_id IS NOT NULL
ORDER BY id
LIMIT 1;

CREATE TEMP TABLE p9_b11_24_matrix (
    n integer PRIMARY KEY,
    task_type text,
    task_status text,
    queue_status text,
    attempts integer,
    appointment_number integer,
    must_cancel boolean,
    expected_effect text
) ON COMMIT DROP;

INSERT INTO p9_b11_24_matrix VALUES
(1, 'appointment_create_with_customer',
    'open', 'pending', 0, 1, true, 'not_started'),
(2, 'appointment_reschedule_with_customer',
    'in_progress', 'processing', 1, 1, true, 'may_have_started'),
(3, 'appointment_reschedule_find_customer_availability',
    'waiting_customer_response', 'pending', 2, 1, true, 'may_have_started'),
(4, 'appointment_reschedule_with_customer',
    'open', 'pending', 0, 2, false, NULL),
(5, 'commercial_visit_request',
    'open', 'pending', 0, 1, false, NULL),
(6, 'appointment_reschedule_with_customer',
    'resolved', 'processed', 1, 1, false, NULL),
(7, 'appointment_reschedule_with_customer',
    'cancelled', 'cancelled', 0, 1, false, NULL),
(8, 'appointment_reschedule_with_customer',
    'failed', 'failed', 3, 1, false, NULL);

DO $fixtures$
DECLARE
    s record;
    r record;
    m text := current_setting('zion.p9_b11_24_run');
    appointment_id uuid;
    task_id uuid;
    queue_id uuid;
    synthetic_conversation uuid := md5(m || ':conversation')::uuid;
BEGIN
    SELECT * INTO STRICT s FROM p9_b11_24_scope;

    FOR i IN 1..2 LOOP
        appointment_id := md5(m || ':appointment:' || i)::uuid;

        INSERT INTO public.store_appointments(
            id, organization_id, store_id,
            title, appointment_type, status,
            scheduled_start, scheduled_end,
            source, notes
        )
        VALUES (
            appointment_id, s.organization_id, s.store_id,
            m || ':appointment:' || i,
            'other', 'scheduled',
            now() + interval '30 days' + i * interval '2 hours',
            now() + interval '30 days' + i * interval '2 hours'
                + interval '1 hour',
            'system', 'original fixture'
        );
    END LOOP;

    FOR r IN SELECT * FROM p9_b11_24_matrix ORDER BY n LOOP
        appointment_id := md5(m || ':appointment:' || r.appointment_number)::uuid;
        task_id := md5(m || ':task:' || r.n)::uuid;
        queue_id := md5(m || ':queue:' || r.n)::uuid;

        INSERT INTO public.store_assistant_operational_tasks(
            id, organization_id, store_id,
            task_type, status, priority, title,
            related_appointment_id, task_payload,
            resolved_at, cancelled_at
        )
        VALUES (
            task_id, s.organization_id, s.store_id,
            r.task_type, r.task_status, 'normal',
            m || ':task:' || r.n,
            appointment_id,
            jsonb_build_object('synthetic', true, 'run', m),
            CASE WHEN r.task_status = 'resolved' THEN now() END,
            CASE WHEN r.task_status = 'cancelled' THEN now() END
        );

        INSERT INTO public.store_assistant_operational_task_queue(
            id, organization_id, store_id, task_id,
            conversation_id, message_id, queue_type,
            status, attempts, payload,
            locked_at, locked_by, processed_at
        )
        VALUES (
            queue_id, s.organization_id, s.store_id, task_id,
            synthetic_conversation,
            md5(m || ':message:' || r.n)::uuid,
            'customer_reply_to_operational_task',
            r.queue_status, r.attempts,
            jsonb_build_object('synthetic', true, 'run', m),
            CASE WHEN r.queue_status = 'processing' THEN now() END,
            CASE WHEN r.queue_status = 'processing' THEN m END,
            CASE WHEN r.queue_status IN ('processed','failed','cancelled')
                 THEN now() END
        );
    END LOOP;

    RAISE NOTICE 'FIXTURES_CREATED=PASS|APPOINTMENTS=2|TASKS=8|QUEUES=8';
END;
$fixtures$;

CREATE TEMP TABLE p9_b11_24_snapshot ON COMMIT DROP AS
SELECT
    r.n,
    to_jsonb(t) AS task_before,
    to_jsonb(q) AS queue_before
FROM p9_b11_24_matrix r
JOIN public.store_assistant_operational_tasks t
  ON t.id = md5(current_setting('zion.p9_b11_24_run') || ':task:' || r.n)::uuid
JOIN public.store_assistant_operational_task_queue q
  ON q.id = md5(current_setting('zion.p9_b11_24_run') || ':queue:' || r.n)::uuid;

DO $authorization$
DECLARE
    s record;
    m text := current_setting('zion.p9_b11_24_run');
    a uuid := md5(m || ':appointment:1')::uuid;
    fake_user uuid := md5(m || ':unauthorized-user')::uuid;
BEGIN
    SELECT * INTO STRICT s FROM p9_b11_24_scope;

    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', fake_user::text, true);
    PERFORM set_config(
        'request.jwt.claims',
        jsonb_build_object('role','authenticated','sub',fake_user)::text,
        true
    );

    BEGIN
        PERFORM public.cancel_store_appointment(
            a, s.organization_id, s.store_id, 'unauthorized'
        );
        RAISE EXCEPTION 'UNAUTHORIZED_CANCELLATION_ACCEPTED';
    EXCEPTION WHEN insufficient_privilege THEN
        IF SQLERRM IS DISTINCT FROM
           'cancel_store_appointment scope is not authorized' THEN
            RAISE;
        END IF;
        RAISE NOTICE 'UNAUTHORIZED_MEMBER_DENIED=PASS';
    END;

    PERFORM set_config('request.jwt.claim.role', 'postgres', true);
    PERFORM set_config('request.jwt.claims', '{"role":"postgres"}', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);

    BEGIN
        PERFORM public.cancel_store_appointment(
            a, s.organization_id,
            md5(m || ':wrong-store')::uuid,
            'wrong scope'
        );
        RAISE EXCEPTION 'WRONG_SCOPE_CANCELLATION_ACCEPTED';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE 'Compromisso%' THEN
            RAISE;
        END IF;
        RAISE NOTICE 'WRONG_STORE_DENIED=PASS';
    END;

    IF (SELECT status FROM public.store_appointments WHERE id = a)
       IS DISTINCT FROM 'scheduled' THEN
        RAISE EXCEPTION 'UNAUTHORIZED_ATTEMPT_CHANGED_APPOINTMENT';
    END IF;
END;
$authorization$;

DO $functional$
DECLARE
    s record;
    r record;
    before_row record;
    t public.store_assistant_operational_tasks;
    q public.store_assistant_operational_task_queue;
    m text := current_setting('zion.p9_b11_24_run');
    a uuid := md5(m || ':appointment:1')::uuid;
    other_a uuid := md5(m || ':appointment:2')::uuid;
    cancelled_appointment public.store_appointments;
    previous_appointment jsonb;
    previous_control jsonb;
    replay_snapshot jsonb;
    current_snapshot jsonb;
BEGIN
    SELECT * INTO STRICT s FROM p9_b11_24_scope;

    SELECT to_jsonb(x) INTO STRICT previous_control
    FROM public.store_appointments x WHERE id = other_a;

    cancelled_appointment := public.cancel_store_appointment(
        a, s.organization_id, s.store_id,
        'P9 synthetic cancellation'
    );

    IF cancelled_appointment.status IS DISTINCT FROM 'cancelled'
       OR position('P9 synthetic cancellation'
                   IN coalesce(cancelled_appointment.notes,'')) = 0 THEN
        RAISE EXCEPTION 'APPOINTMENT_CANCELLATION_FAILED';
    END IF;

    RAISE NOTICE 'APPOINTMENT_CANCELLED=PASS';

    FOR r IN SELECT * FROM p9_b11_24_matrix ORDER BY n LOOP
        SELECT * INTO STRICT before_row
        FROM p9_b11_24_snapshot WHERE n = r.n;

        SELECT * INTO STRICT t
        FROM public.store_assistant_operational_tasks
        WHERE id = md5(m || ':task:' || r.n)::uuid;

        SELECT * INTO STRICT q
        FROM public.store_assistant_operational_task_queue
        WHERE id = md5(m || ':queue:' || r.n)::uuid;

        IF r.must_cancel THEN
            IF t.status IS DISTINCT FROM 'cancelled'
               OR t.cancelled_at IS NULL
               OR q.status IS DISTINCT FROM 'cancelled'
               OR q.processed_at IS NULL THEN
                RAISE EXCEPTION 'CORRELATED_CANCELLATION_FAILED|CASE=%', r.n;
            END IF;

            IF q.result_payload->>'sideEffectStatus'
                IS DISTINCT FROM r.expected_effect THEN
                RAISE EXCEPTION
                    'QUEUE_SIDE_EFFECT_STATUS_FAILED|CASE=%|ACTUAL=%',
                    r.n, q.result_payload->>'sideEffectStatus';
            END IF;

            IF t.task_payload->>'sideEffectStatus'
                IS DISTINCT FROM r.expected_effect THEN
                RAISE EXCEPTION
                    'TASK_SIDE_EFFECT_STATUS_FAILED|CASE=%|ACTUAL=%',
                    r.n, t.task_payload->>'sideEffectStatus';
            END IF;

            IF q.result_payload->'skipped'
                IS DISTINCT FROM to_jsonb(r.expected_effect = 'not_started') THEN
                RAISE EXCEPTION 'QUEUE_SKIPPED_FLAG_FAILED|CASE=%', r.n;
            END IF;

            RAISE NOTICE 'PASS|CASE=%|TYPE=%|EFFECT=%',
                r.n, r.task_type, r.expected_effect;
        ELSE
            IF to_jsonb(t) IS DISTINCT FROM before_row.task_before
               OR to_jsonb(q) IS DISTINCT FROM before_row.queue_before THEN
                RAISE EXCEPTION 'UNRELATED_OR_TERMINAL_ROW_CHANGED|CASE=%', r.n;
            END IF;

            RAISE NOTICE 'PASS|CASE=%|PRESERVED=%',
                r.n, r.task_status;
        END IF;
    END LOOP;

    IF (SELECT to_jsonb(x) FROM public.store_appointments x
        WHERE id = other_a) IS DISTINCT FROM previous_control THEN
        RAISE EXCEPTION 'UNRELATED_APPOINTMENT_CHANGED';
    END IF;

    SELECT to_jsonb(x) INTO STRICT previous_appointment
    FROM public.store_appointments x WHERE id = a;

    SELECT jsonb_agg(
        jsonb_build_array(
            to_jsonb(task_record),
            to_jsonb(queue_record)
        ) ORDER BY matrix_record.n
    )
    INTO replay_snapshot
    FROM p9_b11_24_matrix AS matrix_record
    JOIN public.store_assistant_operational_tasks AS task_record
      ON task_record.id =
         md5(m || ':task:' || matrix_record.n)::uuid
    JOIN public.store_assistant_operational_task_queue AS queue_record
      ON queue_record.id =
         md5(m || ':queue:' || matrix_record.n)::uuid;

    BEGIN
        PERFORM public.cancel_store_appointment(
            a, s.organization_id, s.store_id, 'replay'
        );
        RAISE EXCEPTION 'CANCELLATION_REPLAY_ACCEPTED';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE 'Este compromisso%' THEN
            RAISE;
        END IF;
    END;

    SELECT jsonb_agg(
        jsonb_build_array(
            to_jsonb(task_record),
            to_jsonb(queue_record)
        ) ORDER BY matrix_record.n
    )
    INTO current_snapshot
    FROM p9_b11_24_matrix AS matrix_record
    JOIN public.store_assistant_operational_tasks AS task_record
      ON task_record.id =
         md5(m || ':task:' || matrix_record.n)::uuid
    JOIN public.store_assistant_operational_task_queue AS queue_record
      ON queue_record.id =
         md5(m || ':queue:' || matrix_record.n)::uuid;

    IF current_snapshot IS DISTINCT FROM replay_snapshot
       OR (SELECT to_jsonb(x) FROM public.store_appointments x WHERE id = a)
           IS DISTINCT FROM previous_appointment THEN
        RAISE EXCEPTION 'REPLAY_CHANGED_TERMINAL_STATE';
    END IF;

    RAISE NOTICE 'UNRELATED_APPOINTMENT_PRESERVED=PASS';
    RAISE NOTICE 'REPLAY_WITHOUT_MUTATION=PASS';
    RAISE NOTICE 'FUNCTIONAL_MATRIX=8_OF_8_PASS';
END;
$functional$;

ROLLBACK;

SELECT 'TRANSACTION_ROLLBACK=PASS';
SET search_path = public, pg_catalog, pg_temp;
SET statement_timeout = '60s';

SELECT set_config('zion.p9_b11_24_run', :'p9_run', false);

DO $check$
DECLARE
    v_marker text := current_setting('zion.p9_b11_24_run');
    v_count integer;
    v_oid oid := 'public.cancel_store_appointment(uuid,uuid,uuid,text)'::regprocedure;
BEGIN
    IF session_user <> 'postgres' THEN
        RAISE EXCEPTION 'POSTGRES_SESSION_REQUIRED';
    END IF;

    IF md5(pg_get_functiondef(v_oid))
        IS DISTINCT FROM '0121a4bae5f0f2fc2c7108fe7674df40' THEN
        RAISE EXCEPTION 'CANONICAL_CANCEL_AUTHORITY_CHANGED';
    END IF;

    IF md5(pg_get_functiondef(
        'public.zion_resolve_request_role_internal()'::regprocedure
    )) IS DISTINCT FROM '6a822ae3b5b055568c739ca88fd12520' THEN
        RAISE EXCEPTION 'ROLE_RESOLVER_CHANGED';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_proc
        WHERE oid = v_oid
          AND pg_get_userbyid(proowner) = 'postgres'
          AND prosecdef
          AND proconfig @> ARRAY[
              'search_path=pg_catalog, public, pg_temp',
              'row_security=off'
          ]
          AND cardinality(proacl) = 3
    ) THEN
        RAISE EXCEPTION 'AUTHORITY_METADATA_MISMATCH';
    END IF;

    IF has_function_privilege('anon', v_oid, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'AUTHORITY_ACL_MISMATCH';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM (VALUES
          ('store_appointments',
           'store_appointments_guard_canonical_completion_status',
           '8a564af2b864bc46807cc70909d32e54'),
          ('store_appointments',
           'store_appointments_guard_technical_visit_commitment',
           'e3116bed7b4056587544b2dee0ac49cd'),
          ('store_appointments',
           'store_appointments_p19a_capacity_guard',
           'da73ebb0b7438cc1638bf0c63c4e0e16'),
          ('store_appointments',
           'store_appointments_validate_commercial_lifecycle_anchor',
           'a9341e229c04e7ba1fe8d6544084e8c2'),
          ('store_appointments',
           'trg_store_appointments_set_updated_at',
           '133fcf9207f28d22d1adfa0221af2280'),
          ('store_assistant_operational_tasks',
           'trg_p9_10_4_d_i4_store_assistant_operational_tasks',
           '5c49933c6cca76e33e289214f52be8ba'),
          ('store_assistant_operational_task_queue',
           'trg_p9_10_4_d_i4_store_assistant_operational_task_queue',
           '5c49933c6cca76e33e289214f52be8ba')
        ) AS expected(table_name, trigger_name, fingerprint)
        LEFT JOIN pg_trigger g
          ON g.tgrelid = to_regclass('public.' || expected.table_name)
         AND g.tgname = expected.trigger_name
        WHERE g.oid IS NULL
           OR g.tgenabled IS DISTINCT FROM 'O'
           OR md5(pg_get_functiondef(g.tgfoid))
              IS DISTINCT FROM expected.fingerprint
    ) THEN
        RAISE EXCEPTION 'CANONICAL_TRIGGER_MISMATCH';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_index
        WHERE indexrelid = to_regclass(
          'public.store_assistant_operational_tasks_handoff_operation_key_uidx'
        )
        AND indisvalid AND indisunique
    ) THEN
        RAISE EXCEPTION 'P9_B11_2_2_INDEX_NOT_PRESERVED';
    END IF;

    SELECT
        (SELECT count(*) FROM public.store_appointments
         WHERE id IN (
           SELECT md5(v_marker || ':appointment:' || i)::uuid
           FROM generate_series(1,2) i
         ))
        +
        (SELECT count(*) FROM public.store_assistant_operational_tasks
         WHERE id IN (
           SELECT md5(v_marker || ':task:' || i)::uuid
           FROM generate_series(1,8) i
         ))
        +
        (SELECT count(*) FROM public.store_assistant_operational_task_queue
         WHERE id IN (
           SELECT md5(v_marker || ':queue:' || i)::uuid
           FROM generate_series(1,8) i
         ))
    INTO v_count;

    IF v_count <> 0 THEN
        RAISE EXCEPTION 'FIXTURE_RESIDUE_FOUND: %', v_count;
    END IF;

    RAISE NOTICE 'CANONICAL_AUTHORITY=PASS';
    RAISE NOTICE 'CANONICAL_ACL=PASS';
    RAISE NOTICE 'CANONICAL_TRIGGERS=PASS';
    RAISE NOTICE 'P9_B11_2_2_INDEX=PASS';
    RAISE NOTICE 'FIXTURE_RESIDUE=0';
END;
$check$;
SELECT 'SQL_HOMOLOGATION=PASS';
