begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = pg_catalog, pg_temp, public, auth;

-- Reconciled from the canonical 20261126110000 definitions. The only semantic
-- change is fail-closed evidence registration for unknown exceptions.
do $preconditions$
declare
  v_legacy oid := pg_catalog.to_regprocedure('public.write_commercial_opportunity_qualification_fact_by_user(uuid,uuid,uuid,text,text,jsonb,uuid,uuid,boolean)');
  v_cas oid := pg_catalog.to_regprocedure('public.write_commercial_qualification_fact_by_user_if_current(uuid,uuid,uuid,text,text,jsonb,uuid,uuid,uuid,boolean)');
  v_legacy_md5 text;
  v_cas_md5 text;
begin
  select md5(pg_catalog.pg_get_functiondef(p.oid)) into v_legacy_md5 from pg_catalog.pg_proc p where p.oid = v_legacy;
  select md5(pg_catalog.pg_get_functiondef(p.oid)) into v_cas_md5 from pg_catalog.pg_proc p where p.oid = v_cas;
  if v_legacy is null or v_cas is null
     or v_legacy_md5 <> 'd152dfe7cb10807cd5af45ea50e2f4ce'
     or v_cas_md5 <> '672fd29eca06a72065085b2ba317db81' then
    raise exception using errcode = 'P0001', message = 'P9_B11_3_5_B3_C3_BASELINE_DEFINITION_DRIFT';
  end if;
end;
$preconditions$;

