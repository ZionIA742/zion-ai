-- Independent read-only audit after N21.7-R3 rollback.

with checks as (
    select
        'exact_claim_absent' as scenario,
        to_regprocedure(
          'public.claim_whatsapp_inbox_event_by_system(uuid,uuid,uuid,text,integer,integer)'
        ) is null as passed

    union all

    select
        'exact_release_absent',
        to_regprocedure(
          'public.release_whatsapp_inbox_event_claim_by_system(uuid,uuid,uuid,uuid)'
        ) is null

    union all

    select
        'synthetic_organizations_absent',
        not exists (
            select 1 from public.organizations
            where id::text like 'b21f0000-0000-4000-8000-%'
        )

    union all

    select
        'synthetic_stores_absent',
        not exists (
            select 1 from public.stores
            where id::text like 'b21f0000-0000-4000-8000-%'
               or organization_id::text like
                  'b21f0000-0000-4000-8000-%'
        )

    union all

    select
        'synthetic_inbox_absent',
        not exists (
            select 1 from public.channel_whatsapp_inbox
            where id::text like 'b21f0000-0000-4000-8000-%'
               or organization_id::text like
                  'b21f0000-0000-4000-8000-%'
        )

    union all

    select
        'synthetic_subscriptions_absent',
        not exists (
            select 1 from public.subscriptions
            where organization_id::text like
                  'b21f0000-0000-4000-8000-%'
        )

    union all

    select
        'migration_ledger_absent',
        not exists (
            select 1
            from supabase_migrations.schema_migrations
            where version::text = '20261202104719'
        )
),
baseline as (
    select
        signature,
        md5(pg_get_functiondef(to_regprocedure(signature)))
            as definition_hash
    from unnest(array[
        'public.claim_whatsapp_inbox_events_by_system(uuid,uuid,integer,text,integer,integer)',
        'public.assert_whatsapp_inbox_event_claim_by_system(uuid,uuid,uuid,uuid)',
        'public.finalize_whatsapp_inbox_event_by_system(uuid,uuid,uuid,uuid,text,text,integer)'
    ]) as t(signature)
)
select jsonb_build_object(
    'diagnostic', 'P19A_N21_7_R3_INDEPENDENT_ROLLBACK',
    'passed', count(*) filter (where passed is true),
    'failed', count(*) filter (where passed is not true),
    'total', count(*),
    'checks', jsonb_agg(to_jsonb(c) order by scenario),
    'canonical_baseline', (
        select jsonb_agg(to_jsonb(b) order by signature)
        from baseline b
    )
) as diagnostic
from checks c;
