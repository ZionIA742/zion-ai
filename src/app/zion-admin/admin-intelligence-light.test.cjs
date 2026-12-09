"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),ts=require("typescript");
const read=n=>fs.readFileSync(path.join(__dirname,n),"utf8");
const section=read("ZionAdminIntelligenceSection.tsx"),history=read("ZionAdminInsightHistory.tsx"),visual=read("ZionAdminIntelligenceVisual.tsx"),dashboard=read("ZionAdminDashboardClient.tsx"),css=read("admin-intelligence-light.css");
const emitted=ts.transpileModule(visual,{fileName:"ZionAdminIntelligenceVisual.tsx",compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
const m={exports:{}};new Function("require","module","exports",emitted.outputText)(id=>({}),m,m.exports);
test("all page sizes and positions are preserved, including empty lists",()=>{for(const n of [0,1,4,5,6,20,21,65,135,167,174,776]){const items=Array.from({length:n},(_,i)=>i);let seen=[];const pages=m.exports.pageItems(items,0).pages;for(let i=0;i<pages;i++){const p=m.exports.pageItems(items,i);assert.ok(p.items.length<=5);seen.push(...p.items);}assert.deepEqual(seen,items);assert.equal(m.exports.pageItems(items,9999).current,pages-1);assert.equal(m.exports.pageItems(items,-1).current,0);}});
test("all canonical overview metrics assigned exactly once",()=>{const source=read("../../lib/zion-admin-intelligence-aggregation.ts");const ids=[...source.match(/INTELLIGENCE_ADDITIVE_METRIC_IDS = Object.freeze\(\[([\s\S]*?)\] as const/)[1].matchAll(/"([a-z_]+)"/g)].map(m=>m[1]);const rows=[...section.matchAll(/groupBy\("[^"]+",\[([^\]]+)\]/g)].flatMap(m=>[...m[1].matchAll(/"([a-z_]+)"/g)].map(x=>x[1]));assert.equal(ids.length,20);assert.deepEqual(rows.sort(),ids.sort());assert.match(section,/remainingCards=overviewCards.filter/);assert.match(section,/Object.entries\(snapshot.metrics\)/);});
test("all nucleus groups and details remain accessible; no synthetic metrics",()=>{assert.match(section,/nucleus\?\.presentation.groups/);assert.match(section,/<Groups groups=\{nucleusGroups\}/);assert.match(visual,/groups.slice\(0,4\)/);assert.match(visual,/groups.slice\(4\)/);assert.match(visual,/pageItems\(group.cards,page\)/);assert.match(visual,/items.map\(item=>/);assert.match(visual,/item.reason/);assert.match(visual,/item.detail/);assert.match(visual,/item.status/);assert.doesNotMatch(visual,/fetch\(|requestManualRefresh\(/);});
test("real insight history keeps heads events cancellation evidence and explicit reads",()=>{for(const needle of ["fetchHistoryHeads(","fetchHistoryEvents(","filterHistoryEvents(","readHeads(false)","readHeads(true)","readEvents(h,false)","readEvents(selected,true)","onClick={cancel}","lastNormalizedAt","lastRecurredAt","recurrenceCount","previousTriggeredSeverity","p.limitations.map","p.evidence.map","p.recommendation","p.temporalLabel","p.explanation","visibleHeads.items.map"])assert.ok(history.includes(needle),needle);assert.doesNotMatch(history,/requestManualRefresh|setInterval|supabase/);});
test("scoped light UI and refresh controls",()=>{assert.match(dashboard,/activeGlobalSection === "intelligence" \? "Central de inteligência"/);assert.match(dashboard,/activeGlobalSection === "alerts" \|\| activeGlobalSection === "intelligence" \?/);assert.match(section,/aria-label="Consultar status"/);assert.match(section,/spinning=\{statusBusy\}/);assert.match(section,/manualBusy&&<IntelIcon kind="refresh" spinning/);assert.match(css,/container-type:inline-size/);assert.match(css,/prefers-reduced-motion/);assert.match(visual,/viewBox="0 0 24 24"/);});
test("all changed TSX files transpile",()=>{for(const n of ["ZionAdminIntelligenceSection.tsx","ZionAdminInsightHistory.tsx","ZionAdminIntelligenceVisual.tsx","ZionAdminDashboardClient.tsx"]){const r=ts.transpileModule(read(n),{fileName:n,compilerOptions:{jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});assert.deepEqual(r.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[],n);}});
test("R2 modules open native modal; accordion remains a separate interaction",()=>{assert.match(visual,/dialog\.showModal\(\)/);assert.match(visual,/aria-haspopup="dialog"/);assert.match(visual,/onCancel=/);assert.match(visual,/prior\?\.isConnected\)prior\.focus\(\)/);assert.match(visual,/<details[^>]+className="zi-more">/);assert.match(visual,/aria-pressed=\{detailTab===/);assert.match(css,/\.zi-dialog::backdrop/);});
test("R2 overview and AI priority groups preserve the remaining canonical cards",()=>{assert.match(section,/allOverviewGroups=\[\.\.\.overviewGroups,coverageGroup/);assert.match(section,/<Groups groups=\{allOverviewGroups\}/);assert.match(section,/allNucleusCards\.filter\(c=>prefixes\.some/);assert.match(section,/aiRemaining=originalNucleusGroups\.map/);assert.match(section,/\[\.\.\.aiModules,\.\.\.aiRemaining\]:originalNucleusGroups/);assert.match(section,/all\.executions\.successRatePercent/);});
test("R2 history separates detail dialog from explicit evolution read",()=>{assert.match(history,/onClick=\{\(\)=>setDetailIdentity\(h\.identity\)\}/);assert.match(history,/detailHead&&<DetailDialog/);assert.match(history,/readEvents\(h,false\)/);assert.match(history,/readEvents\(selected,true\)/);assert.match(history,/selected\.presentation\.temporalLabel/);assert.match(history,/Registros carregados/);});
test("R2.2 named states use full cards without synthetic values",()=>{assert.doesNotMatch(section,/PendingLayout/);assert.doesNotMatch(visual,/function PendingLayout/);assert.match(section,/describePendingNucleus\(tab,!storeId,pendingStatus\)/);assert.match(section,/OVERVIEW_METRIC_IDS.map\(id=>pendingCard/);assert.match(section,/pendingStatus=busy/);assert.match(css,/\.zi-kpis-5\{grid-template-columns:repeat\(5/);assert.doesNotMatch(section,/9,2\/10|97,91%|Prévia offline/);});

test("R2.1 mounts the exact scoped CSS in the intelligence React tree, with no separate stylesheet dependency",()=>{const runtime=read("admin-intelligence-light-runtime.ts");const match=runtime.match(/export const INTELLIGENCE_SCOPED_CSS = (.*);\s*$/);assert.ok(match);assert.equal(JSON.parse(match[1]),css);assert.match(section,/import \{ INTELLIGENCE_SCOPED_CSS \} from "\.\/admin-intelligence-light-runtime"/);assert.match(section,/<section ref=\{styleRoot\} aria-label="Inteligência" className="zion-intelligence">\s*<style data-zion-intelligence-css="r2\.1">\{INTELLIGENCE_SCOPED_CSS\}<\/style>/);assert.doesNotMatch(section,/import "\.\/admin-intelligence-light\.css"/);assert.doesNotMatch(section,/className="zi-button zi-back"|className="zi-history-back"/);assert.doesNotMatch(css,/<\/style/i);});
test("R2.1 observes the actual computed root, tabs and refresh panel styles without additional reads",()=>{assert.match(section,/getComputedStyle\(root\)\.display === "grid"/);assert.match(section,/getComputedStyle\(tabs\)\.display === "grid"/);assert.match(section,/getComputedStyle\(update\)\.display === "flex"/);assert.match(section,/root\.dataset\.zionIntelligenceStyle = applied \? "pass" : "fail"/);assert.match(section,/styleFailed && <p role="alert"/);assert.match(section,/window\.cancelAnimationFrame\(frame\)/);});

// R2.3: original A1 projection remains byte-for-byte intact; the R2.2 extension is display metadata.
test("R2.3 A1 original projection and 21-rule catalog fingerprints are preserved",()=>{
 const crypto=require("node:crypto"); const hash=b=>crypto.createHash("sha256").update(b).digest("hex").toUpperCase();
 const projected=fs.readFileSync(path.join(__dirname,"intelligence-nuclei-presentation.ts"));
 assert.equal(hash(projected.subarray(0,44945)),"C5D030DA108AA7B3F9E28985CC1CC8FD67F763F26B2F9CB5978C6BA5E7860A71");
 const rules=fs.readFileSync(path.join(__dirname,"../../lib/zion-admin-intelligence-insight-rules.ts"));
 assert.equal(hash(rules),"22B58B2D885A0FB9552139858FC2C7D1CD96546C496432BFEFBCF77857B144F0");
 assert.deepEqual([...rules.toString("utf8").matchAll(/^\s+id: "([A-Z]+\d+)"/gm)].map(x=>x[1]),["U01", "U02", "U03", "IA01", "IA02", "IA03", "Q01", "Q02", "Q03", "C01", "C02", "C03", "S01", "S02", "S03", "M01", "M02", "M03", "W01", "W02", "W03"]);
 console.log("PARITY|A1_PROJECTION_EXACT|RULES=21|PASS");
});
test("R2.3 compact idle status only; all other states and reasons stay visible",()=>{
 const card={id:"all.tokens.total",label:"Total",value:"—",status:"Aguardando consulta",reason:null};
 assert.equal(m.exports.metricLabel(card),"Total de tokens registrados");assert.equal(m.exports.showMetricStatus(card),false);
 assert.equal(m.exports.metricLabel({...card,id:"other.total"}),"Total");
 for(const status of ["Consultando...","Consulta não confirmada","Parcial","Indisponível","Disponível","Registro disponível"])assert.equal(m.exports.showMetricStatus({...card,status}),true,status);
 assert.equal(m.exports.showMetricStatus({...card,reason:"R"}),true);assert.equal(m.exports.showMetricStatus({...card,detail:"D"}),true);
 assert.match(section,/Aguardando consulta\. Escolha os filtros e consulte os indicadores/);
 assert.match(visual,/footerExtra=\{pages>1/);assert.match(visual,/icon=\{group.icon\}/);assert.match(history,/icon=\{detailHead.lastTriggeredSeverity/);
 assert.match(css,/\.zi-dialog-body\{flex:1 1 auto;min-height:0;overflow:auto/);assert.match(css,/\.zi-dialog-footer>\.zi-pages\{margin:0/);
});

// R2.4: literal internal identifiers, deferred metrics and feature signals must have explicit names.
test("R2.4 exhaustive known label vocabulary and neutral unknown fallback",()=>{
 const projection=read("intelligence-nuclei-presentation.ts");
 const label=(key,text=key)=>m.exports.metricLabel({id:"audit."+key,label:text,value:"—",status:"Aguardando consulta",reason:null});
 const keys=new Set([...projection.matchAll(/"(\w+)": "\1"/g)].map(x=>x[1]));
 const deferred=JSON.parse(projection.match(/const pendingDeferredIds:[^=]+= (\{[^;]+\});/)[1]);
 const signals=JSON.parse(projection.match(/const pendingFeatureSignals:[^=]+= (\{[^;]+\});/)[1]);
 for(const k of Object.values(deferred).flat())keys.add(k);
 for(const k of Object.values(signals).flat())keys.add(k);
 for(const k of keys){const translated=label(k);assert.notEqual(translated,k,k);assert.doesNotMatch(translated,/sem título cadastrado/,k);}
 assert.equal(label("stores"),"Total de lojas");assert.equal(label("stores","Lojas com erros terminais registrados"),"Lojas com erros terminais registrados");
 assert.equal(label("activeStatusDisabledIntegrations"),"Integrações com status ativo, mas desabilitadas");
 assert.equal(label("inboxCanonicalReceivedRecords"),"Registros canônicos recebidos na fila de entrada");
 assert.equal(label("unknownMetricKey"),"Indicador sem título cadastrado");
 assert.equal(label("quotes_created","quotes_created — eventos registrados"),"Orçamentos criados — eventos registrados");
 assert.equal(label("new_signal","new_signal — dias-loja registrados"),"Sinal sem título cadastrado — dias-loja registrados");
 console.log("LABEL_AUDIT|KNOWN_KEYS="+keys.size+"|PASS");
});
