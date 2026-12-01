-- ZION P19A F12.14-N.15-R4 | rollback-only homologation
-- R4: create the synthetic commercial opportunity with its immutable core identities at INSERT.
-- No manual-lead RPC followed by an UPDATE of immutable opportunity fields.
-- R2: provision and validate the canonical active subscription before creating the synthetic integration.
-- Repaired against captured production authority shapes; live verification is mandatory.
-- No provider calls, no permanent fixtures, no production worker invocation.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '180s';
SET LOCAL search_path = pg_catalog, pg_temp, public, auth, extensions;
RESET ROLE;
SET LOCAL request.jwt.claim.role = '';
SET LOCAL request.jwt.claim.sub = '';
SET LOCAL request.jwt.claims = '{}';
DO $preflight$
BEGIN
  IF current_user <> 'postgres' THEN RAISE EXCEPTION 'R1_REQUIRES_POSTGRES'; END IF;
  IF EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version IN ('20261130030000','20261130040000','20261201180000')) THEN
    RAISE EXCEPTION 'R1_MIGRATION_ALREADY_REGISTERED_RECONCILIATION_REQUIRED';
  END IF;
  IF to_regclass('public.conversation_pending_human_echoes') IS NOT NULL THEN
    RAISE EXCEPTION 'R1_PENDING_TABLE_ALREADY_EXISTS_RECONCILIATION_REQUIRED';
  END IF;
END;
$preflight$;
-- Capture real original bodies and catalog metadata for independent rollback audit.
CREATE TEMP TABLE zion_n15_r1_baseline ON COMMIT DROP AS
SELECT p.oid, p.oid::regprocedure::text AS signature, md5(p.prosrc) AS body_md5,
       md5(pg_get_functiondef(p.oid)) AS definition_md5,
       to_jsonb(p)-'prosrc' AS catalog_metadata
FROM pg_proc p WHERE p.oid IN (
  to_regprocedure('public.materialize_sales_ai_reply_set_by_system(uuid,uuid,uuid,uuid,uuid,uuid,text,text,boolean,jsonb,jsonb,jsonb)'),
  to_regprocedure('public.validate_or_cancel_whatsapp_external_send_by_system(uuid,uuid,uuid)'),
  to_regprocedure('public.validate_or_cancel_whatsapp_external_send_v2_by_system(uuid,uuid,uuid)'),
  to_regprocedure('public.validate_or_cancel_whatsapp_external_send_v3_by_system(uuid,uuid,uuid)'),
  to_regprocedure('public.process_stale_human_conversations()'),
  to_regprocedure('public.human_release_conversation_to_ai(uuid,text,text)'),
  to_regprocedure('public.panel_release_conversation_to_ai_scoped(uuid,uuid,text,text)'),
  to_regprocedure('public.insert_message(uuid,text,text,text,text,text,text,jsonb)')
);
DO $baseline_count$ BEGIN
  IF (SELECT count(*) FROM pg_temp.zion_n15_r1_baseline) <> 8 THEN RAISE EXCEPTION 'R1_BASELINE_AUTHORITY_MISSING'; END IF;
END; $baseline_count$;
-- BEGIN P19A_F12_14_N10_GENERATED_MIGRATIONS
-- P19-A F.12.14-I
-- Conversation-scoped trusted-ingress fence for Business App human echoes.
-- It complements, but does not replace, the canonical takeover/release
-- authorities. No caller-provided metadata is trusted as authority.

create table if not exists public.conversation_pending_human_echoes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  store_id uuid not null,
  conversation_id uuid not null,
  external_message_id text not null,
  message_at timestamptz not null,
  status text not null default 'pending',
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  completed_at timestamptz,
  constraint conversation_pending_human_echoes_status_chk
    check (status in ('pending', 'completed', 'stale_historical')),
  constraint conversation_pending_human_echoes_message_chk
    check (pg_catalog.length(pg_catalog.btrim(external_message_id)) > 0),
  constraint conversation_pending_human_echoes_conversation_scope_fkey
    foreign key (conversation_id, organization_id)
    references public.conversations(id, organization_id)
    on delete cascade,
  constraint conversation_pending_human_echoes_store_scope_fkey
    foreign key (store_id, organization_id)
    references public.stores(id, organization_id)
    on delete cascade,
  constraint conversation_pending_human_echoes_message_uidx
    unique (organization_id, store_id, conversation_id, external_message_id)
);

create index if not exists conversation_pending_human_echoes_active_idx
  on public.conversation_pending_human_echoes(organization_id, store_id, conversation_id)
  where status = 'pending';

alter table public.conversation_pending_human_echoes enable row level security;
revoke all on table public.conversation_pending_human_echoes
  from public, anon, authenticated, service_role;

create or replace function public.begin_human_echo_ingress_by_system(
  p_organization_id uuid,
  p_store_id uuid,
  p_conversation_id uuid,
  p_message_id text,
  p_message_at timestamptz
)
returns table(status text)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp, public
set row_security = off
as $function$
declare
  v_conversation public.conversations%rowtype;
  v_lease public.conversation_human_takeover_leases%rowtype;
  v_existing public.conversation_pending_human_echoes%rowtype;
  v_message_id text := nullif(pg_catalog.btrim(coalesce(p_message_id, '')), '');
begin
  if auth.role() is distinct from 'service_role'
     or p_organization_id is null
     or p_store_id is null
     or p_conversation_id is null
     or v_message_id is null
     or p_message_at is null then
    raise exception using errcode = '42501', message = 'P19A_F12_14_I_INGRESS_ARGUMENTS_INVALID';
  end if;

  -- The canonical conversation advisory lock must precede every conversation
  -- row lock in this ingress path.
  perform public.private_acquire_sales_contract_conversation_xact_lock(
    p_conversation_id
  );

  select conversation_row.*
    into v_conversation
    from public.conversations conversation_row
    join public.leads lead_row
      on lead_row.id = conversation_row.lead_id
     and lead_row.organization_id = p_organization_id
     and lead_row.store_id = p_store_id
   where conversation_row.id = p_conversation_id
     and conversation_row.organization_id = p_organization_id
   for update of conversation_row;
  if not found then
    raise exception using errcode = '42501', message = 'P19A_F12_14_I_CONVERSATION_SCOPE_MISMATCH';
  end if;

  select echo_row.*
    into v_existing
    from public.conversation_pending_human_echoes echo_row
   where echo_row.organization_id = p_organization_id
     and echo_row.store_id = p_store_id
     and echo_row.conversation_id = p_conversation_id
     and echo_row.external_message_id = v_message_id
   for update;
  if found then
    status := case when v_existing.status = 'pending' then 'duplicate_pending' else 'duplicate_completed' end;
    return next;
    return;
  end if;

  select lease_row.*
    into v_lease
    from public.conversation_human_takeover_leases lease_row
   where lease_row.conversation_id = p_conversation_id
     and lease_row.organization_id = p_organization_id
     and lease_row.store_id = p_store_id
   for update;

  if found and v_lease.released_at is not null and p_message_at <= v_lease.released_at then
    insert into public.conversation_pending_human_echoes (
      organization_id, store_id, conversation_id, external_message_id,
      message_at, status, completed_at
    ) values (
      p_organization_id, p_store_id, p_conversation_id, v_message_id,
      p_message_at, 'stale_historical', pg_catalog.clock_timestamp()
    );
    status := 'stale_historical';
    return next;
    return;
  end if;

  insert into public.conversation_pending_human_echoes (
    organization_id, store_id, conversation_id, external_message_id, message_at
  ) values (
    p_organization_id, p_store_id, p_conversation_id, v_message_id, p_message_at
  );

  perform public.record_human_takeover_activity_by_system(
    p_organization_id,
    p_store_id,
    p_conversation_id,
    v_message_id,
    p_message_at::text
  );
  perform public.human_takeover_conversation(
    p_conversation_id,
    'whatsapp_business_app_intervention'
  );

  status := 'claimed';
  return next;
end;
$function$;

