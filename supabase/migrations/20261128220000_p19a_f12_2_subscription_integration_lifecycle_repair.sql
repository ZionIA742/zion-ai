-- P19A F.12.3: local candidate, requires transactional homologation.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = pg_catalog, pg_temp, public;

-- Private restoration ledger: only rows actually disabled by this lifecycle.
create table if not exists public.p19a_f12_2_integration_restore_snapshot (
  integration_id uuid primary key references public.external_integrations(id) on delete cascade,
  subscription_id uuid not null references public.subscriptions(id) on delete cascade,
  organization_id uuid not null,
  store_id uuid not null
);
alter table public.p19a_f12_2_integration_restore_snapshot enable row level security;
revoke all on public.p19a_f12_2_integration_restore_snapshot from public, anon, authenticated, service_role;

-- Same tenant lock for subscription mutations and all integration mutations.
-- NOWAIT semantics prevent lock inversion with existing writers that lock rows first.
create or replace function public.p19a_f12_2_lock_subscription_tenant(p_org uuid)
returns void language plpgsql security definer
set search_path = pg_catalog, pg_temp, public as $$
begin
  if p_org is null then raise exception using errcode='22023', message='P19A_F12_2_ORG_REQUIRED'; end if;
  if not pg_try_advisory_xact_lock(hashtextextended('zion:p19a:f12:subscription:' || p_org::text, 0)) then
    raise exception using errcode='55P03', message='P19A_F12_2_LIFECYCLE_BUSY';
  end if;
end;
$$;
revoke all on function public.p19a_f12_2_lock_subscription_tenant(uuid) from public, anon, authenticated, service_role;

create or replace function public.p19a_f12_2_guard_subscription_mutation()
returns trigger language plpgsql security definer
set search_path = pg_catalog, pg_temp, public as $$
begin
  if tg_op <> 'INSERT' then perform public.p19a_f12_2_lock_subscription_tenant(old.organization_id); end if;
  if tg_op <> 'DELETE' then perform public.p19a_f12_2_lock_subscription_tenant(new.organization_id); end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.p19a_f12_2_guard_subscription_mutation() from public, anon, authenticated, service_role;
create trigger trg_p19a_f12_2_guard_subscription_mutation
before insert or update or delete on public.subscriptions
for each row execute function public.p19a_f12_2_guard_subscription_mutation();

-- Store scope changes also serialize with the tenant lifecycle.
create trigger trg_p19a_f12_2_guard_store_scope
before insert or update of organization_id or delete on public.stores
for each row execute function public.p19a_f12_2_guard_subscription_mutation();

create or replace function public.p19a_f12_2_guard_pin_mutation()
returns trigger language plpgsql security definer
set search_path = pg_catalog, pg_temp, public as $$
begin
  if tg_op <> 'INSERT' then
    perform public.p19a_f12_2_lock_subscription_tenant(old.organization_id);
    delete from public.p19a_f12_2_integration_restore_snapshot where integration_id=old.external_integration_id;
  end if;
  if tg_op <> 'DELETE' then
    perform public.p19a_f12_2_lock_subscription_tenant(new.organization_id);
    delete from public.p19a_f12_2_integration_restore_snapshot where integration_id=new.external_integration_id;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.p19a_f12_2_guard_pin_mutation() from public, anon, authenticated, service_role;
create trigger trg_p19a_f12_2_guard_pin_mutation
before insert or update or delete on public.whatsapp_phone_security_secrets
for each row execute function public.p19a_f12_2_guard_pin_mutation();

