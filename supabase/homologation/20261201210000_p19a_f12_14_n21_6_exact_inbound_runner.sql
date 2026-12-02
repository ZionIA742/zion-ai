-- ZION P19A N21.7-R3
-- Functional rehearsal. No permanent installation.
-- Execute as one transaction in Supabase SQL Editor.

begin;

set local lock_timeout = '3s';

create temp table pg_temp.n21_results (
    scenario text primary key,
    status text not null
) on commit preserve rows;

create temp table pg_temp.n21_baseline
on commit preserve rows as
select
    signature,
    md5(pg_get_functiondef(to_regprocedure(signature))) as definition_hash
from unnest(array[
    'public.claim_whatsapp_inbox_events_by_system(uuid,uuid,integer,text,integer,integer)',
    'public.assert_whatsapp_inbox_event_claim_by_system(uuid,uuid,uuid,uuid)',
    'public.finalize_whatsapp_inbox_event_by_system(uuid,uuid,uuid,uuid,text,text,integer)'
]) as t(signature);

do $guard$
begin
    if exists (
        select 1 from pg_temp.n21_baseline
        where definition_hash is null
    ) then
        raise exception 'N21_BASELINE_AUTHORITY_MISSING';
    end if;

    if exists (
        select 1
        from supabase_migrations.schema_migrations
        where version::text = '20261202104719'
    ) then
        raise exception 'N21_MIGRATION_ALREADY_REGISTERED';
    end if;
end;
$guard$;


set local search_path = pg_catalog, pg_temp, public;

do $preflight$
begin
  if to_regclass('public.channel_whatsapp_inbox') is null
     or to_regprocedure(
       'public.claim_whatsapp_inbox_events_by_system(uuid,uuid,integer,text,integer,integer)'
     ) is null
     or to_regprocedure(
       'public.assert_whatsapp_inbox_event_claim_by_system(uuid,uuid,uuid,uuid)'
     ) is null
     or to_regprocedure(
       'public.finalize_whatsapp_inbox_event_by_system(uuid,uuid,uuid,uuid,text,text,integer)'
     ) is null then
    raise exception 'N21_CANONICAL_WORKER_AUTHORITY_MISSING';
  end if;

  if to_regprocedure(
       'public.claim_whatsapp_inbox_event_by_system(uuid,uuid,uuid,text,integer,integer)'
     ) is not null
     or to_regprocedure(
       'public.release_whatsapp_inbox_event_claim_by_system(uuid,uuid,uuid,uuid)'
     ) is not null then
    raise exception 'N21_EXACT_AUTHORITY_ALREADY_EXISTS';
  end if;
end;
$preflight$;

