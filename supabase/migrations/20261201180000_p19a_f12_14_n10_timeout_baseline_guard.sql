begin;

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

commit;
