"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const read = name => fs.readFileSync(path.join(__dirname, name), "utf8");
const compiled = ts.transpileModule(read("intelligence-ui-state.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true });
assert.equal(compiled.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
const m = { exports: {} }; new Function("module", "exports", compiled.outputText)(m, m.exports);
const { INTELLIGENCE_TABS, manualBlockReason, nextLocalCooldown, manualMessage, lastSuccessLabel } = m.exports;
const now = Date.parse("2026-12-03T12:00:00Z");
const status = (state = "ready", lastAttemptAt = null) => ({ status: "available", value: { state, lastAttemptAt, manualEnabled:true } });
test("nine unique tabs: overview, seven nuclei, history", () => {
  assert.deepEqual(INTELLIGENCE_TABS.map(x => x[0]), ["overview", "product-usage", "ai-performance", "conversation-quality", "commercial-performance", "security", "continuous-improvement", "whatsapp-meta", "insights"]);
});
test("manual controls fail closed without available status", () => {
  for (const s of [null, { status: "disabled" }, { status: "denied" }, { status: "unavailable" }]) assert.ok(manualBlockReason(s, false, 0, now));
  assert.ok(manualBlockReason(status(), true, 0, now));
  assert.ok(manualBlockReason(status("running"), false, 0, now));
  assert.equal(manualBlockReason(status("never_run"), false, 0, now), null);
});
test("manual cooldown includes unsuccessful or daily attempts and exact boundary", () => {
  for (const state of ["ready", "failed", "expired"]) {
    const s = status(state, new Date(now - 899999).toISOString());
    assert.ok(manualBlockReason(s, false, 0, now));
    assert.equal(manualBlockReason(s, false, 0, now + 1), null);
  }
});
test("HTTP cooldown is local bounded display, not automatic retry", () => {
  const until = nextLocalCooldown(0, { status: "cooldown", retryAfterSeconds: 40 }, now);
  assert.equal(until, now + 40000);
  assert.ok(manualBlockReason(status(), false, until, until - 1));
  assert.equal(manualBlockReason(status(), false, until, until), null);
  assert.equal(nextLocalCooldown(until, { status: "unconfirmed" }, now), until);
  assert.match(manualMessage({ status: "unconfirmed" }), /pode ter ocorrido/);
});
test("dashboard preserves intelligence and real store search, pagination and drawer", () => {
  const s = read("ZionAdminDashboardClient.tsx");
  assert.match(s, /\["intelligence", "Inteligência", "brain"\]/);
  assert.doesNotMatch(s, /\["stores", "Lojas", "stores"\]/);
  // The founder removed the duplicate header search; overview is now the entry point.
  assert.doesNotMatch(s, /placeholder="Buscar loja por nome ou organização\.\.\."/);
  const overviewStart = s.indexOf('!selectedStore && activeGlobalSection === "overview"');
  const overviewEnd = s.indexOf('!selectedStore && activeGlobalSection === "costs"', overviewStart);
  assert.ok(overviewStart >= 0 && overviewEnd > overviewStart);
  const overview = s.slice(overviewStart, overviewEnd);
  assert.match(overview, /<StoreListSection\s+title="Lojas"\s+stores=\{stores\}\s+search=\{activeSearch\}\s+onSearch=\{setActiveSearch\}\s+onSelectStore=\{setSelectedStore\}/);
  const listStart = s.indexOf('function StoreListSection(');
  const listEnd = s.indexOf('const WHATSAPP_PIN_RECOVERY_TARGET', listStart);
  assert.ok(listStart >= 0 && listEnd > listStart);
  const list = s.slice(listStart, listEnd);
  assert.match(list, /aria-label="Buscar lojas" value=\{search\} onChange=\{\(event\) => \{ setPage\(0\); onSearch\(event.target.value\); \}\}/);
  assert.match(list, /matchesSearch\(store, search\)/);
  assert.match(list, /getAdminStorePage\(filteredStores, page, pageSize\)/);
  assert.match(list, /visibleStores\.map\(/);
  assert.match(list, /onSelectStore\(store\)/);
  assert.match(list, /aria-label="Paginação das lojas"/);
  assert.doesNotMatch(list, /filteredStores\.slice\(0, 6\)/);
  assert.match(s, /activeGlobalSection === "stores"/);
  assert.match(s, /<StoreDetailsDrawer/);
  assert.match(s, /<ZionAdminComparisonsSection/);
  assert.match(s, /canManageAccounts && activeGlobalSection === "intelligence"/);
  assert.match(s, /section !== "intelligence" \|\| canManageAccounts/);
});
test("component binds real client, explicit write and cancels obsolete reads", () => {
  const s = read("ZionAdminIntelligenceSection.tsx");
  assert.match(s, /await fetchOverview\(request,/);
  assert.match(s, /await fetchRefreshStatus\(/);
  assert.equal((s.match(/await requestManualRefresh\(/g) || []).length, 1);
  assert.match(s, /onClick=\{\(\) => void updateInsights\(\)\}/);
  assert.match(s, /if \(manualInFlight \|\| manualBlockReason/);
  assert.match(s, /queryRef\.current\?\.abort\(\)/);
  assert.match(s, /if \(queryRef\.current === c\) setSnapshot\(result\)/);
  assert.match(s, /COMPARISON_PRESETS\.map/);
  assert.match(s, /result\.status !== "unconfirmed"/);
  assert.doesNotMatch(s, /supabase|service_role|setInterval\([^\n]*fetch/);
  const r = ts.transpileModule(s, { fileName: "ZionAdminIntelligenceSection.tsx", compilerOptions: { jsx: ts.JsxEmit.ReactJSX }, reportDiagnostics: true });
  assert.equal(r.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
});

test("manual capability false or missing is fail closed",()=>{for(const v of [false,undefined,"true"])assert.ok(manualBlockReason({status:"available",value:{...status().value,manualEnabled:v}},false,0,now));});
test("last success distinguishes unknown, never run, failure and preserved success",()=>{assert.match(lastSuccessLabel(null,null,true),/Consultando/);assert.match(lastSuccessLabel(null,null,false),/não confirmada/);assert.match(lastSuccessLabel(null,{status:"unavailable"},false),/não confirmada/);const never={state:"never_run",lastSuccessAsOf:null};assert.match(lastSuccessLabel(never,{status:"available",value:never},false),/não executado/);const failed={...never,state:"failed"};assert.match(lastSuccessLabel(failed,{status:"available",value:failed},false),/Nenhum sucesso/);const success={state:"ready",lastSuccessAsOf:"2026-12-03T12:00:00Z",lastSuccessOrigin:"manual"};assert.match(lastSuccessLabel(success,{status:"unavailable"},false),/manual.*status atual não confirmado/);assert.doesNotMatch(lastSuccessLabel(success,{status:"available",value:success},false),/não confirmado/);});
