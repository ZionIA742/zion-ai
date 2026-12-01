begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = pg_catalog, pg_temp, public, auth;

create temporary table p19a_s7_d1_m1_baseline (
  signature text primary key,
  oid oid not null,
  prosrc_md5 text not null,
  owner_name name not null,
  prolang oid not null,
  provolatile "char" not null,
  prosecdef boolean not null,
  proconfig text[],
  proacl aclitem[],
  original_definition text not null,
  expected_definition text
) on commit drop;

do $preconditions$
declare
  v_signature text;
  v_oid oid;
begin
  foreach v_signature in array array[
    'public.current_org_id()',
    'public.is_member_of_org(uuid)',
    'public.has_org_role(uuid,public.app_role[])',
    'public.has_org_role(uuid,text[])'
  ] loop
    v_oid := pg_catalog.to_regprocedure(v_signature);
    if v_oid is null then
      raise exception using errcode = 'P0001', message = 'P19A_S7_D1_M1_MISSING_AUTHORITY:' || v_signature;
    end if;
    insert into p19a_s7_d1_m1_baseline
    select v_signature, p.oid, md5(p.prosrc),
      pg_catalog.pg_get_userbyid(p.proowner), p.prolang, p.provolatile,
      p.prosecdef, p.proconfig, p.proacl,
      pg_catalog.pg_get_functiondef(p.oid), null
    from pg_catalog.pg_proc p
    where p.oid = v_oid;
  end loop;

  if (select prosrc_md5 from p19a_s7_d1_m1_baseline where signature = 'public.current_org_id()')
       <> '555044a3a6ec6bc37196da2720f7d0e8'
     or (select prosrc_md5 from p19a_s7_d1_m1_baseline where signature = 'public.is_member_of_org(uuid)')
       <> '1ab56262abcf1daedb4fdbe9bde2b498'
     or (select prosrc_md5 from p19a_s7_d1_m1_baseline where signature = 'public.has_org_role(uuid,public.app_role[])')
       <> '58350b87d56e6b12ce112b70661d0f21'
     or (select prosrc_md5 from p19a_s7_d1_m1_baseline where signature = 'public.has_org_role(uuid,text[])')
       <> '83f2f32a6c031c38bfa6bb1f1f0fbfe7' then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D1_M1_BASELINE_DRIFT';
  end if;
end;
$preconditions$;

do $apply_guarded_replacements$
declare
  v_signature text;
  v_definition text;
  v_expected text;
  v_old text;
  v_new text;
  v_occurrences integer;
begin
  foreach v_signature in array array[
    'public.current_org_id()',
    'public.is_member_of_org(uuid)',
    'public.has_org_role(uuid,public.app_role[])'
  ] loop
    select baseline.original_definition
      into v_definition
    from p19a_s7_d1_m1_baseline baseline
    where baseline.signature = v_signature;

    if v_signature = 'public.current_org_id()' then
      v_old := E'  where membership_row.user_id = auth.uid()';
      v_new := E'  where membership_row.user_id = auth.uid()\n    and membership_row.is_active is true';
    elsif v_signature = 'public.is_member_of_org(uuid)' then
      v_old := E'      and membership_row.user_id = auth.uid()';
      v_new := E'      and membership_row.user_id = auth.uid()\n      and membership_row.is_active is true';
    else
      v_old := E'      and m.user_id = auth.uid()';
      v_new := E'      and m.user_id = auth.uid()\n      and m.is_active is true';
    end if;

    v_occurrences := (length(v_definition) - length(replace(v_definition, v_old, ''))) / length(v_old);
    if v_occurrences <> 1 then
      raise exception using errcode = 'P0001',
        message = 'P19A_S7_D1_M1_GUARDED_ANCHOR_FAILED:' || v_signature;
    end if;
    v_expected := replace(v_definition, v_old, v_new);
    execute v_expected;
    update p19a_s7_d1_m1_baseline
    set expected_definition = v_expected
    where signature = v_signature;
  end loop;
end;
$apply_guarded_replacements$;

do $postconditions$
declare
  v_current oid := pg_catalog.to_regprocedure('public.current_org_id()');
  v_member oid := pg_catalog.to_regprocedure('public.is_member_of_org(uuid)');
  v_role oid := pg_catalog.to_regprocedure('public.has_org_role(uuid,public.app_role[])');
  v_text oid := pg_catalog.to_regprocedure('public.has_org_role(uuid,text[])');
begin
  if (select pg_catalog.pg_get_functiondef(p.oid) from pg_catalog.pg_proc p where p.oid = v_current)
       is distinct from (select expected_definition from p19a_s7_d1_m1_baseline where signature = 'public.current_org_id()')
     or (select pg_catalog.pg_get_functiondef(p.oid) from pg_catalog.pg_proc p where p.oid = v_member)
       is distinct from (select expected_definition from p19a_s7_d1_m1_baseline where signature = 'public.is_member_of_org(uuid)')
     or (select pg_catalog.pg_get_functiondef(p.oid) from pg_catalog.pg_proc p where p.oid = v_role)
       is distinct from (select expected_definition from p19a_s7_d1_m1_baseline where signature = 'public.has_org_role(uuid,public.app_role[])')
     or (select pg_catalog.pg_get_functiondef(p.oid) from pg_catalog.pg_proc p where p.oid = v_text)
       is distinct from (select original_definition from p19a_s7_d1_m1_baseline where signature = 'public.has_org_role(uuid,text[])')
     or md5((select p.prosrc from pg_catalog.pg_proc p where p.oid = v_text))
          <> '83f2f32a6c031c38bfa6bb1f1f0fbfe7'
     or pg_catalog.strpos(pg_catalog.pg_get_functiondef(v_text), 'has_org_role') = 0
     or pg_catalog.strpos(pg_catalog.pg_get_functiondef(v_current), 'order by membership_row.created_at asc nulls last, membership_row.organization_id asc') = 0
     then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D1_M1_POSTCONDITION_BODY_FAILED';
  end if;

  if exists (
    select 1
    from p19a_s7_d1_m1_baseline b
    join pg_catalog.pg_proc p on p.oid = b.oid
    where b.owner_name <> pg_catalog.pg_get_userbyid(p.proowner)
       or b.prolang <> p.prolang
       or b.provolatile <> p.provolatile
       or b.prosecdef <> p.prosecdef
       or b.proconfig is distinct from p.proconfig
       or b.proacl is distinct from p.proacl
  ) then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D1_M1_METADATA_DRIFT';
  end if;
end;
$postconditions$;

commit;
