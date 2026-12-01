-- ZION P19A S.7-E.17-R4 | M1-M5 integrated rollback runner
-- Protected migration bodies are copied in protected order. Only outer transaction
-- boundaries were removed. This file is a candidate runner; it does not assert
-- remote execution or permanent installation.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '180s';
set local idle_in_transaction_session_timeout = '240s';
set local search_path = pg_catalog, pg_temp, public, auth;

-- PROTECTED SHA256
-- M1_SHA256_EXPECTED|D8C34EE762EFF64DAB32D60C92BA80441D877AA84FE65DB455DB2049A4705CF5
-- M2_SHA256_EXPECTED|72FA64B10F09C8513BFFE39E535014DD934E5CA6499A7F1E2E634D0BF621C390
-- M3_SHA256_EXPECTED|0972E90A3A1A78498110FE5E2577C247B9084C94E4A05F746388197C6C6352D8
-- M4_SHA256_EXPECTED|513D55C0D9CC62D179B303AE4090532B2E8745EEC3D10C10A6A0E098D185134E
-- M5_SHA256_EXPECTED|819DC48C853D85F2DCFD3097AFC8B5D5E0606EB2050AFC0A40AD2EFD37618397

reset role;
set local request.jwt.claim.role = '';
set local request.jwt.claim.sub = '';
set local request.jwt.claims = '{}';

-- R4: snapshot the two P9 recovery guards before applying the protected bodies.
create temporary table p19a_r4_p9_guard_baseline on commit drop as
select t.oid as trigger_oid, t.tgrelid as relation_oid,
       pg_get_triggerdef(t.oid) as trigger_definition,
       t.tgenabled as enabled, to_jsonb(p) as function_catalog
from pg_trigger t
join pg_proc p on p.oid=t.tgfoid
where t.tgrelid in (
    'public.store_assistant_operational_tasks'::regclass,
    'public.store_assistant_operational_task_queue'::regclass
)
and not t.tgisinternal
and t.tgfoid=to_regprocedure('public.p9_10_4_d_guard_recovery_row_write()');

do $p19a_r4_p9_preflight$
begin
  if (select count(*) from pg_temp.p19a_r4_p9_guard_baseline) <> 2
     or (select count(distinct relation_oid) from pg_temp.p19a_r4_p9_guard_baseline) <> 2
     or exists (select 1 from pg_temp.p19a_r4_p9_guard_baseline where enabled <> 'O') then
    raise exception 'P19A_R4_P9_GUARD_BASELINE_MISSING_OR_DISABLED';
  end if;
end;
$p19a_r4_p9_preflight$;

-- BEGIN M1_EXACT_BODY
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
-- END M1_EXACT_BODY

-- BEGIN M2_EXACT_BODY
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = pg_catalog, pg_temp, public;

create temporary table p19a_s7_d8_m2_policy_baseline (
  policy_name name primary key,
  relation_name name not null,
  policy_oid oid not null,
  relation_oid oid not null,
  policy_command "char" not null,
  permissive boolean not null,
  roles oid[] not null,
  using_expression text,
  check_expression text,
  baseline_md5 text not null,
  expected_using text,
  expected_check text
) on commit drop;

create temporary table p19a_s7_d8_m2_relation_baseline (
  relation_oid oid primary key,
  relrowsecurity boolean not null,
  relforcerowsecurity boolean not null,
  relacl aclitem[]
) on commit drop;

create temporary table p19a_s7_d8_m2_non_target_baseline (
  policy_oid oid primary key,
  policy_name name not null,
  relation_oid oid not null,
  policy_md5 text not null
) on commit drop;

do $preconditions$
declare
  v_target_names constant name[] := array[
    'commercial_opportunities_select_by_membership',
    'commercial_opportunity_followup_events_select_by_membership',
    'commercial_opportunity_followups_select_by_membership',
    'commercial_opportunity_lifecycle_events_select_by_membership',
    'commercial_session_context_links_select_by_membership',
    'conversation_sessions_insert_by_membership',
    'conversation_sessions_select_by_membership',
    'conversation_sessions_update_by_membership',
    'customer_channel_identities_insert_by_membership',
    'customer_channel_identities_select_by_membership',
    'customer_channel_identities_update_by_membership',
    'customer_store_links_insert_by_membership',
    'customer_store_links_select_by_membership',
    'customer_store_links_update_by_membership',
    'customers_insert_by_membership',
    'customers_select_by_membership',
    'customers_update_by_membership',
    'lead_customer_links_select_by_membership',
    'leads_delete_by_store_membership',
    'leads_insert_by_store_membership',
    'leads_select_by_store_membership',
    'leads_update_by_store_membership',
    'sla_alerts_log_select_by_org',
    'sla_daily_snapshot_select_by_org',
    'state_transition_log_insert_policy',
    'state_transition_log_select_policy'
  ];
  v_relation_names constant name[] := array[
    'commercial_opportunities', 'commercial_opportunity_followup_events',
    'commercial_opportunity_followups', 'commercial_opportunity_lifecycle_events',
    'commercial_session_context_links', 'conversation_sessions',
    'customer_channel_identities', 'customer_store_links', 'customers',
    'lead_customer_links', 'leads', 'sla_alerts_log', 'sla_daily_snapshot',
    'state_transition_log'
  ];
  v_expected_md5 constant text[] := array[
    '13676a2888acc53f91b3869ffb52ce04',
    '5c85b5a3522f87551f1c6f497ab3dff0',
    '2c5373e3f29025afa1b3e4f1a98536fa',
    '3f3a9871ac23ced47f30ec66bdac7a55',
    'fa676a69d51983a4c35de68d74f7c9df',
    '2e460d4b53f50ff66949fbcf33662f2b',
    'a1d743105aefd11e1c0529d2b5108ef7',
    'ab4683b737838f890a3ee5fd48bafe70',
    'a6d0ca56fc48d5157b70f275426d6cf1',
    'b6a26149f867427eeb40e5e6c714863f',
    '5c490927ede6e58736dd9ce54254c9ad',
    '60e223adf11b923859ee27fb3c9b4082',
    '211cc74d41a782ae9731eeba48b246ad',
    '38ce654615101eaf3d1c91f5beac9669',
    'abfbc043501dacc239a7a75cea3a9943',
    'ef738944f11be2fb41a808cb96d943df',
    '0d06dfda578ad853f2c8da31ff2310a0',
    '537205c31dd23059feb4858224bc72b2',
    '34749626e62dec4712cbb9cd29f963d0',
    '43baebfe8a30e876c33971ca12bdc67f',
    '21c8e86b6787f767630a9af4081aa0c2',
    '96917fdc4f1f924047bcb31280b76c80',
    'b0d4ca9e7738812da388bf2985974b62',
    'b0d4ca9e7738812da388bf2985974b62',
    '8f0bbc9b0c72e5db21ca941120179bf5',
    'f7a12d129072491b0b0ad6925a676e27'
  ];
  v_missing integer;
