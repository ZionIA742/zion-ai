begin;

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

commit;
