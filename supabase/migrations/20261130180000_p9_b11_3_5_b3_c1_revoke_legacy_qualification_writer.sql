begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = pg_catalog, pg_temp, public, auth;

-- The CRM uses the CAS wrapper.  The legacy nine-argument human writer has no
-- remaining production caller and must not remain a second public authority.
alter function public.write_commercial_opportunity_qualification_fact_by_user(
  uuid, uuid, uuid, text, text, jsonb, uuid, uuid, boolean
) owner to postgres;
revoke all on function public.write_commercial_opportunity_qualification_fact_by_user(
  uuid, uuid, uuid, text, text, jsonb, uuid, uuid, boolean
) from public, anon, authenticated, service_role;

do $postconditions$
declare
  v_legacy oid := pg_catalog.to_regprocedure(
    'public.write_commercial_opportunity_qualification_fact_by_user(uuid,uuid,uuid,text,text,jsonb,uuid,uuid,boolean)'
  );
  v_cas oid := pg_catalog.to_regprocedure(
    'public.write_commercial_qualification_fact_by_user_if_current(uuid,uuid,uuid,text,text,jsonb,uuid,uuid,uuid,boolean)'
  );
begin
  if v_legacy is null
     or pg_catalog.pg_get_userbyid((select proowner from pg_catalog.pg_proc where oid = v_legacy)) <> 'postgres'
     or pg_catalog.has_function_privilege('public', v_legacy, 'EXECUTE')
     or pg_catalog.has_function_privilege('anon', v_legacy, 'EXECUTE')
     or pg_catalog.has_function_privilege('authenticated', v_legacy, 'EXECUTE')
     or pg_catalog.has_function_privilege('service_role', v_legacy, 'EXECUTE')
     or v_cas is null
     or not pg_catalog.has_function_privilege('authenticated', v_cas, 'EXECUTE')
     or pg_catalog.has_function_privilege('public', v_cas, 'EXECUTE')
     or pg_catalog.has_function_privilege('anon', v_cas, 'EXECUTE')
     or pg_catalog.has_function_privilege('service_role', v_cas, 'EXECUTE') then
    raise exception using errcode = 'P0001',
      message = 'P9_B11_3_5_B3_C1_AUTHORITY_POSTCONDITION_FAILED';
  end if;
  if pg_catalog.pg_get_functiondef(v_legacy) is null
     or pg_catalog.pg_get_functiondef(v_cas) is null then
    raise exception using errcode = 'P0001',
      message = 'P9_B11_3_5_B3_C1_DEFINITION_MISSING';
  end if;
end;
$postconditions$;

commit;