create or replace function public.write_commercial_opportunity_qualification_fact_by_user(
  p_request_organization_id uuid,
  p_store_id uuid,
  p_commercial_opportunity_id uuid,
  p_operation_key text,
  p_fact_key text,
  p_value_json jsonb,
  p_source_message_id uuid default null,
  p_source_conversation_id uuid default null,
  p_resolves_conflict boolean default false
)
returns table (
  commercial_opportunity_id uuid,
  fact_key text,
  event_id uuid,
  current_last_event_id uuid,
  current_state text,
  current_value_json jsonb,
  normalized_value_text text,
  value_kind text,
  conflict_values_json jsonb,
  changed boolean,
  outcome text,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp, public
set row_security = off
as $function$
declare
  v_user_id uuid := auth.uid();
  v_request_role text := auth.role();
  v_result record;
  v_conversation_id uuid;
  v_ledger_sqlstate text;
begin
  if v_user_id is null or v_request_role is distinct from 'authenticated' then
    raise exception using
      errcode = '42501',
      message = 'qualification fact write by user is not authorized';
  end if;

  if not exists (
    select 1
    from public.memberships membership_row
    where membership_row.organization_id = p_request_organization_id
      and membership_row.user_id = v_user_id
      and membership_row.is_active is true
  ) then
    raise exception using
      errcode = '42501',
      message = 'qualification fact write by user is not authorized';
  end if;

  select * into v_result
  from public.apply_commercial_opportunity_qualification_fact_internal(
    p_request_organization_id,
    p_store_id,
    p_commercial_opportunity_id,
    p_operation_key,
    p_fact_key,
    p_value_json,
    'confirmed',
    'crm_manual',
    p_source_message_id,
    p_source_conversation_id,
    ('user:' || v_user_id::text),
    p_resolves_conflict
  );

  select opportunity_row.primary_conversation_id into v_conversation_id
  from public.commercial_opportunities opportunity_row
  where opportunity_row.id = p_commercial_opportunity_id;
  if v_conversation_id is not null then
    begin
      perform public.record_human_qualification_decision_evidence_internal(
        p_request_organization_id, p_store_id, v_conversation_id,
        p_commercial_opportunity_id, v_user_id, p_operation_key,
        v_result.event_id, v_result.fact_key, p_value_json
      );
    exception when others then
      raise;
    end;
  end if;

  return query select v_result.commercial_opportunity_id, v_result.fact_key,
    v_result.event_id, v_result.current_last_event_id, v_result.current_state,
    v_result.current_value_json, v_result.normalized_value_text, v_result.value_kind,
    v_result.conflict_values_json, v_result.changed, v_result.outcome, v_result.updated_at;
end;
$function$;

alter function public.write_commercial_opportunity_qualification_fact_by_user(uuid,uuid,uuid,text,text,jsonb,uuid,uuid,boolean) owner to postgres;
revoke all on function public.write_commercial_opportunity_qualification_fact_by_user(uuid,uuid,uuid,text,text,jsonb,uuid,uuid,boolean) from public, anon, authenticated, service_role;

create or replace function public.write_commercial_qualification_fact_by_user_if_current(
  p_request_organization_id uuid,
  p_store_id uuid,
  p_commercial_opportunity_id uuid,
  p_operation_key text,
  p_fact_key text,
  p_value_json jsonb,
  p_expected_last_event_id uuid,
  p_source_message_id uuid default null,
  p_source_conversation_id uuid default null,
  p_resolves_conflict boolean default false
)
returns table (
  commercial_opportunity_id uuid,
  fact_key text,
  event_id uuid,
  current_last_event_id uuid,
  current_state text,
  current_value_json jsonb,
  normalized_value_text text,
  value_kind text,
  conflict_values_json jsonb,
  changed boolean,
  outcome text,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp, public, auth
set row_security = off
as $function$
declare
  v_user_id uuid := auth.uid();
  v_request_role text := auth.role();
  v_result record;
  v_conversation_id uuid;
  v_ledger_sqlstate text;
begin
  if v_user_id is null or v_request_role is distinct from 'authenticated' then
    raise exception using errcode = '42501', message = 'qualification fact write by user is not authorized';
  end if;

  if not exists (
    select 1
    from public.memberships membership_row
    where membership_row.organization_id = p_request_organization_id
      and membership_row.user_id = v_user_id
      and membership_row.is_active is true
  ) then
    raise exception using errcode = '42501', message = 'qualification fact write by user is not authorized';
  end if;

  select * into v_result
  from public.apply_commercial_qualification_fact_internal_if_current(
    p_request_organization_id,
    p_store_id,
    p_commercial_opportunity_id,
    p_operation_key,
    p_fact_key,
    p_value_json,
    'confirmed',
    'crm_manual',
    p_source_message_id,
    p_source_conversation_id,
    ('user:' || v_user_id::text),
    p_resolves_conflict,
    p_expected_last_event_id
  );

  -- Evidence is append-only and must not turn an idempotent replay into a
  -- duplicate-key failure.
  if v_result.changed is true then
    select opportunity_row.primary_conversation_id
    into v_conversation_id
    from public.commercial_opportunities opportunity_row
    where opportunity_row.id = p_commercial_opportunity_id;

    if v_conversation_id is not null then
      begin
        perform public.record_human_qualification_decision_evidence_internal(
          p_request_organization_id,
          p_store_id,
          v_conversation_id,
          p_commercial_opportunity_id,
          v_user_id,
          p_operation_key,
          v_result.event_id,
          v_result.fact_key,
          p_value_json
        );
      exception when others then
        raise;
      end;
    end if;
  end if;

  return query
  select v_result.commercial_opportunity_id, v_result.fact_key,
    v_result.event_id, v_result.current_last_event_id, v_result.current_state,
    v_result.current_value_json, v_result.normalized_value_text, v_result.value_kind,
    v_result.conflict_values_json, v_result.changed, v_result.outcome, v_result.updated_at;
end;
$function$;

alter function public.write_commercial_qualification_fact_by_user_if_current(uuid,uuid,uuid,text,text,jsonb,uuid,uuid,uuid,boolean) owner to postgres;
revoke all on function public.write_commercial_qualification_fact_by_user_if_current(uuid,uuid,uuid,text,text,jsonb,uuid,uuid,uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function public.write_commercial_qualification_fact_by_user_if_current(uuid,uuid,uuid,text,text,jsonb,uuid,uuid,uuid,boolean) to authenticated;

do $postconditions$
declare
  v_legacy oid := pg_catalog.to_regprocedure('public.write_commercial_opportunity_qualification_fact_by_user(uuid,uuid,uuid,text,text,jsonb,uuid,uuid,boolean)');
  v_cas oid := pg_catalog.to_regprocedure('public.write_commercial_qualification_fact_by_user_if_current(uuid,uuid,uuid,text,text,jsonb,uuid,uuid,uuid,boolean)');
begin
  if pg_catalog.pg_get_userbyid((select proowner from pg_catalog.pg_proc where oid = v_legacy)) <> 'postgres'
     or pg_catalog.pg_get_userbyid((select proowner from pg_catalog.pg_proc where oid = v_cas)) <> 'postgres'
     or not (select prosecdef from pg_catalog.pg_proc where oid = v_legacy)
     or not (select prosecdef from pg_catalog.pg_proc where oid = v_cas)
     or not exists (select 1 from pg_catalog.pg_proc where oid = v_legacy
                    and 'search_path=pg_catalog, pg_temp, public' = any(proconfig)
                    and 'row_security=off' = any(proconfig))
     or not exists (select 1 from pg_catalog.pg_proc where oid = v_cas
                    and 'search_path=pg_catalog, pg_temp, public, auth' = any(proconfig)
                    and 'row_security=off' = any(proconfig))
     or pg_catalog.strpos(pg_catalog.pg_get_functiondef(v_legacy), 'exception when others then') = 0
     or pg_catalog.strpos(pg_catalog.pg_get_functiondef(v_cas), 'exception when others then') = 0
     or pg_catalog.strpos(pg_catalog.pg_get_functiondef(v_legacy), 'get stacked diagnostics') > 0
     or pg_catalog.strpos(pg_catalog.pg_get_functiondef(v_cas), 'get stacked diagnostics') > 0
     or pg_catalog.has_function_privilege('public', v_legacy, 'EXECUTE')
     or pg_catalog.has_function_privilege('anon', v_legacy, 'EXECUTE')
     or pg_catalog.has_function_privilege('authenticated', v_legacy, 'EXECUTE')
     or pg_catalog.has_function_privilege('service_role', v_legacy, 'EXECUTE')
     or not pg_catalog.has_function_privilege('authenticated', v_cas, 'EXECUTE')
     or pg_catalog.has_function_privilege('public', v_cas, 'EXECUTE')
     or pg_catalog.has_function_privilege('anon', v_cas, 'EXECUTE')
     or pg_catalog.has_function_privilege('service_role', v_cas, 'EXECUTE') then
    raise exception using errcode = 'P0001', message = 'P9_B11_3_5_B3_C3_POSTCONDITION_FAILED';
  end if;
end;
$postconditions$;

commit;
