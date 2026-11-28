-- ZION P9 B11 2.4
-- A cancelled appointment invalidates only its appointment-bound operational
-- tasks and queues. Completed/cancelled task history is never reopened.

BEGIN;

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

COMMIT;
