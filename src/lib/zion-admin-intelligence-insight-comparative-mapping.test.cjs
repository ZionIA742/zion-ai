"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

const previous = require.extensions[".ts"];

let map;
let windows;
let policy;
let classify;

try {
  require.extensions[".ts"] = (mod,filename) => {
    const result = ts.transpileModule(
      fs.readFileSync(filename,"utf8"),
      {
        fileName:filename,
        reportDiagnostics:true,
        compilerOptions:{
          target:ts.ScriptTarget.ES2020,
          module:ts.ModuleKind.CommonJS,
          esModuleInterop:true,
        },
      },
    );

    assert.equal(
      (result.diagnostics || []).filter(
        d=>d.category===ts.DiagnosticCategory.Error,
      ).length,0,
    );

    mod._compile(result.outputText,filename);
  };

  const m = require(
    "./zion-admin-intelligence-insight-comparative-mapping.ts"
  );

  map = m.mapComparativeInsightEvidence;
  windows = m.comparativeInsightWindows;
  policy = m.COMPARATIVE_MAPPING_POLICY;

  classify = require(
    "./zion-admin-intelligence-insight-classifier.ts"
  ).classifyInsight;

} finally {
  if(previous) require.extensions[".ts"] = previous;
  else delete require.extensions[".ts"];
}

const CLOCK = "2026-12-01T21:00:00.000Z";

const STORE = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const ORG = "00000000-0000-4000-8000-000000000003";

const W = windows(CLOCK);

const available = value => ({
  value,availability:"available",reason:null,
});

const partial = (value,reason) => ({
  value,availability:"partial",reason,
});

function row(dates,id=STORE) {
  return {
    storeId:id,
    organizationId:ORG,
    observedFrom:dates.startDate+"T03:00:00.000Z",
    observedUntil:dates.endDateExclusive+"T03:00:00.000Z",
  };
}

function root(nucleusId,dates,individual=false) {
  return {
    schemaVersion:1,
    nucleusId,
    asOf:CLOCK,
    scope:individual
      ? {kind:"store",storeId:STORE}
      : {kind:"global"},

    period:{...dates},
    selectedStoreCount:1,
    eligibleStoreCount:1,
    excludedFutureStoreIds:[],
  };
}

function product(dates,value,individual=false) {
  return {
    ...root("product_usage",dates,individual),

    features:[{
      featureId:"crm",
      sourceStatus:"mapped_signals_only",

      stores:[{
        ...row(dates),

        signals:[{
          signalId:"leads_created",
          actor:"unspecified",
          metric:available(value),
          sourceLimitation:null,
          timestampConflicts:null,
        }],
      }],

      signalSummaries:[{
        signalId:"leads_created",
        recordedEvents:available(value),
      }],
    }],
  };
}

function commercial(dates,value,individual=false) {
  const evidence = {
    hasObservationWindow:true,

    historical:{
      counts:{
        humanLeadQuoteAcceptedOperations:partial(
          value,
          "RECORDED_LEAD_SEND_PROVIDER_ACCEPTANCE_ONLY",
        ),
      },
    },
  };

  return {
    ...root("commercial_performance",dates,individual),
    global:structuredClone(evidence),

    perStore:[{
      ...row(dates),
      ...structuredClone(evidence),
    }],
  };
}

function improvement(dates,value,individual=false) {
  const evidence = {
    hasObservationWindow:true,
    hasCurrentScope:true,

    historical:{
      counts:{
        occurrenceRecords:partial(
          value,
          "CAPTURED_DIAGNOSTIC_OCCURRENCE_RECORDS_ONLY",
        ),
      },
    },
  };

  return {
    ...root("continuous_improvement",dates,individual),

    global:structuredClone(evidence),

    globalOnlyDiagnostics:individual
      ? null
      : {
          allIncludedDiagnostics:
            structuredClone(evidence),
        },

    perStore:[{
      ...row(dates),
      ...structuredClone(evidence),
    }],
  };
}

function decisions(c,b) {
  return map(c,b).map(classify);
}

