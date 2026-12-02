"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const sql=fs.readFileSync(path.resolve(__dirname,"../../supabase/migrations/20261202231000_zion_admin_insight_lifecycle_v1.sql"),"utf8");
const writer=sql.split("CREATE OR REPLACE FUNCTION public.apply_zion_admin_insight_history_by_system")[1];
test("01 additive migration requires empty v1 and retains one writer",()=>{
  assert.match(sql,/^BEGIN;/);assert.match(sql,/COMMIT;\s*$/);
  assert.match(sql,/ZION_INSIGHT_LIFECYCLE_REQUIRES_EMPTY_V1/);
  assert.equal([...sql.matchAll(/CREATE OR REPLACE FUNCTION/g)].length,1);
  assert.doesNotMatch(sql.replace(/^\s*--.*$/gm,""),/CREATE TABLE|DROP TABLE|DROP FUNCTION|DELETE FROM|TRUNCATE/i);
  assert.match(sql,/DROP CONSTRAINT zion_insight_event_contract/);
  assert.match(sql,/'normalized','recurring'/);
});
test("02 lifecycle independently derived within original CAS writer",()=>{
  for(const pattern of [/pg_advisory_xact_lock/,/FOR UPDATE;/,/ZION_INSIGHT_VERSION_CONFLICT/,/ZION_INSIGHT_CONFLICTING_REPLAY/,/ZION_INSIGHT_INCOMPLETE_FAMILY/,/ZION_INSIGHT_FAMILY_WINNER_MISMATCH/,/ZION_INSIGHT_UNPROVEN_NEGATIVE/,/v_lifecycle := v_old.head->'lifecycle'/,/v_evolution := 'normalized'/,/v_evolution := 'recurring'/,/v_count\+1/,/ZION_INSIGHT_LIFECYCLE_MISMATCH/,/ZION_INSIGHT_SUPPRESSED_LIFECYCLE_TRANSITION/]) assert.match(writer,pattern);
  assert.ok(writer.indexOf("ZION_INSIGHT_LIFECYCLE_MISMATCH")<writer.indexOf("UPDATE public.zion_admin_insight_history_heads"));
});
test("03 service only, same tables and no operational effects",()=>{
  assert.match(writer,/SECURITY DEFINER\s+SET search_path = ''/);
  assert.match(writer,/auth\.role\(\) IS DISTINCT FROM 'service_role'/);
  assert.match(sql,/REVOKE ALL ON FUNCTION[^;]+FROM PUBLIC, anon, authenticated, service_role;/);
  assert.match(sql,/GRANT EXECUTE ON FUNCTION[^;]+TO service_role;/);
  assert.deepEqual([...writer.matchAll(/INSERT INTO public\.(\w+)/g)].map(m=>m[1]),["zion_admin_insight_history_heads","zion_admin_insight_history_events"]);
  assert.deepEqual([...writer.matchAll(/UPDATE public\.(\w+)/g)].map(m=>m[1]),["zion_admin_insight_history_heads"]);
  assert.doesNotMatch(sql,/cron\.schedule|net\.http|pg_notify|CREATE TRIGGER/i);
  console.log("LIMITATION|STATIC_SQL_ONLY_RUNTIME_REQUIRED");
});