create or replace function public.p19a_f12_2_guard_active_external_integration()
returns trigger language plpgsql security definer
set search_path = pg_catalog, pg_temp, public as $$
begin
  if tg_op <> 'INSERT' then
    perform public.p19a_f12_2_lock_subscription_tenant(old.organization_id);
    -- Any subsequent mutation invalidates the snapshot, including an explicit
    -- repeated disconnect. Suspension writes a new snapshot AFTER its update.
    delete from public.p19a_f12_2_integration_restore_snapshot where integration_id=old.id;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  perform public.p19a_f12_2_lock_subscription_tenant(new.organization_id);
  if new.is_active is true then
    if not exists (select 1 from public.stores s where s.id=new.store_id and s.organization_id=new.organization_id)
       or (select count(*) from public.subscriptions s where s.organization_id=new.organization_id) <> 1
       or not exists (select 1 from public.subscriptions s where s.organization_id=new.organization_id and s.status::text='active') then
      raise exception using errcode='55000', message='P19A_F12_2_INTEGRATION_ACTIVATION_REQUIRES_ACTIVE_SUBSCRIPTION';
    end if;
    if new.provider='whatsapp' then
      if nullif(btrim(new.phone_number_id),'') is null then
        raise exception using errcode='22023', message='P19A_F12_2_PHONE_REQUIRED';
      end if;
      if not pg_try_advisory_xact_lock(hashtextextended('zion:p19a:f12:phone:' || btrim(new.phone_number_id),0)) then
        raise exception using errcode='55P03', message='P19A_F12_2_PHONE_BUSY';
      end if;
      if exists (select 1 from public.external_integrations x where x.id is distinct from new.id and x.provider='whatsapp' and x.is_active is true and (x.phone_number_id=new.phone_number_id or x.store_id=new.store_id)) then
        raise exception using errcode='23505', message='P19A_F12_2_ACTIVE_WHATSAPP_CONFLICT';
      end if;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.p19a_f12_2_guard_active_external_integration() from public, anon, authenticated, service_role;
create trigger trg_p19a_f12_2_guard_active_external_integration
before insert or update or delete on public.external_integrations
for each row execute function public.p19a_f12_2_guard_active_external_integration();