function expectAll(c,b,state) {
  const results = decisions(c,b);

  assert.ok(results.length>0);

  for(const result of results) {
    assert.equal(result.state,state,result.ruleId);
  }

  return results;
}

test("01 exact two completed thirty-day windows",()=>{
  assert.deepEqual(W,{
    current:{
      startDate:"2026-11-01",
      endDateExclusive:"2026-12-01",
    },

    baseline:{
      startDate:"2026-10-02",
      endDateExclusive:"2026-11-01",
    },

    completedThroughExclusive:"2026-12-01",
  });

  assert.equal(
    windows("2026-12-01T02:59:59.999999Z")
      .completedThroughExclusive,
    "2026-11-30",
  );

  assert.equal(Object.isFrozen(W),true);
});

test("02 U03 exact relative decrease in the same confirmed signal",()=>{
  const b = product(W.baseline,20);

  const yes = expectAll(
    product(W.current,14),b,"triggered",
  );

  assert.equal(yes.length,2);
  assert.equal(yes[0].ruleId,"U03");
  assert.equal(yes[0].severity,"attention");

  expectAll(
    product(W.current,15),b,"not_triggered",
  );

  expectAll(
    product(W.current,0),b,"triggered",
  );

  expectAll(
    product(W.current,0),
    product(W.baseline,19),
    "insufficient_evidence",
  );
});

test("03 U03 partial evidence and changed signal semantics fail closed",()=>{
  const b = product(W.baseline,20);
  const c = product(W.current,10);

  c.features[0].stores[0].signals[0].metric =
    partial(10,"RECORDED_DATA_ONLY");

  c.features[0].signalSummaries[0].recordedEvents =
    partial(10,"INCOMPLETE_USAGE_SOURCE_COVERAGE");

  expectAll(c,b,"insufficient_evidence");

  const x = product(W.current,10);

  x.features[0].stores[0].signals[0].actor =
    "human";

  expectAll(x,b,"insufficient_evidence");

  const y = product(W.current,10);

  y.features[0].stores[0].signals[0]
    .sourceLimitation = "DIFFERENT_SOURCE";

  expectAll(y,b,"insufficient_evidence");

  const z = product(W.current,10);

  z.features[0].stores[0].signals[0]
    .timestampConflicts = 1;

  expectAll(z,b,"insufficient_evidence");
});

test("04 C03 exact lead-linked provider acceptance growth",()=>{
  const b = commercial(W.baseline,20);

  const yes = expectAll(
    commercial(W.current,24),b,"triggered",
  );

  for(const r of yes) {
    assert.equal(r.ruleId,"C03");
    assert.equal(r.severity,"positive");

    assert.deepEqual(
      r.sourceReasons,
      ["RECORDED_LEAD_SEND_PROVIDER_ACCEPTANCE_ONLY"],
    );
  }

  expectAll(
    commercial(W.current,23),b,"not_triggered",
  );

  expectAll(
    commercial(W.current,0),b,"not_triggered",
  );

  expectAll(
    commercial(W.current,24),
    commercial(W.baseline,19),
    "insufficient_evidence",
  );

  const x = commercial(W.current,24);

  x.global.historical.counts
    .humanLeadQuoteAcceptedOperations.reason =
      "INCOMPLETE_SOURCE";

  assert.equal(
    decisions(x,b).find(
      r=>r.scope.kind==="global",
    ).state,
    "insufficient_evidence",
  );
});

test("05 non-equivalent periods clocks and observation bounds",()=>{
  const b = commercial(W.baseline,20);

  for(const change of [
    c=>c.period.startDate="2026-11-02",
    c=>c.period.endDateExclusive="2026-12-02",
    c=>c.asOf="2026-12-01T21:00:01.000Z",
    c=>c.perStore[0].observedFrom=
      "2026-11-01T03:00:00.000001Z",
    c=>c.perStore[0].observedUntil=
      "2026-12-01T02:59:59.999999Z",
    c=>c.perStore[0].organizationId=OTHER,
  ]) {
    const c = commercial(W.current,30);

    change(c);

    expectAll(c,b,"insufficient_evidence");
  }
});

