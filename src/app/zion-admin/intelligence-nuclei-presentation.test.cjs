"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),ts=require("typescript");
const prior=require.extensions[".ts"];
let p;
try{
 require.extensions[".ts"]=(m,f)=>{const r=ts.transpileModule(fs.readFileSync(f,"utf8"),{fileName:f,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});assert.equal((r.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);m._compile(r.outputText,f);};
 p=require("./intelligence-nuclei-presentation.ts");
}finally{if(prior)require.extensions[".ts"]=prior;else delete require.extensions[".ts"];}
const val=(value=1)=>({value,availability:"available",reason:null}),missing=()=>({value:null,availability:"unavailable",reason:"NO_EVIDENCE"});
const features=["crm","follow_up","quotes","contracts","documents","catalog","sales_ai","assistant_ai","agenda","whatsapp","commercial_finance"];
const classes=["all","sales_explicit_type","assistant_explicit","sales_other_marker","sales_capture_only","assistant_capture_only","conflicting_markers","unclassified"];
function assign(o,path,fields){let r=o;for(const k of path.split("."))r=r[k]??=( {} );for(const k of Object.keys(fields))r[k]=k==="recordedUsd"?{value:"0.000000123456",currency:"USD",availability:"partial",reason:"RECORDED_COST_ONLY"}:val();}
function fixture(tab,individual=false){const r={};const e={tab,scope:individual?{kind:"store",storeId:"00000000-0000-4000-8000-000000000001"}:{kind:"global"},eligibleStoreCount:1,projection:r};
 if(tab==="product-usage"){
  r.features=features.map(featureId=>({featureId,observedPopulation:1,observedStores:0,noRecordedActivityStores:0,insufficientEvidenceStores:1,outsideObservationStores:0,recurringStoresObserved:0,humanActivityObservedStores:0,aiActivityObservedStores:0,unspecifiedActivityObservedStores:0,observedStoreRate:missing(),adoptionLowerBound:missing(),signalSummaries:[{signalId:"test_signal",recordedEvents:val(0),recordedStoreDays:missing()}]}));r.documentProduction={evidenceKind:"pdf_production_only",provesDocumentsInterfaceUsage:false,signals:[]};
 }else{
  for(const [,path,fields] of p.NUCLEUS_PRESENTATION_DESCRIPTORS[tab])assign(r,path,fields);
  if(tab==="ai-performance"){r.global={groups:classes.map(evidenceClass=>{const g={evidenceClass};for(const [,path,fields] of p.AI_PRESENTATION_DESCRIPTORS)assign(g,path,fields);return g;}),identification:Object.fromEntries(["explicitRecorded","candidateRecorded","conflictingRecorded","unclassifiedRecorded","explicitRecordedCoveragePercent","explicitCompletedCoveragePercent","unresolvedRecorded","unclassifiedCompletedFailures","unresolvedCompletedFailures"].map(k=>[k,val()]))};}
  if(tab==="security"){r.globalOnlyAudit=individual?null:{attributionDistributionPercent:{storeAttributed:val(),organizationOnly:val(),unattributed:val(),invalidScope:val()}};}
  if(tab==="continuous-improvement"){r.globalOnlyDiagnostics=individual?null:{occurrenceAttributionPercent:{storeAttributed:val(),organizationOnly:val(),systemOnly:val()}};r.capturePipeline=individual?null:{};}
  if(tab==="whatsapp-meta"){r.globalOnlyWebhooks=individual?null:{counts:{unattributedWebhookRecords:val(),organizationOnlyWebhookRecords:val(),invalidStoreScopeWebhookRecords:val()}};}
  if(["commercial-performance","security","continuous-improvement","whatsapp-meta"].includes(tab))r.deferredMetrics={notEstablished:missing()};
  for(const [,path,fields] of p.COVERAGE_DETAIL_DESCRIPTORS[tab]??[]){if(tab==="ai-performance")assign(r.global.groups.find(g=>g.evidenceClass==="all"),path,fields);else if(!individual)assign(r,path,fields);}
 }return e;}
const cards=e=>p.presentNucleus(e).groups.flatMap(g=>g.cards);
for(const tab of ["product-usage",...Object.keys(p.NUCLEUS_PRESENTATION_DESCRIPTORS)])test(`${tab}: projected groups in both scopes`,()=>{for(const individual of [false,true]){const result=p.presentNucleus(fixture(tab,individual));assert.ok(result.note.length>10);assert.ok(result.groups.length>0);assert.ok(result.groups.every(g=>g.cards.length>0));const ids=result.groups.flatMap(g=>g.cards.map(c=>c.id));assert.equal(ids.length,new Set(ids).size);}});
test("zero distinct from absent and partial",()=>{const e=fixture("product-usage");const c=cards(e);assert.equal(c.find(x=>x.id==="crm.test_signal.recordedEvents").value,"0");assert.equal(c.find(x=>x.id==="crm.test_signal.recordedStoreDays").value,"—");e.projection.features[0].signalSummaries[0].recordedEvents={value:0,availability:"partial",reason:"RECORDED_ONLY"};assert.equal(cards(e).find(x=>x.id==="crm.test_signal.recordedEvents").status,"Parcial");});
test("nested metric malformed, unexpected private field and missing field fail closed",()=>{for(const v of [{value:NaN,availability:"available",reason:null},{value:0,availability:"unavailable",reason:"X"},{...val(),token:"secret"},undefined]){const e=fixture("commercial-performance");e.projection.global.current.counts.opportunityRecords=v;assert.throws(()=>p.presentNucleus(e));}});
test("exact USD decimal preserved without conversion to number",()=>{const e=fixture("ai-performance");assert.equal(cards(e).find(c=>c.id==="all.costs.recordedUsd").value,"US$ 0,000000123456");e.projection.global.groups[0].costs.recordedUsd.currency="BRL";assert.throws(()=>p.presentNucleus(e));});
test("BRL centavos and percent units preserved",()=>{const e=fixture("commercial-performance");e.projection.global.current.counts.goalEnabledValidAmountCents=val(123456);e.projection.global.current.goals.goalEnabledStoreSharePercent=val(25);assert.match(cards(e).find(c=>c.id.endsWith("goalEnabledValidAmountCents")).value,/1\.234,56/);assert.equal(cards(e).find(c=>c.id.endsWith("goalEnabledStoreSharePercent")).value,"25%");});
test("WhatsApp measure retains denominator and validates coherence",()=>{const e=fixture("whatsapp-meta");e.projection.global.historical.messageDeliveryEvidenceSharePercent={metric:val(25),numerator:1,denominator:4,unit:"percent"};const c=cards(e).find(c=>c.id.endsWith("messageDeliveryEvidenceSharePercent"));assert.equal(c.value,"25%");assert.match(c.detail,/4/);e.projection.global.historical.messageDeliveryEvidenceSharePercent.metric=val(75);assert.throws(()=>p.presentNucleus(e));});
test("global-only evidence cannot appear in individual view",()=>{for(const [tab,key] of [["security","globalOnlyAudit"],["continuous-improvement","globalOnlyDiagnostics"],["whatsapp-meta","globalOnlyWebhooks"]]){const e=fixture(tab,true);e.projection[key]={};assert.throws(()=>p.presentNucleus(e));}});
test("feature counts and PDF evidence boundary",()=>{let e=fixture("product-usage");e.projection.features[0].observedStores=1;assert.throws(()=>p.presentNucleus(e));e=fixture("product-usage");e.projection.documentProduction.provesDocumentsInterfaceUsage=true;assert.throws(()=>p.presentNucleus(e));});
test("deferred metrics cannot be fabricated as available",()=>{const e=fixture("commercial-performance");e.projection.deferredMetrics.notEstablished=val(0);assert.throws(()=>p.presentNucleus(e));});
test("UI uses one read on explicit consultation and invalidates stale projection",()=>{const s=fs.readFileSync(path.join(__dirname,"ZionAdminIntelligenceSection.tsx"),"utf8");assert.equal((s.match(/await fetchNucleus\(/g)||[]).length,1);assert.match(s,/if \(isNucleusTab\(tab\)\)/);assert.match(s,/if \(queryRef\.current === c && !c\.signal\.aborted\) setNucleus/);assert.match(s,/setNucleus\(null\)/);assert.match(s,/nucleus\.envelope\.tab === tab/);assert.equal((s.match(/await requestManualRefresh\(/g)||[]).length,1);assert.match(s,/onClick=\{\(\) => void consult\(\)\}/);const r=ts.transpileModule(s,{fileName:"ZionAdminIntelligenceSection.tsx",compilerOptions:{jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});assert.equal((r.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);});
test("canonical distributions render percentages and do not plot missing evidence",()=>{const e=fixture("commercial-performance");e.projection.global.current.stageDistributionPercent.quoteStageRecords=val(25);e.projection.global.current.stageDistributionPercent.newLeadStageRecords=missing();const c=cards(e);const quote=c.find(x=>x.id.endsWith("stageDistributionPercent.quoteStageRecords"));assert.equal(quote.percent,25);assert.equal(quote.value,"25%");assert.equal(c.find(x=>x.id.endsWith("stageDistributionPercent.newLeadStageRecords")).percent,undefined);e.projection.global.current.stageDistributionPercent.quoteStageRecords=val(101);assert.throws(()=>cards(e));});
test("product actors preserve overlapping evidence and reject out of range",()=>{const e=fixture("product-usage");e.projection.features[0].humanActivityObservedStores=1;e.projection.features[0].aiActivityObservedStores=1;assert.equal(cards(e).find(x=>x.id==="crm.humanActivity").value,"1");assert.equal(cards(e).find(x=>x.id==="crm.aiActivity").value,"1");e.projection.features[0].aiActivityObservedStores=2;assert.throws(()=>cards(e));});
test("functional breakdowns retain canonical current and period paths",()=>{for(const [tab,path] of [["conversation-quality","global.current.humanControl"],["conversation-quality","global.current.waiting"],["commercial-performance","global.historical.earlyTransitionDistributionPercent"],["security","global.administrativeAudit.outcomeDistributionPercent"],["continuous-improvement","global.operationalRecovery"],["whatsapp-meta","global.current"]])assert.ok(p.NUCLEUS_PRESENTATION_DESCRIPTORS[tab].some(g=>g[1]===path));});
test("UI percent chart uses validated value and does not consult another route",()=>{const s=fs.readFileSync(path.join(__dirname,"ZionAdminIntelligenceSection.tsx"),"utf8");const visual=fs.readFileSync(path.join(__dirname,"ZionAdminIntelligenceVisual.tsx"),"utf8");assert.match(s,/<Groups groups=\{nucleusGroups\}/);assert.match(visual,/item\.percent !== undefined/);assert.match(visual,/<progress[^>]+max=\{100\}[^>]+value=\{item\.percent\}/);assert.equal((s.match(/await fetchNucleus\(/g)||[]).length,1);});

test("all feature adoption and observed rates use 0–100 percentage units",()=>{const e=fixture("product-usage");for(const f of e.projection.features){for(const key of ["observedStoreRate","adoptionLowerBound"]){for(const n of [0,50,100]){f[key]=val(n);const c=cards(e).find(x=>x.id===f.featureId+"."+key);assert.equal(c.value,n+"%");assert.equal(c.percent,n);}f[key]={value:50,availability:"partial",reason:"RECORDED_ONLY"};assert.equal(cards(e).find(x=>x.id===f.featureId+"."+key).status,"Parcial");for(const n of [-1,101,NaN,Infinity]){f[key]=val(n);assert.throws(()=>cards(e));}f[key]=missing();const c=cards(e).find(x=>x.id===f.featureId+"."+key);assert.equal(c.value,"—");assert.equal(c.percent,undefined);}}});

test("coverage detail preserves administrative scope, selected evidence and strict validation",()=>{for(const tab of ["ai-performance","security","continuous-improvement","whatsapp-meta"]){for(const individual of [false,true]){const e=fixture(tab,individual),c=cards(e),ids=c.map(x=>x.id);for(const [,path,fields] of p.COVERAGE_DETAIL_DESCRIPTORS[tab])for(const key of Object.keys(fields)){const id=(tab==="ai-performance"?"all.":"")+path+"."+key;assert.equal(ids.includes(id),tab==="ai-performance"||!individual);if(ids.includes(id)&&key.endsWith("Percent"))assert.equal(c.find(x=>x.id===id).percent,1);}}}const e=fixture("security");delete e.projection.globalOnlyAudit.invalidScope.counts.deniedRecords;assert.throws(()=>cards(e));});

// Metadata is compared to the real presenter, not rendered as a fake response.
test("R2.2 pending inventory has names, unique IDs and no observations in both scopes",()=>{
 for(const tab of ["product-usage",...Object.keys(p.NUCLEUS_PRESENTATION_DESCRIPTORS)])for(const globalScope of [true,false])for(const status of ["Aguardando consulta","Consultando...","Consulta não confirmada"]){
  const groups=p.describePendingNucleus(tab,globalScope,status),cards=groups.flatMap(g=>g.cards);
  assert.ok(groups.length>=4&&groups.every(g=>g.title&&g.cards.length));assert.equal(cards.length,new Set(cards.map(c=>c.id)).size);
  assert.ok(cards.every(c=>c.label&&c.value==="—"&&c.status===status&&c.reason===null&&c.percent===undefined&&c.detail===undefined));
  const actual=p.presentNucleus(fixture(tab,!globalScope)).groups.flatMap(g=>g.cards);
  const expected=new Map(cards.map(c=>[c.id,c.label]));
  for(const c of actual)if(!c.id.includes("test_signal")&&!c.id.startsWith("deferred."))assert.equal(expected.get(c.id),c.label,c.id);
  if(!globalScope)assert.ok(cards.every(c=>! /^(globalAudit|globalDiagnostics|globalWebhooks|globalOnly|capturePipeline)/.test(c.id)));
 }
});
test("R2.2 AI primary five and feature inventory are available without a read",()=>{
 const ai=p.describePendingNucleus("ai-performance",true,"Aguardando consulta").flatMap(g=>g.cards);
 for(const id of ["all.executions.recorded","all.executions.successRatePercent","all.costs.recordedUsd","all.tokens.total","all.executions.completedFailed"])assert.ok(ai.some(c=>c.id===id),id);
 const usage=p.describePendingNucleus("product-usage",true,"Aguardando consulta");assert.equal(usage.length,12);assert.ok(usage.some(g=>g.title==="CRM"&&g.cards.some(c=>c.id==="crm.leads_created.recordedEvents")));assert.ok(usage.some(g=>g.title.includes("PDF")&&g.cards.length===2));
});

// Structural rendering audit: actual Section -> Groups -> GroupCard -> detail pages.
// Synthetic fixtures live only in this test; no effect, transport or browser is invoked.
test("R2.3 structural parity of canonical cards through actual UI groups and detail pagination",()=>{
 const oldTs=require.extensions[".ts"];let state=[],i=0;
 const jsx=(type,props,key)=>({type,props:props||{},key});
 const react={useState:init=>[i<state.length?state[i++]:(i++,typeof init==="function"?init():init),()=>{}],useRef:v=>({current:v}),useEffect:()=>{},useId:()=>"audit-id"};
 const jsxRuntime={jsx,jsxs:jsx,Fragment:Symbol("Fragment")};
 const trans=(f)=>ts.transpileModule(fs.readFileSync(f,"utf8"),{fileName:f,compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 const load=(n,overrides={})=>{const f=path.join(__dirname,n);const mod={exports:{}};new Function("require","module","exports",trans(f))(id=>id==="react"?react:id==="react/jsx-runtime"?jsxRuntime:Object.prototype.hasOwnProperty.call(overrides,id)?overrides[id]:require(id),mod,mod.exports);return mod.exports;};
 const find=(node,pred,out=[])=>{if(Array.isArray(node)){for(const child of node)find(child,pred,out);}else if(node&&typeof node==="object"&&node.props){if(pred(node))out.push(node);find(node.props.children,pred,out);}return out;};
 const render=(fn,props,states=[])=>{state=states;i=0;return fn(props);};
 const ids=cards=>[...new Set(cards.map(c=>c.id))].sort();
 try{
  require.extensions[".ts"]=(m,f)=>m._compile(trans(f),f);
  const v=load("ZionAdminIntelligenceVisual.tsx",{"./ZionAdminAlertsVisual":{AlertIcon:()=>null}});
  const Section=load("ZionAdminIntelligenceSection.tsx",{"./ZionAdminIntelligenceVisual":v,"./ZionAdminInsightHistory":{default:()=>null}}).default;
  const audit=(groups,expected)=>{
   const byId=new Map(expected.map(c=>[c.id,c])); const found=[];
   for(const c of expected){const label=v.metricLabel(c);assert.ok(label.trim(),c.id);
    if(c.label.startsWith("test_signal —")||c.id==="deferred.notEstablished")continue;
    assert.doesNotMatch(label,/^(?:Indicador|Sinal) sem título cadastrado/,c.id);
    assert.doesNotMatch(label,/^[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*$|^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/,c.id);
   }

   const groupTree=render(v.Groups,{groups});const triggers=find(groupTree,x=>x.type===v.GroupCard);
   for(const node of triggers){const g=node.props.group;for(let page=0;page<v.pageItems(g.cards,0).pages;page++){
    const tree=render(v.GroupCard,{group:g},[true,page,"indicators"]);const dlg=find(tree,x=>x.type===v.DetailDialog)[0];assert.ok(dlg,g.title);
    const metricNodes=find(dlg,x=>x.type===v.Metric);assert.ok(metricNodes.length<=5);
    for(const m of metricNodes){const item=m.props.item;assert.ok(byId.has(item.id),item.id);assert.deepEqual(item,byId.get(item.id));found.push(item);}
    if(g.cards.length>5)assert.ok(dlg.props.footerExtra,"pagination missing: "+g.title);
    const coverage=render(v.GroupCard,{group:g},[true,page,"coverage"]);const details=find(coverage,x=>x.props.className==="zi-metric");assert.equal(details.length,metricNodes.length,g.title);
   }}
   assert.deepEqual(ids(found),ids(expected));return {groups:triggers.length,positions:found.length,unique:ids(found).length};
  };
  const overviewIds=require("./intelligence-client.ts").OVERVIEW_METRIC_IDS;
  const metricDefinition=require("./comparison-metrics.ts").getComparisonMetricDefinition;
  const stores=[{id:"00000000-0000-4000-8000-000000000001",name:"Fixture",organizationName:"Fixture"}];
  const period={preset:"last_30_days"}, now=Date.parse("2026-12-08T12:00:00Z");
  const states=(tab,storeId,snapshot,nucleus)=>[tab,false,storeId,"",period,snapshot,nucleus,false,"",null,null,false,false,null,0,now];
  for(const individual of [false,true]){
   const storeId=individual?stores[0].id:"";
   const pendingTree=render(Section,{stores,onClose:()=>{}},states("overview",storeId,null,null));
   const overviewGroups=find(pendingTree,x=>x.type===v.Groups)[0].props.groups;
   const expectedOverview=[...overviewIds.map(id=>p.pendingCard(id,metricDefinition(id).label,"Aguardando consulta")),p.pendingCard("coverage.eligible","Lojas elegíveis","Aguardando consulta"),p.pendingCard("coverage.selected","Lojas selecionadas","Aguardando consulta")];
   const o=audit(overviewGroups,expectedOverview);console.log(`PARITY|overview|${individual?"store":"global"}|pending|GROUPS=${o.groups}|UNIQUE=${o.unique}|POSITIONS=${o.positions}|PASS`);
   const snapshot={scope:individual?{kind:"store",storeId}:{kind:"global"},period:null,asOf:new Date(now).toISOString(),eligibleStoreCount:1,selectedStoreCount:1,metrics:Object.fromEntries(overviewIds.map(id=>[id,{metric:{value:0,availability:"available",reason:null},coverage:{availableStores:1,eligibleStores:1},sourceLimitation:null}]))};
   const actualTree=render(Section,{stores,onClose:()=>{}},states("overview",storeId,snapshot,null));const actualGroups=find(actualTree,x=>x.type===v.Groups)[0].props.groups;
   const expectedActual=actualGroups.flatMap(g=>g.cards);assert.deepEqual(ids(expectedActual),ids(expectedOverview));const ao=audit(actualGroups,expectedActual);console.log(`PARITY|overview|${individual?"store":"global"}|fixture|UNIQUE=${ao.unique}|PASS`);
   for(const tab of ["product-usage",...Object.keys(p.NUCLEUS_PRESENTATION_DESCRIPTORS)]){
    const pending=p.describePendingNucleus(tab,!individual,"Aguardando consulta");const tree=render(Section,{stores,onClose:()=>{}},states(tab,storeId,null,null));
    const pendingGroups=find(tree,x=>x.type===v.Groups)[0].props.groups;const pendingCards=pending.flatMap(g=>g.cards);
    const a=audit(pendingGroups,pendingCards);console.log(`PARITY|${tab}|${individual?"store":"global"}|pending|GROUPS=${a.groups}|UNIQUE=${a.unique}|POSITIONS=${a.positions}|PASS`);
    const envelope={...fixture(tab,individual),asOf:new Date(now).toISOString(),period:null,selectedStoreCount:1};
    const presentation=p.presentNucleus(envelope);const dataTree=render(Section,{stores,onClose:()=>{}},states(tab,storeId,null,{envelope,presentation}));
    const dataGroups=find(dataTree,x=>x.type===v.Groups)[0].props.groups;const b=audit(dataGroups,presentation.groups.flatMap(g=>g.cards));console.log(`PARITY|${tab}|${individual?"store":"global"}|fixture|GROUPS=${b.groups}|UNIQUE=${b.unique}|POSITIONS=${b.positions}|PASS`);
   }
  }
 }finally{if(oldTs)require.extensions[".ts"]=oldTs;else delete require.extensions[".ts"];}
});
