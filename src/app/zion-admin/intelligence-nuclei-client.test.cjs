"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),ts=require("typescript");
const prior=require.extensions[".ts"];
let c,calendar;
try{
 require.extensions[".ts"]=(m,f)=>{const r=ts.transpileModule(fs.readFileSync(f,"utf8"),{fileName:f,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});assert.equal((r.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);m._compile(r.outputText,f);};
 c=require("./intelligence-nuclei-client.ts");calendar=require("../../lib/zion-admin-comparison-engine.ts");
}finally{if(prior)require.extensions[".ts"]=prior;else delete require.extensions[".ts"];}
const a="00000000-0000-4000-8000-000000000001",b="00000000-0000-4000-8000-000000000002",now=new Date("2026-12-03T17:00:00Z"),scope={kind:"global"},store={kind:"store",storeId:a},period={preset:"last_30_days"};
const q=(s=scope,p=period)=>c.makeNucleusRequest(s,p,now),signal=()=>new AbortController().signal;
const featureIds=["crm","follow_up","quotes","contracts","documents","catalog","sales_ai","assistant_ai","agenda","whatsapp","commercial_finance"];
const tabs=["product-usage","ai-performance","conversation-quality","commercial-performance","security","continuous-improvement","whatsapp-meta"];
function fixture(tab,req=q(),ids=req.scope.kind==="store"?[a]:[a,b],excluded=[]){
 const eligible=ids.length,selected=eligible+excluded.length,rows=()=>ids.map(storeId=>({storeId}));
 const common={ok:true,schemaVersion:1,nucleusId:tab.replaceAll("-","_"),scope:req.scope,asOf:now.toISOString(),period:req.period.preset==="all_time"&&!eligible?null:calendar.resolveComparisonPeriod(req.period,now,req.period.preset==="all_time"?"2026-01-01":undefined)};
 const pop={selectedStoreCount:selected,eligibleStoreCount:eligible,observedPopulation:eligible,excludedFutureStoreIds:excluded,outsideObservationStores:0};
 const analysis={canonicalMetrics:{},canonicalSourceLimitations:{},sourcePolicy:{},global:{},perStore:rows()};
 const current={currentObservedAt:now.toISOString(),currentObservedPopulation:eligible};
 if(tab==="product-usage")return {...common,...pop,coveragePolicy:"RECORDED_OPERATIONAL_EVIDENCE_ONLY",features:featureIds.map(featureId=>({featureId,stores:rows()})),documentProduction:{evidenceKind:"pdf_production_only",provesDocumentsInterfaceUsage:false,signals:[]}};
 if(tab==="ai-performance")return {...common,...pop,...analysis};
 if(tab==="conversation-quality")return {...common,...pop,...analysis,...current};
 if(tab==="commercial-performance")return {...common,...pop,...analysis,...current,deferredMetrics:[]};
 if(tab==="security")return {...common,...pop,...analysis,...current,globalOnlyAudit:null,organizationMemberships:{},deferredMetrics:[]};
 if(tab==="continuous-improvement")return {...common,...pop,...analysis,...current,globalOnlyDiagnostics:null,capturePipeline:null,deferredMetrics:[]};
 return {...common,timezone:"America/Sao_Paulo",currentObservedAt:now.toISOString(),population:{selectedStores:selected,eligibleStores:eligible,observedHistoricalStores:eligible,observedRecoveryStores:eligible,excludedFutureStoreIds:excluded},global:{},perStore:rows(),globalOnlyWebhooks:null,currentStoreBreadth:{},canonicalMetrics:{},canonicalSourceLimitations:{},comparisonMetricIds:[],comparisonSourceLimitations:{},deferredMetrics:[],policy:{}};
}
// Synthetic envelopes deliberately do not certify nested analytical projections.
for(const tab of tabs)test(`${tab}: global and individual envelope and exact read-only POST`,async()=>{
 assert.equal(c.isNucleusTab(tab),true);
 for(const req of [q(),q(store)]){
  const raw=fixture(tab,req);let calls=0;
  const actual=await c.fetchNucleus(tab,req,signal(),async(url,init)=>{calls++;assert.equal(url,"/api/zion-admin/intelligence/"+tab);assert.equal(init.method,"POST");assert.equal(init.credentials,"same-origin");assert.equal(init.cache,"no-store");assert.equal(init.redirect,"error");assert.deepEqual(JSON.parse(init.body),req);assert.deepEqual(Object.keys(JSON.parse(init.body)).sort(),["period","scope"]);return Response.json(raw);});
  assert.equal(calls,1);assert.equal(actual.tab,tab);assert.deepEqual(actual.scope,req.scope);assert.equal(actual.eligibleStoreCount,req.scope.kind==="store"?1:2);assert.equal(Object.isFrozen(actual),true);
 }
});
test("allowlist excludes overview, insights, refresh and prototype names",async()=>{for(const bad of ["overview","insights","refresh","__proto__","constructor","../refresh"]){assert.equal(c.isNucleusTab(bad),false);await assert.rejects(c.fetchNucleus(bad,q(),signal(),()=>assert.fail("transport")));}});
test("canonical 15 presets, future dates and extra fields",()=>{assert.equal(calendar.COMPARISON_PRESETS.length,15);for(const preset of calendar.COMPARISON_PRESETS){const p=preset==="custom"?{preset,startDate:"2026-11-01",endDate:"2026-11-02"}:{preset};assert.deepEqual(q(scope,p).period,p);}for(const p of [{preset:"custom",startDate:"2026-12-04",endDate:"2026-12-05"},{preset:"custom",startDate:"2026-11-05",endDate:"2026-11-01"},{preset:"today",asOf:now.toISOString()}])assert.throws(()=>q(scope,p));assert.throws(()=>q({kind:"global",storeId:a}));});
test("all-time empty, bounded and excluded store populations",()=>{for(const tab of tabs){const req=q(store,{preset:"all_time"});const empty=fixture(tab,req,[],[a]);assert.equal(c.validateNucleusEnvelope(tab,req,empty).period,null);assert.equal(c.validateNucleusEnvelope(tab,req,fixture(tab,req)).eligibleStoreCount,1);assert.throws(()=>c.validateNucleusEnvelope(tab,req,{...empty,period:fixture(tab,req).period}));}});
test("scope, version, wrong nucleus, extra field, stale period denied",()=>{for(const tab of tabs){const req=q(),raw=fixture(tab,req);for(const bad of [{...raw,scope:store},{...raw,schemaVersion:2},{...raw,nucleusId:"other"},{...raw,secret:"x"},{...raw,period:{...raw.period,days:1}}])assert.throws(()=>c.validateNucleusEnvelope(tab,req,bad));}});
test("individual rows cannot contain another store even with correct outer scope",()=>{for(const tab of tabs){const req=q(store);assert.throws(()=>c.validateNucleusEnvelope(tab,req,fixture(tab,req,[b])));}});
test("duplicate or excluded rows and inconsistent populations rejected",()=>{for(const tab of tabs){assert.throws(()=>c.validateNucleusEnvelope(tab,q(),fixture(tab,q(),[a,a])));assert.throws(()=>c.validateNucleusEnvelope(tab,q(),fixture(tab,q(),[a],[a])));const raw=fixture(tab);if(tab==="whatsapp-meta")raw.population.observedRecoveryStores=3;else raw.observedPopulation=3;assert.throws(()=>c.validateNucleusEnvelope(tab,q(),raw));}});
test("feature store sets, feature inventory and PDF evidence boundary enforced",()=>{let r=fixture("product-usage");r.features[0].stores[0].storeId="00000000-0000-4000-8000-000000000003";assert.throws(()=>c.validateNucleusEnvelope("product-usage",q(),r));r=fixture("product-usage");r.features[0].featureId=r.features[1].featureId;assert.throws(()=>c.validateNucleusEnvelope("product-usage",q(),r));r=fixture("product-usage");r.documentProduction.provesDocumentsInterfaceUsage=true;assert.throws(()=>c.validateNucleusEnvelope("product-usage",q(),r));});
test("wrong WhatsApp timezone and malformed observation clock denied",()=>{const r=fixture("whatsapp-meta");assert.throws(()=>c.validateNucleusEnvelope("whatsapp-meta",q(),{...r,timezone:"UTC"}));assert.throws(()=>c.validateNucleusEnvelope("whatsapp-meta",q(),{...r,currentObservedAt:null}));});
test("HTTP denial, unavailable, malformed JSON and network failure never retry",async()=>{for(const mock of [()=>Response.json({}, {status:403}),()=>Response.json({}, {status:503}),()=>new Response("invalid"),()=>{throw Error("network");}]){let calls=0;await assert.rejects(c.fetchNucleus("security",q(),signal(),async()=>{calls++;return mock();}));assert.equal(calls,1);}});
test("cancellation before request and late response do not leak stale result",async()=>{let controller=new AbortController();controller.abort();await assert.rejects(c.fetchNucleus("security",q(),controller.signal,()=>assert.fail("transport")));controller=new AbortController();await assert.rejects(c.fetchNucleus("security",q(),controller.signal,async()=>{controller.abort();return Response.json(fixture("security"));}));});
