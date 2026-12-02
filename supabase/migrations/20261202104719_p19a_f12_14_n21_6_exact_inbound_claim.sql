-- ZION / P19A / F12.14-N.21.7-R2
-- Fresh textual inbound persistence reservation.
-- A normal release restores the reserved attempt.
-- An interrupted worker remains recoverable by the canonical cron.
-- This migration does not finalize an inbox event.

begin;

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

commit;