test("06 changed global population cannot fabricate growth",()=>{
  const b = commercial(W.baseline,20);
  const c = commercial(W.current,24);

  const extra = structuredClone(c.perStore[0]);

  extra.storeId = OTHER;

  extra.historical.counts
    .humanLeadQuoteAcceptedOperations.value = 100;

  c.perStore.push(extra);
  c.selectedStoreCount = 2;
  c.eligibleStoreCount = 2;

  c.global.historical.counts
    .humanLeadQuoteAcceptedOperations.value = 124;

  const result = decisions(c,b);

  assert.equal(
    result.find(r=>r.scope.kind==="global").state,
    "insufficient_evidence",
  );

  assert.equal(
    result.find(
      r=>r.scope.storeId===STORE,
    ).state,
    "triggered",
  );

  assert.equal(
    result.find(
      r=>r.scope.storeId===OTHER,
    ).state,
    "insufficient_evidence",
  );
});

test("07 M03 never infers capture-policy equivalence",()=>{
  const c = improvement(W.current,100);
  const b = improvement(W.baseline,20);

  const result = expectAll(
    c,b,"insufficient_evidence",
  );

  assert.equal(result.length,2);

  for(const r of result) {
    assert.equal(r.ruleId,"M03");
    assert.equal(r.severity,null);

    assert.deepEqual(
      r.sourceReasons,
      ["CAPTURE_POLICY_EQUIVALENCE_UNVERIFIED"],
    );
  }

  assert.equal(
    policy.diagnosticCaptureEquivalenceEstablished,
    false,
  );

  const individual = expectAll(
    improvement(W.current,100,true),
    improvement(W.baseline,20,true),
    "insufficient_evidence",
  );

  assert.equal(individual.length,1);
  assert.equal(individual[0].scope.kind,"store");

  console.log(
    "EVIDENCE|M03_CAPTURE_POLICY|BLOCKED_WITH_EXPLICIT_REASON",
  );
});

test("08 exact comparative inventory scope isolation and immutability",()=>{
  const results = [
    ...decisions(
      product(W.current,14),
      product(W.baseline,20),
    ),

    ...decisions(
      commercial(W.current,24),
      commercial(W.baseline,20),
    ),

    ...decisions(
      improvement(W.current,100),
      improvement(W.baseline,20),
    ),
  ];

  assert.deepEqual(
    [...new Set(results.map(r=>r.ruleId))].sort(),
    ["C03","M03","U03"],
  );

  const c = commercial(W.current,24,true);
  const b = commercial(W.baseline,20,true);

  const original = JSON.stringify([c,b]);

  const first = map(c,b);
  const second = map(c,b);

  assert.deepEqual(first,second);

  assert.equal(
    JSON.stringify([c,b]),original,
  );

  assert.equal(first.length,1);

  assert.equal(
    first[0].scope.storeId,STORE,
  );

  assert.equal(Object.isFrozen(first),true);
  assert.equal(Object.isFrozen(first[0]),true);
  assert.equal(
    Object.isFrozen(first[0].evidence),true,
  );

  assert.throws(
    ()=>map(c,commercial(W.baseline,20)),
    /NUCLEUS_OR_SCOPE/,
  );

  assert.throws(
    ()=>map(c,product(W.baseline,20,true)),
    /NUCLEUS_OR_SCOPE/,
  );

  const leaking = improvement(
    W.current,100,true,
  );

  leaking.globalOnlyDiagnostics = {
    allIncludedDiagnostics:{},
  };

  assert.throws(
    ()=>map(
      leaking,
      improvement(W.baseline,20,true),
    ),
    /GLOBAL_DIAGNOSTIC_LEAK/,
  );

  console.log("EVIDENCE|COMPARATIVE_RULES_MAPPED|3");
  console.log("EVIDENCE|COMPARATIVE_RULES_EVALUABLE|2");
});