create or replace function public.zion_admin_transition_store_subscription_state_by_system(
  p_organization_id uuid, p_store_id uuid, p_action text
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, pg_temp, public as $$
declare
  v_subscription public.subscriptions%rowtype;
  v_previous_status text;
  v_next_status text;
  v_disabled_count integer := 0;
  v_reactivated_count integer := 0;
  v_ids uuid[];
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode='42501', message='P19A_F12_2_SERVICE_ROLE_REQUIRED';
  end if;
  if p_action is null or p_action not in ('suspend','reactivate') then
    raise exception using errcode='22023', message='P19A_F12_2_ACTION_INVALID';
  end if;
  perform public.p19a_f12_2_lock_subscription_tenant(p_organization_id);
  perform 1 from public.stores s where s.id=p_store_id and s.organization_id=p_organization_id for update;
  if not found then raise exception using errcode='42501', message='P19A_F12_2_STORE_SCOPE_INVALID'; end if;
  -- The published API targets a store, but subscriptions belong to tenants.
  -- Do not silently suspend/reactivate other stores of a multi-store tenant.
  if (select count(*) from public.stores s where s.organization_id=p_organization_id) <> 1 then
    raise exception using errcode='55000', message='P19A_F12_2_MULTISTORE_SCOPE_REQUIRES_POLICY';
  end if;
  if (select count(*) from public.subscriptions s where s.organization_id=p_organization_id) <> 1 then
    raise exception using errcode='55000', message='P19A_F12_2_SUBSCRIPTION_NOT_CANONICAL';
  end if;
  select s.* into strict v_subscription from public.subscriptions s where s.organization_id=p_organization_id for update;
  v_previous_status := v_subscription.status::text;
  if p_action='suspend' then
    if v_previous_status is distinct from 'active' then raise exception using errcode='55000', message='P19A_F12_2_SUBSCRIPTION_STATUS_NOT_ACTIVE'; end if;
    delete from public.p19a_f12_2_integration_restore_snapshot where organization_id=p_organization_id and store_id=p_store_id;
    select coalesce(array_agg(i.id),array[]::uuid[]) into v_ids
      from public.external_integrations i where i.organization_id=p_organization_id and i.store_id=p_store_id and i.is_active is true and i.status='active';
    update public.external_integrations i set is_active=false, updated_at=clock_timestamp()
      where i.organization_id=p_organization_id and i.store_id=p_store_id and i.is_active is true;
    get diagnostics v_disabled_count=row_count;
    insert into public.p19a_f12_2_integration_restore_snapshot(integration_id,subscription_id,organization_id,store_id)
      select unnest(v_ids),v_subscription.id,p_organization_id,p_store_id;
    update public.subscriptions set status='suspended', suspended_at=clock_timestamp() where id=v_subscription.id and organization_id=p_organization_id;
    if not found then raise exception using errcode='55000', message='P19A_F12_2_SUBSCRIPTION_UPDATE_FAILED'; end if;
    v_next_status := 'suspended';
  else
    if v_previous_status is distinct from 'suspended' then raise exception using errcode='55000', message='P19A_F12_2_SUBSCRIPTION_STATUS_NOT_SUSPENDED'; end if;
    update public.subscriptions set status='active' where id=v_subscription.id and organization_id=p_organization_id;
    if not found then raise exception using errcode='55000', message='P19A_F12_2_SUBSCRIPTION_UPDATE_FAILED'; end if;
    -- Materialize eligible IDs before UPDATE: its trigger consumes snapshots.
    select coalesce(array_agg(i.id),array[]::uuid[]) into v_ids
      from public.external_integrations i join public.p19a_f12_2_integration_restore_snapshot snap on snap.integration_id=i.id
      where snap.subscription_id=v_subscription.id and snap.organization_id=p_organization_id and snap.store_id=p_store_id
        and i.organization_id=p_organization_id and i.store_id=p_store_id and i.is_active is false and i.status='active'
        and (i.provider <> 'whatsapp' or (
          nullif(btrim(i.phone_number_id),'') is not null and nullif(btrim(i.whatsapp_business_account_id),'') is not null
          and nullif(btrim(i.access_token),'') is not null and i.metadata->>'pin_activation_pending' is distinct from 'true'
          and not exists (select 1 from public.whatsapp_phone_security_secrets pin where pin.external_integration_id=i.id and pin.status='pending')
          and not exists (select 1 from public.external_integrations x where x.id<>i.id and x.provider='whatsapp' and x.is_active is true and (x.phone_number_id=i.phone_number_id or x.store_id=i.store_id))
          and (select count(*) from public.p19a_f12_2_integration_restore_snapshot ss join public.external_integrations xx on xx.id=ss.integration_id where ss.subscription_id=v_subscription.id and ss.store_id=p_store_id and xx.provider='whatsapp')=1
        ));
    update public.external_integrations i set is_active=true, updated_at=clock_timestamp()
      where i.organization_id=p_organization_id and i.store_id=p_store_id and i.id=any(v_ids) and i.is_active is false;
    get diagnostics v_reactivated_count=row_count;
    delete from public.p19a_f12_2_integration_restore_snapshot where organization_id=p_organization_id and store_id=p_store_id;
    v_next_status := 'active';
  end if;
  return jsonb_build_object('subscription_id',v_subscription.id,'organization_id',p_organization_id,'store_id',p_store_id,'action',p_action,'previous_status',v_previous_status,'subscription_status',v_next_status,'integrations_disabled',v_disabled_count,'integrations_reactivated',v_reactivated_count);
end;
$$;
revoke all on function public.zion_admin_transition_store_subscription_state_by_system(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.zion_admin_transition_store_subscription_state_by_system(uuid,uuid,text) to service_role;

create or replace function public.get_active_whatsapp_integration_for_external_send_by_system(
  p_organization_id uuid,
  p_store_id uuid
)
returns table(
  access_token text,
  phone_number_id text
)
language sql
stable
security definer
set search_path to 'pg_catalog', 'pg_temp', 'public'
set row_security to 'off'
as $function$
  with active_subscription as (
    select subscription_row.organization_id
    from public.subscriptions subscription_row
    where subscription_row.organization_id = p_organization_id
    group by subscription_row.organization_id
    having count(*) = 1
       and count(*) filter (where subscription_row.status::text = 'active') = 1
  ), eligible_integration as (
    select
      integration_row.access_token,
      pg_catalog.btrim(integration_row.phone_number_id) as phone_number_id,
      pg_catalog.count(*) over () as eligible_count
    from public.external_integrations integration_row
    join active_subscription
      on active_subscription.organization_id = integration_row.organization_id
    where integration_row.organization_id = p_organization_id
      and integration_row.store_id = p_store_id
      and integration_row.provider = 'whatsapp'
      and integration_row.is_active = true
      and integration_row.status = 'active'
      and nullif(pg_catalog.btrim(coalesce(integration_row.phone_number_id, '')), '') is not null
      and nullif(btrim(integration_row.access_token),'') is not null
      and integration_row.metadata->>'pin_activation_pending' is distinct from 'true'
      and not exists (select 1 from public.whatsapp_phone_security_secrets pin where pin.external_integration_id=integration_row.id and pin.status='pending')
  )
  select eligible_integration.access_token, eligible_integration.phone_number_id
  from eligible_integration
  where eligible_integration.eligible_count = 1;
$function$;

alter function public.get_active_whatsapp_integration_for_external_send_by_system(uuid, uuid)
  owner to postgres;
revoke all on function public.get_active_whatsapp_integration_for_external_send_by_system(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.get_active_whatsapp_integration_for_external_send_by_system(uuid, uuid)
  to service_role;


commit;
