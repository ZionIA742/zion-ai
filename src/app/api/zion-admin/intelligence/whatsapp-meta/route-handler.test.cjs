"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const crypto = require("node:crypto");
const ts = require("typescript");

const lib = path.resolve(__dirname,"../../../../../lib");

const fixturePath = path.join(
  lib,
  "zion-admin-intelligence-whatsapp-meta-snapshot.test.cjs",
);

const bytes = fs.readFileSync(fixturePath);

assert.equal(
  crypto.createHash("sha256").update(bytes)
    .digest("hex").toUpperCase(),
  "DF44943BDAFB820F2AD991F59D292067F95E0EFEFAFE152162A91209221FC972",
);

const source = bytes.toString("utf8");
const boundary = source.indexOf(
  'test("01 exact contract inventory"',
);

assert.ok(boundary > 0);

// Approved synthetic fixture, without registering its tests.
const fixtureModule = new Module(fixturePath,module);
fixtureModule.filename = fixturePath;
fixtureModule.paths = module.paths;

fixtureModule._compile(
  source.slice(0,boundary) +
  "\nmodule.exports = {fixture, CLOCK};",
  fixturePath,
);

const {fixture,CLOCK} = fixtureModule.exports;

const previous = require.extensions[".ts"];

let createHandler;
let prepare;
let analyze;

try {
  require.extensions[".ts"] = (mod,filename) => {
    const compiled = ts.transpileModule(
      fs.readFileSync(filename,"utf8"),
      {
        fileName:filename,
        reportDiagnostics:true,
        compilerOptions:{
          target:ts.ScriptTarget.ES2022,
          module:ts.ModuleKind.CommonJS,
          esModuleInterop:true,
        },
      },
    );

    assert.equal(
      (compiled.diagnostics || []).filter(
        d=>d.category===ts.DiagnosticCategory.Error,
      ).length,
      0,
    );

    mod._compile(compiled.outputText,filename);
  };

  createHandler = require("./route-handler.ts")
    .createWhatsAppMetaPostHandler;

  prepare = require(path.join(
    lib,
    "zion-admin-intelligence-whatsapp-meta-snapshot.ts",
  )).prepareWhatsAppMetaSnapshot;

  analyze = require(path.join(
    lib,
    "zion-admin-intelligence-whatsapp-meta-analysis.ts",
  )).analyzeWhatsAppMetaSnapshot;
}
finally {
  if(previous) require.extensions[".ts"] = previous;
  else delete require.extensions[".ts"];
}

assert.equal(typeof createHandler,"function");
assert.equal(typeof prepare,"function");
assert.equal(typeof analyze,"function");

const URL =
  "http://localhost/api/zion-admin/intelligence/whatsapp-meta";

const GLOBAL = {kind:"global"};
const TODAY = {preset:"today"};
const ALL_TIME = {preset:"all_time"};

const VALID = {scope:GLOBAL,period:TODAY};

const BAD_REQUEST = "INVALID_WHATSAPP_META_REQUEST";
const UNAVAILABLE = "WHATSAPP_META_DATA_UNAVAILABLE";

function request(body,raw=false,type="application/json") {
  return new Request(URL,{
    method:"POST",
    headers:{"content-type":type},
    body:raw ? body : JSON.stringify(body),
  });
}

function noStore(response,ownResponse=true) {
  const cache = response.headers.get("cache-control") || "";

  assert.match(cache,/\bno-store\b/i);

  if(ownResponse) {
    assert.match(cache,/\bprivate\b/i);
    assert.match(cache,/\bmax-age=0\b/i);
  }
}

function harness({
  raw=null,
  clock=CLOCK,
  denial=null,
  authError=false,
  rpcError=false,
}={}) {
  const trace = [];
  const calls = [];

  const handler = createHandler({
    authorize:async()=>{
      trace.push("authorize");

      if(authError) {
        throw new Error("PRIVATE_AUTH_SENTINEL");
      }

      return denial;
    },

    now:()=>{
      trace.push("clock");
      return new Date(clock);
    },

    readSnapshot:async args=>{
      trace.push("rpc");
      calls.push(args);

      if(rpcError) {
        throw new Error("PRIVATE_RPC_SENTINEL");
      }

      return raw;
    },
  });

  return {handler,trace,calls};
}