begin
  if cardinality(v_target_names) <> 26 or cardinality(v_expected_md5) <> 26 then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D8_M2_ALLOWLIST_INTERNAL_ERROR';
  end if;

  insert into p19a_s7_d8_m2_policy_baseline
  select p.polname, r.relname, p.oid, p.polrelid, p.polcmd, p.polpermissive,
    p.polroles, pg_catalog.pg_get_expr(p.polqual, p.polrelid),
    pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid),
    md5(pg_catalog.jsonb_build_array(
      p.polcmd, p.polpermissive, p.polroles,
      pg_catalog.pg_get_expr(p.polqual, p.polrelid),
      pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)
    )::text), null, null
  from pg_catalog.pg_policy p
  join pg_catalog.pg_class r on r.oid = p.polrelid
  join pg_catalog.pg_namespace n on n.oid = r.relnamespace
  where n.nspname = 'public' and p.polname = any(v_target_names);

  select count(*) into v_missing
  from unnest(v_target_names) target(policy_name)
  where not exists (
    select 1 from p19a_s7_d8_m2_policy_baseline b
    where b.policy_name = target.policy_name
  );
  if v_missing <> 0
     or (select count(distinct relation_name) from p19a_s7_d8_m2_policy_baseline) <> 14
     or (select count(using_expression) + count(check_expression) from p19a_s7_d8_m2_policy_baseline
         where true) <> 31
     or exists (
       select 1 from p19a_s7_d8_m2_policy_baseline b
       where b.relation_name <> all(v_relation_names)
           or left(b.policy_name::text,length(b.relation_name::text)+1) <> b.relation_name::text || '_'
     ) then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D8_M2_POLICY_CATALOG_PRECONDITION_FAILED';
  end if;

  if exists (
    select 1
    from p19a_s7_d8_m2_policy_baseline b
    join unnest(v_target_names, v_expected_md5) expected(policy_name, baseline_md5)
      on expected.policy_name = b.policy_name
    where b.baseline_md5 <> expected.baseline_md5
  ) then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D8_M2_POLICY_BASELINE_DRIFT';
  end if;

  insert into p19a_s7_d8_m2_relation_baseline
  select r.oid, r.relrowsecurity, r.relforcerowsecurity, r.relacl
  from pg_catalog.pg_class r
  join pg_catalog.pg_namespace n on n.oid = r.relnamespace
  where n.nspname = 'public'
    and r.relname in (select distinct relation_name from p19a_s7_d8_m2_policy_baseline);

  insert into p19a_s7_d8_m2_non_target_baseline
  select p.oid, p.polname, p.polrelid,
    md5(pg_catalog.jsonb_build_array(
      p.polcmd, p.polpermissive, p.polroles,
      pg_catalog.pg_get_expr(p.polqual, p.polrelid),
      pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)
    )::text)
  from pg_catalog.pg_policy p
  join pg_catalog.pg_class r on r.oid = p.polrelid
  join pg_catalog.pg_namespace n on n.oid = r.relnamespace
  where n.nspname = 'public'
    and not (p.polname = any(v_target_names));
end;
$preconditions$;

do $guarded_alter_policy$
declare
  v_policy record;
  v_old text;
  v_new text;
  v_anchor_count integer;
  v_changed boolean;
  v_using text;
  v_check text;
  v_sql text;
begin
  for v_policy in select * from p19a_s7_d8_m2_policy_baseline order by policy_name loop
    v_using := v_policy.using_expression;
    v_check := v_policy.check_expression;
    v_changed := false;
    foreach v_old in array array['(m.user_id = auth.uid())', '(membership_row.user_id = auth.uid())', '(memberships.user_id = auth.uid())'] loop
      v_new := v_old || ' AND ' || replace(v_old, '.user_id = auth.uid()', '.is_active IS TRUE');
      v_anchor_count := coalesce((length(coalesce(v_using, '')) - length(replace(coalesce(v_using, ''), v_old, ''))) / nullif(length(v_old), 0), 0);
      if v_anchor_count > 0 then
        if v_anchor_count <> 1 then
          raise exception using errcode = 'P0001', message = 'P19A_S7_D8_M2_NON_UNIQUE_MEMBERSHIP_ANCHOR:' || v_policy.policy_name;
        end if;
        v_using := case
          when strpos(v_using, 'WHERE ' || v_old) > 0
          then replace(v_using, 'WHERE ' || v_old, 'WHERE (' || v_new || ')')
          else replace(v_using, v_old, v_new)
        end;
        v_changed := true;
      end if;
      v_anchor_count := coalesce((length(coalesce(v_check, '')) - length(replace(coalesce(v_check, ''), v_old, ''))) / nullif(length(v_old), 0), 0);
      if v_anchor_count > 0 then
        if v_anchor_count <> 1 then
          raise exception using errcode = 'P0001', message = 'P19A_S7_D8_M2_NON_UNIQUE_MEMBERSHIP_ANCHOR:' || v_policy.policy_name;
        end if;
        v_check := case
          when strpos(v_check, 'WHERE ' || v_old) > 0
          then replace(v_check, 'WHERE ' || v_old, 'WHERE (' || v_new || ')')
          else replace(v_check, v_old, v_new)
        end;
        v_changed := true;
      end if;
    end loop;

    if not v_changed then
      raise exception using errcode = 'P0001', message = 'P19A_S7_D8_M2_MEMBERSHIP_ANCHOR_NOT_FOUND:' || v_policy.policy_name;
    end if;
    if v_using is not null and position('is_active is true' in lower(v_using)) = 0
       or v_check is not null and position('is_active is true' in lower(v_check)) = 0 then
      raise exception using errcode = 'P0001', message = 'P19A_S7_D8_M2_ACTIVITY_PREDICATE_MISSING:' || v_policy.policy_name;
    end if;

    v_sql := format('alter policy %I on public.%I', v_policy.policy_name, v_policy.relation_name);
    if v_using is not null then v_sql := v_sql || format(' using (%s)', v_using); end if;
    if v_check is not null then v_sql := v_sql || format(' with check (%s)', v_check); end if;
    execute v_sql;
    update p19a_s7_d8_m2_policy_baseline
    set expected_using = v_using, expected_check = v_check
    where policy_name = v_policy.policy_name;
  end loop;
end;
$guarded_alter_policy$;

do $postconditions$
declare
  v_policy record;
  v_current_md5 text;
  v_current_using text;
  v_current_check text;
begin
  for v_policy in select * from p19a_s7_d8_m2_policy_baseline order by policy_name loop
    select md5(pg_catalog.jsonb_build_array(
      p.polcmd, p.polpermissive, p.polroles,
      pg_catalog.pg_get_expr(p.polqual, p.polrelid),
      pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)
    )::text), pg_catalog.pg_get_expr(p.polqual, p.polrelid),
    pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)
    into v_current_md5, v_current_using, v_current_check
    from pg_catalog.pg_policy p
    where p.oid = v_policy.policy_oid;
    if v_current_md5 is null
       or v_policy.policy_oid <> (select p.oid from pg_catalog.pg_policy p where p.polname = v_policy.policy_name and p.polrelid = v_policy.relation_oid)
       or v_current_using is distinct from v_policy.expected_using
       or v_current_check is distinct from v_policy.expected_check
       or (select p.polcmd from pg_catalog.pg_policy p where p.oid = v_policy.policy_oid) is distinct from v_policy.policy_command
       or (select p.polpermissive from pg_catalog.pg_policy p where p.oid = v_policy.policy_oid) is distinct from v_policy.permissive
       or (select p.polroles from pg_catalog.pg_policy p where p.oid = v_policy.policy_oid) is distinct from v_policy.roles
       or (v_current_using is not null and position('is_active is true' in lower(v_current_using)) = 0)
       or (v_current_check is not null and position('is_active is true' in lower(v_current_check)) = 0)
       or not exists (select 1 from pg_catalog.pg_policy p where p.oid = v_policy.policy_oid) then
      raise exception using errcode = 'P0001', message = 'P19A_S7_D8_M2_POLICY_POSTCONDITION_FAILED:' || v_policy.policy_name;
    end if;
  end loop;

  if exists (
    select 1 from p19a_s7_d8_m2_relation_baseline b
    join pg_catalog.pg_class r on r.oid = b.relation_oid
    where r.relrowsecurity is distinct from b.relrowsecurity
       or r.relforcerowsecurity is distinct from b.relforcerowsecurity
       or r.relacl is distinct from b.relacl
  ) then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D8_M2_RELATION_SECURITY_DRIFT';
  end if;

  if exists (
    select 1
    from p19a_s7_d8_m2_non_target_baseline b
    left join pg_catalog.pg_policy p on p.oid = b.policy_oid
    where p.oid is null
       or md5(pg_catalog.jsonb_build_array(
            p.polcmd, p.polpermissive, p.polroles,
            pg_catalog.pg_get_expr(p.polqual, p.polrelid),
            pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)
          )::text) <> b.policy_md5
  ) then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D8_M2_NON_TARGET_POLICY_DRIFT';
  end if;
end;
$postconditions$;
-- END M2_EXACT_BODY

-- BEGIN M3_EXACT_BODY
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = pg_catalog, pg_temp, public, auth;

create temporary table p19a_s7_d10_m3_targets (
  signature text primary key,
  expected_prosrc_md5 text not null,
  old_anchor text not null,
  new_anchor text not null,
  expected_definition text
) on commit drop;

