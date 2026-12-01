begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = pg_catalog, pg_temp, public;

create temporary table p19a_s7_d10_m4_policy_baseline (
  policy_oid oid primary key, relid oid not null, polname name not null,
  polcmd "char" not null, polpermissive boolean not null, polroles oid[] not null,
  using_expression text, check_expression text, expected_using text, expected_check text
) on commit drop;
create temporary table p19a_s7_d10_m4_table_privilege_baseline (
  privilege text primary key, public_acl boolean not null, anon_effective boolean not null,
  authenticated_effective boolean not null, service_effective boolean not null
) on commit drop;
create temporary table p19a_s7_d10_m4_column_privilege_baseline (
  column_name name not null, privilege text not null, public_acl boolean not null,
  anon_effective boolean not null, authenticated_effective boolean not null,
  service_effective boolean not null, primary key (column_name, privilege)
) on commit drop;
create temporary table p19a_s7_d10_m4_function_baseline (
  function_oid oid primary key, public_acl boolean not null, anon_effective boolean not null,
  authenticated_effective boolean not null, service_effective boolean not null
) on commit drop;

do $preconditions$
declare
  policy_row record;
  policy_md5 text;
  function_oid oid;
  function_md5 text;
begin
  if pg_catalog.to_regclass('public.store_assistant_operational_task_queue') is null then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M4_QUEUE_MISSING';
  end if;
  select p.oid, p.polrelid, p.polname, p.polcmd, p.polpermissive, p.polroles,
         pg_catalog.pg_get_expr(p.polqual, p.polrelid) as using_expression,
         pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) as check_expression,
         md5(pg_catalog.jsonb_build_array(p.polcmd, p.polpermissive, p.polroles,
           pg_catalog.pg_get_expr(p.polqual, p.polrelid), pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid))::text) as policy_md5
    into policy_row
    from pg_catalog.pg_policy p
    join pg_catalog.pg_class r on r.oid = p.polrelid
    join pg_catalog.pg_namespace n on n.oid = r.relnamespace
   where n.nspname = 'public' and r.relname = 'store_assistant_operational_task_queue'
     and p.polname = 'Members can read assistant operational task queue for their org';
  policy_md5 := policy_row.policy_md5;
  if policy_row.oid is null or policy_md5 <> '2a38e3649d56a61e4a5352212eef78cd' then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M4_POLICY_BASELINE_DRIFT:' || coalesce(policy_md5, 'missing');
  end if;
  insert into p19a_s7_d10_m4_policy_baseline
  values (policy_row.oid, policy_row.polrelid, policy_row.polname, policy_row.polcmd,
    policy_row.polpermissive, policy_row.polroles, policy_row.using_expression,
    policy_row.check_expression, null, null);
  function_oid := pg_catalog.to_regprocedure('public.enqueue_assistant_operational_task_after_incoming_message()');
  select md5(p.prosrc) into function_md5 from pg_catalog.pg_proc p where p.oid = function_oid;
  if function_oid is null or function_md5 <> 'e1a800d764c8644df44ac64f1e59eba5' then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M4_TRIGGER_FUNCTION_BASELINE_DRIFT:' || coalesce(function_md5, 'missing');
  end if;
  if not exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid = 'public.messages'::regclass
    and t.tgname = 'trg_enqueue_assistant_operational_task_after_incoming_message' and t.tgfoid = function_oid
    and not t.tgisinternal and t.tgenabled <> 'D') then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M4_TRIGGER_MISSING_OR_DISABLED';
  end if;
end;
$preconditions$;

insert into p19a_s7_d10_m4_table_privilege_baseline
select privilege,
  exists (select 1 from pg_catalog.aclexplode(nullif(coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner)), '{}'::aclitem[])) a where a.grantee = 0 and a.privilege_type = privilege),
  has_table_privilege('anon', c.oid, privilege), has_table_privilege('authenticated', c.oid, privilege), has_table_privilege('service_role', c.oid, privilege)
from (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) v(privilege)
cross join pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'store_assistant_operational_task_queue';

