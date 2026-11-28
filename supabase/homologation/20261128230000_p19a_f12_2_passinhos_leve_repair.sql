-- F.12.3 candidate: exact incident binding. Rollback only.
-- Requires review of the lifecycle locking contract and current Meta validation.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog, pg_temp, public;

do $repair$
declare
  v_org constant uuid := '8d7eebab-13e8-4503-a2fc-a4f049b5b9f5';
  v_store constant uuid := 'cfa26c3a-4344-4a84-bbed-2c9f1442620e';
  v_integration constant uuid := 'f0d4bd68-d9bb-49fb-a12d-3054cf548651';
  v_subscription constant uuid := '16522d09-34f1-4607-8d81-d15ff3a3282d';
  v_changed integer;
begin
  perform public.p19a_f12_2_lock_subscription_tenant(v_org);
  perform 1 from public.stores where id = v_store and organization_id = v_org for update;
  if not found then raise exception 'PASSINHOS_STORE_SCOPE_INVALID'; end if;
  perform 1 from public.subscriptions where organization_id = v_org for update;
  if (select count(*) from public.subscriptions where organization_id = v_org) <> 1
     or not exists (select 1 from public.subscriptions where organization_id = v_org and id = v_subscription and status::text = 'active') then
    raise exception 'PASSINHOS_SUBSCRIPTION_NOT_CANONICAL_ACTIVE';
  end if;
  update public.external_integrations i
     set is_active = true, updated_at = clock_timestamp()
   where i.id = v_integration and i.organization_id = v_org and i.store_id = v_store
     and i.provider = 'whatsapp' and i.status = 'active' and i.is_active is false
     and i.phone_number_id = '379481835254336'
     and i.whatsapp_business_account_id = '362674480268541'
     and i.metadata ->> 'connection_mode' = 'business_app_coexistence'
     and i.metadata ->> 'pin_activation_pending' is distinct from 'true'
     and nullif(btrim(i.access_token), '') is not null
     and i.updated_at = '2026-11-26T16:21:44.650906+00:00'::timestamptz
     and not exists (select 1 from public.whatsapp_phone_security_secrets p where p.external_integration_id = i.id and p.status = 'pending')
     and not exists (select 1 from public.external_integrations x where x.id <> i.id and x.provider = 'whatsapp' and x.is_active is true and (x.phone_number_id = i.phone_number_id or x.store_id = i.store_id));
  get diagnostics v_changed = row_count;
  if v_changed <> 1 then raise exception 'PASSINHOS_REPAIR_EXPECTED_ONE_ROW'; end if;
end;
$repair$;
select id, status, is_active, metadata ->> 'connection_mode' as connection_mode
from public.external_integrations where id = 'f0d4bd68-d9bb-49fb-a12d-3054cf548651';
rollback;
