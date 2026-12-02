"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

const previous = require.extensions[".ts"];

let classify;
let rules;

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
      ).length,
      0,
    );

    mod._compile(result.outputText,filename);
  };

  classify = require(
    "./zion-admin-intelligence-insight-classifier.ts"
  ).classifyInsight;

  rules = require(
    "./zion-admin-intelligence-insight-rules.ts"
  ).INSIGHT_RULES;

} finally {
  if(previous) require.extensions[".ts"] = previous;
  else delete require.extensions[".ts"];
}

const STORE = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const ENTITY = "canonical_entity";

const STORE_SCOPE = {
  kind:"store",
  storeId:STORE,
};

const COMPLETE = "complete_defined_population";
const LOWER = "observed_lower_bound";

function number(
  value,
  availability="available",
  proof=COMPLETE,
  reason=null,
  partialSourceOnly=false,
) {
  return {
    metric:{value,availability,reason},
    proof,
    partialSourceOnly,
  };
}

const partial = (value,proof=LOWER,sourceOnly=false) =>
  number(value,"partial",proof,"PARTIAL_SOURCE",sourceOnly);

const missing = () =>
  number(null,"unavailable","unverified","NO_DATA");

function fact(n,scopeKind="store") {
  return {
    kind:"observed_positive_fact",
    scopeKind,
    fact:typeof n==="number" ? number(n) : n,
  };
}

function absence(n,days=30) {
  return {
    kind:"verified_observed_absence",
    scopeKind:"store",
    count:typeof n==="number" ? number(n) : n,
    observedCompletedDays:days,
  };
}

function cohort(n,d) {
  return {
    kind:"sufficient_observed_cohort",
    scopeKind:"store",
    numerator:typeof n==="number" ? number(n) : n,
    denominator:typeof d==="number" ? number(d) : d,
  };
}

function comparison(b,c) {
  const identity = () => ({
    scopeKey:"store:" + STORE,
    entityKey:ENTITY,
    sourceKey:"canonical_source",
    populationKey:"canonical_population",
    semanticsKey:"version_1",
  });

  return {
    kind:"verified_comparable_cohorts",
    scopeKind:"store",
    completedThroughExclusive:"2026-12-01",
    baseline:{
      identity:identity(),
      startDate:"2026-10-02",
      endDateExclusive:"2026-11-01",
      count:number(b),
    },
    current:{
      identity:identity(),
      startDate:"2026-11-01",
      endDateExclusive:"2026-12-01",
      count:number(c),
    },
  };
}

function config(a,total,enabled,disabled) {
  return {
    kind:"verified_current_configuration",
    scopeKind:"store",
    activity:number(a),
    total:number(total),
    enabled:number(enabled),
    disabled:number(disabled),
  };
}

function latency(n,d,p95) {
  return {
    kind:"verified_latency_sample_coverage",
    scopeKind:"store",
    samples:number(n),
    eligible:number(d),
    percentileMs:number(p95),
  };
}

function run(id,evidence,scope=STORE_SCOPE,entity=ENTITY) {
  return classify({
    ruleId:id,
    scope,
    entityKey:entity,
    evidence,
  });
}

function state(id,evidence,expected,scope) {
  const r = run(id,evidence,scope);

  assert.equal(r.state,expected,id);

  if(expected==="triggered") {
    const rule = rules.find(x=>x.id===id);

    assert.equal(r.severity,rule.severity,id);
    assert.equal(r.reason,"RULE_CONDITION_MET",id);
  } else {
    assert.equal(r.severity,null,id);
  }

  return r;
}

const yes = (id,e,s) => state(id,e,"triggered",s);
const no = (id,e,s) => state(id,e,"not_triggered",s);

const unknown = (id,e,reason,s) => {
  const r = state(id,e,"insufficient_evidence",s);

  if(reason) assert.equal(r.reason,reason,id);

  return r;
};

test("01 every approved rule has a triggering scenario",()=>{
  const cases = {
    U01:absence(0),
    U02:fact(2),
    U03:comparison(20,14),
    IA01:cohort(2,20),
    IA02:cohort(6,20),
    IA03:cohort(49,50),
    Q01:fact(1),
    Q02:fact(1),
    Q03:latency(30,30,60001),
    C01:config(1,0,0,0),
    C02:fact(1),
    C03:comparison(20,24),
    S01:fact(1),
    S02:fact(1,"global"),
    S03:cohort(6,20),
    M01:fact(1),
    M02:fact(1),
    M03:comparison(20,26),
    W01:fact(1),
    W02:fact(1),
    W03:fact(1),
  };

  assert.deepEqual(
    Object.keys(cases),
    rules.map(rule=>rule.id),
  );

  const distribution = {};

  for(const rule of rules) {
    const r = yes(
      rule.id,
      cases[rule.id],
      rule.id==="S02"
        ? {kind:"global"}
        : STORE_SCOPE,
    );

    distribution[r.severity] =
      (distribution[r.severity] || 0) + 1;
  }

  assert.deepEqual(distribution,{
    opportunity:2,
    positive:3,
    attention:14,
    critical:2,
  });
});