insert into p19a_s7_d10_m3_targets values
('public.activate_commercial_opportunity_followup_by_user(uuid,uuid,uuid,text)','9a1439ed95f1c41c0ce7ee75be319da2','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.activate_commercial_opportunity_followup_plan_by_user(uuid,uuid,uuid,text,text,text,jsonb,integer,text,timestamp with time zone)','578f886e0a38c5cb81d4696dcf4105c0','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.advance_commercial_opportunity_to_technical_visit_stage_by_user(uuid,uuid,uuid,uuid,text,text,text)','155569a91c4be5e87ab679119a4e163d','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.cancel_commercial_opportunity_followup_by_user(uuid,uuid,uuid,text,text,text)','93062266e4793f69aac0e36d1d1da075','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.close_commercial_session_context_link(uuid,uuid,uuid,text,uuid,text,text,jsonb,uuid)','86e60c60bfad72b8ebb49a6f9f256954','and membership_row.user_id = v_request_sub','and membership_row.user_id = v_request_sub and membership_row.is_active is true'),
('public.conclude_commercial_opportunity_by_user(uuid,uuid,uuid,text,text,text,uuid,text,text)','eafc749cb751a1affb41aae2296b3bd6','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.create_commercial_opportunity_by_user(uuid,uuid,uuid,uuid)','2fd0fb0952239332ba7e304d6c389aba','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.create_manual_commercial_lead_by_user(uuid,uuid,uuid,text,text)','d306766d965b8ca386f419981bf4ffaa','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.enter_commercial_opportunity_negotiation_by_user(uuid,uuid,uuid,integer,text,text,uuid,text,text,text)','19ed5ded9224dd93b4e88e20fb290dff','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.link_commercial_session_context(uuid,uuid,uuid,uuid,uuid,uuid,text,text,uuid,text,text,uuid,jsonb,timestamp with time zone)','5ec6a1a3f28d788350059fe56e34cce8','and membership_row.user_id = v_request_sub','and membership_row.user_id = v_request_sub and membership_row.is_active is true'),
('public.mark_commercial_opportunity_lost_by_user(uuid,uuid,uuid,text,text,text,uuid,text,text)','17e39d1a0c5d5977589fcfceb40269bc','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.opt_out_commercial_opportunity_followup_by_user(uuid,uuid,uuid,text,text,text)','4c07414708790796ca66b3c858f18a5b','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.panel_enqueue_followup_opportunity_scoped(uuid,uuid,uuid,uuid,text,text,integer,timestamp with time zone)','9da0ee4170d18b67944f0a40e4de9f9b','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.panel_list_crm_opportunity_cards_scoped(uuid,uuid,integer,integer)','d98576c82d47d52a5d20cf5765201419','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.panel_list_followup_opportunity_candidates_scoped(uuid,uuid,text,integer,integer)','7cd8b1a0ac96bc387f8a038b49ee2e62','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.record_commercial_opportunity_followup_attempt_by_user(uuid,uuid,uuid,text)','f5afa68f868ff834c2a19cdf4b2a5039','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.reopen_commercial_opportunity_by_user(uuid,uuid,uuid,text,text,text,text)','82ccbd34460da89330b9224cc0a6b255','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.reopen_commercial_opportunity_for_post_sale_by_user(uuid,uuid,uuid,text,text,text,uuid,text,text)','94d917c75667e613506cc8fc2194cdbf','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true'),
('public.replace_commercial_session_context_link(uuid,uuid,uuid,uuid,uuid,uuid,text,text,uuid,text,text,uuid,jsonb,text,text,jsonb,timestamp with time zone)','2d9219b90ca7c41c2ea0408539eb281c','and membership_row.user_id = v_request_sub','and membership_row.user_id = v_request_sub and membership_row.is_active is true'),
('public.resolve_commercial_opportunity_followup_by_user(uuid,uuid,uuid,text)','39d299ca3faf7f1800a73d139614bc49','and membership_row.user_id = v_user_id','and membership_row.user_id = v_user_id and membership_row.is_active is true');

do $preconditions$
declare
  target record;
  observed oid;
  observed_md5 text;
  definition text;
begin
  if (select count(*) from p19a_s7_d10_m3_targets) <> 20 then
    raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M3_ALLOWLIST_COUNT_FAILED';
  end if;
  for target in select * from p19a_s7_d10_m3_targets order by signature loop
    observed := pg_catalog.to_regprocedure(target.signature);
    if observed is null then
      raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M3_SIGNATURE_MISSING:' || target.signature;
    end if;
    select md5(p.prosrc), pg_catalog.pg_get_functiondef(p.oid)
      into observed_md5, definition
      from pg_catalog.pg_proc p where p.oid = observed;
    if observed_md5 is distinct from target.expected_prosrc_md5 then
      raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M3_BASELINE_DRIFT:' || target.signature || ':' || observed_md5;
    end if;
    if (length(definition) - length(replace(definition, target.old_anchor, ''))) / nullif(length(target.old_anchor), 0) <> 1 then
      raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M3_AMBIGUOUS_ANCHOR:' || target.signature;
    end if;
    update p19a_s7_d10_m3_targets
       set expected_definition = pg_catalog.replace(definition, target.old_anchor, target.new_anchor)
     where signature = target.signature;
  end loop;
end;
$preconditions$;

do $guarded_replacements$
declare
  target record;
  function_oid oid;
  before_proc pg_catalog.pg_proc%rowtype;
  after_proc pg_catalog.pg_proc%rowtype;
begin
  for target in select * from p19a_s7_d10_m3_targets order by signature loop
    function_oid := pg_catalog.to_regprocedure(target.signature);
    select p.* into before_proc
      from pg_catalog.pg_proc p where p.oid = function_oid;
    if target.expected_definition is null then
      raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M3_EXPECTED_DEFINITION_MISSING:' || target.signature;
    end if;
    execute target.expected_definition;
    select p.* into after_proc from pg_catalog.pg_proc p where p.oid = function_oid;
    if pg_catalog.pg_get_functiondef(function_oid) is distinct from target.expected_definition then
      raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M3_DEFINITION_MISMATCH:' || target.signature;
    end if;
    if (to_jsonb(before_proc) - 'prosrc') is distinct from (to_jsonb(after_proc) - 'prosrc') then
      raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M3_METADATA_DRIFT:' || target.signature;
    end if;
  end loop;
end;
$guarded_replacements$;

do $postconditions$
declare
  target record;
  definition text;
begin
  for target in select * from p19a_s7_d10_m3_targets order by signature loop
    select pg_catalog.pg_get_functiondef(p.oid) into definition
      from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(target.signature);
    if definition is distinct from target.expected_definition
       or position('is_active is true' in lower(definition)) = 0
       or position(target.new_anchor in definition) = 0
       or md5((select p.prosrc from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(target.signature)))
            = target.expected_prosrc_md5 then
      raise exception using errcode = 'P0001', message = 'P19A_S7_D10_M3_POSTCONDITION_FAILED:' || target.signature;
    end if;
  end loop;
end;
$postconditions$;
-- END M3_EXACT_BODY

-- BEGIN M4_EXACT_BODY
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
-- END M4_EXACT_BODY

-- BEGIN M5_EXACT_BODY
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
-- END M5_EXACT_BODY

-- PROTECTED FUNCTION BODY PROVENANCE
do $p19a_e16_provenance$
declare
  v_oid oid;
  v_md5 text;
begin
  v_oid := to_regprocedure('public.enqueue_assistant_operational_task_after_incoming_message()');
  if v_oid is null then raise exception 'P19A_E16_TRIGGER_FUNCTION_MISSING'; end if;
  select md5(p.prosrc) into v_md5 from pg_proc p where p.oid = v_oid;
  if v_md5 <> '4cd4fc882bc5158f049e8705178533b3' then
    raise exception 'P19A_E16_TRIGGER_FUNCTION_PROVENANCE_DRIFT:%', v_md5;
  end if;
end;
$p19a_e16_provenance$;

-- R4: integrated functional probes. All fixtures and evidence are transactional.
reset role;
set local request.jwt.claim.role = '';
set local request.jwt.claim.sub = '';
set local request.jwt.claims = '{}';

create temporary table p19a_r4_fixture_sets (
  suite text primary key, ids jsonb not null
) on commit drop;
create temporary table p19a_r4_suite_results (
  name text primary key, passed boolean not null, detail text not null
) on commit drop;
-- BEGIN P19A_S7_D9_FUNCTIONAL_PROBES
-- Synthetic authorization probes; all rows are rolled back.
do $functional$
declare
  u uuid := gen_random_uuid(); ia uuid := gen_random_uuid(); na uuid := gen_random_uuid();
  oa uuid := gen_random_uuid(); ob uuid := gen_random_uuid(); sa uuid := gen_random_uuid(); sb uuid := gen_random_uuid();
  ca uuid := gen_random_uuid(); cb uuid := gen_random_uuid(); cx uuid := gen_random_uuid(); s text;
