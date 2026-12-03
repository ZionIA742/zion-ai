"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const Module=require("node:module");
const ts=require("typescript");
const oldLoader=require.extensions[".ts"];
const oldLoad=Module._load;
let execute, plan, fixtures, windows, R, coordinate, C;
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
  const q=localModule("zion-admin-intelligence-refresh-coordinator.ts",(id,native)=>id.endsWith("-refresh-execution")?e.exports:native(id));
  compile(q,q.filename);coordinate=q.exports.coordinateTrustedInsightRefresh;C=q.exports.INSIGHT_REFRESH_CONTROL_RPC;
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
const TOKEN="11111111-1111-4111-8111-111111111111";
const claim=()=>({schemaVersion:1,status:"claimed",token:TOKEN,asOf:clock().toISOString().replace("Z","000Z"),expiresAt:new Date(clock().getTime()+300000).toISOString().replace("Z","000Z")});
const ok=data=>({data,error:null});
function control(options={}){
  const t=transport(options);const calls=[];let failCalls=0;let completions=0;
  const rpc=async(name,args)=>{
    calls.push({name,args});
    if(name===C.claim){if(options.claimError)throw Error("PRIVATE");return ok(options.claimResponse??claim());}
    if(name===C.fail){failCalls++;assert.deepEqual(args,{p_token:TOKEN,p_code:"processing_failed"});if(options.failAck)throw Error("PRIVATE");return ok({schemaVersion:1,status:"failed"});}
    if(name===C.complete){completions++;assert.equal(args.p_token,TOKEN);assert.deepEqual(Object.keys(args).sort(),["p_plan","p_token"]);if(options.completeError)throw Error("PRIVATE");if(options.badEnvelope)return ok({schemaVersion:1,status:"other",receipt:null});
      const receipt=args.p_plan===null?null:(await t.rpc(R.apply,{p_plan:args.p_plan})).data;
      if(options.badReceipt&&receipt)receipt.createdIdentities=999999;
      return ok({schemaVersion:1,status:"completed",receipt});}
    if(name===R.heads)return t.rpc(name,args);
    assert.notEqual(name,R.apply);return ok(await t.read(name,args));
  };return {rpc,calls,stats:()=>({...t.stats(),failCalls,completions})};
}
test("daily and manual share claim clock and atomic completion; no direct writer",async()=>{
  for(const origin of ["daily","manual"]){const t=control();const r=await coordinate(origin,t.rpc);assert.equal(r.status,"completed");assert.equal(r.analyticalReads,10);assert.equal(r.ruleCounts.representedRules,21);assert.equal(r.historyStatus,"confirmed");assert.deepEqual(t.calls[0],{name:C.claim,args:{p_origin:origin}});assert.equal(t.calls.at(-1).name,C.complete);assert.equal(t.calls.at(-1).args.p_plan.observedAt,claim().asOf);assert.equal(t.stats().completions,1);assert.equal(t.stats().failCalls,0);assert.equal(t.calls.some(x=>x.name===R.apply),false);assert.equal(JSON.stringify(r).includes(TOKEN),false);}
});
test("busy and daily dedup perform zero analytical reads",async()=>{
  for(const status of ["busy","daily_already_attempted"]){const t=control({claimResponse:{schemaVersion:1,status}});assert.deepEqual(await coordinate("daily",t.rpc),{status});assert.equal(t.calls.length,1);}
});
test("invalid input and malformed claim fail closed",async()=>{
  const invalid=control();await assert.rejects(coordinate("other",invalid.rpc),/INVALID_COORDINATOR_INPUT/);assert.equal(invalid.calls.length,0);
  for(const value of [{...claim(),token:"bad"},{...claim(),expiresAt:claim().asOf},{...claim(),asOf:"2026-02-30T00:00:00.000000Z"},{...claim(),extra:true},{schemaVersion:2,status:"busy"},{schemaVersion:1,status:"daily_already_attempted"}]){const t=control({claimResponse:value});await assert.rejects(coordinate("manual",t.rpc),/CLAIM_UNCONFIRMED/);assert.equal(t.calls.length,1);}
});
test("uncertain claim is not retried",async()=>{const t=control({claimError:true});await assert.rejects(coordinate("daily",t.rpc),/CLAIM_UNCONFIRMED/);assert.equal(t.calls.length,1);});
test("exact replay still finalizes lease with null plan",async()=>{const t=control();await coordinate("manual",t.rpc);const r=await coordinate("manual",t.rpc);assert.equal(r.status,"completed");assert.equal(r.historyStatus,"no_changes");assert.equal(t.calls.at(-1).args.p_plan,null);assert.equal(t.stats().writes,1);assert.equal(t.stats().completions,2);});
test("analytical and historical failures release only owned lease",async()=>{for(const options of [{failReadAt:9},{failHistoryRead:true}]){const t=control(options);await assert.rejects(coordinate("manual",t.rpc),/PROCESSING_FAILED/);assert.equal(t.calls.at(-1).name,C.fail);assert.equal(t.stats().failCalls,1);assert.equal(t.stats().completions,0);}});
test("unconfirmed failure acknowledgement is sanitized and never retried",async()=>{const t=control({failReadAt:0,failAck:true});await assert.rejects(coordinate("manual",t.rpc),/FAILURE_UNCONFIRMED/);assert.equal(t.stats().failCalls,1);assert.equal(t.stats().completions,0);});
test("uncertain or malformed completion never marks failure or retries",async()=>{for(const options of [{completeError:true},{badEnvelope:true},{badReceipt:true}]){const t=control(options);await assert.rejects(coordinate("daily",t.rpc),/COMPLETION_UNCONFIRMED/);assert.equal(t.stats().completions,1);assert.equal(t.stats().failCalls,0);assert.equal(t.calls.at(-1).name,C.complete);}});