insert into p19a_s7_d10_m4_column_privilege_baseline
select a.attname, v.privilege,
  exists (select 1 from pg_catalog.aclexplode(nullif(coalesce(a.attacl, '{}'::aclitem[]), '{}'::aclitem[])) x where x.grantee = 0 and x.privilege_type = v.privilege),
  has_column_privilege('anon', a.attrelid, a.attname, v.privilege), has_column_privilege('authenticated', a.attrelid, a.attname, v.privilege), has_column_privilege('service_role', a.attrelid, a.attname, v.privilege)
from pg_catalog.pg_attribute a cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) v(privilege)
where a.attrelid = 'public.store_assistant_operational_task_queue'::regclass and a.attnum > 0 and not a.attisdropped;

insert into p19a_s7_d10_m4_function_baseline
select p.oid,
  exists (select 1 from pg_catalog.aclexplode(nullif(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner)), '{}'::aclitem[])) a where a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'), has_function_privilege('service_role', p.oid, 'execute')
from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.enqueue_assistant_operational_task_after_incoming_message()');

do $policy_hardening$
declare
  policy_row p19a_s7_d10_m4_policy_baseline%rowtype;
  old_anchor text;
  new_anchor text;
  anchor_count integer;
  changed boolean;
  alter_sql text;
begin
  select * into strict policy_row from p19a_s7_d10_m4_policy_baseline;
  changed := false;
  foreach old_anchor in array array['(m.user_id = auth.uid())', '(membership_row.user_id = auth.uid())', '(memberships.user_id = auth.uid())'] loop
    new_anchor := old_anchor || ' AND ' || replace(old_anchor, '.user_id = auth.uid()', '.is_active IS TRUE');
    anchor_count := coalesce((length(coalesce(policy_row.using_expression, '')) - length(replace(coalesce(policy_row.using_expression, ''), old_anchor, ''))) / nullif(length(old_anchor), 0), 0);
    if anchor_count > 0 then
      if anchor_count <> 1 then raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M4_POLICY_MEMBERSHIP_ANCHOR_AMBIGUOUS'; end if;
      policy_row.expected_using := case when strpos(policy_row.using_expression, 'WHERE ' || old_anchor) > 0
        then replace(policy_row.using_expression, 'WHERE ' || old_anchor, 'WHERE (' || new_anchor || ')')
        else replace(policy_row.using_expression, old_anchor, new_anchor) end;
      changed := true;
    end if;
    anchor_count := coalesce((length(coalesce(policy_row.check_expression, '')) - length(replace(coalesce(policy_row.check_expression, ''), old_anchor, ''))) / nullif(length(old_anchor), 0), 0);
    if anchor_count > 0 then
      if anchor_count <> 1 then raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M4_POLICY_MEMBERSHIP_ANCHOR_AMBIGUOUS'; end if;
      policy_row.expected_check := case when strpos(policy_row.check_expression, 'WHERE ' || old_anchor) > 0
        then replace(policy_row.check_expression, 'WHERE ' || old_anchor, 'WHERE (' || new_anchor || ')')
        else replace(policy_row.check_expression, old_anchor, new_anchor) end;
      changed := true;
    end if;
  end loop;
  if not changed then raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M4_POLICY_MEMBERSHIP_ANCHOR_NOT_FOUND'; end if;
  alter_sql := format('alter policy %I on public.store_assistant_operational_task_queue', policy_row.polname);
  if policy_row.expected_using is not null then alter_sql := alter_sql || format(' using (%s)', policy_row.expected_using); end if;
  if policy_row.expected_check is not null then alter_sql := alter_sql || format(' with check (%s)', policy_row.expected_check); end if;
  execute alter_sql;
  update p19a_s7_d10_m4_policy_baseline set expected_using = policy_row.expected_using, expected_check = policy_row.expected_check;
end;
$policy_hardening$;

do $privileges$
declare column_name name; privilege_row record;
begin
  revoke all on table public.store_assistant_operational_task_queue from public, anon, authenticated;
  for column_name in select a.attname from pg_catalog.pg_attribute a where a.attrelid = 'public.store_assistant_operational_task_queue'::regclass and a.attnum > 0 and not a.attisdropped loop
    execute format('revoke all (%I) on table public.store_assistant_operational_task_queue from public, anon, authenticated', column_name);
  end loop;
  revoke all on function public.enqueue_assistant_operational_task_after_incoming_message() from public, anon, authenticated;