create or replace function public.complete_human_echo_ingress_by_system(
  p_organization_id uuid,
  p_store_id uuid,
  p_conversation_id uuid,
  p_message_id text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp, public
set row_security = off
as $function$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'P19A_F12_14_I_SERVICE_ROLE_REQUIRED';
  end if;

  update public.conversation_pending_human_echoes
     set status = 'completed', completed_at = pg_catalog.clock_timestamp()
   where organization_id = p_organization_id
     and store_id = p_store_id
     and conversation_id = p_conversation_id
     and external_message_id = pg_catalog.btrim(p_message_id)
     and status = 'pending';
end;
$function$;

create or replace function public.is_human_echo_ingress_pending_by_system(
  p_organization_id uuid,
  p_store_id uuid,
  p_conversation_id uuid
)
returns boolean
language sql
security definer
stable
set search_path = pg_catalog, pg_temp, public
set row_security = off
as $function$
  select auth.role() = 'service_role'
     and exists (
       select 1
         from public.conversation_pending_human_echoes echo_row
         left join public.conversation_human_takeover_leases lease_row
           on lease_row.conversation_id = echo_row.conversation_id
          and lease_row.organization_id = echo_row.organization_id
          and lease_row.store_id = echo_row.store_id
        where echo_row.organization_id = p_organization_id
          and echo_row.store_id = p_store_id
          and echo_row.conversation_id = p_conversation_id
          and echo_row.status = 'pending'
          and (lease_row.released_at is null or echo_row.message_at > lease_row.released_at)
     );
$function$;

do $patch_materializer$
declare
  v_oid oid := pg_catalog.to_regprocedure('public.materialize_sales_ai_reply_set_by_system(uuid,uuid,uuid,uuid,uuid,uuid,text,text,boolean,jsonb,jsonb,jsonb)');
  v_definition text;
  v_source text;
  v_expected_source text;
  v_expected_definition text;
  v_catalog jsonb;
  v_match text[];
  v_match_count integer;
  v_anchor constant text := $anchor$(if[[:space:]]+coalesce\(v_conversation\.is_human_active,[[:space:]]*false\)[[:space:]]*(or[[:space:]]+v_conversation\.status[[:space:]]*=[[:space:]]*'humano_assumiu'[[:space:]]*)?then[[:space:]]+raise[[:space:]]+exception[[:space:]]+using[[:space:]]+errcode[[:space:]]*=[[:space:]]*'42501',[[:space:]]*message[[:space:]]*=[[:space:]]*'P19A_4_T3_N2_AI_BLOCKED_BY_HUMAN_CONTROL'[[:space:]]*;)$anchor$;
  v_insert constant text := $insert$
  if exists (
    select 1
      from public.conversation_pending_human_echoes echo_row
     where echo_row.organization_id = p_organization_id
       and echo_row.store_id = p_store_id
       and echo_row.conversation_id = p_conversation_id
       and echo_row.status = 'pending'
       and not exists (
         select 1
           from public.conversation_human_takeover_leases lease_row
          where lease_row.conversation_id = echo_row.conversation_id
            and lease_row.organization_id = echo_row.organization_id
            and lease_row.store_id = p_store_id
            and lease_row.released_at is not null
            and echo_row.message_at <= lease_row.released_at
       )
  ) then
    raise exception using errcode = 'P0001', message = 'P19A_F12_14_I_AI_BLOCKED_BY_PENDING_HUMAN_ECHO';
  end if;

$insert$;
begin
  if v_oid is null then
    raise exception 'P19A_F12_14_I_MATERIALIZER_MISSING';
  end if;
  select p.prosrc, to_jsonb(p) - 'prosrc' into strict v_source, v_catalog
    from pg_catalog.pg_proc p where p.oid=v_oid;
  v_definition := pg_catalog.pg_get_functiondef(v_oid);
  if strpos(v_source, 'P19A_F12_14_I_AI_BLOCKED_BY_PENDING_HUMAN_ECHO') > 0 then
    raise exception 'P19A_F12_14_I_MATERIALIZER_ALREADY_PATCHED_RECONCILIATION_REQUIRED';
  end if;
  select count(*) into v_match_count
    from pg_catalog.regexp_matches(v_source, v_anchor, 'gi');
  if v_match_count <> 1 then
    raise exception 'P19A_F12_14_I_MATERIALIZER_DRIFT: matches=% body_md5=%', v_match_count, md5(v_source);
  end if;
  select m into strict v_match from pg_catalog.regexp_matches(v_source, v_anchor, 'gi') as t(m);

  if strpos(v_source, 'public.private_acquire_sales_contract_conversation_xact_lock(p_conversation_id)') = 0
     or strpos(v_source, v_match[1]) <= strpos(v_source, 'public.private_acquire_sales_contract_conversation_xact_lock(p_conversation_id)')
     or strpos(lower(substring(v_source from strpos(v_source, 'public.private_acquire_sales_contract_conversation_xact_lock(p_conversation_id)') for strpos(v_source, v_match[1]) - strpos(v_source, 'public.private_acquire_sales_contract_conversation_xact_lock(p_conversation_id)'))), 'for update') = 0 then
    raise exception 'P19A_F12_14_I_MATERIALIZER_LOCK_ORDER_DRIFT';
  end if;

  v_expected_source := pg_catalog.replace(v_source, v_match[1], v_insert || v_match[1]);
  if (length(v_definition)-length(replace(v_definition,v_source,''))) <> length(v_source) then
    raise exception 'P19A_F12_14_I_MATERIALIZER_SOURCE_BOUNDARY_DRIFT';
  end if;
  v_expected_definition := pg_catalog.replace(v_definition, v_source, v_expected_source);
  execute v_expected_definition;
  if (select p.prosrc from pg_catalog.pg_proc p where p.oid=v_oid) is distinct from v_expected_source
     or (select to_jsonb(p)-'prosrc' from pg_catalog.pg_proc p where p.oid=v_oid) is distinct from v_catalog then
    raise exception 'P19A_F12_14_I_MATERIALIZER_METADATA_OR_BODY_DRIFT';
  end if;
end;
$patch_materializer$;

do $patch_sender$
declare
  v_oid oid := pg_catalog.to_regprocedure('public.validate_or_cancel_whatsapp_external_send_by_system(uuid,uuid,uuid)');
  v_definition text;
  v_source text;
  v_expected_source text;
  v_expected_definition text;
  v_catalog jsonb;
  v_match text[];
  v_match_count integer;
  v_anchor constant text := $anchor$(perform[[:space:]]+public\.private_acquire_sales_contract_conversation_xact_lock[[:space:]]*\([[:space:]]*v_message\.conversation_id[[:space:]]*\)[[:space:]]*;)$anchor$;
  v_insert constant text := $insert$

  if v_block_reason is null
     and v_message.sender = 'ai'
     and exists (
       select 1
         from public.conversation_pending_human_echoes echo_row
         join public.conversations conversation_row
           on conversation_row.id = echo_row.conversation_id
          and conversation_row.organization_id = echo_row.organization_id
        where echo_row.organization_id = p_organization_id
          and echo_row.store_id = p_store_id
          and echo_row.conversation_id = v_message.conversation_id
          and echo_row.status = 'pending'
         and not exists (
           select 1
             from public.conversation_human_takeover_leases lease_row
            where lease_row.conversation_id = echo_row.conversation_id
              and lease_row.organization_id = echo_row.organization_id
              and lease_row.store_id = p_store_id
              and lease_row.released_at is not null
              and echo_row.message_at <= lease_row.released_at
         )
     ) then
    v_block_reason := 'pending_human_echo_ingress';
  end if;
$insert$;
begin
  if v_oid is null then
    raise exception 'P19A_F12_14_I_SENDER_MISSING';
  end if;
  select p.prosrc, to_jsonb(p) - 'prosrc' into strict v_source, v_catalog
    from pg_catalog.pg_proc p where p.oid=v_oid;
  v_definition := pg_catalog.pg_get_functiondef(v_oid);
  if strpos(v_source, 'pending_human_echo_ingress') > 0 then
    raise exception 'P19A_F12_14_I_SENDER_ALREADY_PATCHED_RECONCILIATION_REQUIRED';
  end if;
  select count(*) into v_match_count
    from pg_catalog.regexp_matches(v_source, v_anchor, 'gi');
  if v_match_count <> 1 then
    raise exception 'P19A_F12_14_I_SENDER_DRIFT: matches=% body_md5=%', v_match_count, md5(v_source);
  end if;
  select m into strict v_match from pg_catalog.regexp_matches(v_source, v_anchor, 'gi') as t(m);

  if strpos(v_source, 'v_block_reason text') = 0
     or strpos(v_source, 'v_message.sender') = 0
     or strpos(v_source, v_match[1]) >= strpos(v_source, 'human_takeover_active')
     or strpos(v_source, 'human_takeover_active') = 0 then
    raise exception 'P19A_F12_14_I_SENDER_LOCK_ORDER_DRIFT';
  end if;

  v_expected_source := pg_catalog.replace(v_source, v_match[1], v_match[1] || v_insert);
  if (length(v_definition)-length(replace(v_definition,v_source,''))) <> length(v_source) then
    raise exception 'P19A_F12_14_I_SENDER_SOURCE_BOUNDARY_DRIFT';
  end if;
  v_expected_definition := pg_catalog.replace(v_definition, v_source, v_expected_source);
  execute v_expected_definition;
  if (select p.prosrc from pg_catalog.pg_proc p where p.oid=v_oid) is distinct from v_expected_source
     or (select to_jsonb(p)-'prosrc' from pg_catalog.pg_proc p where p.oid=v_oid) is distinct from v_catalog then
    raise exception 'P19A_F12_14_I_SENDER_METADATA_OR_BODY_DRIFT';
  end if;
end;
$patch_sender$;

alter function public.begin_human_echo_ingress_by_system(uuid,uuid,uuid,text,timestamptz) owner to postgres;
alter function public.complete_human_echo_ingress_by_system(uuid,uuid,uuid,text) owner to postgres;
alter function public.is_human_echo_ingress_pending_by_system(uuid,uuid,uuid) owner to postgres;
revoke all on function public.begin_human_echo_ingress_by_system(uuid,uuid,uuid,text,timestamptz) from public, anon, authenticated;
revoke all on function public.complete_human_echo_ingress_by_system(uuid,uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.is_human_echo_ingress_pending_by_system(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.begin_human_echo_ingress_by_system(uuid,uuid,uuid,text,timestamptz) to service_role;
grant execute on function public.complete_human_echo_ingress_by_system(uuid,uuid,uuid,text) to service_role;
grant execute on function public.is_human_echo_ingress_pending_by_system(uuid,uuid,uuid) to service_role;

do $postconditions$
declare
  v_materializer text := pg_catalog.pg_get_functiondef(
    pg_catalog.to_regprocedure(
      'public.materialize_sales_ai_reply_set_by_system(uuid,uuid,uuid,uuid,uuid,uuid,text,text,boolean,jsonb,jsonb,jsonb)'
    )
  );
  v_sender text := pg_catalog.pg_get_functiondef(
    pg_catalog.to_regprocedure(
      'public.validate_or_cancel_whatsapp_external_send_by_system(uuid,uuid,uuid)'
    )
  );
  v_v2 text := pg_catalog.pg_get_functiondef(
    pg_catalog.to_regprocedure(
      'public.validate_or_cancel_whatsapp_external_send_v2_by_system(uuid,uuid,uuid)'
    )
  );
  v_v3 text := pg_catalog.pg_get_functiondef(
    pg_catalog.to_regprocedure(
      'public.validate_or_cancel_whatsapp_external_send_v3_by_system(uuid,uuid,uuid)'
    )
  );
begin
  if pg_catalog.strpos(coalesce(v_materializer, ''), 'P19A_F12_14_I_AI_BLOCKED_BY_PENDING_HUMAN_ECHO') = 0
     or pg_catalog.strpos(coalesce(v_sender, ''), 'pending_human_echo_ingress') = 0
     or pg_catalog.strpos(coalesce(v_sender, ''), 'private_acquire_sales_contract_conversation_xact_lock') = 0
     or pg_catalog.strpos(coalesce(v_v2, ''), 'P19A_F12_14_I_AI_BLOCKED_BY_PENDING_HUMAN_ECHO') > 0
     or pg_catalog.strpos(coalesce(v_v3, ''), 'P19A_F12_14_I_AI_BLOCKED_BY_PENDING_HUMAN_ECHO') > 0
     or not pg_catalog.has_function_privilege(
       'service_role',
       'public.begin_human_echo_ingress_by_system(uuid,uuid,uuid,text,timestamptz)',
       'EXECUTE'
     )
     or pg_catalog.has_function_privilege(
       'authenticated',
       'public.begin_human_echo_ingress_by_system(uuid,uuid,uuid,text,timestamptz)',
       'EXECUTE'
     )
     or pg_catalog.has_function_privilege(
       'anon',
       'public.begin_human_echo_ingress_by_system(uuid,uuid,uuid,text,timestamptz)',
       'EXECUTE'
     ) then
    raise exception using errcode = 'P0001', message = 'P19A_F12_14_I_POSTCONDITION_FAILED';
  end if;
end;
$postconditions$;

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

-- P19-A F.12.14-N.10: guard the already-installed integer no-op authority.
-- This migration is deliberately non-mutating: it never replaces the function.

do $n10_baseline$
declare
  v_proc pg_catalog.pg_proc%rowtype;
  v_oid oid := pg_catalog.to_regprocedure('public.process_stale_human_conversations()');
  v_definition_md5 text;
begin
  if v_oid is null then
    raise exception using errcode = 'P0001', message = 'P19A_F12_14_N10_TIMEOUT_AUTHORITY_MISSING';
  end if;

  select * into v_proc from pg_catalog.pg_proc where oid = v_oid;
  v_definition_md5 := pg_catalog.md5(pg_catalog.pg_get_functiondef(v_oid));

  if v_definition_md5 <> '3b5ea075a6b50ef1265db3ac8f6fed71'
     or pg_catalog.md5(v_proc.prosrc) <> '920203ff53223e6851b231de8aac9043'
     or v_proc.prorettype <> 'pg_catalog.int4'::pg_catalog.regtype
     or pg_catalog.pg_get_userbyid(v_proc.proowner) <> 'postgres'
     or v_proc.provolatile <> 'v'
     or v_proc.proparallel <> 'u'
     or v_proc.prosecdef is distinct from true
     or v_proc.proacl::text <> '{postgres=X/postgres,service_role=X/postgres}'
     or v_proc.proconfig::text <> '{"search_path=public, pg_temp"}' then
    raise exception using errcode = 'P0001', message = 'P19A_F12_14_N10_TIMEOUT_AUTHORITY_DRIFT';
  end if;

  if pg_catalog.strpos(pg_catalog.lower(pg_catalog.pg_get_functiondef(v_oid)), 'return 0') = 0 then
    raise exception using errcode = 'P0001', message = 'P19A_F12_14_N10_TIMEOUT_AUTHORITY_NOT_INERT';
  end if;
end;
$n10_baseline$;
-- END P19A_F12_14_N10_GENERATED_MIGRATIONS
CREATE TEMP TABLE zion_n15_r1_results (test text PRIMARY KEY, evidence jsonb NOT NULL) ON COMMIT DROP;
DO $homologation$
DECLARE
  v_org constant uuid := 'a10f0000-0000-4000-8000-000000000001';
  v_store constant uuid := 'a10f0000-0000-4000-8000-000000000002';
  v_conversation constant uuid := 'a10f0000-0000-4000-8000-000000000004';
  v_actor constant uuid := 'a10f0000-0000-4000-8000-000000000005';
  v_denied constant uuid := 'a10f0000-0000-4000-8000-000000000006';
  v_integration constant uuid := 'a10f0000-0000-4000-8000-000000000009';
  v_other_org constant uuid := 'a10f0000-0000-4000-8000-000000000016';
  v_other_store constant uuid := 'a10f0000-0000-4000-8000-000000000017';
  v_fixture_lead_id constant uuid := 'a10f0000-0000-4000-8000-000000000003';
  v_fixture_customer_id constant uuid := 'a10f0000-0000-4000-8000-000000000007';
  v_fixture_opportunity_id constant uuid := 'a10f0000-0000-4000-8000-000000000008';
  v_fixture_customer_store_id constant uuid := 'a10f0000-0000-4000-8000-000000000021';
  v_fixture_lead_link_id constant uuid := 'a10f0000-0000-4000-8000-000000000022';
  v_operation uuid := 'a10f0000-0000-4000-8000-000000000018';
  v_subscription_id constant uuid := 'a10f0000-0000-4000-8000-000000000019';
  v_subscription public.subscriptions%rowtype;
  v_subscription_count bigint;
  v_subscription_now timestamptz;
  v_session_id uuid;
  v_session_count bigint;
  v_context_id uuid;
  v_context_count bigint;
  v_context public.commercial_session_context_links%rowtype;
  v_setup_session_id constant uuid := 'a10f0000-0000-4000-8000-000000000020';
  v_phone constant text := '5511999990001';
  v_business constant text := '5511999990000';
  v_phone_id constant text := 'p19a-f12-14-r1-synthetic-phone';
  v_echo text := 'p19a-r1-echo-' || gen_random_uuid()::text;
  v_echo2 text := 'p19a-r1-echo2-' || gen_random_uuid()::text;
  v_old text := 'p19a-r1-old-' || gen_random_uuid()::text;
  v_status text := 'p19a-r1-status-' || gen_random_uuid()::text;
  v_thread record; v_first record; v_duplicate record; v_late record; v_second record; v_claim record;
  v_anchor public.messages%rowtype; v_customer_message public.messages%rowtype; v_ai public.messages%rowtype;
  v_opportunity uuid; v_message jsonb; v_payload jsonb; v_gate jsonb; v_lease jsonb; v_release jsonb; v_error text;
  v_released_at timestamptz; v_event_at timestamptz; v_before_count bigint;
  v_c uuid; v_l uuid; v_before jsonb; v_after jsonb; v_age interval; v_i int; v_j int; v_result integer;
  v_ages interval[] := ARRAY[interval '40 minutes',interval '24 hours',interval '7 days'];
  v_age_conversations uuid[] := ARRAY['6e6f2a3c-1b8d-4e5f-9a7c-000000000010'::uuid,'6e6f2a3c-1b8d-4e5f-9a7c-000000000012'::uuid,'6e6f2a3c-1b8d-4e5f-9a7c-000000000014'::uuid];
  v_age_leads uuid[] := ARRAY['6e6f2a3c-1b8d-4e5f-9a7c-000000000011'::uuid,'6e6f2a3c-1b8d-4e5f-9a7c-000000000013'::uuid,'6e6f2a3c-1b8d-4e5f-9a7c-000000000015'::uuid];
  v_age_phones text[] := ARRAY['5511999990091','5511999990092','5511999990093'];
BEGIN
  -- Setup as postgres only. Never grant service_role access to auth.users.
  IF EXISTS (SELECT 1 FROM public.organizations WHERE id IN (v_org,v_other_org))
     OR EXISTS (SELECT 1 FROM public.stores WHERE id IN (v_store,v_other_store))
     OR EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.id=v_subscription_id OR s.organization_id IN (v_org,v_other_org))
     OR EXISTS (SELECT 1 FROM auth.users WHERE id IN (v_actor,v_denied))
     OR EXISTS (SELECT 1 FROM public.conversation_sessions WHERE id=v_setup_session_id)
     OR EXISTS (SELECT 1 FROM public.conversations WHERE id=v_conversation OR id=ANY(v_age_conversations))
     OR EXISTS (SELECT 1 FROM public.customers WHERE id=v_fixture_customer_id)
     OR EXISTS (SELECT 1 FROM public.customer_store_links WHERE id=v_fixture_customer_store_id)
     OR EXISTS (SELECT 1 FROM public.lead_customer_links WHERE id=v_fixture_lead_link_id OR idempotency_key='p19a-r4-fixture:'||v_operation::text)
     OR EXISTS (SELECT 1 FROM public.commercial_opportunities WHERE id=v_fixture_opportunity_id)
     OR EXISTS (SELECT 1 FROM public.leads WHERE id=v_fixture_lead_id OR id=ANY(v_age_leads) OR regexp_replace(coalesce(phone,''),'[^0-9]+','','g')=ANY(array[v_phone,v_business]||v_age_phones))
     OR EXISTS (SELECT 1 FROM public.external_integrations WHERE id=v_integration OR phone_number_id=v_phone_id OR regexp_replace(coalesce(display_phone_number,''),'[^0-9]+','','g') IN (v_phone,v_business)) THEN
    RAISE EXCEPTION 'R1_SYNTHETIC_COLLISION';
  END IF;
  INSERT INTO public.organizations(id,name,subscription_status) VALUES (v_org,'P19A R1 synthetic A','active'),(v_other_org,'P19A R1 synthetic B','active');
  INSERT INTO public.stores(id,organization_id,name) VALUES (v_store,v_org,'P19A R1 synthetic A'),(v_other_store,v_org,'P19A R1 synthetic B');
  -- organizations.subscription_status is not the canonical subscription row.
  -- Respect any automatic provisioning performed by the organization/store triggers.
  -- Never disable or bypass p19a_f12_2_guard_active_external_integration().
  SELECT count(*) INTO v_subscription_count FROM public.subscriptions s WHERE s.organization_id=v_org;
  IF v_subscription_count = 0 THEN
    v_subscription_now := clock_timestamp();
    INSERT INTO public.subscriptions(id,organization_id,plan_code,status,current_period_start,current_period_end)
    VALUES (v_subscription_id,v_org,'single_store','active',v_subscription_now,v_subscription_now+interval '30 days');
  ELSIF v_subscription_count <> 1 THEN
    RAISE EXCEPTION 'R2_SYNTHETIC_SUBSCRIPTION_AMBIGUOUS: %',v_subscription_count;
  END IF;
  SELECT s.* INTO STRICT v_subscription FROM public.subscriptions s WHERE s.organization_id=v_org;
  IF v_subscription.status::text IS DISTINCT FROM 'active'
     OR v_subscription.current_period_start IS NULL OR v_subscription.current_period_end IS NULL
     OR v_subscription.current_period_start > clock_timestamp()
     OR v_subscription.current_period_end <= clock_timestamp()
     OR nullif(btrim(v_subscription.plan_code),'') IS NULL THEN
    RAISE EXCEPTION 'R2_SYNTHETIC_SUBSCRIPTION_NOT_ACTIVE_OR_VALID';
  END IF;
  INSERT INTO auth.users(id) VALUES (v_actor),(v_denied);
  INSERT INTO public.memberships(organization_id,user_id,role,is_active) VALUES (v_org,v_actor,'owner'::public.app_role,true),(v_org,v_denied,'operator'::public.app_role,false);
  -- Build only new synthetic rows as postgres, with all immutable identities supplied at INSERT.
  -- No existing opportunity is changed, no trigger is disabled, and no production row is selected as a fixture.
  PERFORM set_config('request.jwt.claim.role','',true);
  PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims','{}',true);
  INSERT INTO public.leads(id,organization_id,store_id,name,phone,state)
  VALUES(v_fixture_lead_id,v_org,v_store,'P19A R4 synthetic customer',v_phone,'novo_lead');
  INSERT INTO public.customers(id,organization_id,display_name,normalized_name)
  VALUES(v_fixture_customer_id,v_org,'P19A R4 synthetic customer','p19a r4 synthetic customer');
  INSERT INTO public.customer_store_links(id,organization_id,store_id,customer_id)
  VALUES(v_fixture_customer_store_id,v_org,v_store,v_fixture_customer_id);
  INSERT INTO public.lead_customer_links(
    id,organization_id,store_id,lead_id,customer_id,source_identity_id,replaces_link_id,
    status,source,source_reference,idempotency_key,correlation_id,linked_at,
    linked_by_actor_type,linked_by_user_id,metadata
  ) VALUES(
    v_fixture_lead_link_id,v_org,v_store,v_fixture_lead_id,v_fixture_customer_id,NULL,NULL,
    'active','manual','p19a-r4-fixture','p19a-r4-fixture:'||v_operation::text,v_operation,clock_timestamp(),
    'human',v_actor,jsonb_build_object('runner','p19a-r4')
  );
  INSERT INTO public.conversations(id,organization_id,lead_id,status,is_human_active)
  VALUES(v_conversation,v_org,v_fixture_lead_id,'active',false);
  INSERT INTO public.commercial_opportunities(id,organization_id,store_id,customer_id,origin_lead_id,primary_conversation_id,stage)
  VALUES(v_fixture_opportunity_id,v_org,v_store,v_fixture_customer_id,v_fixture_lead_id,v_conversation,public.normalize_commercial_opportunity_stage('novo_lead'));
  v_opportunity:=v_fixture_opportunity_id;
  IF NOT EXISTS (SELECT 1 FROM public.commercial_opportunities o
       JOIN public.lead_customer_links l ON l.organization_id=o.organization_id AND l.store_id=o.store_id AND l.lead_id=o.origin_lead_id AND l.customer_id=o.customer_id
       JOIN public.conversations c ON c.id=o.primary_conversation_id AND c.organization_id=o.organization_id AND c.lead_id=o.origin_lead_id
       JOIN public.customer_store_links x ON x.organization_id=o.organization_id AND x.store_id=o.store_id AND x.customer_id=o.customer_id
       WHERE o.id=v_opportunity AND o.organization_id=v_org AND o.store_id=v_store
         AND l.id=v_fixture_lead_link_id AND l.status='active' AND c.id=v_conversation AND x.id=v_fixture_customer_store_id) THEN
    RAISE EXCEPTION 'R4_SYNTHETIC_IMMUTABLE_GRAPH_NOT_PERSISTED';
  END IF;
  -- Recheck immediately before the integration's real activation guard runs.
  IF (SELECT count(*) FROM public.subscriptions s WHERE s.organization_id=v_org) <> 1
     OR NOT EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.organization_id=v_org AND s.id=v_subscription.id AND s.status::text='active') THEN
    RAISE EXCEPTION 'R2_CANONICAL_SUBSCRIPTION_PRE_ACTIVATION_FAILED';
  END IF;
  INSERT INTO public.external_integrations(id,organization_id,store_id,provider,status,is_active,display_phone_number,phone_number_id,whatsapp_business_account_id,access_token,metadata,updated_at)
    VALUES (v_integration,v_org,v_store,'whatsapp','active',true,v_business,v_phone_id,'p19a-r1-synthetic-waba','transactional-runner-token','{"runner":"p19a-r1"}'::jsonb,clock_timestamp());
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('01_SYNTHETIC_GRAPH',jsonb_build_object('lead',jsonb_build_object('lead_id',v_fixture_lead_id,'customer_id',v_fixture_customer_id,'lead_customer_link_id',v_fixture_lead_link_id,'commercial_opportunity_id',v_opportunity,'customer_store_link_id',v_fixture_customer_store_id),'conversation',v_conversation,'integration',v_integration,'subscription',jsonb_build_object('id',v_subscription.id,'organization_id',v_subscription.organization_id,'status',v_subscription.status,'plan_code',v_subscription.plan_code,'current_period_start',v_subscription.current_period_start,'current_period_end',v_subscription.current_period_end)));
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  SET LOCAL ROLE service_role;
  SELECT * INTO STRICT v_thread FROM public.resolve_whatsapp_inbound_thread_by_system(v_org,v_store,v_phone,NULL);
  IF v_thread.lead_id IS DISTINCT FROM v_fixture_lead_id OR v_thread.conversation_id IS DISTINCT FROM v_conversation THEN RAISE EXCEPTION 'R1_RESOLVER_WRONG_THREAD'; END IF;
  RESET ROLE;
  SELECT count(*) INTO v_session_count FROM public.conversation_sessions cs
   WHERE cs.organization_id=v_org AND cs.store_id=v_store AND cs.conversation_id=v_conversation AND cs.status='active';
  IF v_session_count=0 THEN
    -- A fixture may require a session before the normal writer can link it.
    INSERT INTO public.conversation_sessions(id,organization_id,store_id,conversation_id,status)
      VALUES(v_setup_session_id,v_org,v_store,v_conversation,'active');
  ELSIF v_session_count<>1 THEN
    RAISE EXCEPTION 'R3_SYNTHETIC_ACTIVE_SESSION_AMBIGUOUS: %',v_session_count;
  END IF;
  SELECT cs.id INTO STRICT v_session_id FROM public.conversation_sessions cs
   WHERE cs.organization_id=v_org AND cs.store_id=v_store AND cs.conversation_id=v_conversation AND cs.status='active';
  SET LOCAL ROLE service_role;
  PERFORM public.ensure_commercial_conversation_session_context(v_org,v_store,v_conversation);
  RESET ROLE;
  SELECT count(*) INTO v_context_count FROM public.commercial_session_context_links l
   WHERE l.organization_id=v_org AND l.store_id=v_store AND l.conversation_session_id=v_session_id AND l.status='active';
  IF v_context_count=0 THEN
    -- Establish the relation through the canonical scoped writer, never by patching a message.
    SET LOCAL ROLE service_role;
    SELECT * INTO STRICT v_context FROM public.link_commercial_session_context(
      v_org,v_store,v_session_id,v_fixture_customer_id,v_opportunity,v_fixture_lead_link_id,
      'system','system',NULL,'p19a-r4-fixture','p19a-r4-context:'||v_operation::text,v_operation,'{}'::jsonb,NULL);
    RESET ROLE;
  ELSIF v_context_count<>1 THEN
    RAISE EXCEPTION 'R3_SYNTHETIC_CONTEXT_AMBIGUOUS: %',v_context_count;
  END IF;
  SELECT l.* INTO STRICT v_context FROM public.commercial_session_context_links l
   WHERE l.organization_id=v_org AND l.store_id=v_store AND l.conversation_session_id=v_session_id AND l.status='active';
  v_context_id:=v_context.id;
  IF v_context.commercial_opportunity_id IS DISTINCT FROM v_opportunity
      OR v_context.customer_id IS DISTINCT FROM v_fixture_customer_id
      OR v_context.lead_customer_link_id IS DISTINCT FROM v_fixture_lead_link_id THEN
    RAISE EXCEPTION 'R3_SYNTHETIC_CONTEXT_SCOPE_MISMATCH: expected opportunity=% customer=% lead_link=%, actual=%',
      v_opportunity,v_fixture_customer_id,v_fixture_lead_link_id,to_jsonb(v_context);
  END IF;
  SET LOCAL ROLE service_role;
  SELECT * INTO STRICT v_anchor FROM public.insert_message(v_conversation,'user','incoming','text','P19A R1 anchor','p19a-r1-anchor-'||gen_random_uuid()::text,NULL,jsonb_build_object('source','meta_whatsapp_webhook','channel','whatsapp','external_channel','whatsapp','provider','meta','phone_number_id',v_phone_id));
  RESET ROLE;
  IF v_anchor.id IS NULL THEN RAISE EXCEPTION 'R1_ANCHOR_MISSING'; END IF;
  SELECT m.* INTO STRICT v_anchor FROM public.messages m WHERE m.id=v_anchor.id AND m.organization_id=v_org AND m.store_id=v_store;
  -- Keep the original commercial invariant, with an exact link/session check.
  IF v_anchor.commercial_session_context_link_id IS DISTINCT FROM v_context_id
     OR NOT EXISTS(SELECT 1 FROM public.commercial_session_context_links l
        JOIN public.conversation_sessions cs ON cs.id=l.conversation_session_id
          AND cs.organization_id=l.organization_id AND cs.store_id=l.store_id
        JOIN public.commercial_opportunities o ON o.id=l.commercial_opportunity_id
          AND o.organization_id=l.organization_id AND o.store_id=l.store_id
        WHERE l.id=v_anchor.commercial_session_context_link_id AND l.organization_id=v_org AND l.store_id=v_store
          AND l.commercial_opportunity_id=v_opportunity AND cs.id=v_session_id AND cs.conversation_id=v_conversation
          AND o.primary_conversation_id=v_conversation) THEN
    RAISE EXCEPTION 'R3_ANCHOR_CONTEXT_NOT_CANONICAL: message=% expected_link=% actual_link=% session=% opportunity=%',
      v_anchor.id,v_context_id,v_anchor.commercial_session_context_link_id,v_session_id,v_opportunity;
  END IF;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('02_CANONICAL_THREAD_AND_CONTEXT',jsonb_build_object('anchor',v_anchor.id,'opportunity',v_opportunity,'context',v_anchor.commercial_session_context_link_id,'session',v_session_id,'primary_conversation',v_conversation));
  -- Avoid bigint rounding moving an event into the future.
  v_event_at:=clock_timestamp();
  v_message:=jsonb_build_object('id',v_echo,'from',v_business,'to',v_phone,'type','text','timestamp',floor(extract(epoch from v_event_at))::bigint::text,'text',jsonb_build_object('body','P19A R1 mobile echo'));
  v_payload:=jsonb_build_object('source','meta_whatsapp_webhook','event_kind','message_echo','phone_number_id',v_phone_id,'message',v_message);
  SET LOCAL ROLE service_role;
  SELECT * INTO STRICT v_first FROM public.persist_human_echo_at_trusted_ingress_by_system(v_org,v_store,v_phone_id,v_business,v_message,v_payload,'message:'||v_echo,clock_timestamp());
  RESET ROLE;
  IF v_first.status IS DISTINCT FROM 'claimed' OR v_first.conversation_id IS DISTINCT FROM v_conversation OR v_first.message_id IS NULL OR v_first.inbox_id IS NULL
    OR NOT EXISTS(SELECT 1 FROM public.messages m WHERE m.id=v_first.message_id AND m.organization_id=v_org AND m.store_id=v_store AND m.conversation_id=v_conversation AND m.sender='human' AND m.direction='outgoing' AND m.external_message_id=v_echo AND m.content='P19A R1 mobile echo')
    OR NOT EXISTS(SELECT 1 FROM public.channel_whatsapp_inbox i WHERE i.id=v_first.inbox_id AND i.organization_id=v_org AND i.store_id=v_store AND i.external_event_id='message:'||v_echo) THEN RAISE EXCEPTION 'R1_FRESH_ECHO_NOT_PERSISTED'; END IF;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('03_FRESH_ECHO_PERSISTED',to_jsonb(v_first));
  SELECT to_jsonb(l) INTO STRICT v_lease FROM public.conversation_human_takeover_leases l WHERE l.conversation_id=v_conversation AND l.organization_id=v_org AND l.store_id=v_store AND l.released_at IS NULL;
  IF NOT EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=v_conversation AND c.organization_id=v_org AND c.is_human_active IS TRUE) THEN RAISE EXCEPTION 'R1_HUMAN_CONTROL_NOT_ACTIVE'; END IF;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('04_HUMAN_TAKEOVER_ACTIVE',v_lease);
  SET LOCAL ROLE service_role;
  IF public.is_human_echo_ingress_pending_by_system(v_org,v_store,v_conversation) IS DISTINCT FROM true THEN RAISE EXCEPTION 'R1_PENDING_FENCE_MISSING'; END IF;
  SELECT * INTO STRICT v_duplicate FROM public.persist_human_echo_at_trusted_ingress_by_system(v_org,v_store,v_phone_id,v_business,v_message,v_payload,'message:'||v_echo,clock_timestamp());
  RESET ROLE;
  IF v_duplicate.status IS DISTINCT FROM 'duplicate_pending' OR v_duplicate.message_id IS DISTINCT FROM v_first.message_id OR v_duplicate.inbox_id IS DISTINCT FROM v_first.inbox_id
    OR (SELECT count(*) FROM public.messages m WHERE m.organization_id=v_org AND m.store_id=v_store AND m.external_message_id=v_echo)<>1
    OR (SELECT count(*) FROM public.conversation_human_takeover_activity_events e WHERE e.conversation_id=v_conversation AND e.activity_key=v_echo)<>1
    OR (SELECT to_jsonb(l) FROM public.conversation_human_takeover_leases l WHERE l.conversation_id=v_conversation) IS DISTINCT FROM v_lease THEN RAISE EXCEPTION 'R1_DUPLICATE_PENDING_CHANGED_STATE'; END IF;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('05_PENDING_AND_DUPLICATE_IDEMPOTENCY',to_jsonb(v_duplicate));
  SET LOCAL ROLE service_role;
  SELECT * INTO STRICT v_customer_message FROM public.insert_message(v_conversation,'user','incoming','text','P19A R1 customer during human control','p19a-r1-customer-'||gen_random_uuid()::text,NULL,jsonb_build_object('source','meta_whatsapp_webhook','channel','whatsapp','external_channel','whatsapp','provider','meta','phone_number_id',v_phone_id));
  RESET ROLE;
  IF v_customer_message.id IS NULL THEN RAISE EXCEPTION 'R1_INBOUND_MISSING'; END IF;
  SELECT m.* INTO STRICT v_customer_message FROM public.messages m WHERE m.id=v_customer_message.id AND m.organization_id=v_org AND m.store_id=v_store;
  IF NOT EXISTS (SELECT 1 FROM public.commercial_session_context_links l WHERE l.id=v_customer_message.commercial_session_context_link_id AND l.organization_id=v_org AND l.store_id=v_store AND l.commercial_opportunity_id=v_opportunity) OR NOT EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=v_conversation AND c.is_human_active IS TRUE) THEN RAISE EXCEPTION 'R1_INBOUND_OR_CONTEXT_LOST'; END IF;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('06_CUSTOMER_INBOUND_DURING_TAKEOVER',jsonb_build_object('message',v_customer_message.id,'context',v_customer_message.commercial_session_context_link_id));
  -- Invoke the actual materializer, with an actual incoming anchor. No fake PASS from marker.
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.materialize_sales_ai_reply_set_by_system(v_org,v_store,v_conversation,v_fixture_lead_id,v_customer_message.id,v_opportunity,'P19A R1 blocked AI','reactive_ai_reply',false,'[]'::jsonb,NULL,'{}'::jsonb);
    RAISE EXCEPTION 'R1_MATERIALIZER_UNEXPECTED_SUCCESS';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    GET STACKED DIAGNOSTICS v_error=MESSAGE_TEXT;
    IF v_error IS DISTINCT FROM 'P19A_F12_14_I_AI_BLOCKED_BY_PENDING_HUMAN_ECHO' THEN RAISE; END IF;
  END;
  RESET ROLE;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('07_PENDING_MATERIALIZER_BLOCKED',jsonb_build_object('error',v_error));
  -- Artificial unsent AI claim, only inside a synthetic tenant. Real sender gate must deny it.
  SET LOCAL ROLE service_role;
  SELECT * INTO STRICT v_ai FROM public.insert_message(v_conversation,'ai','outgoing','text','P19A R1 synthetic unsent AI',NULL,NULL,jsonb_build_object('send_external',true,'external_channel','whatsapp','outbound_kind','reactive_ai_reply','commercial_opportunity_id',v_opportunity,'source_message_id',v_customer_message.id,'runner','p19a-r1'));
  RESET ROLE;
  UPDATE public.messages m SET outbound_delivery_state='processing',outbound_claimed_at=clock_timestamp(),outbound_claimed_by='p19a-r4',outbound_attempt_started_at=NULL WHERE m.id=v_ai.id AND m.organization_id=v_org AND m.store_id=v_store AND m.external_message_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'R1_AI_CLAIM_SETUP_FAILED'; END IF;
  SET LOCAL ROLE service_role;
  v_gate:=public.validate_or_cancel_whatsapp_external_send_by_system(v_org,v_store,v_ai.id);
  RESET ROLE;
  IF v_gate->>'decision' IS DISTINCT FROM 'blocked' OR v_gate->>'reason' IS DISTINCT FROM 'pending_human_echo_ingress' OR NOT EXISTS(SELECT 1 FROM public.messages m WHERE m.id=v_ai.id AND m.organization_id=v_org AND m.outbound_delivery_state='failed' AND m.outbound_attempt_started_at IS NULL AND m.external_message_id IS NULL) THEN RAISE EXCEPTION 'R1_OUTBOUND_GATE_FAILED: %',v_gate; END IF;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('08_EXTERNAL_SEND_GATE_BLOCKED',v_gate);
  SET LOCAL ROLE service_role;
  PERFORM public.complete_human_echo_ingress_by_system(v_org,v_store,v_conversation,v_echo);
  IF public.is_human_echo_ingress_pending_by_system(v_org,v_store,v_conversation) IS DISTINCT FROM false THEN RAISE EXCEPTION 'R1_COMPLETION_FENCE_REMAINS'; END IF;
  SELECT * INTO STRICT v_duplicate FROM public.persist_human_echo_at_trusted_ingress_by_system(v_org,v_store,v_phone_id,v_business,v_message,v_payload,'message:'||v_echo,clock_timestamp());
  RESET ROLE;
  IF v_duplicate.status IS DISTINCT FROM 'duplicate_completed' OR v_duplicate.message_id IS DISTINCT FROM v_first.message_id OR v_duplicate.inbox_id IS DISTINCT FROM v_first.inbox_id THEN RAISE EXCEPTION 'R1_COMPLETED_REPLAY_FAILED'; END IF;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('09_COMPLETED_ECHO_REPLAY',to_jsonb(v_duplicate));
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.materialize_sales_ai_reply_set_by_system(v_org,v_store,v_conversation,v_fixture_lead_id,v_customer_message.id,v_opportunity,'P19A R1 blocked AI','reactive_ai_reply',false,'[]'::jsonb,NULL,'{}'::jsonb);
    RAISE EXCEPTION 'R1_HUMAN_MATERIALIZER_UNEXPECTED_SUCCESS';
  EXCEPTION WHEN insufficient_privilege THEN
    GET STACKED DIAGNOSTICS v_error=MESSAGE_TEXT;
    IF v_error IS DISTINCT FROM 'P19A_4_T3_N2_AI_BLOCKED_BY_HUMAN_CONTROL' THEN RAISE; END IF;
  END;
  RESET ROLE;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('10_HUMAN_CONTROL_WITHOUT_PENDING_FENCE',jsonb_build_object('error',v_error));
  -- Fresh second echo leaves a pending fence for explicit release test.
  v_message:=jsonb_set(jsonb_set(v_message,'{id}',to_jsonb(v_echo2)),'{timestamp}',to_jsonb(floor(extract(epoch from clock_timestamp()))::bigint::text));
  v_payload:=jsonb_set(v_payload,'{message}',v_message);
  SET LOCAL ROLE service_role;
  SELECT * INTO STRICT v_second FROM public.persist_human_echo_at_trusted_ingress_by_system(v_org,v_store,v_phone_id,v_business,v_message,v_payload,'message:'||v_echo2,clock_timestamp());
  IF v_second.status IS DISTINCT FROM 'claimed' OR v_second.conversation_id IS DISTINCT FROM v_conversation OR public.is_human_echo_ingress_pending_by_system(v_org,v_store,v_conversation) IS DISTINCT FROM true THEN RAISE EXCEPTION 'R1_SECOND_ECHO_FAILED'; END IF;
  RESET ROLE;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('11_SECOND_FRESH_ECHO',to_jsonb(v_second));
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',v_denied::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',v_denied)::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.panel_release_conversation_to_ai_scoped(v_org,v_conversation,NULL,'R1 unauthorized release');
    RAISE EXCEPTION 'R1_UNAUTHORIZED_RELEASE_ALLOWED';
  EXCEPTION WHEN insufficient_privilege THEN GET STACKED DIAGNOSTICS v_error=MESSAGE_TEXT;
  END;
  RESET ROLE;
  IF NOT EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=v_conversation AND c.is_human_active IS TRUE) THEN RAISE EXCEPTION 'R1_DENIED_RELEASE_CHANGED_CONTROL'; END IF;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('12_INACTIVE_ACTOR_RELEASE_DENIED',jsonb_build_object('error',v_error));
  PERFORM set_config('request.jwt.claim.sub',v_actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',v_actor)::text,true);
  SET LOCAL ROLE authenticated;
  PERFORM public.panel_release_conversation_to_ai_scoped(v_org,v_conversation,NULL,'R1 explicit CRM release');
  RESET ROLE;
  SELECT l.released_at,to_jsonb(l) INTO STRICT v_released_at,v_release FROM public.conversation_human_takeover_leases l WHERE l.conversation_id=v_conversation AND l.organization_id=v_org AND l.store_id=v_store;
  IF v_released_at IS NULL OR NOT EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=v_conversation AND c.is_human_active IS FALSE) THEN RAISE EXCEPTION 'R1_EXPLICIT_RELEASE_FAILED'; END IF;
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  SET LOCAL ROLE service_role;
  IF public.is_human_echo_ingress_pending_by_system(v_org,v_store,v_conversation) IS DISTINCT FROM false THEN RAISE EXCEPTION 'R1_RELEASE_FENCE_NOT_CLEARED'; END IF;
  RESET ROLE;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('13_AUTHORIZED_CRM_RELEASE',v_release);
  v_message:=jsonb_set(jsonb_set(v_message,'{id}',to_jsonb(v_old)),'{timestamp}',to_jsonb(floor(extract(epoch from (v_released_at-interval '60 seconds')))::bigint::text));
  v_payload:=jsonb_set(v_payload,'{message}',v_message);
  SET LOCAL ROLE service_role;
  SELECT * INTO STRICT v_late FROM public.persist_human_echo_at_trusted_ingress_by_system(v_org,v_store,v_phone_id,v_business,v_message,v_payload,'message:'||v_old,clock_timestamp());
  RESET ROLE;
  IF v_late.status IS DISTINCT FROM 'stale_historical' OR v_late.conversation_id IS DISTINCT FROM v_conversation OR v_late.message_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.messages m WHERE m.id=v_late.message_id AND m.organization_id=v_org AND m.external_message_id=v_old AND m.sender='human') OR (SELECT to_jsonb(l) FROM public.conversation_human_takeover_leases l WHERE l.conversation_id=v_conversation) IS DISTINCT FROM v_release OR NOT EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=v_conversation AND c.is_human_active IS FALSE) THEN RAISE EXCEPTION 'R1_HISTORICAL_ECHO_REACTIVATED_OR_LOST'; END IF;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('14_HISTORICAL_ECHO_WITHOUT_REACTIVATION',to_jsonb(v_late));
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.persist_human_echo_at_trusted_ingress_by_system(v_other_org,v_store,v_phone_id,v_business,v_message,v_payload,'tenant-mismatch:'||v_old,clock_timestamp());
    RAISE EXCEPTION 'R1_TENANT_MISMATCH_ALLOWED';
  EXCEPTION WHEN insufficient_privilege THEN
    GET STACKED DIAGNOSTICS v_error=MESSAGE_TEXT;
    IF v_error IS DISTINCT FROM 'P19A_F12_14_K_INTEGRATION_SCOPE_MISMATCH' THEN RAISE; END IF;
  END;
  RESET ROLE;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('15_CROSS_ORG_DENIED',jsonb_build_object('error',v_error));
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.persist_human_echo_at_trusted_ingress_by_system(v_org,v_other_store,v_phone_id,v_business,v_message,v_payload,'store-mismatch:'||v_old,clock_timestamp());
    RAISE EXCEPTION 'R1_STORE_MISMATCH_ALLOWED';
  EXCEPTION WHEN insufficient_privilege THEN
    GET STACKED DIAGNOSTICS v_error=MESSAGE_TEXT;
    IF v_error IS DISTINCT FROM 'P19A_F12_14_K_INTEGRATION_SCOPE_MISMATCH' THEN RAISE; END IF;
  END;
  RESET ROLE;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('16_CROSS_STORE_DENIED',jsonb_build_object('error',v_error));
  INSERT INTO public.channel_whatsapp_inbox(organization_id,store_id,provider,external_event_id,payload,processing_error) VALUES
    (v_org,v_store,'meta','status:'||v_status,jsonb_build_object('source','meta_whatsapp_webhook','event_kind','status','status',jsonb_build_object('id',v_status,'status','delivered')),'whatsapp_status_retryable:r1');
  SET LOCAL ROLE service_role;
  SELECT * INTO STRICT v_claim FROM public.claim_whatsapp_status_event_by_system(v_org,v_store,v_status,'p19a-r1',120);
  RESET ROLE;
  IF v_claim.id IS NULL OR v_claim.claim_token IS NULL OR v_claim.attempt_count IS DISTINCT FROM 1 OR v_claim.external_event_id IS DISTINCT FROM 'status:'||v_status THEN RAISE EXCEPTION 'R1_STATUS_CLAIM_FAILED'; END IF;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('17_STATUS_CLAIM',jsonb_build_object('id',v_claim.id,'attempt',v_claim.attempt_count));
  -- Three independent synthetic conversations. The no-op is verified by exact hash before invocation.
  FOR v_i IN 1..3 LOOP
    v_c:=v_age_conversations[v_i]; v_l:=v_age_leads[v_i]; v_age:=v_ages[v_i];
    INSERT INTO public.leads(id,organization_id,store_id,name,phone,state) VALUES(v_l,v_org,v_store,'P19A R1 elapsed '||v_i,v_age_phones[v_i],'novo_lead');
    INSERT INTO public.conversations(id,organization_id,lead_id,status,is_human_active) VALUES(v_c,v_org,v_l,'active',false);
    SET LOCAL ROLE service_role;
    PERFORM public.human_takeover_conversation(v_c,'R1 elapsed fixture');
    RESET ROLE;
    v_event_at:=clock_timestamp()-v_age-interval '1 second';
    -- Update timestamps only on newly created synthetic leases; no production record touched.
    UPDATE public.conversation_human_takeover_leases l SET takeover_started_at=v_event_at,last_human_activity_at=v_event_at,notice_30_at=v_event_at+interval '30 minutes' WHERE l.conversation_id=v_c AND l.organization_id=v_org AND l.store_id=v_store AND l.released_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'R1_ELAPSED_LEASE_MISSING:%',v_i; END IF;
    SELECT jsonb_build_object('conversation',to_jsonb(c),'lease',to_jsonb(l)) INTO STRICT v_before FROM public.conversations c JOIN public.conversation_human_takeover_leases l ON l.conversation_id=c.id AND l.organization_id=c.organization_id WHERE c.id=v_c AND c.organization_id=v_org AND l.store_id=v_store AND c.is_human_active IS TRUE AND l.released_at IS NULL AND l.last_human_activity_at<=clock_timestamp()-v_age;
    SET LOCAL ROLE service_role;
    FOR v_j IN 1..3 LOOP
      SELECT public.process_stale_human_conversations() INTO v_result;
      IF v_result IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'R1_TIMEOUT_RETURN_CHANGED'; END IF;
    END LOOP;
    RESET ROLE;
    SELECT jsonb_build_object('conversation',to_jsonb(c),'lease',to_jsonb(l)) INTO STRICT v_after FROM public.conversations c JOIN public.conversation_human_takeover_leases l ON l.conversation_id=c.id AND l.organization_id=c.organization_id WHERE c.id=v_c AND c.organization_id=v_org AND l.store_id=v_store;
    IF v_after IS DISTINCT FROM v_before THEN RAISE EXCEPTION 'R1_TIMEOUT_CHANGED_LEASE:%',v_age; END IF;
    INSERT INTO pg_temp.zion_n15_r1_results VALUES ('18_TIMEOUT_'||v_i,jsonb_build_object('age',v_age::text,'calls',3,'conversation',v_c,'lead',v_l));
  END LOOP;
  PERFORM set_config('request.jwt.claim.role','anon',true);
  PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims','{"role":"anon"}',true);
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM public.process_stale_human_conversations();
    RAISE EXCEPTION 'R1_ANON_TIMEOUT_ALLOWED';
  EXCEPTION WHEN insufficient_privilege THEN GET STACKED DIAGNOSTICS v_error=MESSAGE_TEXT;
  END;
  RESET ROLE;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('19_ANON_TIMEOUT_DENIED',jsonb_build_object('error',v_error));
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',v_actor::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',v_actor)::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.process_stale_human_conversations();
    RAISE EXCEPTION 'R1_AUTHENTICATED_TIMEOUT_ALLOWED';
  EXCEPTION WHEN insufficient_privilege THEN GET STACKED DIAGNOSTICS v_error=MESSAGE_TEXT;
  END;
  RESET ROLE;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('20_AUTHENTICATED_TIMEOUT_DENIED',jsonb_build_object('error',v_error));
  PERFORM set_config('request.jwt.claim.role','',true);
  PERFORM set_config('request.jwt.claim.sub','',true);
  PERFORM set_config('request.jwt.claims','{}',true);
  IF EXISTS (SELECT 1 FROM public.messages m WHERE m.organization_id IN (v_org,v_other_org) AND (m.outbound_delivery_state IN ('processing','uncertain','pending','sent') OR m.outbound_attempt_started_at IS NOT NULL) AND m.sender='ai') THEN RAISE EXCEPTION 'R1_UNEXPECTED_AI_SEND_STATE'; END IF;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('21_NO_AI_SEND_AUTHORIZED',jsonb_build_object('ai_message',v_ai.id,'state','failed','provider_calls',0));
  IF EXISTS (SELECT 1 FROM pg_temp.zion_n15_r1_baseline b JOIN pg_proc p ON p.oid=b.oid WHERE (to_jsonb(p)-'prosrc') IS DISTINCT FROM b.catalog_metadata OR (p.proname NOT IN ('materialize_sales_ai_reply_set_by_system','validate_or_cancel_whatsapp_external_send_by_system') AND md5(p.prosrc) IS DISTINCT FROM b.body_md5)) THEN RAISE EXCEPTION 'R1_UNRELATED_AUTHORITY_DRIFT'; END IF;
  INSERT INTO pg_temp.zion_n15_r1_results VALUES ('22_AUTHORITY_METADATA_PRESERVED',jsonb_build_object('baseline_count',8));