function positive(options={}) {
  const f = fixture(options);

  const scope = f.raw.base.scope;

  const period = options.precreation
    ? {
        preset:"custom",
        startDate:"2026-10-01",
        endDate:"2026-10-02",
      }
    : options.period || TODAY;

  return {
    raw:f.raw,
    scope,
    period,
    clock:new Date(f.raw.base.asOf),
    expected:JSON.parse(JSON.stringify(analyze(f.run()))),
  };
}

async function failure(response,status,code) {
  assert.equal(response.status,status);
  noStore(response);

  const text = await response.text();

  assert.deepEqual(JSON.parse(text),{
    ok:false,
    error:code,
  });

  assert.doesNotMatch(
    text,
    /PRIVATE_AUTH_SENTINEL|PRIVATE_RPC_SENTINEL|PRIVATE_PROVIDER_SENTINEL|INVALID_WHATSAPP_META_SNAPSHOT|INVALID_WHATSAPP_META_ANALYSIS/,
  );
}

// 9 successful scenarios.

for(const [label,options] of [
  ["global today",{}],
  ["individual today",{individual:true}],
  ["global all time",{period:ALL_TIME}],
  ["individual all time",{individual:true,period:ALL_TIME}],
  ["observed zero",{zero:true}],
  ["empty population today",{empty:true}],
  ["empty population all time",{empty:true,period:ALL_TIME}],
  ["individual before creation",{individual:true,precreation:true}],
  ["partial creation day",{creationDay:true}],
]) {
  test("WM API positive: "+label,async()=>{
    const f = positive(options);
    const before = structuredClone(f.raw);
    const h = harness(f);

    const response = await h.handler(request({
      scope:f.scope,
      period:f.period,
    }));

    assert.equal(response.status,200);
    noStore(response);

    const body = await response.json();

    assert.deepEqual(body,{
      ok:true,
      ...f.expected,
    });

    assert.deepEqual(h.trace,["authorize","clock","rpc"]);
    assert.equal(h.calls.length,1);

    assert.deepEqual(
      h.calls[0],
      prepare(f.scope,f.period,f.clock).rpcArgs,
    );

    assert.deepEqual(
      Object.keys(h.calls[0]).sort(),
      [
        "p_as_of",
        "p_end_date_exclusive",
        "p_start_date",
        "p_store_id",
      ],
    );

    assert.equal(
      Object.keys(body.global.current.counts).length,87,
    );

    assert.equal(
      Object.keys(body.global.historical.counts).length,45,
    );

    assert.equal(Object.keys(body.deferredMetrics).length,10);

    for(const metric of Object.values(body.deferredMetrics)) {
      assert.equal(metric.value,null);
      assert.equal(metric.availability,"unavailable");
    }

    assert.deepEqual(f.raw,before);

    assert.equal(Object.hasOwn(body,"base"),false);
    assert.equal(
      Object.hasOwn(body,"whatsappComparisonBatches"),false,
    );

    if(f.scope.kind==="store") {
      assert.equal(h.calls[0].p_store_id,f.scope.storeId);
      assert.equal(body.globalOnlyWebhooks,null);

      assert.ok(body.perStore.every(
        row=>row.storeId===f.scope.storeId,
      ));
    } else {
      assert.equal(h.calls[0].p_store_id,null);
    }

    if(options.zero) {
      assert.equal(
        body.global.historical.counts.inboxReceivedRecords.value,
        0,
      );
    }

    if(options.empty || options.precreation) {
      assert.equal(
        body.global.historical.counts.inboxReceivedRecords.value,
        null,
      );
    }

    if(options.creationDay) {
      assert.equal(
        body.global.historical.counts.rawWebhookRecords.availability,
        "partial",
      );
    }
  });
}

// 4 canonical access denials.

for(const status of [401,403,409,503]) {
  test("WM API access denial "+status,async()=>{
    const denial = Response.json(
      {ok:false,error:"TEST_CANONICAL_DENIAL"},
      {
        status,
        headers:{"Cache-Control":"no-store"},
      },
    );

    const h = harness({denial});
    const req = request(VALID);
    const response = await h.handler(req);

    assert.equal(response,denial);
    assert.equal(response.status,status);
    noStore(response,false);

    assert.deepEqual(h.trace,["authorize"]);
    assert.equal(h.calls.length,0);
    assert.equal(req.bodyUsed,false);

    assert.deepEqual(await response.json(),{
      ok:false,error:"TEST_CANONICAL_DENIAL",
    });
  });
}

