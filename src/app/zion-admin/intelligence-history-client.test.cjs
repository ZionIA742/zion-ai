"use strict";
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const Module=require('node:module');
const ts=require('typescript');
const old=Module._load, loader=require.extensions['.ts'];
let api,reader,presenter,client;
try {
 Module._load=function(id,...rest){return id==='server-only'?{}:old.call(this,id,...rest);};
 require.extensions['.ts']=(mod,file)=>{
  const r=ts.transpileModule(fs.readFileSync(file,'utf8'),{fileName:file,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
  assert.equal((r.diagnostics||[]).filter(x=>x.category===ts.DiagnosticCategory.Error).length,0);
  mod._compile(r.outputText,file);
 };
 client=require('./intelligence-history-client.ts');
 api=require('../api/zion-admin/intelligence/history/route-handler.ts');
 reader=require('../../lib/zion-admin-intelligence-insight-history-read.ts');
 presenter=require('../../lib/zion-admin-intelligence-insight-presentation.ts');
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

const globalScope={kind:'global'},storeScope={kind:'store',storeId:A};
const signal=()=>new AbortController().signal;
function transport(data,check=()=>{}){let calls=0;const fn=async(url,opts)=>{calls++;check(new URL(url,'http://localhost'),opts);return api.createInsightHistoryGetHandler({authorize:async()=>null,read:async()=>({data,error:null})})(new Request('http://localhost'+url,opts));};fn.count=()=>calls;return fn;}
test('actual API global projection and one GET',async()=>{const f=transport(envelope(null,[H]),(u,o)=>{assert.equal(u.searchParams.get('kind'),'heads');assert.equal(o.method,'GET');assert.equal(o.cache,'no-store');assert.equal(o.credentials,'same-origin');assert.equal(u.searchParams.has('storeId'),false);});const r=await client.fetchHistoryHeads(globalScope,null,signal(),f);assert.equal(r.heads[0].presentation.title,'Compromissos humanos vencidos');assert.equal(f.count(),1);});
test('individual projection',async()=>{const r=await client.fetchHistoryHeads(storeScope,null,signal(),transport(envelope(A,[H]),u=>assert.equal(u.searchParams.get('storeId'),A)));assert.equal(r.heads[0].scope.storeId,A);});
test('empty history remains empty',async()=>{const r=await client.fetchHistoryHeads(globalScope,null,signal(),transport(envelope()));assert.deepEqual(r.heads,[]);});
test('actual API event projection and exact cursor',async()=>{const r=await client.fetchHistoryEvents(storeScope,H.identity,null,signal(),transport(evPage(),u=>assert.equal(u.searchParams.get('identity'),H.identity)));assert.equal(r.events[0].observedAt,clock);assert.equal(r.events[0].evolution,'new');});
test('event scope reject before fetch',async()=>{const f=transport(evPage());await assert.rejects(client.fetchHistoryEvents({kind:'store',storeId:B},H.identity,null,signal(),f));assert.equal(f.count(),0);});
test('event filters use observed Sao Paulo day',async()=>{const r=await client.fetchHistoryEvents(storeScope,H.identity,null,signal(),transport(evPage()));assert.equal(client.filterHistoryEvents(r,{start:'2026-12-02',end:'2026-12-02'}).events.length,1);assert.equal(client.filterHistoryEvents(r,{start:'2026-12-03',end:'2026-12-03'}).events.length,0);});
test('no premature exhaustion when page is newer than period',async()=>{const r=await client.fetchHistoryEvents(storeScope,H.identity,null,signal(),transport(evPage()));const p={...r,nextBefore:clock};assert.equal(client.filterHistoryEvents(p,{start:'2026-11-01',end:'2026-11-30'}).next,clock);assert.equal(client.filterHistoryEvents(p,{start:'2026-12-03',end:'2026-12-03'}).next,null);});
test('shared range and all time',()=>{const now=new Date(clock);assert.deepEqual(client.historyRange({preset:'last_30_days'},now),{start:'2026-11-03',end:'2026-12-02'});assert.deepEqual(client.historyRange({preset:'all_time'},now),{start:null,end:'2026-12-02'});assert.throws(()=>client.historyRange({preset:'custom',startDate:'2026-12-02',endDate:'2026-12-03'},now));});
test('malformed or foreign client envelope rejected',async()=>{const real=await client.fetchHistoryHeads(storeScope,null,signal(),transport(envelope(A,[H])));for(const v of [{...real,ok:true,storeId:B},{...real,ok:true,heads:[{...real.heads[0],scope:{kind:'store',storeId:B}}]},{...real,ok:true,heads:[{...real.heads[0],secret:'x'}]},{...real,ok:true,nextAfterIdentity:H.identity}])await assert.rejects(client.fetchHistoryHeads(storeScope,null,signal(),async()=>Response.json(v)));});
test('no retry on denial or cancellation',async()=>{let n=0;await assert.rejects(client.fetchHistoryHeads(globalScope,null,signal(),async()=>{n++;return new Response('',{status:403});}));assert.equal(n,1);const c=new AbortController();c.abort();await assert.rejects(client.fetchHistoryHeads(globalScope,null,c.signal,async()=>{n++;return Response.json({});}));assert.equal(n,1);});
test('late response is rejected after cancellation',async()=>{const c=new AbortController();const v=await client.fetchHistoryHeads(globalScope,null,signal(),transport(envelope()));await assert.rejects(client.fetchHistoryHeads(globalScope,null,c.signal,async()=>{c.abort();return Response.json({...v,ok:true});}));});
test('UI explicit read, cleanup and no write',()=>{const s=fs.readFileSync(require('node:path').join(__dirname,'ZionAdminInsightHistory.tsx'),'utf8');const parent=fs.readFileSync(require('node:path').join(__dirname,'ZionAdminIntelligenceSection.tsx'),'utf8');assert.match(s,/onClick=\{\(\)=>readHeads\(false\)\}/);assert.match(s,/active.current===c&&!c.signal.aborted/);assert.match(s,/active.current\?\.abort/);assert.doesNotMatch(s,/requestManualRefresh|setInterval|supabase/);assert.match(parent,/<ZionAdminInsightHistory key=\{JSON.stringify\(\[request.scope,request.period,today\]\)/);for(const [name,source] of [['ZionAdminInsightHistory.tsx',s],['ZionAdminIntelligenceSection.tsx',parent]]){const r=ts.transpileModule(source,{fileName:name,reportDiagnostics:true,compilerOptions:{jsx:ts.JsxEmit.ReactJSX}});assert.equal(r.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);}});

test("safe history errors distinguish HTTP, network, timeout, invalid and cancellation",async()=>{const cases=[[401,"sessão"],[403,"acesso"],[400,"inválida"],[409,"mudou"],[503,"indisponível"]];for(const [code,word] of cases){await assert.rejects(client.fetchHistoryHeads(globalScope,null,signal(),async()=>new Response("PRIVATE",{status:code})),e=>client.historyErrorMessage(e).includes(word)&&!client.historyErrorMessage(e).includes("PRIVATE"));}await assert.rejects(client.fetchHistoryHeads(globalScope,null,signal(),async()=>{throw Error("PRIVATE");}),e=>/comunicação/.test(client.historyErrorMessage(e)));await assert.rejects(client.fetchHistoryHeads(globalScope,null,signal(),async()=>new Response("not json")),e=>/validar/.test(client.historyErrorMessage(e)));const c=new AbortController();c.abort(new DOMException("private","TimeoutError"));assert.match(client.historyErrorMessage(Error("private"),c.signal),/demorou/);const a=new AbortController();a.abort();assert.equal(client.historyErrorMessage(Error("private"),a.signal),"");});
