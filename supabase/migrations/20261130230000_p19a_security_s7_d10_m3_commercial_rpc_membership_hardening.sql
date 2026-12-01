begin;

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

commit;