test("02 every approved rule has a conclusive non-triggering scenario",()=>{
  const cases = {
    U01:absence(1),
    U02:fact(1),
    U03:comparison(20,15),
    IA01:cohort(1,20),
    IA02:cohort(5,20),
    IA03:cohort(48,50),
    Q01:fact(0),
    Q02:fact(0),
    Q03:latency(30,30,60000),
    C01:config(1,1,1,0),
    C02:fact(0),
    C03:comparison(20,23),
    S01:fact(0),
    S02:fact(0,"global"),
    S03:cohort(5,20),
    M01:fact(0),
    M02:fact(0),
    M03:comparison(20,25),
    W01:fact(0),
    W02:fact(0),
    W03:fact(0),
  };

  assert.deepEqual(
    Object.keys(cases),
    rules.map(rule=>rule.id),
  );

  for(const rule of rules) {
    no(
      rule.id,
      cases[rule.id],
      rule.id==="S02"
        ? {kind:"global"}
        : STORE_SCOPE,
    );
  }
});

test("03 AI attention and critical boundaries are mutually exclusive",()=>{
  for(let n=0;n<=20;n++) {
    const a = run("IA01",cohort(n,20));
    const c = run("IA02",cohort(n,20));

    assert.equal(
      a.state==="triggered",
      n>=2 && n<6,
    );

    assert.equal(
      c.state==="triggered",
      n>=6,
    );

    assert.ok(
      !(a.state==="triggered" && c.state==="triggered"),
    );

    assert.equal(a.identity,c.identity);
  }

  unknown(
    "IA01",cohort(19,19),"INSUFFICIENT_SAMPLE",
  );

  unknown(
    "IA02",cohort(19,19),"INSUFFICIENT_SAMPLE",
  );

  unknown(
    "IA03",cohort(49,49),"INSUFFICIENT_SAMPLE",
  );

  yes("IA03",cohort(49,50));
  no("IA03",cohort(48,50));
});

test("04 exact rates avoid boundary rounding and invalid cohorts",()=>{
  yes("S03",cohort(6,20));
  no("S03",cohort(5,20));

  const d = Number.MAX_SAFE_INTEGER;

  const n10 = Number(
    BigInt(d) / BigInt(10),
  );

  no("IA01",cohort(n10,d));
  yes("IA01",cohort(n10+1,d));

  const n30 = Number(
    BigInt(d) * BigInt(3) / BigInt(10),
  );

  no("IA02",cohort(n30,d));
  yes("IA02",cohort(n30+1,d));

  unknown(
    "S03",cohort(21,20),"INVALID_COHORT",
  );

  unknown(
    "S03",cohort(0,0),"INSUFFICIENT_SAMPLE",
  );
});

test("05 exact comparison thresholds and comparable identity",()=>{
  yes("U03",comparison(20,14));
  no("U03",comparison(20,15));
  yes("U03",comparison(20,0));

  yes("C03",comparison(20,24));
  no("C03",comparison(20,23));

  yes("M03",comparison(20,26));
  no("M03",comparison(20,25));

  for(const id of ["U03","C03","M03"]) {
    unknown(
      id,comparison(19,50),
      "INSUFFICIENT_BASELINE",
    );

    const x = comparison(20,40);

    x.current.identity.populationKey = "different";

    unknown(id,x,"INCOMPARABLE_IDENTITY");

    const y = comparison(20,40);

    y.current.startDate = "2026-11-02";

    unknown(id,y,"INCOMPARABLE_PERIOD");

    const z = comparison(20,40);

    z.current.identity.scopeKey = "global";
    z.baseline.identity.scopeKey = "global";

    unknown(
      id,z,"COMPARISON_SCOPE_OR_ENTITY_MISMATCH",
    );

    const w = comparison(20,40);

    w.current.identity.entityKey = "different";
    w.baseline.identity.entityKey = "different";

    unknown(
      id,w,"COMPARISON_SCOPE_OR_ENTITY_MISMATCH",
    );
  }
});

test("06 latency and current configuration conditions",()=>{
  yes("Q03",latency(30,30,60000.5));
  no("Q03",latency(30,30,60000));

  unknown(
    "Q03",latency(29,29,90000),
    "INSUFFICIENT_SAMPLE",
  );

  unknown(
    "Q03",latency(30,31,90000),
    "INSUFFICIENT_LATENCY_COVERAGE",
  );

  yes("C01",config(1,0,0,0));
  yes("C01",config(1,1,0,1));

  no("C01",config(1,1,1,0));
  no("C01",config(0,0,0,0));

  unknown(
    "C01",config(1,1,0,0),
    "INCOMPLETE_CONFIGURATION",
  );

  unknown(
    "C01",config(1,1,1,1),
    "INCOMPLETE_CONFIGURATION",
  );
});

