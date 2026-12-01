begin;

-- P19-A F.12.14-K
-- Trusted Meta webhook ingress: the conversation fence, human message and
-- worker inbox row are one transaction.  The existing insert_message,
-- takeover and release authorities remain canonical.

alter table public.conversation_pending_human_echoes
  add column if not exists message_id uuid,
  add column if not exists inbox_id uuid,
  add column if not exists last_error text;

create index if not exists conversation_pending_human_echoes_message_idx
  on public.conversation_pending_human_echoes(organization_id, store_id, message_id)
  where message_id is not null;

create or replace function public.persist_human_echo_at_trusted_ingress_by_system(
  p_organization_id uuid,
  p_store_id uuid,
  p_phone_number_id text,
  p_display_phone_number text,
  p_message jsonb,
  p_payload jsonb,
  p_external_event_id text,
  p_received_at timestamptz default clock_timestamp()
)
returns table (
  status text,
  message_id uuid,
  conversation_id uuid,
  inbox_id uuid
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp, public
set row_security = off
as $function$
declare
  v_message_id text := nullif(btrim(coalesce(p_message ->> 'id', '')), '');
  v_from text := regexp_replace(coalesce(p_message ->> 'from', ''), '[^0-9]+', '', 'g');
  v_to text := regexp_replace(coalesce(p_message ->> 'to', ''), '[^0-9]+', '', 'g');
  v_business text := regexp_replace(coalesce(p_display_phone_number, ''), '[^0-9]+', '', 'g');
  v_type text := lower(btrim(coalesce(p_message ->> 'type', 'text')));
  v_body text := nullif(btrim(coalesce(p_message #>> '{text,body}', '')), '');
  v_message_at timestamptz := clock_timestamp();
  v_thread record;
  v_lease public.conversation_human_takeover_leases%rowtype;
  v_existing public.conversation_pending_human_echoes%rowtype;
  v_stale_id uuid;
  v_message public.messages%rowtype;
  v_inbox public.channel_whatsapp_inbox%rowtype;
  v_metadata jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'P19A_F12_14_K_SERVICE_ROLE_REQUIRED';
  end if;
  if p_organization_id is null or p_store_id is null
     or nullif(btrim(coalesce(p_phone_number_id, '')), '') is null
     or v_message_id is null or p_message is null
     or coalesce(p_payload ->> 'event_kind', '') <> 'message_echo'
     or coalesce(p_payload ->> 'source', '') <> 'meta_whatsapp_webhook' then
    raise exception using errcode = '22023', message = 'P19A_F12_14_K_INVALID_ECHO_PAYLOAD';
  end if;
  if v_from = '' or v_to = '' or v_business = '' or v_from <> v_business then
    raise exception using errcode = '22023', message = 'P19A_F12_14_K_ECHO_IDENTITY_MISMATCH';
  end if;
  if not exists (
    select 1 from public.external_integrations i
    where i.organization_id = p_organization_id and i.store_id = p_store_id
      and i.provider = 'whatsapp' and i.phone_number_id = p_phone_number_id
      and i.is_active = true and i.status = 'active'
      and regexp_replace(coalesce(i.display_phone_number, ''), '[^0-9]+', '', 'g') = v_business
  ) then
    raise exception using errcode = '42501', message = 'P19A_F12_14_K_INTEGRATION_SCOPE_MISMATCH';
  end if;
  begin
    if nullif(btrim(coalesce(p_message ->> 'timestamp', '')), '') is not null then
      v_message_at := to_timestamp((p_message ->> 'timestamp')::double precision);
    end if;
  exception when others then
    raise exception using errcode = '22023', message = 'P19A_F12_14_K_INVALID_MESSAGE_TIMESTAMP';
  end;

  -- This is the canonical tenant/customer resolver and its advisory/row locks.
  select * into v_thread
    from public.resolve_whatsapp_inbound_thread_by_system(
      p_organization_id, p_store_id, v_to, null
    );
  if v_thread.conversation_id is null or v_thread.lead_id is null then
    raise exception using errcode = '42501', message = 'P19A_F12_14_K_CUSTOMER_SCOPE_MISMATCH';
  end if;

  -- Acquire the canonical conversation advisory lock before the conversation
  -- row lock.  This is the global order used by insert_message and the
  -- original external-send authority.
  perform public.private_acquire_sales_contract_conversation_xact_lock(
    v_thread.conversation_id
  );

  perform 1 from public.conversations c
   join public.leads l on l.id = c.lead_id
    and l.organization_id = p_organization_id and l.store_id = p_store_id
   where c.id = v_thread.conversation_id and c.organization_id = p_organization_id
   for update of c;
  if not found then
    raise exception using errcode = '42501', message = 'P19A_F12_14_K_CONVERSATION_SCOPE_MISMATCH';
  end if;

  select * into v_existing
    from public.conversation_pending_human_echoes e
   where e.organization_id = p_organization_id and e.store_id = p_store_id
     and e.conversation_id = v_thread.conversation_id
     and e.external_message_id = v_message_id
   for update;
  if found then
    select * into v_inbox from public.channel_whatsapp_inbox i
     where i.organization_id = p_organization_id and i.store_id = p_store_id
       and i.id = v_existing.inbox_id;
    status := case when v_existing.status = 'pending' then 'duplicate_pending' else 'duplicate_completed' end;
    message_id := v_existing.message_id; conversation_id := v_existing.conversation_id; inbox_id := v_inbox.id;
    return next; return;
  end if;

  select * into v_lease from public.conversation_human_takeover_leases l
   where l.conversation_id = v_thread.conversation_id
     and l.organization_id = p_organization_id and l.store_id = p_store_id
   for update;

  if found and v_lease.released_at is not null and v_message_at <= v_lease.released_at then
    v_body := coalesce(v_body,
      case when v_type = 'audio' then 'Funcionário enviou um áudio.'
           when v_type in ('text','image','video','document','location','contacts','interactive','button')
             then 'Funcionário enviou uma mensagem do tipo ' || v_type || '.'
           else 'Funcionário enviou uma mensagem não suportada (' || v_type || ').' end);
    v_metadata := jsonb_build_object(
      'source','meta_whatsapp_webhook','origin','whatsapp_business_app',
      'event_kind','message_echo_historical','historical_after_release',true,
      'external_event_id',coalesce(nullif(btrim(p_external_event_id), ''), 'message:' || v_message_id),
      'phone_number_id',p_phone_number_id,'display_phone_number',p_display_phone_number,
      'whatsapp_from',p_message ->> 'from','whatsapp_to',p_message ->> 'to',
      'human_activity_key',v_message_id,'human_activity_at',v_message_at,
      'original_message_type',v_type,'media_origin','human','ingress_fence','p19a_f12_14_k');
    insert into public.conversation_pending_human_echoes(
      organization_id, store_id, conversation_id, external_message_id, message_at, status
    ) values (p_organization_id, p_store_id, v_thread.conversation_id, v_message_id, v_message_at, 'stale_historical')
    returning id into v_stale_id;
    -- Historical echoes remain durable human activity, but the distinct event
    -- kind prevents the canonical writer from reopening a released takeover.
    select * into v_message from public.insert_message(
      v_thread.conversation_id, 'human', 'outgoing', 'text', v_body, v_message_id, null, v_metadata
    );
    insert into public.channel_whatsapp_inbox(
      organization_id, store_id, provider, external_event_id, payload, processed_at, processing_error
    ) values (
      p_organization_id, p_store_id, 'meta', coalesce(nullif(btrim(p_external_event_id), ''), 'message:' || v_message_id),
      p_payload, null, 'human_echo_historical_after_release'
    ) returning * into v_inbox;
    update public.conversation_pending_human_echoes
       set message_id = v_message.id, inbox_id = v_inbox.id, completed_at = clock_timestamp()
     where id = v_stale_id;
    status := 'stale_historical'; message_id := v_message.id; conversation_id := v_thread.conversation_id; inbox_id := v_inbox.id;
    return next; return;
  end if;

  v_body := coalesce(v_body,
    case when v_type = 'audio' then 'Funcionário enviou um áudio.'
         when v_type in ('text','image','video','document','location','contacts','interactive','button')
           then 'Funcionário enviou uma mensagem do tipo ' || v_type || '.'
         else 'Funcionário enviou uma mensagem não suportada (' || v_type || ').' end);
  v_metadata := jsonb_build_object(
    'source','meta_whatsapp_webhook','origin','whatsapp_business_app','event_kind','message_echo',
    'external_event_id',coalesce(nullif(btrim(p_external_event_id), ''), 'message:' || v_message_id),
    'phone_number_id',p_phone_number_id,'display_phone_number',p_display_phone_number,
    'whatsapp_from',p_message ->> 'from','whatsapp_to',p_message ->> 'to',
    'human_activity_key',v_message_id,'human_activity_at',v_message_at,
    'original_message_type',v_type,'media_origin','human','ingress_fence','p19a_f12_14_k');

  insert into public.conversation_pending_human_echoes(
    organization_id, store_id, conversation_id, external_message_id, message_at, status
  ) values (p_organization_id, p_store_id, v_thread.conversation_id, v_message_id, v_message_at, 'pending');

  perform public.record_human_takeover_activity_by_system(
    p_organization_id, p_store_id, v_thread.conversation_id, v_message_id, v_message_at::text
  );
  -- insert_message remains the canonical message writer.  The trusted ingress
  -- transition is explicit because production insert_message only transitions
  -- panel-originated human messages.  This is the single fresh-echo transition;
  -- historical echoes return before this branch and never reopen a release.
  perform public.human_takeover_conversation(
    v_thread.conversation_id, 'whatsapp_business_app_intervention'
  );
  select * into v_message from public.insert_message(
    v_thread.conversation_id, 'human', 'outgoing', 'text', v_body, v_message_id, null, v_metadata
  );

  insert into public.channel_whatsapp_inbox(
    organization_id, store_id, provider, external_event_id, payload, processed_at, processing_error
  ) values (
    p_organization_id, p_store_id, 'meta', coalesce(nullif(btrim(p_external_event_id), ''), 'message:' || v_message_id),
    p_payload, null, null
  ) returning * into v_inbox;

  update public.conversation_pending_human_echoes e
     set message_id = v_message.id, inbox_id = v_inbox.id
   where e.organization_id = p_organization_id and e.store_id = p_store_id
     and e.conversation_id = v_thread.conversation_id and e.external_message_id = v_message_id;

  status := 'claimed'; message_id := v_message.id; conversation_id := v_thread.conversation_id; inbox_id := v_inbox.id;
  return next;
exception when unique_violation then
  select * into v_existing from public.conversation_pending_human_echoes e
   where e.organization_id = p_organization_id and e.store_id = p_store_id
     and e.conversation_id = v_thread.conversation_id
     and e.external_message_id = v_message_id order by e.created_at asc limit 1;
  if v_existing.id is not null then
    status := case when v_existing.status = 'pending' then 'duplicate_pending' else 'duplicate_completed' end;
    message_id := v_existing.message_id; conversation_id := v_existing.conversation_id; inbox_id := v_existing.inbox_id;
    return next; return;
  end if;
  raise;
end;
$function$;

create or replace function public.is_human_echo_ingress_pending_by_system(
  p_organization_id uuid, p_store_id uuid, p_conversation_id uuid
) returns boolean
language sql security definer stable
set search_path = pg_catalog, pg_temp, public
set row_security = off
as $function$
  select auth.role() = 'service_role' and exists (
    select 1 from public.conversation_pending_human_echoes e
    left join public.conversation_human_takeover_leases l
      on l.conversation_id = e.conversation_id
     and l.organization_id = e.organization_id and l.store_id = e.store_id
    where e.organization_id = p_organization_id and e.store_id = p_store_id
      and e.conversation_id = p_conversation_id and e.status = 'pending'
      and (l.released_at is null or e.message_at > l.released_at)
  );
$function$;

alter function public.persist_human_echo_at_trusted_ingress_by_system(uuid,uuid,text,text,jsonb,jsonb,text,timestamptz) owner to postgres;
alter function public.is_human_echo_ingress_pending_by_system(uuid,uuid,uuid) owner to postgres;
revoke all on function public.persist_human_echo_at_trusted_ingress_by_system(uuid,uuid,text,text,jsonb,jsonb,text,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.persist_human_echo_at_trusted_ingress_by_system(uuid,uuid,text,text,jsonb,jsonb,text,timestamptz) to service_role;
revoke all on function public.is_human_echo_ingress_pending_by_system(uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.is_human_echo_ingress_pending_by_system(uuid,uuid,uuid) to service_role;

-- Exact-message status claim.  It uses the same lease/token/attempt contract
-- as claim_whatsapp_inbox_events_by_system, but cannot claim unrelated events.
create or replace function public.claim_whatsapp_status_event_by_system(
  p_organization_id uuid, p_store_id uuid, p_external_message_id text,
  p_claimed_by text, p_lease_seconds integer default 120
)
returns table (
  id uuid, organization_id uuid, store_id uuid, provider text,
  external_event_id text, payload jsonb, received_at timestamptz,
  processed_at timestamptz, processing_error text, claim_token uuid,
  claim_expires_at timestamptz, attempt_count integer
)
language plpgsql security definer
set search_path = pg_catalog, pg_temp, public
set row_security = off
as $function$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'ZION_WORKER_SERVICE_ROLE_REQUIRED';
  end if;
  if p_organization_id is null or p_store_id is null
     or nullif(btrim(coalesce(p_external_message_id, '')), '') is null
     or nullif(btrim(coalesce(p_claimed_by, '')), '') is null
     or p_lease_seconds is null or p_lease_seconds < 60 or p_lease_seconds > 3600 then
    raise exception using errcode = '22023', message = 'ZION_WORKER_INVALID_STATUS_CLAIM_ARGUMENTS';
  end if;
  return query
  with picked as (
    select i.id from public.channel_whatsapp_inbox i
     where i.organization_id = p_organization_id and i.store_id = p_store_id
       and i.processed_at is null and i.attempt_count < 3
       and (i.processing_error is null or i.processing_error like 'whatsapp_status_retryable:%')
       and (i.claim_expires_at is null or i.claim_expires_at <= clock_timestamp())
       and i.payload ->> 'event_kind' = 'status'
       and i.payload #>> '{status,id}' = btrim(p_external_message_id)
     order by i.received_at asc, i.id asc limit 1
     for update of i skip locked
  )
  update public.channel_whatsapp_inbox i
     set claim_token = gen_random_uuid(),
         claim_expires_at = clock_timestamp() + make_interval(secs => p_lease_seconds),
         claimed_by = p_claimed_by, attempt_count = i.attempt_count + 1
    from picked p where i.id = p.id
  returning i.id, i.organization_id, i.store_id, i.provider, i.external_event_id,
    i.payload, i.received_at, i.processed_at, i.processing_error,
    i.claim_token, i.claim_expires_at, i.attempt_count;
end;
$function$;

alter function public.claim_whatsapp_status_event_by_system(uuid,uuid,text,text,integer) owner to postgres;
revoke all on function public.claim_whatsapp_status_event_by_system(uuid,uuid,text,text,integer) from public, anon, authenticated, service_role;
grant execute on function public.claim_whatsapp_status_event_by_system(uuid,uuid,text,text,integer) to service_role;

do $postconditions$
declare
  v_ingress text := pg_catalog.pg_get_functiondef(
    'public.persist_human_echo_at_trusted_ingress_by_system(uuid,uuid,text,text,jsonb,jsonb,text,timestamptz)'::regprocedure
  );
  v_sender text := pg_catalog.pg_get_functiondef(
    'public.validate_or_cancel_whatsapp_external_send_by_system(uuid,uuid,uuid)'::regprocedure
  );
  v_v2 text := pg_catalog.pg_get_functiondef(
    'public.validate_or_cancel_whatsapp_external_send_v2_by_system(uuid,uuid,uuid)'::regprocedure
  );
  v_v3 text := pg_catalog.pg_get_functiondef(
    'public.validate_or_cancel_whatsapp_external_send_v3_by_system(uuid,uuid,uuid)'::regprocedure
  );
  v_insert_message oid := pg_catalog.to_regprocedure(
    'public.insert_message(uuid,text,text,text,text,text,text,jsonb)'
  );
  v_insert_message_prorettype oid;
  v_messages_type oid := pg_catalog.to_regtype('public.messages');
  v_release oid := pg_catalog.to_regprocedure(
    'public.human_release_conversation_to_ai(uuid,text,text)'
  );
  v_panel_release oid := pg_catalog.to_regprocedure(
    'public.panel_release_conversation_to_ai_scoped(uuid,uuid,text,text)'
  );
  v_release_acl aclitem[];
  v_panel_release_acl aclitem[];
begin
  select p.proacl into v_release_acl from pg_catalog.pg_proc p where p.oid = v_release;
  select p.proacl into v_panel_release_acl from pg_catalog.pg_proc p where p.oid = v_panel_release;
  select p.prorettype into v_insert_message_prorettype
    from pg_catalog.pg_proc p
   where p.oid = v_insert_message;
  if pg_catalog.strpos(coalesce(v_ingress, ''),
       'private_acquire_sales_contract_conversation_xact_lock') = 0
     or pg_catalog.strpos(coalesce(v_ingress, ''), 'for update of c') = 0
     or pg_catalog.strpos(coalesce(v_sender, ''), 'pending_human_echo_ingress') = 0
     or pg_catalog.strpos(coalesce(v_v2, ''),
       'validate_or_cancel_whatsapp_external_send_by_system') = 0
     or pg_catalog.strpos(coalesce(v_v3, ''),
       'validate_or_cancel_whatsapp_external_send_v2_by_system') = 0
     or pg_catalog.strpos(coalesce(v_v3, ''), 'pending_human_echo_ingress') > 0
     or pg_catalog.strpos(coalesce(v_v2, ''), 'pending_human_echo_ingress') > 0 then
    raise exception using errcode = 'P0001',
      message = 'P19A_F12_14_K_SCHEMA_COMPATIBILITY_POSTCONDITION_FAILED';
  end if;
  if v_insert_message is null
     or v_insert_message_prorettype is distinct from v_messages_type
     or v_release is null
     or v_panel_release is null
     or pg_catalog.has_function_privilege('authenticated', v_release, 'EXECUTE')
     or pg_catalog.has_function_privilege('service_role', v_release, 'EXECUTE')
     or pg_catalog.has_function_privilege('anon', v_release, 'EXECUTE')
     or exists (select 1 from pg_catalog.aclexplode(coalesce(v_release_acl, pg_catalog.acldefault('f', (select p.proowner from pg_catalog.pg_proc p where p.oid = v_release)))) a
                where a.grantee = 0 and a.privilege_type = 'EXECUTE')
     or not pg_catalog.has_function_privilege('authenticated', v_panel_release, 'EXECUTE')
     or pg_catalog.has_function_privilege('service_role', v_panel_release, 'EXECUTE')
     or pg_catalog.has_function_privilege('anon', v_panel_release, 'EXECUTE')
     or exists (select 1 from pg_catalog.aclexplode(coalesce(v_panel_release_acl, pg_catalog.acldefault('f', (select p.proowner from pg_catalog.pg_proc p where p.oid = v_panel_release)))) a
                where a.grantee = 0 and a.privilege_type = 'EXECUTE') then
    raise exception using errcode = 'P0001',
      message = 'P19A_F12_14_K_CANONICAL_AUTHORITY_POSTCONDITION_FAILED';
  end if;
end;
$postconditions$;

commit;