create function public.claim_whatsapp_inbox_event_by_system(
  p_organization_id uuid,
  p_store_id uuid,
  p_inbox_id uuid,
  p_claimed_by text,
  p_lease_seconds integer default 120,
  p_max_attempts integer default 3
)
returns table (
  id uuid,
  organization_id uuid,
  store_id uuid,
  provider text,
  external_event_id text,
  payload jsonb,
  received_at timestamptz,
  processed_at timestamptz,
  processing_error text,
  claim_token uuid,
  claim_expires_at timestamptz,
  attempt_count integer
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'ZION_WORKER_SERVICE_ROLE_REQUIRED'
      using errcode = '42501';
  end if;

  if p_organization_id is null
     or p_store_id is null
     or p_inbox_id is null
     or p_claimed_by is distinct from (
       'whatsapp-webhook:' ||
       p_organization_id::text || ':' ||
       p_store_id::text
     )
     or p_lease_seconds is null
     or p_lease_seconds < 60
     or p_lease_seconds > 3600
     or p_max_attempts is distinct from 3 then
    raise exception 'ZION_WORKER_INVALID_EXACT_CLAIM_ARGUMENTS'
      using errcode = '22023';
  end if;

  return query
  with picked as (
    select i.id
    from public.channel_whatsapp_inbox as i
    where i.organization_id = p_organization_id
      and i.store_id = p_store_id
      and i.id = p_inbox_id
      and i.provider = 'meta'
      and i.payload ->> 'source' = 'meta_whatsapp_webhook'
      and i.payload ->> 'event_kind' = 'message'
      and i.payload #>> '{message,type}' = 'text'
      and nullif(btrim(i.payload #>> '{message,id}'), '') is not null
      and nullif(btrim(i.payload #>> '{message,text,body}'), '') is not null
      and i.processed_at is null
      and i.processing_error is null
      and i.attempt_count = 0
      and i.claim_token is null
      and i.claim_expires_at is null
      and i.claimed_by is null
    for update of i skip locked
  )
  update public.channel_whatsapp_inbox as i
  set claim_token = pg_catalog.gen_random_uuid(),
      claim_expires_at =
        clock_timestamp() + make_interval(secs => p_lease_seconds),
      claimed_by = p_claimed_by,
      attempt_count = i.attempt_count + 1
  from picked as p
  where i.id = p.id
  returning
    i.id,
    i.organization_id,
    i.store_id,
    i.provider,
    i.external_event_id,
    i.payload,
    i.received_at,
    i.processed_at,
    i.processing_error,
    i.claim_token,
    i.claim_expires_at,
    i.attempt_count;
end;
$function$;

create function public.release_whatsapp_inbox_event_claim_by_system(
  p_organization_id uuid,
  p_store_id uuid,
  p_inbox_id uuid,
  p_claim_token uuid
)
returns table (
  ok boolean,
  id uuid,
  claim_token uuid,
  attempt_count integer
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'ZION_WORKER_SERVICE_ROLE_REQUIRED'
      using errcode = '42501';
  end if;

  return query
  update public.channel_whatsapp_inbox as i
  set claim_token = null,
      claim_expires_at = null,
      claimed_by = null,
      attempt_count = i.attempt_count - 1
  where i.organization_id = p_organization_id
    and i.store_id = p_store_id
    and i.id = p_inbox_id
    and i.claim_token = p_claim_token
    and p_claim_token is not null
    and i.claim_expires_at > clock_timestamp()
    and i.claimed_by = (
      'whatsapp-webhook:' ||
      p_organization_id::text || ':' ||
      p_store_id::text
    )
    and i.provider = 'meta'
    and i.payload ->> 'source' = 'meta_whatsapp_webhook'
    and i.payload ->> 'event_kind' = 'message'
    and i.payload #>> '{message,type}' = 'text'
    and i.attempt_count = 1
    and i.processing_error is null
    and i.processed_at is null
  returning
    true,
    i.id,
    p_claim_token,
    i.attempt_count;

  if not found then
    return query
    select false, p_inbox_id, p_claim_token, null::integer;
  end if;
end;
$function$;

alter function public.claim_whatsapp_inbox_event_by_system(
  uuid, uuid, uuid, text, integer, integer
) owner to postgres;

alter function public.release_whatsapp_inbox_event_claim_by_system(
  uuid, uuid, uuid, uuid
) owner to postgres;

revoke all on function public.claim_whatsapp_inbox_event_by_system(
  uuid, uuid, uuid, text, integer, integer
) from public, anon, authenticated;

revoke all on function public.release_whatsapp_inbox_event_claim_by_system(
  uuid, uuid, uuid, uuid
) from public, anon, authenticated;

grant execute on function public.claim_whatsapp_inbox_event_by_system(
  uuid, uuid, uuid, text, integer, integer
) to service_role;

grant execute on function public.release_whatsapp_inbox_event_claim_by_system(
  uuid, uuid, uuid, uuid
) to service_role;



do $test$
declare
    v_org uuid := 'b21f0000-0000-4000-8000-000000000001';
    v_other_org uuid := 'b21f0000-0000-4000-8000-000000000002';
    v_store uuid := 'b21f0000-0000-4000-8000-000000000003';
    v_other_store uuid := 'b21f0000-0000-4000-8000-000000000004';

    v_main uuid := 'b21f0000-0000-4000-8000-000000000011';
    v_unrelated uuid := 'b21f0000-0000-4000-8000-000000000012';
    v_expired uuid := 'b21f0000-0000-4000-8000-000000000013';

    v_bad_token uuid := 'b21f0000-0000-4000-8000-000000000099';

    v_claim record;
    v_release record;
    v_cron record;
    v_token uuid;
    v_expired_token uuid;
    v_name text;
    v_n integer;
    v_row record;

    v_sig_claim text :=
      'public.claim_whatsapp_inbox_event_by_system(uuid,uuid,uuid,text,integer,integer)';

    v_sig_release text :=
      'public.release_whatsapp_inbox_event_claim_by_system(uuid,uuid,uuid,uuid)';

begin
    if exists (
        select 1 from public.organizations
        where id in (v_org, v_other_org)
    ) or exists (
        select 1 from public.stores
        where id in (v_store, v_other_store)
    ) or exists (
        select 1 from public.channel_whatsapp_inbox
        where id::text like 'b21f0000-0000-4000-8000-%'
    ) then
        raise exception 'N21_SYNTHETIC_FIXTURE_COLLISION';
    end if;

    insert into public.organizations(
        id, name, subscription_status
    ) values
        (v_org, 'P19A N21 synthetic A', 'active'),
        (v_other_org, 'P19A N21 synthetic B', 'active');

    insert into public.stores(
        id, organization_id, name
    ) values
        (v_store, v_org, 'P19A N21 synthetic A'),
        (v_other_store, v_org, 'P19A N21 synthetic B');

    insert into public.channel_whatsapp_inbox(
        id, organization_id, store_id,
        provider, external_event_id, payload
    )
    select
        x.id, v_org, v_store,
        'meta', 'message:n21-r3-' || x.id::text,
        jsonb_build_object(
            'source', 'meta_whatsapp_webhook',
            'event_kind', 'message',
            'message', jsonb_build_object(
                'id', 'n21-r3-' || x.id::text,
                'type', 'text',
                'text', jsonb_build_object(
                    'body', 'Synthetic message'
                )
            )
        )
    from (values (v_main), (v_unrelated)) as x(id);

    insert into pg_temp.n21_results
    values ('01_SYNTHETIC_FIXTURES', 'PASS');

    if has_function_privilege('anon', v_sig_claim, 'EXECUTE')
       or has_function_privilege('authenticated', v_sig_claim, 'EXECUTE')
       or has_function_privilege('anon', v_sig_release, 'EXECUTE')
       or has_function_privilege('authenticated', v_sig_release, 'EXECUTE')
       or not has_function_privilege('service_role', v_sig_claim, 'EXECUTE')
       or not has_function_privilege('service_role', v_sig_release, 'EXECUTE')
    then
        raise exception 'N21_ACL_FAILURE';
    end if;

    insert into pg_temp.n21_results
    values ('02_ACL_BOUNDARY', 'PASS');

    perform set_config(
        'request.jwt.claim.role', 'service_role', true
    );

    perform set_config(
        'request.jwt.claims', '{"role":"service_role"}', true
    );

    v_name := 'whatsapp-webhook:' ||
              v_org::text || ':' || v_store::text;

    set local role service_role;

    select * into strict v_claim
    from public.claim_whatsapp_inbox_event_by_system(
        v_org, v_store, v_main, v_name, 120, 3
    );

    reset role;

    if v_claim.id is distinct from v_main
       or v_claim.claim_token is null
       or v_claim.attempt_count is distinct from 1
       or v_claim.claim_expires_at <= clock_timestamp()
    then
        raise exception 'N21_EXACT_CLAIM_FAILURE';
    end if;

    v_token := v_claim.claim_token;

    if not exists (
        select 1 from public.channel_whatsapp_inbox
        where id = v_unrelated
          and attempt_count = 0
          and claim_token is null
    ) then
        raise exception 'N21_UNRELATED_EVENT_AFFECTED';
    end if;

    insert into pg_temp.n21_results values
        ('03_EXACT_CLAIM', 'PASS'),
        ('04_UNRELATED_EVENT_PRESERVED', 'PASS');

    set local role service_role;

    select count(*) into v_n
    from public.claim_whatsapp_inbox_event_by_system(
        v_org, v_store, v_main, v_name, 120, 3
    );

    reset role;

    if v_n <> 0 then
        raise exception 'N21_DUPLICATE_CLAIM_ACCEPTED';
    end if;

    insert into pg_temp.n21_results
    values ('05_DUPLICATE_CLAIM_DENIED', 'PASS');

    set local role service_role;

    select count(*) into v_n
    from public.claim_whatsapp_inbox_event_by_system(
        v_org, v_other_store, v_main,
        'whatsapp-webhook:' || v_org::text ||
        ':' || v_other_store::text,
        120, 3
    );

    reset role;

    if v_n <> 0 then
        raise exception 'N21_FOREIGN_STORE_CLAIM_ACCEPTED';
    end if;

    set local role service_role;

    select count(*) into v_n
    from public.claim_whatsapp_inbox_event_by_system(
        v_other_org, v_store, v_main,
        'whatsapp-webhook:' || v_other_org::text ||
        ':' || v_store::text,
        120, 3
    );

    reset role;

    if v_n <> 0 then
        raise exception 'N21_FOREIGN_ORGANIZATION_CLAIM_ACCEPTED';
    end if;

    insert into pg_temp.n21_results values
        ('06_FOREIGN_STORE_DENIED', 'PASS'),
        ('07_FOREIGN_ORGANIZATION_DENIED', 'PASS');

    set local role service_role;

    select * into strict v_release
    from public.release_whatsapp_inbox_event_claim_by_system(
        v_org, v_store, v_main, v_bad_token
    );

    reset role;

    if v_release.ok is distinct from false then
        raise exception 'N21_WRONG_TOKEN_RELEASE_ACCEPTED';
    end if;

    insert into pg_temp.n21_results
    values ('08_WRONG_TOKEN_DENIED', 'PASS');

    -- Batch worker cannot claim main while its lease is active.
    -- The unrelated synthetic event remains available.

    set local role service_role;

    select * into strict v_cron
    from public.claim_whatsapp_inbox_events_by_system(
        v_org, v_store, 1, 'n21-synthetic-cron', 120, 3
    );

    reset role;

    if v_cron.id is distinct from v_unrelated then
        raise exception 'N21_CRON_CLAIM_OVERLAP';
    end if;

    insert into pg_temp.n21_results
    values ('09_ACTIVE_LEASE_EXCLUDES_CRON', 'PASS');

    set local role service_role;

    select * into strict v_row
    from public.finalize_whatsapp_inbox_event_by_system(
        v_org, v_store, v_unrelated,
        v_cron.claim_token, 'processed', null, 3
    );

    reset role;

    if v_row.ok is distinct from true then
        raise exception 'N21_SYNTHETIC_CRON_FINALIZE_FAILED';
    end if;

    set local role service_role;

    select * into strict v_release
    from public.release_whatsapp_inbox_event_claim_by_system(
        v_org, v_store, v_main, v_token
    );

    reset role;

    if v_release.ok is distinct from true
       or v_release.attempt_count is distinct from 0
       or not exists (
           select 1 from public.channel_whatsapp_inbox
           where id = v_main
             and claim_token is null
             and claim_expires_at is null
             and claimed_by is null
             and attempt_count = 0
             and processed_at is null
             and processing_error is null
       )
    then
        raise exception 'N21_RELEASE_DID_NOT_RESTORE_ATTEMPT';
    end if;

    insert into pg_temp.n21_results
    values ('10_RELEASE_RESTORES_RESERVATION', 'PASS');

    set local role service_role;

    select * into strict v_release
    from public.release_whatsapp_inbox_event_claim_by_system(
        v_org, v_store, v_main, v_token
    );

    reset role;

    if v_release.ok is distinct from false then
        raise exception 'N21_RELEASE_REPLAY_ACCEPTED';
    end if;

    insert into pg_temp.n21_results
    values ('11_RELEASE_REPLAY_DENIED', 'PASS');

    set local role service_role;

    select * into strict v_cron
    from public.claim_whatsapp_inbox_events_by_system(
        v_org, v_store, 1, 'n21-synthetic-cron', 120, 3
    );

    reset role;

    if v_cron.id is distinct from v_main
       or v_cron.attempt_count is distinct from 1
       or v_cron.claim_token is not distinct from v_token
    then
        raise exception 'N21_CRON_HANDOFF_FAILURE';
    end if;

    insert into pg_temp.n21_results
    values ('12_CRON_HANDOFF_WITH_FULL_ATTEMPT_BUDGET', 'PASS');

    set local role service_role;

    select * into strict v_release
    from public.release_whatsapp_inbox_event_claim_by_system(
        v_org, v_store, v_main, v_cron.claim_token
    );

    reset role;

    if v_release.ok is distinct from false then
        raise exception 'N21_WEBHOOK_RELEASE_ACCEPTED_CRON_CLAIM';
    end if;

    insert into pg_temp.n21_results
    values ('13_CRON_CLAIM_PROTECTED_FROM_WEBHOOK_RELEASE', 'PASS');

    set local role service_role;

    select * into strict v_row
    from public.finalize_whatsapp_inbox_event_by_system(
        v_org, v_store, v_main,
        v_cron.claim_token, 'processed', null, 3
    );

    reset role;

    if v_row.ok is distinct from true
       or not exists (
           select 1 from public.channel_whatsapp_inbox
           where id = v_main
             and processed_at is not null
             and claim_token is null
             and processing_error is null
       )
    then
        raise exception 'N21_CANONICAL_FINALIZATION_FAILURE';
    end if;

    insert into pg_temp.n21_results
    values ('14_CANONICAL_FINALIZATION', 'PASS');

    -- Simulate an interrupted webhook using a new synthetic row.

    insert into public.channel_whatsapp_inbox(
        id, organization_id, store_id,
        provider, external_event_id, payload
    ) values (
        v_expired, v_org, v_store, 'meta',
        'message:n21-r3-expired',
        jsonb_build_object(
            'source', 'meta_whatsapp_webhook',
            'event_kind', 'message',
            'message', jsonb_build_object(
                'id', 'n21-r3-expired',
                'type', 'text',
                'text', jsonb_build_object(
                    'body', 'Synthetic interrupted message'
                )
            )
        )
    );

    set local role service_role;

    select * into strict v_claim
    from public.claim_whatsapp_inbox_event_by_system(
        v_org, v_store, v_expired, v_name, 120, 3
    );

    reset role;

    v_expired_token := v_claim.claim_token;

    update public.channel_whatsapp_inbox
    set claim_expires_at = clock_timestamp() - interval '1 second'
    where id = v_expired
      and organization_id = v_org
      and store_id = v_store;

    set local role service_role;

    select * into strict v_release
    from public.release_whatsapp_inbox_event_claim_by_system(
        v_org, v_store, v_expired, v_expired_token
    );

    reset role;

    if v_release.ok is distinct from false then
        raise exception 'N21_EXPIRED_RELEASE_ACCEPTED';
    end if;

    insert into pg_temp.n21_results
    values ('15_EXPIRED_RELEASE_DENIED', 'PASS');

    set local role service_role;

    select * into strict v_cron
    from public.claim_whatsapp_inbox_events_by_system(
        v_org, v_store, 1, 'n21-synthetic-cron', 120, 3
    );

    reset role;

    if v_cron.id is distinct from v_expired
       or v_cron.attempt_count is distinct from 2
       or v_cron.claim_token is not distinct from v_expired_token
    then
        raise exception 'N21_EXPIRED_LEASE_RECOVERY_FAILURE';
    end if;

    insert into pg_temp.n21_results
    values ('16_EXPIRED_LEASE_RECOVERED_BY_CRON', 'PASS');

    set local role service_role;

    select * into strict v_release
    from public.release_whatsapp_inbox_event_claim_by_system(
        v_org, v_store, v_expired, v_expired_token
    );

    reset role;

    if v_release.ok is distinct from false then
        raise exception 'N21_STALE_TOKEN_ACCEPTED';
    end if;

    insert into pg_temp.n21_results
    values ('17_STALE_TOKEN_DENIED_AFTER_RECLAIM', 'PASS');

    set local role service_role;

    select * into strict v_row
    from public.finalize_whatsapp_inbox_event_by_system(
        v_org, v_store, v_expired,
        v_cron.claim_token, 'processed', null, 3
    );

    reset role;

    if v_row.ok is distinct from true then
        raise exception 'N21_RECOVERY_FINALIZE_FAILED';
    end if;

    -- Negative fixtures for noneligible fast-path events.

    insert into public.channel_whatsapp_inbox(
        id, organization_id, store_id,
        provider, external_event_id, payload,
        processing_error, processed_at
    )
    select
        x.id, v_org, v_other_store,
        'meta', 'n21-negative:' || x.id::text,
        jsonb_build_object(
            'source', x.source,
            'event_kind', x.kind,
            'message', jsonb_build_object(
                'id', 'n21-negative-' || x.id::text,
                'type', x.message_type,
                'text', jsonb_build_object(
                    'body', 'Synthetic negative fixture'
                )
            )
        ),
        x.error_text,
        case when x.completed then clock_timestamp()
             else null end
    from (values
        ('b21f0000-0000-4000-8000-000000000021'::uuid,
         'meta_whatsapp_webhook', 'status', 'text',
         null::text, false),
        ('b21f0000-0000-4000-8000-000000000022'::uuid,
         'meta_whatsapp_webhook', 'message', 'image',
         null::text, false),
        ('b21f0000-0000-4000-8000-000000000023'::uuid,
         'meta_whatsapp_webhook', 'message_echo', 'text',
         null::text, false),
        ('b21f0000-0000-4000-8000-000000000024'::uuid,
         'meta_whatsapp_webhook', 'message', 'text',
         'sales_ai_failed_final:synthetic', false),
        ('b21f0000-0000-4000-8000-000000000025'::uuid,
         'meta_whatsapp_webhook', 'message', 'text',
         'sales_ai_retryable:synthetic', false),
        ('b21f0000-0000-4000-8000-000000000026'::uuid,
         'meta_whatsapp_webhook', 'message', 'text',
         null::text, true)
    ) as x(id, source, kind, message_type, error_text, completed);

    for v_row in
        select id
        from public.channel_whatsapp_inbox
        where organization_id = v_org
          and store_id = v_other_store
    loop
        set local role service_role;

        select count(*) into v_n
        from public.claim_whatsapp_inbox_event_by_system(
            v_org, v_other_store, v_row.id,
            'whatsapp-webhook:' || v_org::text ||
            ':' || v_other_store::text,
            120, 3
        );

        reset role;

        if v_n <> 0 then
            raise exception 'N21_NEGATIVE_FIXTURE_CLAIMED:%',
                v_row.id;
        end if;

        insert into pg_temp.n21_results
        values (
            '18_NEGATIVE_FIXTURE_' || v_row.id::text,
            'PASS'
        );
    end loop;

    if exists (
        select 1
        from pg_temp.n21_baseline
        where definition_hash is distinct from
            md5(pg_get_functiondef(to_regprocedure(signature)))
    ) then
        raise exception 'N21_CANONICAL_AUTHORITY_CHANGED';
    end if;

    insert into pg_temp.n21_results
    values ('19_CANONICAL_AUTHORITIES_PRESERVED', 'PASS');

end;
$test$;

select jsonb_build_object(
    'diagnostic', 'P19A_N21_7_R3_FUNCTIONAL_ROLLBACK',
    'passed', (
        select count(*) from pg_temp.n21_results
        where status = 'PASS'
    ),
    'results', (
        select jsonb_agg(to_jsonb(r) order by r.scenario)
        from pg_temp.n21_results r
    ),
    'canonical_baseline', (
        select jsonb_agg(to_jsonb(b) order by b.signature)
        from pg_temp.n21_baseline b
    ),
    'real_two_session_concurrency', 'NOT_EXECUTED',
    'external_delivery', 'NONE',
    'permanent_installation', 'NONE',
    'verdict', 'N21_7_R3_FUNCTIONAL_CHECKS_PASS'
) as diagnostic;

rollback;
