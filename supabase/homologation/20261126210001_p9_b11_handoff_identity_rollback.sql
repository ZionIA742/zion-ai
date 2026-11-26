-- P9 B11 2.2 rollback homologation.
-- Session-local snapshots survive the explicit rollback.

set lock_timeout = '5s';
set statement_timeout = '60s';

create temporary table p9_b11_trigger_snapshot
on commit preserve rows as
select
    t.tgname,
    p.proname,
    md5(
        pg_get_triggerdef(t.oid) ||
        pg_get_functiondef(p.oid) ||
        t.tgenabled::text
    ) as fingerprint
from pg_trigger t
join pg_proc p on p.oid = t.tgfoid
where t.tgrelid =
    'public.store_assistant_operational_tasks'::regclass
  and t.tgname =
    'trg_p9_10_4_d_i4_store_assistant_operational_tasks'
  and p.proname =
    'p9_10_4_d_guard_recovery_row_write'
  and p.pronamespace = 'public'::regnamespace
  and t.tgenabled = 'O'
  and not t.tgisinternal;

create temporary table p9_b11_legacy_snapshot
on commit preserve rows as
select
    count(*) as legacy_count,
    md5(coalesce(
        string_agg(
            md5(to_jsonb(t)::text),
            '' order by t.id
        ),
        ''
    )) as fingerprint
from public.store_assistant_operational_tasks t
where task_type in (
    'commercial_visit_request',
    'commercial_quote_request',
    'customer_human_handoff_request'
)
and nullif(btrim(task_payload ->> 'operation_key'), '') is null;

do $$
begin
    if (select count(*) from pg_temp.p9_b11_trigger_snapshot) <> 1 then
        raise exception 'P9_B11_EXPECTED_RECOVERY_TRIGGER_NOT_FOUND';
    end if;

    if to_regclass(
        'public.store_assistant_operational_tasks_handoff_operation_key_uidx'
    ) is not null then
        raise exception 'P9_B11_INDEX_ALREADY_INSTALLED';
    end if;

    if exists (
        select 1
        from public.store_assistant_operational_tasks
        where left(task_payload ->> 'operation_key', length('p9_b11_homologation_2_2_')) =
            'p9_b11_homologation_2_2_'
    ) then
        raise exception 'P9_B11_HOMOLOGATION_IDENTIFIERS_ALREADY_PRESENT';
    end if;
end;
$$;

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Exact migration body, without its external BEGIN/COMMIT delimiters.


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



-- Functional checks: duplicate rejection, distinct operations,
-- store scope separation and preservation of legacy records.

do $$
declare
    f record;
    other_f record;
    kind text;
    operation_key text;
    duplicate_sqlstate text;
    duplicate_message text;
    index_definition text;
    second_scope uuid;