end;
$privileges$;

do $postconditions$
declare privilege_row record; column_row record; function_oid oid := pg_catalog.to_regprocedure('public.enqueue_assistant_operational_task_after_incoming_message()'); policy_row record;
begin
  select * into strict policy_row from p19a_s7_d10_m4_policy_baseline;
  if not exists (select 1 from pg_catalog.pg_policy p where p.oid = policy_row.policy_oid and p.polrelid = policy_row.relid and p.polname = policy_row.polname and p.polcmd = policy_row.polcmd and p.polpermissive = policy_row.polpermissive and p.polroles = policy_row.polroles and pg_catalog.pg_get_expr(p.polqual, p.polrelid) is not distinct from policy_row.expected_using and pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) is not distinct from policy_row.expected_check) then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M4_POLICY_POSTCONDITION_FAILED';
  end if;
  for privilege_row in select * from p19a_s7_d10_m4_table_privilege_baseline loop
    if exists (select 1 from pg_catalog.aclexplode(nullif(coalesce((select c.relacl from pg_catalog.pg_class c where c.oid = 'public.store_assistant_operational_task_queue'::regclass), '{}'::aclitem[]), '{}'::aclitem[])) a where a.grantee = 0 and a.privilege_type = privilege_row.privilege)
      or has_table_privilege('anon', 'public.store_assistant_operational_task_queue', privilege_row.privilege)
      or has_table_privilege('authenticated', 'public.store_assistant_operational_task_queue', privilege_row.privilege)
      or has_table_privilege('service_role', 'public.store_assistant_operational_task_queue', privilege_row.privilege) is distinct from privilege_row.service_effective then
      raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M4_TABLE_PRIVILEGE_POSTCONDITION_FAILED:' || privilege_row.privilege;
    end if;
  end loop;
  for column_row in select * from p19a_s7_d10_m4_column_privilege_baseline loop
    if exists (select 1 from pg_catalog.aclexplode(nullif(coalesce((select a.attacl from pg_catalog.pg_attribute a where a.attrelid = 'public.store_assistant_operational_task_queue'::regclass and a.attname = column_row.column_name), '{}'::aclitem[]), '{}'::aclitem[])) x where x.grantee = 0 and x.privilege_type = column_row.privilege)
      or has_column_privilege('anon', 'public.store_assistant_operational_task_queue', column_row.column_name, column_row.privilege)
      or has_column_privilege('authenticated', 'public.store_assistant_operational_task_queue', column_row.column_name, column_row.privilege)
      or has_column_privilege('service_role', 'public.store_assistant_operational_task_queue', column_row.column_name, column_row.privilege) is distinct from column_row.service_effective then
      raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M4_COLUMN_PRIVILEGE_POSTCONDITION_FAILED:' || column_row.column_name || ':' || column_row.privilege;
    end if;
  end loop;
  if exists (select 1 from pg_catalog.aclexplode(nullif(coalesce((select p.proacl from pg_catalog.pg_proc p where p.oid = function_oid), '{}'::aclitem[]), '{}'::aclitem[])) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')
    or has_function_privilege('anon', function_oid, 'execute') or has_function_privilege('authenticated', function_oid, 'execute')
    or has_function_privilege('service_role', function_oid, 'execute') is distinct from (select service_effective from p19a_s7_d10_m4_function_baseline) then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M4_FUNCTION_PRIVILEGE_POSTCONDITION_FAILED';
  end if;
  if md5((select p.prosrc from pg_catalog.pg_proc p where p.oid = function_oid)) <> 'e1a800d764c8644df44ac64f1e59eba5' then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M4_TRIGGER_BODY_CHANGED';
  end if;
  if not exists (select 1 from pg_catalog.pg_trigger t where t.tgrelid = 'public.messages'::regclass and t.tgname = 'trg_enqueue_assistant_operational_task_after_incoming_message' and t.tgfoid = function_oid and not t.tgisinternal and t.tgenabled <> 'D') then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M4_TRIGGER_CHANGED';
  end if;
end;
$postconditions$;

commit;
