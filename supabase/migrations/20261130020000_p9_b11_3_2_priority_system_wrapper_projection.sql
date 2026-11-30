-- ZION P9 B11 3.2
-- Reinstalls the missing service-only reader without changing the priority
-- engine or the CRM reader. The previous local source used SELECT * against
-- the wider internal return type, which is incompatible with this wrapper's
-- reduced TABLE contract.

begin;

create or replace function public.p9_10_5_resolve_commercial_opportunity_priority_by_system(
  p_organization_id uuid,
  p_store_id uuid,
  p_commercial_opportunity_id uuid,
  p_as_of timestamptz
)
returns table (
  organization_id uuid,
  store_id uuid,
  commercial_opportunity_id uuid,
  lifecycle_cycle integer,
  opportunity_stage text,
  priority_band text,
  reason_codes text[],
  authority_basis jsonb,
  evaluated_as_of timestamptz
)
language plpgsql
security definer
stable
set search_path = pg_catalog, pg_temp, public
set row_security = off
as $function$
declare
  v_row record;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using
      errcode = '42501',
      message = 'P9_B11_3_2_SERVICE_ROLE_REQUIRED';
  end if;

  if p_organization_id is null
     or p_store_id is null
     or p_commercial_opportunity_id is null
     or p_as_of is null then
    raise exception using
      errcode = '22004',
      message = 'P9_B11_3_2_SCOPE_AND_AS_OF_REQUIRED';
  end if;

  -- Explicit projection is mandatory: the internal engine intentionally has
  -- a wider evidence return type than this stable system-reader contract.
  select
    engine_row.organization_id,
    engine_row.store_id,
    engine_row.commercial_opportunity_id,
    engine_row.lifecycle_cycle,
    engine_row.opportunity_stage,
    engine_row.priority_band,
    engine_row.reason_codes,
    engine_row.authority_basis,
    engine_row.evaluated_as_of
    into v_row
    from public.p9_resolve_commercial_opportunity_priority_internal(
      p_organization_id,
      p_store_id,
      p_commercial_opportunity_id,
      p_as_of
    ) engine_row;

  if not found then
    raise exception using
      errcode = '23503',
      message = 'P9_B11_3_2_PRIORITY_SCOPE_NOT_FOUND';
  end if;

  organization_id := v_row.organization_id;
  store_id := v_row.store_id;
  commercial_opportunity_id := v_row.commercial_opportunity_id;
  lifecycle_cycle := v_row.lifecycle_cycle;
  opportunity_stage := v_row.opportunity_stage;
  priority_band := v_row.priority_band;
  reason_codes := v_row.reason_codes;
  authority_basis := v_row.authority_basis;
  evaluated_as_of := v_row.evaluated_as_of;
  return next;
end;
$function$;

alter function public.p9_10_5_resolve_commercial_opportunity_priority_by_system(
  uuid, uuid, uuid, timestamptz
) owner to postgres;

revoke all on function public.p9_10_5_resolve_commercial_opportunity_priority_by_system(
  uuid, uuid, uuid, timestamptz
) from public, anon, authenticated;

grant execute on function public.p9_10_5_resolve_commercial_opportunity_priority_by_system(
  uuid, uuid, uuid, timestamptz
) to service_role;

do $postcondition$
declare
  v_definition text := pg_catalog.pg_get_functiondef(
    'public.p9_10_5_resolve_commercial_opportunity_priority_by_system(uuid,uuid,uuid,timestamptz)'::regprocedure
  );
begin
  if pg_catalog.strpos(v_definition, 'engine_row.organization_id') = 0
     or pg_catalog.strpos(v_definition, 'engine_row.evaluated_as_of') = 0
     or pg_catalog.strpos(v_definition, 'P9_B11_3_2_SERVICE_ROLE_REQUIRED') = 0
     or pg_catalog.strpos(v_definition, 'p9_resolve_commercial_opportunity_priority_internal') = 0
     or pg_catalog.strpos(v_definition, 'SELECT *') > 0 then
    raise exception using
      errcode = 'P0001',
      message = 'P9_B11_3_2_PRIORITY_WRAPPER_POSTCONDITION_FAILED';
  end if;
end;
$postcondition$;

commit;