test("07 partial evidence cannot establish unsupported absence",()=>{
  const observed = yes(
    "W01",fact(partial(1)),
  );

  assert.deepEqual(
    observed.sourceReasons,["PARTIAL_SOURCE"],
  );

  unknown(
    "W01",fact(partial(0)),
    "UNVERIFIED_OBSERVATION",
  );

  unknown(
    "U02",fact(partial(1)),
    "LOWER_BOUND_CANNOT_EXCLUDE_CONDITION",
  );

  yes("U02",fact(partial(2)));

  unknown(
    "U01",absence(partial(0)),
    "UNVERIFIED_OBSERVATION",
  );

  unknown(
    "U01",absence(0,29),
    "INCOMPLETE_OBSERVATION_WINDOW",
  );

  unknown(
    "IA02",cohort(partial(20),20),
    "UNVERIFIED_OBSERVATION",
  );

  const recordedCohort = yes(
    "S03",
    cohort(
      partial(6,COMPLETE,true),
      partial(20,COMPLETE,true),
    ),
  );

  assert.deepEqual(
    recordedCohort.sourceReasons,
    ["PARTIAL_SOURCE"],
  );
});

test("08 unavailable evidence is distinct from a valid observed zero",()=>{
  for(const id of [
    "Q01","Q02","C02","M01","M02","W01","W02","W03",
  ]) {
    const absent = no(id,fact(0));
    const unavailable = unknown(
      id,fact(missing()),
      "UNVERIFIED_OBSERVATION",
    );

    assert.equal(
      absent.evidenceValues.observedCount,0,
    );

    assert.equal(unavailable.evidenceValues,null);

    assert.deepEqual(
      unavailable.sourceReasons,["NO_DATA"],
    );

    assert.equal(absent.identity,unavailable.identity);
  }

  unknown(
    "IA02",cohort(missing(),20),
    "UNVERIFIED_OBSERVATION",
  );
});

test("09 stable family scope identity and global-only separation",()=>{
  const attention = yes("IA01",cohort(2,20));
  const critical = yes("IA02",cohort(6,20));

  assert.equal(attention.identity,critical.identity);
  assert.notEqual(attention.severity,critical.severity);

  const a = run("W01",fact(1));
  const b = run(
    "W01",fact(1),
    {kind:"store",storeId:OTHER},
  );

  const c = run(
    "W01",fact(1,"global"),
    {kind:"global"},
  );

  const d = run(
    "W01",fact(1),STORE_SCOPE,"different_entity",
  );

  assert.equal(
    new Set([
      a.identity,b.identity,c.identity,d.identity,
    ]).size,
    4,
  );

  unknown("S02",fact(1),"RULE_SCOPE_MISMATCH");

  yes("S02",fact(1,"global"),{kind:"global"});

  unknown(
    "U01",
    {...absence(0),scopeKind:"global"},
    "RULE_SCOPE_MISMATCH",
    {kind:"global"},
  );

  unknown(
    "W01",fact(1,"global"),
    "RULE_SCOPE_MISMATCH",
  );

  assert.throws(
    ()=>run("W01",fact(1),{kind:"store",storeId:"bad"}),
    /INVALID_INSIGHT_SCOPE/,
  );

  assert.throws(
    ()=>run("W01",fact(1),STORE_SCOPE,""),
    /INVALID_INSIGHT_ENTITY_KEY/,
  );

  assert.throws(
    ()=>run("UNKNOWN",fact(1)),
    /UNKNOWN_INSIGHT_RULE/,
  );
});

test("10 deterministic immutable decisions without operational effects",()=>{
  const evidence = cohort(6,20);

  const before = JSON.stringify(evidence);

  const first = run("IA02",evidence);
  const second = run("IA02",evidence);

  assert.deepEqual(first,second);
  assert.equal(JSON.stringify(evidence),before);

  for(const item of [
    first,
    first.scope,
    first.sourceReasons,
    first.evidenceValues,
  ]) {
    assert.equal(Object.isFrozen(item),true);
  }

  assert.equal(Object.isFrozen(STORE_SCOPE),false);

  assert.equal(first.catalogVersion,1);
  assert.equal(first.ruleVersion,1);

  assert.equal(first.evidenceValues.numerator,6);
  assert.equal(first.evidenceValues.denominator,20);
  assert.equal(first.evidenceValues.observedPercent,30);

  for(const forbidden of [
    "resolved",
    "normalized",
    "executeAction",
    "retry",
    "delivery",
  ]) {
    assert.equal(
      Object.hasOwn(first,forbidden),
      false,
    );
  }

  const noLongerTriggered = no("IA02",cohort(0,20));

  assert.equal(
    noLongerTriggered.identity,first.identity,
  );

  assert.equal(
    Object.hasOwn(noLongerTriggered,"resolved"),
    false,
  );
});
