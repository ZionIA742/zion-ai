"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const Module=require("node:module");
const ts=require("typescript");
const oldLoader=require.extensions[".ts"];
const oldLoad=Module._load;
let execute, plan, fixtures, windows, R;
function compile(mod,file){
  const r=ts.transpileModule(fs.readFileSync(file,"utf8"),{fileName:file,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}});
  assert.equal((r.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
  mod._compile(r.outputText,file);
}
function localModule(file,override){
  const filename=path.join(__dirname,file);
  const mod=new Module(filename,module);mod.filename=filename;mod.paths=Module._nodeModulePaths(__dirname);
  const native=mod.require.bind(mod);mod.require=id=>override(id,native);
  return mod;
}
try{
  require.extensions[".ts"]=compile;
  Module._load=function(id,...args){if(id==="server-only")return {};return oldLoad.call(this,id,...args);};
  const f=localModule("zion-admin-intelligence-insight-mapping.test.cjs",(id,native)=>id==="node:test"?()=>{}:native(id));
  f._compile(fs.readFileSync(f.filename,"utf8")+"\nmodule.exports={product,ai,quality,commercial,security,improvement,whatsapp,CLOCK};\n",f.filename);
  fixtures=f.exports;
  windows=require("./zion-admin-intelligence-insight-comparative-mapping.ts").comparativeInsightWindows;
  R=require("./zion-admin-intelligence-insight-history-store.ts").INSIGHT_HISTORY_RPC;
  // Only raw adapters and analytical projections are substituted. The collector,
  // temporal preparation, rule engine, planner and history store are real.
  const c=localModule("zion-admin-intelligence-refresh-collector.ts",(id,native)=>{
    const original=native(id);
    if(!/-snapshot$|-analysis$/.test(id))return original;
    const copy={...original};
    for(const k of Object.keys(copy))if(k.startsWith("adapt"))copy[k]=(_s,_p,_c,raw)=>raw;else if(k.startsWith("analyze"))copy[k]=raw=>raw;
    return copy;
  });
  compile(c,c.filename);plan=c.exports.planInsightRefresh;
  const e=localModule("zion-admin-intelligence-refresh-execution.ts",(id,native)=>id.endsWith("-refresh-collector")?c.exports:native(id));
  compile(e,e.filename);execute=e.exports.executeTrustedInsightRefresh;
}finally{Module._load=oldLoad;if(oldLoader)require.extensions[".ts"]=oldLoader;else delete require.extensions[".ts"];}
const clock=()=>new Date(fixtures.CLOCK);
function evidence(){
  const w=windows(fixtures.CLOCK);
  const a=[fixtures.product(),fixtures.ai(),fixtures.quality(),fixtures.commercial(),fixtures.security(),fixtures.improvement(),fixtures.whatsapp()];
  function comparative(x,period){
    x.period={...period};x.selectedStoreCount=1;x.eligibleStoreCount=1;x.excludedFutureStoreIds=[];
    const rows=x.features?x.features.flatMap(f=>f.stores):x.perStore;
    for(const r of rows){r.observedFrom=period.startDate+"T03:00:00.000Z";r.observedUntil=period.endDateExclusive+"T03:00:00.000Z";}
    if(x.features)for(const f of x.features)f.signalSummaries=f.stores[0].signals.map(s=>({signalId:s.signalId,recordedEvents:s.metric}));
    return x;
  }
  const b=[0,3,5].map(i=>{comparative(a[i],w.current);return comparative(structuredClone(a[i]),w.baseline);});
  return [...a,...b];
}
function transport({failReadAt=-1,failHistoryRead=false,failWrite=false}={}){
  const rows=evidence();let heads=[];const calls=[];let reads=0;let writes=0;
  const read=async(name,args)=>{const i=reads++;calls.push(name);assert.deepEqual({name,args},plan(clock()).reads[i%10]);if(i===failReadAt)throw Error("PRIVATE");return structuredClone(rows[i%10]);};
  const rpc=async(name,args)=>{
    calls.push(name);
    if(name===R.heads){if(failHistoryRead)throw Error("PRIVATE");assert.deepEqual(args,{p_store_id:null,p_after_identity:null,p_limit:250});return {data:{schemaVersion:1,storeId:null,heads:structuredClone(heads),nextAfterIdentity:null},error:null};}
    assert.equal(name,R.apply);writes++;if(failWrite)throw Error("PRIVATE");
    const p=args.p_plan;assert.ok(p.changes.length>0);assert.ok(p.changes.every(c=>c.next.latestObservation.presentation.recommendation.humanDecisionRequired===true&&c.next.latestObservation.presentation.recommendation.automaticExecution===false));
    heads=p.changes.map(c=>c.next).sort((a,b)=>Buffer.compare(Buffer.from(a.identity),Buffer.from(b.identity)));
    return {data:{schemaVersion:1,observedAt:p.observedAt,createdIdentities:p.counts.newIdentities,updatedHeads:p.changes.length-p.counts.newIdentities,appendedEvents:p.counts.appendedEvents,exactReplays:0,sameDayEventsSuppressed:p.counts.sameDayEventsSuppressed},error:null};
  };
  return {read,rpc,calls,stats:()=>({reads,writes,heads:heads.length})};
}
test("real engine and history composition, one global write",async()=>{
  const t=transport();const r=await execute(clock(),t.read,t.rpc);
  assert.equal(r.analyticalReads,10);assert.equal(r.ruleCounts.representedRules,21);assert.equal(r.historyStatus,"confirmed");assert.equal(r.historyReadPages,1);assert.ok(r.receipt.createdIdentities>0);assert.equal(t.stats().writes,1);assert.deepEqual(t.calls.slice(-2),[R.heads,R.apply]);assert.ok(Object.isFrozen(r));
});
test("exact replay reads history but does not write again",async()=>{
  const t=transport();await execute(clock(),t.read,t.rpc);const r=await execute(clock(),t.read,t.rpc);assert.equal(r.historyStatus,"no_changes");assert.equal(r.receipt,null);assert.equal(t.stats().writes,1);assert.equal(t.stats().reads,20);
});
test("late analytical failure prevents any history access",async()=>{
  const t=transport({failReadAt:9});await assert.rejects(execute(clock(),t.read,t.rpc),/READ_OR_VALIDATION_FAILED/);assert.equal(t.calls.length,10);assert.equal(t.stats().writes,0);
});
test("history read failure stops without writer",async()=>{
  const t=transport({failHistoryRead:true});await assert.rejects(execute(clock(),t.read,t.rpc),/INSIGHT_HISTORY_STORE:READ_FAILED/);assert.equal(t.calls.length,11);assert.equal(t.stats().writes,0);
});
test("uncertain write never retries",async()=>{
  const t=transport({failWrite:true});await assert.rejects(execute(clock(),t.read,t.rpc),/WRITE_OUTCOME_UNCONFIRMED/);assert.equal(t.calls.length,12);assert.equal(t.stats().writes,1);
});
test("invalid history transport fails before analytics",async()=>{
  const t=transport();await assert.rejects(execute(clock(),t.read,null),/INVALID_HISTORY_TRANSPORT/);assert.equal(t.calls.length,0);
});