END;
$homologation$;
-- Actual assertions are recorded only after success. The three age records are separate.
DO $final$ BEGIN
  IF (SELECT count(*) FROM pg_temp.zion_n15_r1_results)<>24 THEN RAISE EXCEPTION 'R1_RESULT_COUNT_MISMATCH'; END IF;
END; $final$;
SELECT 'P19A_WHATSAPP_R4_PASS_PENDING_INDEPENDENT_ROLLBACK' AS verdict,
       count(*) AS passed, 0 AS failed, count(*) AS total,
       jsonb_object_agg(test,evidence ORDER BY test) AS evidence,
       (SELECT jsonb_agg(jsonb_build_object('signature',signature,'body_md5',body_md5,'definition_md5',definition_md5,'catalog_md5',md5(catalog_metadata::text)) ORDER BY signature) FROM pg_temp.zion_n15_r1_baseline) AS original_authorities,
       jsonb_build_object('org','a10f0000-0000-4000-8000-000000000001','other_org','a10f0000-0000-4000-8000-000000000016','store','a10f0000-0000-4000-8000-000000000002','other_store','a10f0000-0000-4000-8000-000000000017','actor','a10f0000-0000-4000-8000-000000000005','denied_actor','a10f0000-0000-4000-8000-000000000006','lead','a10f0000-0000-4000-8000-000000000003','customer','a10f0000-0000-4000-8000-000000000007','opportunity','a10f0000-0000-4000-8000-000000000008','lead_link','a10f0000-0000-4000-8000-000000000022','subscription','a10f0000-0000-4000-8000-000000000019') AS fixture_scope,
       ARRAY['Assistant release','hard hold end-to-end','webhook HTTP','media processing','parallel sessions','real Meta delivery','latency'] AS not_executed
FROM pg_temp.zion_n15_r1_results;
ROLLBACK;
