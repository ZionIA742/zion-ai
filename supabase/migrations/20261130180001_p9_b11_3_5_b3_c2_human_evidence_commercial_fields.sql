begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = pg_catalog, pg_temp, public, auth;

alter table public.commercial_human_decision_evidence
  drop constraint p9_human_evidence_field_chk;

alter table public.commercial_human_decision_evidence
  add constraint p9_human_evidence_field_chk
  check (
    (decision_domain = 'crm_stage' and decision_field = 'stage')
    or (
      decision_domain = 'commercial_facts'
      and decision_field in (
        'need_summary', 'interested_product_reference', 'space_text',
        'requested_area_m2', 'location_text', 'preferred_period_text',
        'budget_text', 'decision_context', 'installation_interest',
        'payment_interest', 'technical_visit_interest',
        'customer_preferences_text', 'relevant_objection_text',
        'customer_address_text', 'customer_city', 'customer_state_code',
        'on_site_measurement_required', 'measurements_confirmation_required'
      )
    )
    or (decision_domain = 'proposal' and decision_field in ('proposal', 'total_value', 'currency', 'version'))
    or (decision_domain = 'products' and decision_field in ('product', 'quantity', 'unit_value', 'total_value'))
    or (decision_domain = 'commitments' and decision_field in ('commitment', 'scheduled_at', 'description'))
    or (decision_domain = 'opportunity' and decision_field = 'selected_opportunity')
  );

do $postconditions$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint c
    join pg_catalog.pg_class r on r.oid = c.conrelid
    join pg_catalog.pg_namespace n on n.oid = r.relnamespace
    where n.nspname = 'public'
      and r.relname = 'commercial_human_decision_evidence'
      and c.conname = 'p9_human_evidence_field_chk'
      and c.convalidated is true
      and pg_catalog.pg_get_constraintdef(c.oid) like '%customer_address_text%'
      and pg_catalog.pg_get_constraintdef(c.oid) like '%measurements_confirmation_required%'
  ) then
    raise exception using errcode = 'P0001',
      message = 'P9_B11_3_5_B3_C2_CONSTRAINT_POSTCONDITION_FAILED';
  end if;
end;
$postconditions$;

commit;
