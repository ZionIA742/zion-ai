"use strict";
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const Module=require('node:module');
const ts=require('typescript');
const old=Module._load, loader=require.extensions['.ts'];
let api,reader,presenter;
try {
 Module._load=function(id,...rest){return id==='server-only'?{}:old.call(this,id,...rest);};
 require.extensions['.ts']=(mod,file)=>{
  const r=ts.transpileModule(fs.readFileSync(file,'utf8'),{fileName:file,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
  assert.equal((r.diagnostics||[]).filter(x=>x.category===ts.DiagnosticCategory.Error).length,0);
  mod._compile(r.outputText,file);
 };
 api=require('./route-handler.ts');
 reader=require('../../../../../lib/zion-admin-intelligence-insight-history-read.ts');
 presenter=require('../../../../../lib/zion-admin-intelligence-insight-presentation.ts');
} finally {Module._load=old;if(loader)require.extensions['.ts']=loader;else delete require.extensions['.ts'];}
const A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002';
const clock='2026-12-03T01:42:28.635000Z';
function head(storeId=A){
 const scope=storeId===null?{kind:'global'}:{kind:'store',storeId};
 const identity=JSON.stringify(['conversation_quality','overdue_active_commitments',storeId===null?'global':`store:${storeId}`,'human_commitments']);
 const classification={catalogVersion:1,ruleId:'Q01',ruleVersion:1,nucleusId:'conversation_quality',family:'overdue_active_commitments',identity,scope,entityKey:'human_commitments',state:'triggered',severity:'attention',reason:'RULE_CONDITION_MET',sourceReasons:[],evidenceValues:{observedCount:1,minimumCount:1}};
 return {schemaVersion:1,identity,scope,firstIdentifiedAt:clock,latestObservedAt:clock,latestObservedDay:'2026-12-02',lastTriggeredAt:clock,lastTriggeredSeverity:'attention',latestObservation:{presentation:presenter.presentInsightEvaluation(classification),evaluations:[classification],suppressedTriggeredRuleIds:[]},lifecycle:{schemaVersion:1,identity,status:'active',latestObservedAt:clock,lastNormalizedAt:null,lastRecurredAt:null,recurrenceCount:0}};
}
const H=head();
const event={schemaVersion:1,eventKey:JSON.stringify([H.identity,clock]),identity:H.identity,observedAt:clock,observedDay:'2026-12-02',evolution:'new',previousTriggeredSeverity:null,observation:H.latestObservation};
const envelope=(storeId=null,heads=[],nextAfterIdentity=null)=>({schemaVersion:1,storeId,heads,nextAfterIdentity});
const evPage=(events=[event],nextBefore=null)=>({schemaVersion:1,identity:H.identity,storeId:A,events,nextBefore});
const url=(args)=>'http://localhost/api/zion-admin/intelligence/history?'+new URLSearchParams(args);
async function call(args,{data=envelope(),denial=null,method='GET',throws=false,authThrows=false}={}){
 const calls=[];
 const handler=api.createInsightHistoryGetHandler({authorize:async()=>{if(authThrows)throw Error('secret');return denial;},read:async(name,params)=>{calls.push({name,params});if(throws)throw Error('secret');return {data,error:null};}});
 const res=await handler(new Request(url(args),{method}));
 return {status:res.status,body:await res.json(),calls,cache:res.headers.get('cache-control')};
}
const heads={kind:'heads'},ev={kind:'events',storeId:A,identity:H.identity};
test('global read exact RPC and projected data',async()=>{const r=await call(heads,{data:envelope(null,[H])});assert.equal(r.status,200);assert.deepEqual(r.calls,[{name:'read_zion_admin_insight_history_heads_by_system',params:{p_store_id:null,p_after_identity:null,p_limit:50}}]);assert.equal(r.body.heads[0].presentation.title,'Compromissos humanos vencidos');assert.equal(r.body.heads[0].lifecycle.status,'active');assert.equal(r.cache,'no-store');assert(!JSON.stringify(r.body).includes('declaredSourcePaths'));assert(!JSON.stringify(r.body).includes('evaluations'));});
test('individual exact scope',async()=>{const r=await call({...heads,storeId:A},{data:envelope(A,[H])});assert.equal(r.status,200);assert.equal(r.calls[0].params.p_store_id,A);});
test('empty valid page',async()=>{const r=await call(heads);assert.equal(r.status,200);assert.deepEqual(r.body.heads,[]);});
test('mixed global and store records',async()=>{const r=await call(heads,{data:envelope(null,[head(null),H])});assert.equal(r.status,200);assert.equal(r.body.heads.length,2);});
test('other store response rejected',async()=>{const r=await call({...heads,storeId:A},{data:envelope(A,[head(B)])});assert.equal(r.status,503);});
test('global envelope in store response rejected',async()=>{assert.equal((await call({...heads,storeId:A},{data:envelope(null,[H])})).status,503);});
test('valid head cursor',async()=>{const r=await call({...heads,limit:'1'},{data:envelope(null,[H],H.identity)});assert.equal(r.status,200);assert.equal(r.body.nextAfterIdentity,H.identity);});
test('invalid head cursor rejected',async()=>{assert.equal((await call({...heads,limit:'1'},{data:envelope(null,[H],head(B).identity)})).status,503);});
test('duplicate head rejected',async()=>{assert.equal((await call(heads,{data:envelope(null,[H,H])})).status,503);});
test('non-advancing head rejected',async()=>{assert.equal((await call({...heads,after:H.identity},{data:envelope(null,[H])})).status,503);});
test('inconsistent lifecycle rejected',async()=>{const bad={...H,lifecycle:{...H.lifecycle,status:'normalized'}};assert.equal((await call(heads,{data:envelope(null,[bad])})).status,503);});
test('extra head field rejected',async()=>{assert.equal((await call(heads,{data:envelope(null,[{...H,private:'secret'}])})).status,503);});
test('events use existing validated reader',async()=>{const r=await call(ev,{data:evPage()});assert.equal(r.status,200);assert.equal(r.body.events[0].evolution,'new');assert.equal(r.body.events[0].observedAt,clock);assert.equal(r.calls[0].name,'read_zion_admin_insight_history_events_by_system');assert.deepEqual(r.calls[0].params,{p_identity:H.identity,p_store_id:A,p_before:null,p_limit:50});});
test('event cursor keeps microseconds',async()=>{const r=await call({...ev,limit:'1'},{data:evPage([event],clock)});assert.equal(r.status,200);assert.equal(r.body.nextBefore,clock);});
test('event repeat at before cursor rejected',async()=>{assert.equal((await call({...ev,before:clock},{data:evPage()})).status,503);});
test('forged event evolution rejected',async()=>{assert.equal((await call(ev,{data:evPage([{...event,evolution:'normalized'}])})).status,503);});
test('cross-store event identity rejected before read',async()=>{const r=await call({...ev,storeId:B});assert.equal(r.status,400);assert.equal(r.calls.length,0);});
test('unknown and duplicate parameters rejected',async()=>{const r=await call({...heads,period:'30d'});assert.equal(r.status,400);assert.equal(r.calls.length,0);assert.throws(()=>reader.parseHistoryReadQuery(url(heads)+'&kind=events'));});
test('malformed limit and scope rejected',async()=>{for(const args of [{...heads,limit:'0'},{...heads,limit:'51'},{...heads,limit:'1e1'},{...heads,storeId:''},{...heads,storeId:'invalid'},{...ev,before:'2026-12-03T01:42:28.635Z'}]){const r=await call(args);assert.equal(r.status,400);assert.equal(r.calls.length,0);}});
test('anonymous and commercial denial precede parsing and RPC',async()=>{for(const status of [401,403]){const r=await call({kind:'bad'},{denial:Response.json({ok:false},{status,headers:{'Cache-Control':'no-store'}})});assert.equal(r.status,status);assert.equal(r.calls.length,0);}});
test('authorization failure sanitized',async()=>{const r=await call(heads,{authThrows:true});assert.equal(r.status,503);assert.equal(r.calls.length,0);assert(!JSON.stringify(r.body).includes('secret'));});
test('RPC failure sanitized and not retried',async()=>{const r=await call(heads,{throws:true});assert.equal(r.status,503);assert.equal(r.calls.length,1);assert(!JSON.stringify(r.body).includes('secret'));assert.equal(r.cache,'no-store');});
test('write method rejected without RPC',async()=>{const r=await call(heads,{method:'POST'});assert.equal(r.status,405);assert.equal(r.calls.length,0);});
test('route wiring has canonical auth, two read RPCs, no writer',()=>{const s=fs.readFileSync(require('node:path').join(__dirname,'route.ts'),'utf8');assert.match(s,/requiredCapability:"manage_accounts"/);assert.match(s,/name!==INSIGHT_HISTORY_RPC.heads && name!==INSIGHT_HISTORY_RPC.events/);assert.doesNotMatch(s,/export const POST|\.from\(|INSIGHT_HISTORY_RPC\.apply|persistTrustedInsightHistory/);});

// JSONB preserves arrays, not the member order of evidenceValues objects.
function jsonbRoundtripObservation(o){
 const copy=structuredClone(o);
 for(const d of new Set([copy.presentation.classification,...copy.evaluations])){
  if(d.evidenceValues!==null)d.evidenceValues=Object.fromEntries(Object.entries(d.evidenceValues).reverse());
 }
 return copy;
}
test('JSONB reordered evidence keys preserve all six original classifier layouts',()=>{
 const groups=[{observedCount:2,minimumCount:1},{observedCount:0,observedCompletedDays:30},{numerator:3,denominator:20,observedPercent:15,minimumPercent:10,maximumExclusivePercent:30},{currentCount:10,baselineCount:20,relativeChangePercent:-50},{activityCount:2,configurationRecords:1,enabledRecords:0,disabledRecords:1},{percentileMs:100,samples:30,eligibleRecords:30,sampleCoveragePercent:100}];
 for(const evidenceValues of groups){
  const d={...H.latestObservation.presentation.classification,evidenceValues};
  const a=presenter.presentInsightEvaluation(d),z=presenter.presentInsightEvaluation({...d,evidenceValues:Object.fromEntries(Object.entries(evidenceValues).reverse())});
  assert.deepEqual(a.evidence.map(x=>x.key),Object.keys(evidenceValues));assert.deepEqual(z,a);
 }
});
test('JSONB head roundtrip preserves strict history validation',async()=>{
 const h={...H,latestObservation:jsonbRoundtripObservation(H.latestObservation)};
 const r=await call(heads,{data:envelope(null,[h])});assert.equal(r.status,200);assert.deepEqual(r.body.heads[0].presentation.evidence,H.latestObservation.presentation.evidence.map(({label,value,unit})=>({label,value,unit})));
});
test('JSONB event roundtrip preserves strict history validation',async()=>{
 const e={...event,observation:jsonbRoundtripObservation(event.observation)};
 const r=await call(ev,{data:evPage([e])});assert.equal(r.status,200);
});
test('reordered evidence never accepts altered value label or array order',async()=>{
 for(const mutate of [p=>{p.evidence[0].value++},p=>{p.evidence[0].label='forged'},p=>{p.evidence.reverse()},p=>{p.evidence.push({...p.evidence[0]})}]){
  const h={...H,latestObservation:jsonbRoundtripObservation(H.latestObservation)};mutate(h.latestObservation.presentation);
  assert.equal((await call(heads,{data:envelope(null,[h])})).status,503);
 }
});
test('unknown evidence key is still rejected',()=>{
 assert.throws(()=>presenter.presentInsightEvaluation({...H.latestObservation.presentation.classification,evidenceValues:{observedCount:1,unknownEvidence:2}}),/UNRECONCILED_EVIDENCE_KEY/);
});
