"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const Module=require("node:module");
const ts=require("typescript");
const path=require("node:path");
const old=require.extensions[".ts"];
const oldLoad=Module._load;
let collector;
try {
  require.extensions[".ts"]=(mod,file)=>{
    const r=ts.transpileModule(fs.readFileSync(file,"utf8"),{fileName:file,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS}});
    assert.equal((r.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
    mod._compile(r.outputText,file);
  };
  Module._load=function(id,...args){if(id==="server-only")return {};return oldLoad.call(this,id,...args);};
  collector=require("./zion-admin-intelligence-refresh-collector.ts");
} finally {
  Module._load=oldLoad;
  if(old)require.extensions[".ts"]=old;else delete require.extensions[".ts"];
}
const clock=()=>new Date("2026-12-02T08:30:00.000Z");
const plan=()=>collector.planInsightRefresh(clock());
const expected=["product_usage","ai_performance","conversation_quality","commercial_performance","security","continuous_improvement","whatsapp_meta","product_usage","commercial_performance","continuous_improvement"].map(x=>`read_zion_admin_${x}_snapshot_by_system`);
test("exact ten canonical RPCs, no per-store expansion",()=>{
  const p=plan();assert.deepEqual(p.reads.map(r=>r.name),expected);
  assert.deepEqual(p.scope,{kind:"global"});
  for(const r of p.reads){assert.deepEqual(Object.keys(r.args).sort(),["p_as_of","p_end_date_exclusive","p_start_date","p_store_id"]);assert.equal(r.args.p_store_id,null);assert.equal(r.args.p_as_of,p.asOf);}
});
test("completed windows and adjacent comparative baselines",()=>{
  const p=plan();for(const [i,r] of p.reads.entries()){
    assert.equal(r.args.p_end_date_exclusive,i<7?"2026-12-02":"2026-11-02");
    assert.equal(r.args.p_start_date,i>=7?"2026-10-03":[0,3,5].includes(i)?"2026-11-02":"2026-11-25");
  }
});
test("Sao Paulo date boundary, not UTC date",()=>{
  const p=collector.planInsightRefresh(new Date("2026-12-02T02:59:59.000Z"));
  assert.equal(p.reads[0].args.p_end_date_exclusive,"2026-12-01");
});
test("immutable deterministic plan",()=>{
  const p=plan();assert.deepEqual(p,plan());assert.ok(Object.isFrozen(p));assert.ok(Object.isFrozen(p.reads));assert.ok(p.reads.every(r=>Object.isFrozen(r)&&Object.isFrozen(r.args)));
});
test("invalid clock rejected before transport",async()=>{
  let n=0;await assert.rejects(collector.collectInsightRefresh(new Date(NaN),async()=>{n++;}),/INVALID_CLOCK/);assert.equal(n,0);
});
test("invalid transport rejected",async()=>{await assert.rejects(collector.collectInsightRefresh(clock(),null),/INVALID_TRANSPORT/);});
test("RPC failure stops immediately, no retries or leaking transport error",async()=>{
  const calls=[];await assert.rejects(collector.collectInsightRefresh(clock(),async(name,args)=>{calls.push({name,args});throw new Error("PRIVATE_DETAIL");}),e=>e.message===`INSIGHT_REFRESH_READ_OR_VALIDATION_FAILED:${expected[0]}`);assert.deepEqual(calls,[plan().reads[0]]);
});
test("real canonical adapter rejects malformed raw response",async()=>{
  let n=0;await assert.rejects(collector.collectInsightRefresh(clock(),async()=>{n++;return {schemaVersion:999};}),/READ_OR_VALIDATION_FAILED/);assert.equal(n,1);
});
// Test only: exercise orchestration with injected analytical projections.
// Canonical prepare functions are real; raw adapters are replaced in this test.
function stubCollector(failAt=-1){
  const filename=path.join(__dirname,"zion-admin-intelligence-refresh-collector.ts");
  const local=new Module(filename,module);local.filename=filename;local.paths=Module._nodeModulePaths(__dirname);
  const native=local.require.bind(local);let analyzed=0;
  local.require=id=>{
    if(id==="server-only")return {};
    if(/-snapshot$/.test(id)){
      const real=native(id);const result={...real};for(const key of Object.keys(real))if(key.startsWith("adapt"))result[key]=(scope,period,clock,raw)=>raw;return result;
    }
    if(/-analysis$/.test(id)){
      const real=native(id);const result={...real};for(const key of Object.keys(real))if(key.startsWith("analyze"))result[key]=raw=>{if(analyzed++===failAt)throw Error("BAD_PROJECTION");return raw;};return result;
    }
    if(/-insight-engine$/.test(id))return {evaluateInsightRun:input=>({testOnly:true,input})};
    return native(id);
  };
  const prev=require.extensions[".ts"];
  try {
    require.extensions[".ts"]=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS}}).outputText,file);
    local._compile(ts.transpileModule(fs.readFileSync(filename,"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS}}).outputText,filename);
  }finally{if(prev)require.extensions[".ts"]=prev;else delete require.extensions[".ts"];}
  return local.exports;
}
test("isolated orchestration: ten sequential calls, seven plus three, one clock",async()=>{
  const c=stubCollector();let active=0;const calls=[];const result=await c.collectInsightRefresh(clock(),async(name,args)=>{assert.equal(++active,1);calls.push({name,args});await new Promise(r=>setImmediate(r));active--;return {name};});
  assert.deepEqual(calls,plan().reads);assert.equal(result.readCount,10);assert.equal(result.input.singleWindows.length,7);assert.equal(result.input.comparativeBaselines.length,3);assert.equal(result.run.input,result.input);
});
test("isolated orchestration: late projection failure stops before completion",async()=>{
  const c=stubCollector(8);let n=0;await assert.rejects(c.collectInsightRefresh(clock(),async()=>({n:++n})),/READ_OR_VALIDATION_FAILED/);assert.equal(n,9);
});
