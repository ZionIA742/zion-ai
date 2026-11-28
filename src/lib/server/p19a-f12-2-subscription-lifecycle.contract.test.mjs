import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const migration = readFileSync("supabase/migrations/20261128220000_p19a_f12_2_subscription_integration_lifecycle_repair.sql", "utf8");
const route = readFileSync("src/app/api/zion-admin/stores/subscription-state/route-handler.ts", "utf8");
const repair = readFileSync("supabase/homologation/20261128230000_p19a_f12_2_passinhos_leve_repair.sql", "utf8");
const runner = readFileSync("supabase/homologation/20261128230001_p19a_f12_3_lifecycle_cycle_rollback.sql", "utf8");
const lifecycle = migration.slice(migration.indexOf("create or replace function public.zion_admin_transition_store_subscription_state_by_system"), migration.indexOf("create or replace function public.get_active_whatsapp_integration_for_external_send_by_system"));

test("F.12.3 canonical service role and atomic RPC", () => {
  assert.match(lifecycle, /auth\.role\(\) is distinct from 'service_role'/);
  assert.doesNotMatch(lifecycle, /request\.jwt\.claim\.role|session_user/);
  assert.match(lifecycle, /for update/);
  assert.match(lifecycle, /update public\.subscriptions/);
  assert.match(lifecycle, /update public\.external_integrations/);
  assert.match(migration, /commit;\s*$/i);
  assert.match(route, /zion_admin_transition_store_subscription_state_by_system/);
  assert.doesNotMatch(route, /\.from\("(?:external_integrations|subscriptions)"\)\s*\.update/);
});
test("F.12.3 private snapshot, mutation invalidation and eligibility", () => {
  assert.match(migration, /enable row level security/);
  assert.match(migration, /revoke all on public\.p19a_f12_2_integration_restore_snapshot from public, anon, authenticated, service_role/);
  assert.match(migration, /delete from public\.p19a_f12_2_integration_restore_snapshot where integration_id=old\.id/);
  assert.match(lifecycle, /i\.is_active is true and i\.status='active'/);
  assert.match(lifecycle, /i\.is_active is false and i\.status='active'/);
  assert.match(lifecycle, /snap\.subscription_id=v_subscription\.id/);
  assert.match(lifecycle, /pin_activation_pending/);
  assert.match(lifecycle, /pin\.status='pending'/);
  assert.match(lifecycle, /nullif\(btrim\(i\.access_token\),''\) is not null/);
  assert.doesNotMatch(lifecycle, /set\s+access_token\s*=/i);
});
test("F.12.3 tenant locks and fail-closed subscription scope", () => {
  assert.match(migration, /pg_try_advisory_xact_lock/);
  assert.match(lifecycle, /P19A_F12_2_STORE_SCOPE_INVALID/);
  assert.match(lifecycle, /P19A_F12_2_MULTISTORE_SCOPE_REQUIRES_POLICY/);
  assert.match(lifecycle, /count\(\*\) from public\.subscriptions s where s\.organization_id=p_organization_id\) <> 1/);
  assert.match(migration, /having count\(\*\) = 1\s+and count\(\*\) filter \(where subscription_row\.status::text = 'active'\) = 1/);
  assert.match(migration, /INTEGRATION_ACTIVATION_REQUIRES_ACTIVE_SUBSCRIPTION/);
});
test("F.12.3 exact pilot repair and rollback only", () => {
  for (const id of ["8d7eebab-13e8-4503-a2fc-a4f049b5b9f5", "cfa26c3a-4344-4a84-bbed-2c9f1442620e", "f0d4bd68-d9bb-49fb-a12d-3054cf548651", "16522d09-34f1-4607-8d81-d15ff3a3282d"]) assert.ok(repair.includes(id));
  for (const sql of [repair, runner]) {
    assert.match(sql, /rollback;\s*$/i);
    assert.doesNotMatch(sql, /^\s*commit\s*;/im);
  }
  assert.equal(runner.slice(0,runner.indexOf("do $repair$")).trim(), migration.replace(/commit;\s*$/i, "").trim());
});

// Execute the actual two enumerators in isolation, with a fake database.
for (const path of ["src/app/api/cron/whatsapp-process-all/route.ts", "src/app/api/cron/assistant-panel-whatsapp-sync/route.ts"]) {
  const source = readFileSync(path, "utf8");
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const fn = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === "listActiveWhatsappStores");
  assert.ok(fn, path);
  const js = ts.transpileModule(fn.getText(ast), {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText;
  const rows = ["active", "mixed", "duplicate", "suspended", "missing"].map(organization_id => ({organization_id, store_id: organization_id + "-store"}));
  const subscriptions = {active:["active"], mixed:["active","suspended"], duplicate:["active","active"], suspended:["suspended"], missing:[]};
  function mock(fail = false) {
    return {from(table) {
      let org, limit;
      const query = {
        select() { return query; }, not() { return query; },
        eq(key, value) { if (table === "subscriptions") { assert.equal(key,"organization_id"); org=value; } return query; },
        limit(value) { limit=value; return query; },
        then(resolve,reject) {
          return Promise.resolve().then(() => {
            if (table === "external_integrations") return {data:rows,error:null};
            assert.equal(table,"subscriptions"); assert.equal(limit,2);
            return fail ? {data:null,error:{message:"test failure"}} : {data:subscriptions[org].slice(0,limit).map(status=>({organization_id:org,status})),error:null};
          }).then(resolve,reject);
        }
      }; return query;
    }};
  }
  for (const fail of [false,true]) test(`${path}: ${fail ? "query failure closes gate" : "only unique active subscription passes"}`, async () => {
    const db=mock(fail);
    const list=vm.runInNewContext(js+"\nlistActiveWhatsappStores",{getSupabaseAdmin:()=>db});
    if (fail) await assert.rejects(list(db), /test failure/);
    else assert.equal(JSON.stringify(await list(db)),JSON.stringify([{organizationId:"active",storeId:"active-store"}]));
  });
}
