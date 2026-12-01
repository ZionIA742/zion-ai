begin;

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

commit;