begin
  insert into public.organizations(id,name,subscription_status) values (oa,'P19A S7 D9 A','active'),(ob,'P19A S7 D9 B','active');
  insert into public.stores(id,organization_id,name) values (sa,oa,'P19A S7 D9 A'),(sb,ob,'P19A S7 D9 B');
  insert into auth.users(id) values (u),(ia),(na);
  insert into public.memberships(organization_id,user_id,role,is_active) values (oa,u,'owner'::public.app_role,true),(ob,u,'owner'::public.app_role,false),(oa,ia,'owner'::public.app_role,false);
  insert into public.customers(id,organization_id,display_name) values (ca,oa,'P19A S7 D9 A'),(cb,ob,'P19A S7 D9 B');
  perform set_config('request.jwt.claim.role','authenticated',true); perform set_config('request.jwt.claim.sub',u::text,true); perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',u)::text,true); set local role authenticated;
  if auth.uid() is distinct from u or public.current_org_id() is distinct from oa or public.is_member_of_org(oa) is distinct from true or public.is_member_of_org(ob) is distinct from false or public.has_org_role(oa,array['owner']::public.app_role[]) is distinct from true or (select count(*) from public.customers where organization_id=oa)<>1 or exists(select 1 from public.customers where organization_id=ob) then raise exception 'P19A_S7_D9_ACTIVE_READ_ISOLATION_FAILED'; end if;
  insert into public.customers(id,organization_id,display_name) values (cx,oa,'active insert'); update public.customers set display_name='active update' where id=ca; if not found then raise exception 'M2_ACTIVE_UPDATE_FAILED'; end if; insert into public.customer_store_links(organization_id,store_id,customer_id) values (oa,sa,ca);
  begin insert into public.customer_store_links(organization_id,store_id,customer_id) values (oa,sb,ca); raise exception 'P19A_S7_D9_WRONG_STORE_FALSE_PASS'; exception when insufficient_privilege then get stacked diagnostics s=returned_sqlstate; if s<>'42501' then raise; end if; end; reset role;
  perform set_config('request.jwt.claim.sub',ia::text,true); perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',ia)::text,true); set local role authenticated;
  if public.current_org_id() is not null or public.is_member_of_org(oa) is distinct from false or public.has_org_role(oa,array['owner']::text[]) is distinct from false or exists(select 1 from public.customers where organization_id in(oa,ob)) then raise exception 'P19A_S7_D9_INACTIVE_READ_FAILED'; end if;
  begin insert into public.customers(id,organization_id,display_name) values(gen_random_uuid(),oa,'denied'); raise exception 'P19A_S7_D9_INACTIVE_WRITE_FALSE_PASS'; exception when insufficient_privilege then get stacked diagnostics s=returned_sqlstate; if s<>'42501' then raise; end if; end; reset role;
  perform set_config('request.jwt.claim.sub',na::text,true); perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',na)::text,true); set local role authenticated; if exists(select 1 from public.customers where organization_id=oa) then raise exception 'P19A_S7_D9_ABSENT_READ_FAILED'; end if; reset role;
  perform set_config('request.jwt.claim.role','service_role',true); perform set_config('request.jwt.claim.sub','',true); perform set_config('request.jwt.claims','{"role":"service_role"}',true); set local role service_role; if current_user<>'service_role' or auth.uid() is not null or not exists(select 1 from public.customers where id=ca) then raise exception 'P19A_S7_D9_SYSTEM_CONTEXT_FAILED'; end if; reset role;
  reset role;
  perform set_config('request.jwt.claim.role','',true);
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims','{}',true);
  insert into pg_temp.p19a_r4_fixture_sets values ('M1_M2',jsonb_build_object(
    'organization_a',oa,'organization_b',ob,'store_a',sa,'store_b',sb,
    'active_user',u,'inactive_user',ia,'absent_user',na,
    'customer_a',ca,'customer_b',cb,'inserted_customer',cx));
  insert into pg_temp.p19a_r4_suite_results values
    ('M1_M2_FUNCTIONAL',true,'ACTIVE_INACTIVE_ABSENT_SCOPE_WRITE_AND_SERVICE');
end;
$functional$;
do $fixture_audit$
begin
  if not exists(select 1 from pg_class where oid='public.customers'::regclass and relrowsecurity) or not exists(select 1 from pg_class where oid='public.customer_store_links'::regclass and relrowsecurity) or exists(select 1 from pg_trigger where tgrelid in('public.customers'::regclass,'public.customer_store_links'::regclass) and tgenabled='D') then raise exception 'P19A_S7_D9_FIXTURE_SECURITY_AUDIT_FAILED'; end if;
  insert into pg_temp.p19a_r4_suite_results values ('M1_M2_FIXTURE_SECURITY',true,'RLS_AND_TRIGGERS_PRESERVED');
end;
$fixture_audit$;
-- END P19A_S7_D9_FUNCTIONAL_PROBES

-- BEGIN P19A_S7_D10_FUNCTIONAL_PROBES
reset role;
set local request.jwt.claim.role = '';
set local request.jwt.claim.sub = '';
set local request.jwt.claims = '{}';
create temporary table p19a_s7_d10_probe_results (name text primary key, passed boolean not null, detail text) on commit drop;
do $p19a_s7_d10_fixture_preflight$
begin
  if pg_catalog.to_regclass('public.organizations') is null or pg_catalog.to_regclass('public.stores') is null
     or pg_catalog.to_regclass('public.messages') is null or pg_catalog.to_regclass('public.conversations') is null
     or pg_catalog.to_regclass('public.store_assistant_operational_task_queue') is null
     or pg_catalog.to_regclass('public.store_assistant_operational_tasks') is null
     or pg_catalog.to_regprocedure('public.insert_message(uuid,text,text,text,text,text,text,jsonb)') is null then
    raise exception 'P19A_S7_D10_FIXTURE_PRECONDITION_FAILED';
  end if;
  if exists (select 1 from pg_catalog.pg_trigger where tgrelid in ('public.messages'::regclass, 'public.store_assistant_operational_task_queue'::regclass) and tgenabled = 'D') then
    raise exception 'P19A_S7_D10_DISABLED_TRIGGER_PRECONDITION_FAILED';
  end if;
  if not exists (select 1 from pg_catalog.pg_attribute where attrelid = 'public.store_assistant_operational_tasks'::regclass and attname = 'related_conversation_id' and not attisdropped)
     or not exists (select 1 from pg_catalog.pg_attribute where attrelid = 'public.store_assistant_operational_tasks'::regclass and attname = 'task_payload' and not attisdropped)
     or not exists (select 1 from pg_catalog.pg_trigger t join pg_catalog.pg_proc p on p.oid = t.tgfoid where t.tgrelid = 'public.messages'::regclass and t.tgname = 'trg_enqueue_assistant_operational_task_after_incoming_message' and p.oid = pg_catalog.to_regprocedure('public.enqueue_assistant_operational_task_after_incoming_message()') and exists (select 1 from pg_catalog.pg_depend d where d.objid = t.oid and d.refobjid = p.oid)) then
    raise exception 'P19A_S7_D10_TRIGGER_DEPENDENCY_PRECONDITION_FAILED';
  end if;
end;
$p19a_s7_d10_fixture_preflight$;
do $p19a_s7_d10_m3_authorization_calls$
declare
  u uuid := gen_random_uuid(); oa uuid := gen_random_uuid(); sa uuid := gen_random_uuid(); ca uuid := gen_random_uuid(); opp uuid := gen_random_uuid(); conv uuid := gen_random_uuid(); link_id uuid := gen_random_uuid();
  call_row record; returned_state text; returned_message text; expected_message text; passed_count integer := 0;
  v_updated integer; v_count bigint; v_created record; v_replayed record;
  v_store_link uuid := gen_random_uuid(); v_stage text;
