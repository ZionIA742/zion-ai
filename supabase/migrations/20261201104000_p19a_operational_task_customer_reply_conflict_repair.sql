begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog, pg_temp, public;

do $m5_repair$
declare
    v_oid oid := to_regprocedure(
        'public.enqueue_assistant_operational_task_after_incoming_message()'
    );

    v_before pg_proc%rowtype;
    v_after pg_proc%rowtype;

    v_definition text;
    v_expected text;

    v_old constant text :=
        'on conflict (message_id) do nothing';

    v_new constant text :=
        'on conflict (message_id) where queue_type = ''customer_reply_to_operational_task'' do nothing';

begin
    if v_oid is null then
        raise exception 'M5_TRIGGER_FUNCTION_MISSING';
    end if;

    select *
    into strict v_before
    from pg_proc
    where oid=v_oid;

    if md5(v_before.prosrc) is distinct from
        'e1a800d764c8644df44ac64f1e59eba5'
    then
        raise exception 'M5_ORIGINAL_FUNCTION_DRIFT';
    end if;

    if not exists (
        select 1
        from pg_index i
        join pg_class c
            on c.oid=i.indexrelid
        join pg_namespace n
            on n.oid=c.relnamespace
        join pg_attribute a
            on a.attrelid=i.indrelid
            and a.attname='message_id'
            and not a.attisdropped
        where n.nspname='public'
        and c.relname=
            'store_assistant_operational_task_queue_customer_reply_message_u'
        and i.indrelid=
            'public.store_assistant_operational_task_queue'::regclass
        and i.indisunique
        and i.indisvalid
        and i.indisready
        and i.indimmediate
        and i.indnkeyatts=1
        and i.indkey[0]=a.attnum
        and pg_get_expr(i.indpred,i.indrelid)=
            '(queue_type = ''customer_reply_to_operational_task''::text)'
    ) then
        raise exception 'M5_REQUIRED_PARTIAL_INDEX_MISSING';
    end if;

    v_definition := pg_get_functiondef(v_oid);

    if (
        length(v_definition)
        - length(replace(v_definition,v_old,''))
    ) / length(v_old) <> 1 then
        raise exception 'M5_REPLACEMENT_ANCHOR_INVALID';
    end if;

    v_expected := replace(
        v_definition,
        v_old,
        v_new
    );

    execute v_expected;

    select *
    into strict v_after
    from pg_proc
    where oid=v_oid;

    if pg_get_functiondef(v_oid)
        is distinct from v_expected
    then
        raise exception 'M5_DEFINITION_MISMATCH';
    end if;

    if (to_jsonb(v_before)-'prosrc')
        is distinct from
       (to_jsonb(v_after)-'prosrc')
    then
        raise exception 'M5_FUNCTION_METADATA_DRIFT';
    end if;

    if not exists (
        select 1
        from pg_trigger t
        where t.tgrelid='public.messages'::regclass
        and t.tgfoid=v_oid
        and t.tgname=
            'trg_enqueue_assistant_operational_task_after_incoming_message'
        and t.tgenabled='O'
        and t.tgtype=5
    ) then
        raise exception 'M5_TRIGGER_INTEGRITY_FAILURE';
    end if;
end;
$m5_repair$;

commit;