// 2 invalid authorization dependency scenarios.

test("WM API authorization exception is sanitized",async()=>{
  const h = harness({authError:true});
  const req = request(VALID);

  await failure(
    await h.handler(req),503,UNAVAILABLE,
  );

  assert.deepEqual(h.trace,["authorize"]);
  assert.equal(req.bodyUsed,false);
  assert.equal(h.calls.length,0);
});

test("WM API invalid authorization result fails closed",async()=>{
  const h = harness({denial:{ok:true}});
  const req = request(VALID);

  await failure(
    await h.handler(req),503,UNAVAILABLE,
  );

  assert.deepEqual(h.trace,["authorize"]);
  assert.equal(req.bodyUsed,false);
  assert.equal(h.calls.length,0);
});

// 15 invalid request contracts.

const invalid = [
  ["null root",null],
  ["array root",[]],
  ["empty root",{}],
  ["missing scope",{period:TODAY}],
  ["missing period",{scope:GLOBAL}],
  ["unknown scope",{
    ...VALID,scope:{kind:"other"},
  }],
  ["invalid store UUID",{
    ...VALID,scope:{kind:"store",storeId:"invalid"},
  }],
  ["unknown period",{
    ...VALID,period:{preset:"invalid"},
  }],
  ["metric override",{
    ...VALID,metricIds:["whatsapp_events_received"],
  }],
  ["clock override",{
    ...VALID,asOf:CLOCK.toISOString(),
  }],
  ["organization override",{
    ...VALID,organizationId:"forged",
  }],
  ["RPC override",{
    ...VALID,rpc:"unauthorized",
  }],
  ["inventory override",{
    ...VALID,inventory:[],
  }],
  ["snapshot override",{
    ...VALID,snapshot:{},
  }],
  ["nested organization override",{
    ...VALID,
    scope:{kind:"global",organizationId:"forged"},
  }],
];

for(const [label,body] of invalid) {
  test("WM API invalid request: "+label,async()=>{
    const h = harness();

    await failure(
      await h.handler(request(body)),400,BAD_REQUEST,
    );

    assert.equal(h.trace[0],"authorize");
    assert.equal(h.calls.length,0);
  });
}

// 6 request transport, clock and RPC scenarios.

test("WM API malformed JSON",async()=>{
  const h = harness();

  await failure(
    await h.handler(request("{",true)),400,BAD_REQUEST,
  );

  assert.deepEqual(h.trace,["authorize"]);
  assert.equal(h.calls.length,0);
});

test("WM API unsupported content type",async()=>{
  const h = harness();

  await failure(
    await h.handler(request(
      JSON.stringify(VALID),true,"text/plain",
    )),
    400,BAD_REQUEST,
  );

  assert.deepEqual(h.trace,["authorize"]);
  assert.equal(h.calls.length,0);
});

test("WM API oversized body",async()=>{
  const h = harness();

  await failure(
    await h.handler(request(
      JSON.stringify(VALID)+" ".repeat(1048576),true,
    )),
    400,BAD_REQUEST,
  );

  assert.deepEqual(h.trace,["authorize"]);
  assert.equal(h.calls.length,0);
});

test("WM API invalid server clock",async()=>{
  const h = harness({clock:new Date(NaN)});

  await failure(
    await h.handler(request(VALID)),503,UNAVAILABLE,
  );

  assert.deepEqual(h.trace,["authorize","clock"]);
  assert.equal(h.calls.length,0);
});

test("WM API RPC exception without retry",async()=>{
  const h = harness({rpcError:true});

  await failure(
    await h.handler(request(VALID)),503,UNAVAILABLE,
  );

  assert.deepEqual(h.trace,["authorize","clock","rpc"]);
  assert.equal(h.calls.length,1);
});

test("WM API missing privileged snapshot",async()=>{
  const h = harness();

  await failure(
    await h.handler(request(VALID)),503,UNAVAILABLE,
  );

  assert.deepEqual(h.trace,["authorize","clock","rpc"]);
  assert.equal(h.calls.length,1);
});

// 8 invalid privileged snapshot contracts.