begin
  insert into public.organizations(id,name,subscription_status) values (oa,'P19A S7 D10 M3','active');
  insert into public.stores(id,organization_id,name) values (sa,oa,'P19A S7 D10 M3');
  insert into auth.users(id) values (u);
  insert into public.memberships(organization_id,user_id,role,is_active) values (oa,u,'owner'::public.app_role,false);
  insert into public.customers(id,organization_id,display_name) values (ca,oa,'P19A S7 D10 M3 customer');
  for call_row in select * from (values
    ('M3_01',format('select public.activate_commercial_opportunity_followup_by_user(%L,%L,%L,%L)',oa,sa,opp,'m3-deny')),
    ('M3_02',format('select public.activate_commercial_opportunity_followup_plan_by_user(%L,%L,%L,%L,%L,%L,%L::jsonb,%s,%L,%L::timestamptz)',oa,sa,opp,'m3-deny','followup','details','{}',60,'offer',clock_timestamp()::text)),
    ('M3_03',format('select public.advance_commercial_opportunity_to_technical_visit_stage_by_user(%L,%L,%L,%L,%L,%L,%L)',oa,sa,opp,gen_random_uuid(),'m3-deny','details','source')),
    ('M3_04',format('select public.cancel_commercial_opportunity_followup_by_user(%L,%L,%L,%L,%L,%L)',oa,sa,opp,'m3-deny','reason','details')),
    ('M3_05',format('select public.close_commercial_session_context_link(%L,%L,%L,%L,%L,%L,%L,%L::jsonb,%L)',link_id,oa,sa,'human',u,'reason','details','{}',gen_random_uuid())),
    ('M3_06',format('select public.conclude_commercial_opportunity_by_user(%L,%L,%L,%L,%L,%L,%L,%L,%L)',oa,sa,opp,'m3-deny','reason','type',null,'summary','source')),
    ('M3_07',format('select public.create_commercial_opportunity_by_user(%L,%L,%L,%L)',oa,sa,ca,opp)),
    ('M3_08',format('select public.create_manual_commercial_lead_by_user(%L,%L,%L,%L,%L)',oa,sa,gen_random_uuid(),'name',null)),
    ('M3_09',format('select public.enter_commercial_opportunity_negotiation_by_user(%L,%L,%L,%s,%L,%L,%L,%L,%L,%L)',oa,sa,opp,0,'m3-deny','material',null,'summary','reason','source')),
    ('M3_10',format('select public.link_commercial_session_context(%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L::jsonb,%L::timestamptz)',oa,sa,gen_random_uuid(),ca,opp,gen_random_uuid(),'manual','human',u,'ref','m3-deny',gen_random_uuid(),'{}',clock_timestamp()::text)),
    ('M3_11',format('select public.mark_commercial_opportunity_lost_by_user(%L,%L,%L,%L,%L,%L,%L,%L,%L)',oa,sa,opp,'m3-deny','reason','details',null,'summary','manual_user_loss')),
    ('M3_12',format('select public.opt_out_commercial_opportunity_followup_by_user(%L,%L,%L,%L,%L,%L)',oa,sa,opp,'m3-deny','reason','details')),
    ('M3_13',format('select public.panel_enqueue_followup_opportunity_scoped(%L,%L,%L,%L,%L,%L,%s,%L::timestamptz)',oa,sa,opp,conv,'offer','m3-deny',60,clock_timestamp()::text)),
    ('M3_14',format('select public.panel_list_crm_opportunity_cards_scoped(%L,%L,%s,%s)',oa,sa,50,0)),
    ('M3_15',format('select public.panel_list_followup_opportunity_candidates_scoped(%L,%L,%L,%s,%s)',oa,sa,'offer',24,50)),
    ('M3_16',format('select public.record_commercial_opportunity_followup_attempt_by_user(%L,%L,%L,%L)',oa,sa,opp,'m3-deny')),
    ('M3_17',format('select public.reopen_commercial_opportunity_by_user(%L,%L,%L,%L,%L,%L,%L)',oa,sa,opp,'m3-deny','qualificacao','details','manual')),
    ('M3_18',format('select public.reopen_commercial_opportunity_for_post_sale_by_user(%L,%L,%L,%L,%L,%L,%L,%L,%L)',oa,sa,opp,'m3-deny','details','type',null,'summary','manual_post_sale_reopen')),
    ('M3_19',format('select public.replace_commercial_session_context_link(%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L::jsonb,%L,%L,%L::jsonb,%L::timestamptz)',link_id,oa,sa,ca,opp,gen_random_uuid(),'manual','human',u,'ref','m3-deny',gen_random_uuid(),'{}','reason','details','{}',clock_timestamp()::text)),
    ('M3_20',format('select public.resolve_commercial_opportunity_followup_by_user(%L,%L,%L,%L)',oa,sa,opp,'m3-deny'))
  ) calls(name,call_sql) loop
    expected_message := case call_row.name
      when 'M3_03' then 'technical visit stage projection by user is not authorized'
      when 'M3_05' then 'commercial session context link operation is not authorized'
      when 'M3_06' then 'commercial opportunity conclusion by user is not authorized'
      when 'M3_07' then 'commercial opportunity creation by user is not authorized'
      when 'M3_08' then 'manual commercial lead creation by user is not authorized'
      when 'M3_09' then 'commercial opportunity material negotiation by user is not authorized'
      when 'M3_10' then 'commercial session context link operation is not authorized'
      when 'M3_11' then 'commercial opportunity loss by user is not authorized'
      when 'M3_13' then 'followup opportunity enqueue is not authorized'
      when 'M3_14' then 'panel_list_crm_opportunity_cards_scoped is not authorized'
      when 'M3_15' then 'followup opportunity candidates are not authorized'
      when 'M3_17' then 'commercial opportunity reopen by user is not authorized'
      when 'M3_18' then 'commercial opportunity post-sale reopen by user is not authorized'
      when 'M3_19' then 'commercial session context link operation is not authorized'
      else 'commercial opportunity followup by user is not authorized'
    end;
    perform set_config('request.jwt.claim.role','authenticated',true);
    perform set_config('request.jwt.claim.sub',u::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',u)::text,true);
    returned_state := '00000'; returned_message := 'UNEXPECTED_SUCCESS';
    begin
      set local role authenticated;
      if current_user <> 'authenticated' or auth.uid() is distinct from u then
        raise exception 'P19A_R4_M3_AUTH_CONTEXT_INVALID';
      end if;
      execute call_row.call_sql;
      raise exception using errcode='P19A0', message='authorization unexpectedly succeeded';
    exception when others then
      get stacked diagnostics returned_state=returned_sqlstate, returned_message=message_text;
    end;
    reset role;
    if returned_state is distinct from '42501' or returned_message is distinct from expected_message then
      raise exception 'P19A_S7_D10_M3_AUTHORIZATION_MISMATCH:%:%:%:%',call_row.name,returned_state,returned_message,expected_message;
    end if;
    insert into pg_temp.p19a_s7_d10_probe_results values(call_row.name,true,returned_state||':'||returned_message);
    passed_count:=passed_count+1;
  end loop;
  reset role;
  perform set_config('request.jwt.claim.role','',true);
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims','{}',true);
  update public.memberships m set is_active=true
  where m.organization_id=oa and m.user_id=u
    and m.role='owner'::public.app_role and m.is_active is false;
  get diagnostics v_updated=row_count;
  if v_updated<>1 then raise exception 'P19A_R4_M3_MEMBERSHIP_REACTIVATION_FAILED'; end if;
  if passed_count<>20 then raise exception 'P19A_S7_D10_M3_AUTHORIZATION_CALL_COUNT_FAILED'; end if;

  insert into public.customer_store_links(id,organization_id,store_id,customer_id)
  values(v_store_link,oa,sa,ca);
  v_stage := public.normalize_commercial_opportunity_stage('novo_lead');
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',u)::text,true);
  set local role authenticated;
  if current_user <> 'authenticated' or auth.uid() is distinct from u then
    raise exception 'P19A_R4_M3_ACTIVE_AUTH_CONTEXT_INVALID';
  end if;
  select count(*) into v_count from public.panel_list_crm_opportunity_cards_scoped(oa,sa,50,0);
  reset role;
  insert into pg_temp.p19a_s7_d10_probe_results values('M3_positive_active_member',v_count=0,'EMPTY_CRM_BEFORE_WRITE');
  set local role authenticated;
  select count(*) into v_count from public.panel_list_followup_opportunity_candidates_scoped(oa,sa,'offer',24,50);
  reset role;
  insert into pg_temp.p19a_s7_d10_probe_results values('M3_positive_followup',v_count=0,'EMPTY_FOLLOWUP_BEFORE_WRITE');

  -- E11-proven canonical opportunity creation and exact replay.
  set local role authenticated;
  select * into strict v_created from public.create_commercial_opportunity_by_user(oa,sa,ca,opp);
  select * into strict v_replayed from public.create_commercial_opportunity_by_user(oa,sa,ca,opp);
  reset role;
  insert into pg_temp.p19a_s7_d10_probe_results values('M3_positive_opportunity_creation',
    coalesce(v_created.commercial_opportunity_id=opp and v_created.organization_id=oa
      and v_created.store_id=sa and v_created.customer_id=ca and v_created.stage=v_stage,false)
    and exists(select 1 from public.commercial_opportunities o where o.id=opp and o.organization_id=oa and o.store_id=sa and o.customer_id=ca and o.stage=v_stage),opp::text);
  insert into pg_temp.p19a_s7_d10_probe_results values('M3_positive_opportunity_replay',
    coalesce(v_replayed.commercial_opportunity_id=opp and v_replayed.created_at=v_created.created_at
      and v_replayed.updated_at=v_created.updated_at and v_replayed.lifecycle_cycle=v_created.lifecycle_cycle,false)
    and (select count(*) from public.commercial_opportunities o where o.organization_id=oa)=1,'EXACT_REPLAY_ONE_OPPORTUNITY');
  set local role authenticated;
  select case when count(*)=1 and count(*) filter (where c.commercial_opportunity_id=opp and c.organization_id=oa and c.store_id=sa)=1 then 1 else 0 end
    into v_count from public.panel_list_crm_opportunity_cards_scoped(oa,sa,50,0) c;
  reset role;
  insert into pg_temp.p19a_s7_d10_probe_results values('M3_positive_crm_actual_record',v_count=1,'EXPECTED_CRM_CARD');
  reset role;
  perform set_config('request.jwt.claim.role','',true);
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims','{}',true);
  insert into pg_temp.p19a_r4_fixture_sets values ('M3',jsonb_build_object(
    'organization_id',oa,'store_id',sa,'user_id',u,'customer_id',ca,'customer_store_link_id',v_store_link,'opportunity_id',opp));
end;
$p19a_s7_d10_m3_authorization_calls$;
-- R4: obsolete M4 permission/trigger fixture removed. The approved E14
-- M4/M5 suite below covers its denial, service access and real trigger probes.
do $p19a_r4_m3_gate$
begin
  if (select count(*) from pg_temp.p19a_s7_d10_probe_results) <> 25
     or exists (select 1 from pg_temp.p19a_s7_d10_probe_results where passed is not true) then
    raise exception 'P19A_R4_M3_FUNCTIONAL_GATE_FAILED';
  end if;
end;
$p19a_r4_m3_gate$;
-- END P19A_S7_D10_FUNCTIONAL_PROBES

-- M4/M5 runtime trigger, exact payload, partial-index replay, ACL and no-outbound probes
reset role;
set local request.jwt.claim.role = '';
set local request.jwt.claim.sub = '';
set local request.jwt.claims = '{}';

do $p19a_e16_membership_activation$
declare
  v_org uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_updated integer;
begin
  insert into public.organizations(id,name,subscription_status)
  values (v_org,'P19A E16 membership activation','active');
  insert into auth.users(id) values (v_user);
  insert into public.memberships(organization_id,user_id,role,is_active)
  values (v_org,v_user,'owner'::public.app_role,false);
  update public.memberships
     set is_active=true
   where organization_id=v_org and user_id=v_user;
  get diagnostics v_updated = row_count;
  if v_updated<>1 or not exists (
    select 1 from public.memberships
     where organization_id=v_org and user_id=v_user and is_active is true
  ) then
    raise exception 'P19A_E16_MEMBERSHIP_ACTIVATION_FAILED';
  end if;
  insert into pg_temp.p19a_r4_fixture_sets values ('MEMBERSHIP_ACTIVATION',jsonb_build_object('organization_id',v_org,'user_id',v_user));
  insert into pg_temp.p19a_r4_suite_results values ('MEMBERSHIP_ACTIVATION',true,'UPDATED_EXACTLY_ONE_EXISTING_ROW');
end;
$p19a_e16_membership_activation$;

reset role;
set local request.jwt.claim.role = '';
set local request.jwt.claim.sub = '';
set local request.jwt.claims = '{}';
create temporary table p19a_e14_results (
    name text primary key,
    passed boolean not null,
    detail text
) on commit drop;

create temporary table p19a_e14_fixtures (
    ids jsonb not null
) on commit drop;

do $e14_runtime$
declare
    oa uuid := gen_random_uuid();
    sa uuid := gen_random_uuid();
    u uuid := gen_random_uuid();
    op uuid := gen_random_uuid();
    conv uuid := gen_random_uuid();

    ta uuid := gen_random_uuid();
    tb uuid := gen_random_uuid();

    lead_result record;
    lead_replay record;

    t1 public.store_assistant_operational_tasks%rowtype;
    t2 public.store_assistant_operational_tasks%rowtype;

    m0 public.messages%rowtype;
    m1 public.messages%rowtype;
    m2 public.messages%rowtype;
    m3 public.messages%rowtype;

    q1 public.store_assistant_operational_task_queue%rowtype;
    q2 public.store_assistant_operational_task_queue%rowtype;

    v_count bigint;
    v_ok boolean;
    v_duplicate uuid;
    v_role text;
    v_state text;
    v_acl_ok boolean;

    v_start timestamptz :=
        clock_timestamp() + interval '2 days';

    v_end timestamptz :=
        v_start + interval '1 hour';

begin
    -- 01: repaired trigger and preserved quote indexes

    select
        position(
            'on conflict (message_id) where queue_type = ''customer_reply_to_operational_task'' do nothing'
            in p.prosrc
        )>0
        and p.prosecdef
        and pg_get_userbyid(p.proowner)='postgres'
    into v_ok
    from pg_proc p
    where p.oid=to_regprocedure(
        'public.enqueue_assistant_operational_task_after_incoming_message()'
    );

    insert into pg_temp.p19a_e14_results
    values (
        'T01_REPAIRED_TRIGGER',
        coalesce(v_ok,false),
        'PARTIAL_INDEX_CONFLICT_TARGET'
    );

    select count(*)=2
    into v_ok
    from pg_index i
    join pg_class c on c.oid=i.indexrelid
    where i.indrelid=
        'public.store_assistant_operational_task_queue'::regclass
    and c.relname in (
        'p19a_quote_preparation_queue_message_unique',
        'p19a_quote_preparation_queue_task_unique'
    )
    and i.indisunique
    and i.indisvalid
    and i.indisready
    and pg_get_expr(i.indpred,i.indrelid)
        like '%quote_preparation_request%';

    insert into pg_temp.p19a_e14_results
    values (
        'T02_QUOTE_INDEXES_PRESERVED',
        v_ok,
        'TWO_VALID_QUOTE_INDEXES'
    );

    -- Synthetic commercial fixture

    insert into public.organizations
        (id,name,subscription_status)
    values
        (oa,'P19A E14 Synthetic Org','active');

    insert into public.stores
        (id,organization_id,name)
    values
        (sa,oa,'P19A E14 Synthetic Store');

    insert into auth.users(id)
    values (u);

    insert into public.memberships
        (organization_id,user_id,role,is_active)
    values
        (oa,u,'owner'::public.app_role,true);

    perform set_config(
        'request.jwt.claim.role','authenticated',true
    );
    perform set_config(
        'request.jwt.claim.sub',u::text,true
    );
    perform set_config(
        'request.jwt.claims',
        jsonb_build_object(
            'role','authenticated','sub',u
        )::text,true
    );

    set local role authenticated;

    select *
    into strict lead_result
    from public.create_manual_commercial_lead_by_user(
        oa,sa,op,'P19A E14 Synthetic Lead',null::text
    );

    select * into strict lead_replay
    from public.create_manual_commercial_lead_by_user(oa,sa,op,'P19A E14 Synthetic Lead',null::text);
    reset role;
    insert into pg_temp.p19a_e14_results values (
      'T12_MANUAL_LEAD_CREATION_AND_REPLAY',
      coalesce(lead_result.operation_id=op and lead_result.replayed is false
        and lead_result.primary_conversation_id is null
        and lead_result.stage=public.normalize_commercial_opportunity_stage('novo_lead')
        and lead_replay.replayed is true and lead_replay.operation_id=op
        and lead_replay.lead_id=lead_result.lead_id
        and lead_replay.customer_id=lead_result.customer_id
        and lead_replay.customer_store_link_id=lead_result.customer_store_link_id
        and lead_replay.lead_customer_link_id=lead_result.lead_customer_link_id
        and lead_replay.commercial_opportunity_id=lead_result.commercial_opportunity_id
        and lead_replay.created_at=lead_result.created_at,false), 'EXACT_CANONICAL_IDENTITIES');
    insert into pg_temp.p19a_e14_results values (
      'T13_MANUAL_LEAD_RELATIONAL_GRAPH',
      exists(select 1 from public.leads l where l.id=lead_result.lead_id and l.organization_id=oa and l.store_id=sa)
      and exists(select 1 from public.customers c where c.id=lead_result.customer_id and c.organization_id=oa)
      and exists(select 1 from public.customer_store_links l where l.id=lead_result.customer_store_link_id and l.organization_id=oa and l.store_id=sa and l.customer_id=lead_result.customer_id)
      and exists(select 1 from public.lead_customer_links l where l.id=lead_result.lead_customer_link_id and l.organization_id=oa and l.store_id=sa and l.lead_id=lead_result.lead_id and l.customer_id=lead_result.customer_id and l.status='active' and l.linked_by_user_id=u)
      and exists(select 1 from public.commercial_opportunities o where o.id=lead_result.commercial_opportunity_id and o.organization_id=oa and o.store_id=sa and o.customer_id=lead_result.customer_id and o.origin_lead_id=lead_result.lead_id and o.stage=lead_result.stage)
      and (select count(*) from public.leads l where l.organization_id=oa)=1
      and (select count(*) from public.customers c where c.organization_id=oa)=1
      and (select count(*) from public.commercial_opportunities o where o.organization_id=oa)=1,
      'ONE_LEAD_ONE_CUSTOMER_ONE_OPPORTUNITY_AND_LINKS');

    perform set_config('request.jwt.claim.role','',true);
    perform set_config('request.jwt.claim.sub','',true);
    perform set_config('request.jwt.claims','{}',true);

    insert into public.conversations (
        id,organization_id,lead_id,status,is_human_active
    )
    values (
        conv,oa,lead_result.lead_id,'active',false
    );

    -- 03: incoming message without task

    perform set_config(
        'request.jwt.claim.role','service_role',true
    );
    perform set_config(
        'request.jwt.claims',
        '{"role":"service_role"}',true
    );

    set local role service_role;

    select *
    into strict m0
    from public.insert_message(
        conv,'user','incoming','text',
        'P19A E14 message without task',
        'p19a-e14-' || gen_random_uuid()::text,
        null::text,'{}'::jsonb
    );

    reset role;

    select count(*)
    into v_count
    from public.store_assistant_operational_task_queue q
    where q.message_id=m0.id;

    insert into pg_temp.p19a_e14_results
    values (
        'T03_NO_TASK_NO_QUEUE',
        v_count=0,
        'ROWS=' || v_count
    );

    -- 04 and 05: first eligible task and exact payload

    perform set_config('request.jwt.claim.role','',true);
    perform set_config('request.jwt.claims','{}',true);

    insert into public.store_assistant_operational_tasks (
        id,organization_id,store_id,
        task_type,status,title,
        related_lead_id,related_conversation_id,
        commercial_opportunity_id,
        target_start_at,target_end_at,task_payload
    )
    values (
        ta,oa,sa,
        'appointment_reschedule_with_customer',
        'waiting_customer_response',
        'P19A E14 Task A',
        lead_result.lead_id,conv,
        lead_result.commercial_opportunity_id,
        v_start,v_end,'{}'::jsonb
    )
    returning * into t1;

    perform set_config(
        'request.jwt.claim.role','service_role',true
    );
    perform set_config(
        'request.jwt.claims',
        '{"role":"service_role"}',true
    );

    set local role service_role;

    select *
    into strict m1
    from public.insert_message(
        conv,'user','incoming','text',
        'P19A E14 customer accepts appointment',
        'p19a-e14-' || gen_random_uuid()::text,
        null::text,'{}'::jsonb
    );

    reset role;

    select *
    into strict q1
    from public.store_assistant_operational_task_queue q
    where q.message_id=m1.id
    and q.queue_type=
        'customer_reply_to_operational_task';

    insert into pg_temp.p19a_e14_results
    values (
        'T04_FIRST_TASK_TRIGGER',
        coalesce(
            m1.organization_id=oa
            and m1.store_id=sa
            and m1.conversation_id=conv
            and m1.sender='user'
            and m1.direction='incoming'
            and m1.message_type='text'
            and q1.organization_id=oa
            and q1.store_id=sa
            and q1.task_id=ta
            and q1.conversation_id=conv
            and q1.status='pending'
            and q1.attempts=0,
            false
        ),
        q1.id::text
    );

    insert into pg_temp.p19a_e14_results
    values (
        'T05_FIRST_TASK_PAYLOAD',
        q1.payload=jsonb_build_object(
            'source','messages_trigger',
            'customer_message',m1.content,
            'customer_message_created_at',m1.created_at,
            'task_type',t1.task_type,
            'related_appointment_id',
                t1.related_appointment_id,
            'target_start_at',t1.target_start_at,
            'target_end_at',t1.target_end_at
        ),
        'EXACT_PAYLOAD'
    );

    -- 06: second task type, newest task selected

    perform set_config('request.jwt.claim.role','',true);
    perform set_config('request.jwt.claims','{}',true);

    insert into public.store_assistant_operational_tasks (
        id,organization_id,store_id,
        task_type,status,title,
        related_lead_id,related_conversation_id,
        commercial_opportunity_id,
        target_start_at,target_end_at,task_payload,
        created_at,updated_at
    )
    values (
        tb,oa,sa,
        'appointment_reschedule_customer_contact',
        'open',
        'P19A E14 Task B',
        lead_result.lead_id,conv,
        lead_result.commercial_opportunity_id,
        v_start,v_end,'{}'::jsonb,
        t1.created_at + interval '1 second',
        t1.updated_at + interval '1 second'
    )
    returning * into t2;

    if t2.updated_at <= t1.updated_at then
        raise exception 'TASK_ORDER_FIXTURE_INVALID';
    end if;

    perform set_config(
        'request.jwt.claim.role','service_role',true
    );
    perform set_config(
        'request.jwt.claims',
        '{"role":"service_role"}',true
    );

    set local role service_role;

    select *
    into strict m2
    from public.insert_message(
        conv,'user','incoming','text',
        'P19A E14 second customer response',
        'p19a-e14-' || gen_random_uuid()::text,
        null::text,'{}'::jsonb
    );

    reset role;

    select *
    into strict q2
    from public.store_assistant_operational_task_queue q
    where q.message_id=m2.id
    and q.queue_type=
        'customer_reply_to_operational_task';

    insert into pg_temp.p19a_e14_results
    values (
        'T06_SECOND_TASK_TRIGGER',
        coalesce(
            q2.task_id=tb
            and q2.organization_id=oa
            and q2.store_id=sa
            and q2.conversation_id=conv
            and q2.status='pending'
            and q2.payload=jsonb_build_object(
                'source','messages_trigger',
                'customer_message',m2.content,
                'customer_message_created_at',m2.created_at,
                'task_type',t2.task_type,
                'related_appointment_id',
                    t2.related_appointment_id,
                'target_start_at',t2.target_start_at,
                'target_end_at',t2.target_end_at
            ),
            false
        ),
        q2.id::text
    );

    -- 07: actual partial-index idempotency

    set local role service_role;

    insert into public.store_assistant_operational_task_queue (
        organization_id,store_id,task_id,
        conversation_id,message_id,queue_type,
        status,payload
    )
    values (
        q2.organization_id,q2.store_id,q2.task_id,
        q2.conversation_id,q2.message_id,q2.queue_type,
        q2.status,q2.payload
    )
    on conflict (message_id)
    where queue_type='customer_reply_to_operational_task'
    do nothing
    returning id into v_duplicate;

    reset role;

    select count(*)
    into v_count
    from public.store_assistant_operational_task_queue q
    where q.message_id=m2.id
    and q.queue_type=
        'customer_reply_to_operational_task';

    insert into pg_temp.p19a_e14_results
    values (
        'T07_DUPLICATE_PREVENTION',
        v_duplicate is null and v_count=1,
        'ROWS=' || v_count
    );

    -- 08: service role can read actual queue rows

    set local role service_role;

    select count(*)=2
    into v_ok
    from public.store_assistant_operational_task_queue q
    where q.organization_id=oa
    and q.store_id=sa
    and q.conversation_id=conv
    and q.id in (q1.id,q2.id);

    reset role;

    insert into pg_temp.p19a_e14_results
    values (
        'T08_SERVICE_ACCESS',
        v_ok,
        'TWO_REAL_QUEUE_ROWS'
    );

    -- 09: anonymous and authenticated clients denied

    foreach v_role in array array[
        'anon','authenticated'
    ]
    loop
        perform set_config(
            'request.jwt.claim.role',v_role,true
        );

        perform set_config(
            'request.jwt.claim.sub',
            case
                when v_role='authenticated'
                then u::text
                else ''
            end,
            true
        );

        perform set_config(
            'request.jwt.claims',
            case
                when v_role='authenticated'
                then jsonb_build_object(
                    'role',v_role,'sub',u
                )::text
                else '{"role":"anon"}'
            end,
            true
        );

        v_state := '00000';

        begin
            execute format(
                'set local role %I',v_role
            );

            select count(*)
            into v_count
            from public.store_assistant_operational_task_queue q
            where q.id=q1.id;

        exception when insufficient_privilege then
            get stacked diagnostics
                v_state=returned_sqlstate;
        end;

        reset role;

        v_acl_ok :=
            not has_function_privilege(
                v_role,
                'public.enqueue_assistant_operational_task_after_incoming_message()',
                'EXECUTE'
            );

        insert into pg_temp.p19a_e14_results
        values (
            'T09_DENIED_' || upper(v_role),
            v_state='42501' and v_acl_ok,
            v_state || ':TRIGGER_EXECUTE_DENIED=' ||
                v_acl_ok::text
        );
    end loop;

    -- 10: cancelled tasks must not enqueue replies

    perform set_config('request.jwt.claim.role','',true);
    perform set_config('request.jwt.claim.sub','',true);
    perform set_config('request.jwt.claims','{}',true);

    update public.store_assistant_operational_tasks
    set status='cancelled',
        cancelled_at=clock_timestamp()
    where id in (ta,tb)
    and organization_id=oa
    and store_id=sa;

    perform set_config(
        'request.jwt.claim.role','service_role',true
    );
    perform set_config(
        'request.jwt.claims',
        '{"role":"service_role"}',true
    );

    set local role service_role;

    select *
    into strict m3
    from public.insert_message(
        conv,'user','incoming','text',
        'P19A E14 message after cancellation',
        'p19a-e14-' || gen_random_uuid()::text,
        null::text,'{}'::jsonb
    );

    reset role;

    select count(*)
    into v_count
    from public.store_assistant_operational_task_queue q
    where q.message_id=m3.id;

    insert into pg_temp.p19a_e14_results
    values (
        'T10_CANCELLED_TASK_NO_QUEUE',
        v_count=0,
        'ROWS=' || v_count
    );

    -- 11: exact queue scope and no outbound message

    select count(*)=2
        and count(*) filter (
            where q.organization_id=oa
            and q.store_id=sa
            and q.conversation_id=conv
            and (
                (q.message_id=m1.id and q.task_id=ta)
                or
                (q.message_id=m2.id and q.task_id=tb)
            )
        )=2
    into v_ok
    from public.store_assistant_operational_task_queue q
    where q.organization_id=oa
    or q.conversation_id=conv
    or q.message_id in (m0.id,m1.id,m2.id,m3.id);

    insert into pg_temp.p19a_e14_results
    values (
        'T11_EXACT_SCOPE_NO_OUTBOUND',
        v_ok and not exists (
            select 1
            from public.messages m
            where m.organization_id=oa
            and m.direction='outgoing'
        ),
        'TWO_QUEUE_ROWS_ZERO_OUTBOUND'
    );

    perform set_config('request.jwt.claim.role','',true);
    perform set_config('request.jwt.claim.sub','',true);
    perform set_config('request.jwt.claims','{}',true);

    insert into pg_temp.p19a_e14_fixtures
    values (
        jsonb_build_object(
            'organization_id',oa,
            'store_id',sa,
            'user_id',u,
            'operation_id',op,
            'lead_id',lead_result.lead_id,
            'customer_id',lead_result.customer_id,
            'customer_store_link_id',lead_result.customer_store_link_id,
            'lead_customer_link_id',lead_result.lead_customer_link_id,
            'opportunity_id',
                lead_result.commercial_opportunity_id,
            'conversation_id',conv,
            'task_a',ta,
            'task_b',tb,
            'message_0',m0.id,
            'message_1',m1.id,
            'message_2',m2.id,
            'message_3',m3.id,
            'queue_a',q1.id,
            'queue_b',q2.id
        )
    );
end;
$e14_runtime$;


reset role;
set local request.jwt.claim.role = '';
set local request.jwt.claim.sub = '';
set local request.jwt.claims = '{}';
insert into pg_temp.p19a_r4_fixture_sets
select 'M4_M5', ids from pg_temp.p19a_e14_fixtures;

-- Verify the two P9 guards still have exactly the same catalog definitions.
set local search_path = pg_catalog, pg_temp, public, auth;
insert into pg_temp.p19a_r4_suite_results
select 'P9_RECOVERY_GUARDS_PRESERVED',
  (select count(*) from pg_temp.p19a_r4_p9_guard_baseline)=2
  and not exists (
    select 1 from pg_temp.p19a_r4_p9_guard_baseline b
    left join pg_trigger t on t.oid=b.trigger_oid
    left join pg_proc p on p.oid=t.tgfoid
    where t.oid is null or p.oid is null
       or t.tgrelid is distinct from b.relation_oid
       or t.tgenabled is distinct from b.enabled
       or pg_get_triggerdef(t.oid) is distinct from b.trigger_definition
       or to_jsonb(p) is distinct from b.function_catalog
  ), 'TWO_EXACT_TRIGGER_AND_FUNCTION_CATALOG_BASELINES';

-- No outgoing rows in any of the five synthetic organizations.
insert into pg_temp.p19a_r4_suite_results
select 'ALL_FIXTURES_NO_OUTBOUND',not exists (
    select 1 from public.messages m
    where m.direction='outgoing' and m.organization_id in (
      select (j.value #>> '{}')::uuid
      from pg_temp.p19a_r4_fixture_sets f
      cross join lateral jsonb_each(f.ids) j
      where j.key in ('organization_id','organization_a','organization_b')
    )
), 'NO_SYNTHETIC_OUTGOING_MESSAGES';

-- One final evidence result; exact suite sizes, no fabricated PASS markers.
with all_results as (
  select 'SUITE' as suite,name,passed,detail from pg_temp.p19a_r4_suite_results
  union all
  select 'M3',name,passed,detail from pg_temp.p19a_s7_d10_probe_results
  union all
  select 'M4_M5',name,passed,detail from pg_temp.p19a_e14_results
), aggregate_result as (
  select count(*) as total,
    count(*) filter(where passed) as passed,
    count(*) filter(where passed is not true) as failed,
    count(*) filter(where suite='SUITE') as suite_total,
    count(*) filter(where suite='M3') as m3_total,
    count(*) filter(where suite='M4_M5') as m4_m5_total,
    jsonb_object_agg(suite||':'||name,jsonb_build_object('passed',passed,'detail',detail)) as evidence
  from all_results
), fixture_result as (
  select count(*) as fixture_sets,jsonb_object_agg(suite,ids) as synthetic_fixture_ids
  from pg_temp.p19a_r4_fixture_sets
)
select case when a.total=44 and a.failed=0 and a.suite_total=5
                 and a.m3_total=25 and a.m4_m5_total=14 and f.fixture_sets=4
            then 'M1_M5_INTEGRATED_PASS_PENDING_INDEPENDENT_ROLLBACK'
            else 'M1_M5_INTEGRATED_REVIEW_REQUIRED' end as verdict,
       a.passed,a.failed,a.total,a.suite_total,a.m3_total,a.m4_m5_total,
       f.fixture_sets,a.evidence,f.synthetic_fixture_ids
from aggregate_result a cross join fixture_result f;

rollback;