begin
    select
        organization_id,
        store_id,
        related_lead_id,
        related_conversation_id,
        commercial_opportunity_id,
        timezone_name
    into f
    from public.store_assistant_operational_tasks
    where task_type in (
        'commercial_visit_request',
        'commercial_quote_request'
    )
    and related_conversation_id is not null
    and commercial_opportunity_id is not null
    order by id
    limit 1;

    if not found then
        raise exception 'P9_B11_SYNTHETIC_FIXTURE_PREREQUISITE_MISSING';
    end if;

    -- Test all three handoff types on the real table.
    foreach kind in array array[
        'commercial_visit_request',
        'commercial_quote_request',
        'customer_human_handoff_request'
    ]
    loop
        operation_key :=
            'p9_b11_homologation_2_2_' || kind;

        insert into public.store_assistant_operational_tasks (
            organization_id, store_id, task_type,
            status, priority, title,
            related_lead_id, related_conversation_id,
            commercial_opportunity_id,
            timezone_name, task_payload
        ) values (
            f.organization_id, f.store_id, kind,
            'open', 'high', 'P9 B11 rollback fixture',
            f.related_lead_id, f.related_conversation_id,
            case when kind = 'customer_human_handoff_request'
                then null else f.commercial_opportunity_id end,
            f.timezone_name,
            jsonb_build_object('operation_key', operation_key)
        );

        begin
            insert into public.store_assistant_operational_tasks (
                organization_id, store_id, task_type,
                status, priority, title,
                related_lead_id, related_conversation_id,
                commercial_opportunity_id,
                timezone_name, task_payload
            ) values (
                f.organization_id, f.store_id, kind,
                'resolved', 'high', 'P9 B11 duplicate fixture',
                f.related_lead_id, f.related_conversation_id,
                case when kind = 'customer_human_handoff_request'
                    then null else f.commercial_opportunity_id end,
                f.timezone_name,
                jsonb_build_object(
                    'operation_key', ' ' || operation_key || ' '
                )
            );

            raise exception 'P9_B11_DUPLICATE_ACCEPTED:%', kind;

        exception when unique_violation then
            get stacked diagnostics
                duplicate_sqlstate = returned_sqlstate,
                duplicate_message = constraint_name;

            if duplicate_sqlstate is distinct from '23505' then
                raise exception
                    'P9_B11_DUPLICATE_WRONG_SQLSTATE:%',
                    duplicate_sqlstate;
            end if;

            if duplicate_message is distinct from
                'store_assistant_operational_tasks_handoff_operation_key_uidx'
            then
                raise exception
                    'P9_B11_DUPLICATE_WRONG_CONSTRAINT:%',
                    duplicate_message;
            end if;
        end;

        raise notice 'DUPLICATE_REJECTED|%|23505', kind;
    end loop;

    if (
        select count(*)
        from public.store_assistant_operational_tasks
        where organization_id = f.organization_id
          and store_id = f.store_id
          and left(
              task_payload ->> 'operation_key',
              length('p9_b11_homologation_2_2_')
          ) = 'p9_b11_homologation_2_2_'
    ) <> 3 then
        raise exception 'P9_B11_DISTINCT_OPERATIONS_NOT_PROVEN';
    end if;

    raise notice 'DISTINCT_OPERATIONS=PASS';

    -- Use an existing second store in the same organization,
    -- without requiring a preexisting commercial handoff.
    select
        organization_id,
        store_id,
        related_lead_id,
        related_conversation_id,
        timezone_name
    into other_f
    from public.store_assistant_operational_tasks
    where organization_id = f.organization_id
      and store_id <> f.store_id
      and related_conversation_id is not null
    order by id
    limit 1;

    if found then
        insert into public.store_assistant_operational_tasks (
            organization_id, store_id, task_type,
            status, priority, title,
            related_lead_id, related_conversation_id,
            timezone_name, task_payload
        ) values (
            other_f.organization_id,
            other_f.store_id,
            'customer_human_handoff_request',
            'open', 'high', 'P9 B11 second store',
            other_f.related_lead_id,
            other_f.related_conversation_id,
            other_f.timezone_name,
            jsonb_build_object(
                'operation_key',
                'p9_b11_homologation_2_2_customer_human_handoff_request'
            )
        );

        if (
            select count(distinct store_id)
            from public.store_assistant_operational_tasks
            where organization_id = f.organization_id
              and task_payload ->> 'operation_key' =
                'p9_b11_homologation_2_2_customer_human_handoff_request'
        ) <> 2 then
            raise exception 'P9_B11_REAL_STORE_SCOPE_FAILED';
        end if;

        raise notice 'STORE_SCOPE_MODE=REAL_EXISTING_STORES';

    else
        -- No second valid fixture available.
        -- Test the exact installed index definition on a temp table.
        -- Never insert a fictitious store into a production table.
        create temporary table p9_b11_fixture_other_store (
            like public.store_assistant_operational_tasks
            including defaults
            including constraints
        ) on commit drop;

        select pg_get_indexdef(
            'public.store_assistant_operational_tasks_handoff_operation_key_uidx'::regclass
        ) into index_definition;

        if position(
            ' ON public.store_assistant_operational_tasks '
            in index_definition
        ) = 0 then
            raise exception 'P9_B11_INDEX_DEFINITION_UNEXPECTED';
        end if;

        index_definition := replace(
            index_definition,
            'store_assistant_operational_tasks_handoff_operation_key_uidx',
            'p9_b11_scope_test_uidx'
        );

        index_definition := replace(
            index_definition,
            ' ON public.store_assistant_operational_tasks ',
            ' ON pg_temp.p9_b11_fixture_other_store '
        );

        execute index_definition;

        second_scope := gen_random_uuid();

        if second_scope is null
            or second_scope is not distinct from f.store_id
        then
            raise exception
                'P9_B11_SECOND_STORE_FIXTURE_PREREQUISITE_MISSING';
        end if;

        insert into pg_temp.p9_b11_fixture_other_store (
            organization_id, store_id, task_type,
            title, task_payload
        ) values
        (
            f.organization_id, f.store_id,
            'customer_human_handoff_request',
            'P9 B11 scope A',
            '{"operation_key":"p9_b11_scope_test"}'::jsonb
        ),
        (
            f.organization_id, second_scope,
            'customer_human_handoff_request',
            'P9 B11 scope B',
            '{"operation_key":"p9_b11_scope_test"}'::jsonb
        );

        if (
            select count(distinct store_id)
            from pg_temp.p9_b11_fixture_other_store
        ) <> 2 then
            raise exception 'P9_B11_TEMP_STORE_SCOPE_FAILED';
        end if;

        begin
            insert into pg_temp.p9_b11_fixture_other_store (
                organization_id, store_id, task_type,
                title, task_payload
            ) values (
                f.organization_id, f.store_id,
                'customer_human_handoff_request',
                'P9 B11 duplicate scope',
                '{"operation_key":"p9_b11_scope_test"}'::jsonb
            );

            raise exception 'P9_B11_TEMP_DUPLICATE_ACCEPTED';

        exception when unique_violation then
            get stacked diagnostics
                duplicate_message = constraint_name;

            if duplicate_message is distinct from
                'p9_b11_scope_test_uidx' then
                raise;
            end if;
        end;

        raise notice 'STORE_SCOPE_MODE=EXACT_INDEX_TEMP_TABLE';
    end if;
