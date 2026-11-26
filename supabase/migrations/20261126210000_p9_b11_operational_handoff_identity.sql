begin;

select pg_advisory_xact_lock(hashtextextended('p9_b11_operational_handoff_identity', 0));

do $$
declare
  duplicate_count integer;
begin
  if to_regclass('public.store_assistant_operational_tasks') is null then
    raise exception 'P9_B11_HANDOFF_TASK_TABLE_MISSING';
  end if;

  select count(*)
    into duplicate_count
  from (
    select
      organization_id,
      store_id,
      btrim(task_payload ->> 'operation_key') as operation_key
    from public.store_assistant_operational_tasks
    where task_type in (
      'commercial_visit_request',
      'commercial_quote_request',
      'customer_human_handoff_request'
    )
      and nullif(btrim(task_payload ->> 'operation_key'), '') is not null
    group by organization_id, store_id, btrim(task_payload ->> 'operation_key')
    having count(*) > 1
  ) duplicates;

  if duplicate_count > 0 then
    raise exception
      'P9_B11_HANDOFF_OPERATION_KEY_DUPLICATES:%', duplicate_count
      using errcode = '23505';
  end if;
end;
$$;

create unique index store_assistant_operational_tasks_handoff_operation_key_uidx
  on public.store_assistant_operational_tasks (
    organization_id,
    store_id,
    btrim(task_payload ->> 'operation_key')
  )
  where task_type in (
    'commercial_visit_request',
    'commercial_quote_request',
    'customer_human_handoff_request'
  )
    and nullif(btrim(task_payload ->> 'operation_key'), '') is not null;

do $$
begin
  if not exists (
    select 1
    from pg_index i
    join pg_class c on c.oid = i.indexrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'store_assistant_operational_tasks_handoff_operation_key_uidx'
      and i.indisunique
      and i.indisvalid
      and i.indisready
  ) then
    raise exception 'P9_B11_HANDOFF_OPERATION_KEY_INDEX_NOT_READY';
  end if;
end;
$$;

commit;