for(const [label,mutate] of [
  ["wrong nucleus",r=>r.nucleusId="security"],
  ["wrong schema",r=>r.schemaVersion=999],
  ["missing store",r=>r.perStore.pop()],
  ["foreign organization",r=>{
    r.perStore[0].organizationId=
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  }],
  ["global count mismatch",r=>{
    r.global.current.integrationRecords++;
  }],
  ["fabricated connectivity",r=>{
    r.deferredMetrics.liveMetaConnectivity={
      value:100,availability:"available",reason:null,
    };
  }],
  ["private unexpected field",r=>{
    r.providerToken="PRIVATE_PROVIDER_SENTINEL";
  }],
  ["stale current observation",r=>{
    r.currentObservedAt="2000-01-01T00:00:00Z";
  }],
]) {
  test("WM API invalid snapshot: "+label,async()=>{
    const f = positive();
    const raw = structuredClone(f.raw);

    mutate(raw);

    const h = harness({...f,raw});

    await failure(
      await h.handler(request({
        scope:f.scope,
        period:f.period,
      })),
      503,UNAVAILABLE,
    );

    assert.equal(h.calls.length,1);
  });
}

// 2 additional individual scope security scenarios.

test("WM API rejects snapshot for another requested store",async()=>{
  const f = positive({individual:true});
  const h = harness(f);

  const foreignStore = "00000000-0000-4000-8000-000000000888";

  await failure(
    await h.handler(request({
      scope:{kind:"store",storeId:foreignStore},
      period:f.period,
    })),
    503,UNAVAILABLE,
  );

  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].p_store_id,foreignStore);
});

test("WM API rejects global-only leakage to individual",async()=>{
  const f = positive({individual:true});
  const raw = structuredClone(f.raw);

  raw.globalOnlyWebhooks = positive().raw.globalOnlyWebhooks;

  const h = harness({...f,raw});

  await failure(
    await h.handler(request({
      scope:f.scope,
      period:f.period,
    })),
    503,UNAVAILABLE,
  );

  assert.equal(h.calls.length,1);
});

// 1 exact production wiring test.

test("WM API exact canonical production wiring",()=>{
  const ref = path.join(__dirname,"..","continuous-improvement");

  const convert = s=>s
    .replaceAll(
      "analyzeContinuousImprovement",
      "analyzeWhatsAppMetaSnapshot",
    )
    .replaceAll("ContinuousImprovement","WhatsAppMeta")
    .replaceAll("CONTINUOUS_IMPROVEMENT","WHATSAPP_META")
    .replaceAll("continuous-improvement","whatsapp-meta")
    .replaceAll("continuous_improvement","whatsapp_meta")
    .replace(/\r\n/g,"\n")
    .trimEnd();

  for(const file of ["route.ts","route-handler.ts"]) {
    assert.equal(
      fs.readFileSync(
        path.join(__dirname,file),"utf8",
      ).replace(/\r\n/g,"\n").trimEnd(),
      convert(fs.readFileSync(path.join(ref,file),"utf8")),
    );
  }

  const route = fs.readFileSync(
    path.join(__dirname,"route.ts"),"utf8",
  );

  const handler = fs.readFileSync(
    path.join(__dirname,"route-handler.ts"),"utf8",
  );

  assert.match(route,/resolveZionAdminApiAccess/);
  assert.match(route,/createZionAdminApiDeniedResponse/);
  assert.match(route,/manage_accounts/);
  assert.match(route,/force-dynamic/);
  assert.match(route,/nodejs/);
  assert.match(route,/AbortSignal\.timeout\(20000\)/);

  assert.equal(
    [...route.matchAll(
      /read_zion_admin_whatsapp_meta_snapshot_by_system/g,
    )].length,
    1,
  );

  assert.match(handler,/prepareWhatsAppMetaSnapshot/);
  assert.match(handler,/adaptWhatsAppMetaSnapshot/);
  assert.match(handler,/analyzeWhatsAppMetaSnapshot/);
  assert.match(handler,/private, no-store, max-age=0/);

  assert.equal(
    [...handler.matchAll(/await deps\.readSnapshot\(/g)].length,
    1,
  );

  assert.ok(
    handler.indexOf("await deps.authorize()") <
    handler.indexOf("await readComparisonBody(request)"),
  );

  assert.doesNotMatch(
    route+handler,
    /\.(insert|update|delete|upsert)\s*\(/,
  );

  assert.doesNotMatch(
    route+handler,
    /continuous[-_]?improvement/i,
  );
});