end;
$$;

select 'FUNCTIONAL_STORE_SCOPE_ISOLATION=PASS';

select 'functional_duplicate_rejected' as check_name,
    true as passed;

select 'legacy_rows_preserved_inside_transaction' as check_name,
    s.legacy_count = c.legacy_count
    and s.fingerprint = c.fingerprint as passed
from pg_temp.p9_b11_legacy_snapshot s
cross join (
    select
        count(*) as legacy_count,
        md5(coalesce(
            string_agg(
                md5(to_jsonb(t)::text),
                '' order by t.id
            ),
            ''
        )) as fingerprint
    from public.store_assistant_operational_tasks t
    where task_type in (
        'commercial_visit_request',
        'commercial_quote_request',
        'customer_human_handoff_request'
    )
    and nullif(btrim(task_payload ->> 'operation_key'), '') is null
) c;

rollback;

do $$
declare
    current_fingerprint text;
    current_count bigint;
begin
    if to_regclass(
        'public.store_assistant_operational_tasks_handoff_operation_key_uidx'
    ) is not null then
        raise exception 'P9_B11_ROLLBACK_INDEX_RESIDUE';
    end if;

    if exists (
        select 1
        from public.store_assistant_operational_tasks
        where left(
            task_payload ->> 'operation_key',
            length('p9_b11_homologation_2_2_')
        ) = 'p9_b11_homologation_2_2_'
    ) then
        raise exception 'P9_B11_ROLLBACK_FIXTURE_RESIDUE';
    end if;

    select
        count(*),
        md5(coalesce(
            string_agg(
                md5(to_jsonb(t)::text),
                '' order by t.id
            ),
            ''
        ))
    into current_count, current_fingerprint
    from public.store_assistant_operational_tasks t
    where task_type in (
        'commercial_visit_request',
        'commercial_quote_request',
        'customer_human_handoff_request'
    )
    and nullif(btrim(task_payload ->> 'operation_key'), '') is null;

    if not exists (
        select 1
        from pg_temp.p9_b11_legacy_snapshot s
        where s.legacy_count = current_count
          and s.fingerprint = current_fingerprint
    ) then
        raise exception 'P9_B11_LEGACY_ROWS_CHANGED';
    end if;

    if not exists (
        select 1
        from pg_trigger t
        join pg_proc p on p.oid = t.tgfoid
        join pg_temp.p9_b11_trigger_snapshot s
          on s.tgname = t.tgname
         and s.proname = p.proname
        where t.tgrelid =
            'public.store_assistant_operational_tasks'::regclass
          and p.pronamespace = 'public'::regnamespace
          and t.tgenabled = 'O'
          and not t.tgisinternal
          and s.fingerprint = md5(
              pg_get_triggerdef(t.oid) ||
              pg_get_functiondef(p.oid) ||
              t.tgenabled::text
          )
    ) then
        raise exception 'P9_B11_RECOVERY_TRIGGER_RESIDUE_OR_MISSING';
    end if;
end;
$$;

select 'post_rollback_index_absent' as check_name, true as passed;
select 'post_rollback_recovery_trigger_present' as check_name, true as passed;
select 'P9_B11_ROLLBACK_VERIFIED=PASS';