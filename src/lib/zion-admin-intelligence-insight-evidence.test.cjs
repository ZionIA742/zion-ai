"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

const previous = require.extensions[".ts"];

let assess;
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

  assess = require(
    "./zion-admin-intelligence-insight-evidence.ts"
  ).assessInsightEvidence;

  rules = require(
    "./zion-admin-intelligence-insight-rules.ts"
  ).INSIGHT_RULES;

} finally {
  if(previous) require.extensions[".ts"] = previous;
  else delete require.extensions[".ts"];
}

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

const missing = () => number(
  null,"unavailable","unverified","NO_EVIDENCE",
);

const partial = (value,proof=COMPLETE,sourceOnly=false) =>
  number(
    value,"partial",proof,
    "RECORDED_SOURCE_LIMITATION",sourceOnly,
  );

function yes(id,input) {
  const result = assess(id,input);

  assert.equal(result.eligible,true,id);
  assert.equal(
    result.reason,"SUFFICIENT_DEFINED_EVIDENCE",id,
  );

  return result;
}

function no(id,input,reason) {
  const result = assess(id,input);

  assert.equal(result.eligible,false,id);
  assert.equal(result.reason,reason,id);

  return result;
}

function fact(value,scopeKind="store") {
  return {
    scopeKind,
    kind:"observed_positive_fact",
    fact:value,
  };
}

function absence(value,days) {
  return {
    scopeKind:"store",
    kind:"verified_observed_absence",
    count:value,
    observedCompletedDays:days,
  };
}

function cohort(n,d) {
  return {
    scopeKind:"store",
    kind:"sufficient_observed_cohort",
    numerator:n,
    denominator:d,
  };
}

const identity = () => ({
  scopeKey:"store:synthetic",
  entityKey:"canonical_entity",
  sourceKey:"canonical_source",
  populationKey:"verified_population",
  semanticsKey:"contract_v1",
});

function comparison(baseline=20,current=25) {
  return {
    scopeKind:"store",
    kind:"verified_comparable_cohorts",
    completedThroughExclusive:"2026-12-01",
    baseline:{
      identity:identity(),
      startDate:"2026-10-02",
      endDateExclusive:"2026-11-01",
      count:number(baseline),
    },
    current:{
      identity:identity(),
      startDate:"2026-11-01",
      endDateExclusive:"2026-12-01",
      count:number(current),
    },
  };
}

function config(activity,total,enabled,disabled) {
  return {
    scopeKind:"store",
    kind:"verified_current_configuration",
    activity:number(activity),
    total:number(total),
    enabled:number(enabled),
    disabled:number(disabled),
  };
}

function latency(samples,eligible,p95=61000) {
  return {
    scopeKind:"store",
    kind:"verified_latency_sample_coverage",
    samples:number(samples),
    eligible:number(eligible),
    percentileMs:number(p95),
  };
}

test("01 all 21 catalog rules dispatch to their exact evidence gate",()=>{
  for(const rule of rules) {
    let input;

    switch(rule.evidenceGate) {
      case "observed_positive_fact":
        input = fact(
          number(2),
          rule.scope==="global" ? "global" : "store",
        );
        break;

      case "verified_observed_absence":
        input = absence(number(0),30);
        break;

      case "sufficient_observed_cohort":
        input = cohort(
          number(20),
          number(rule.thresholds.minimumSamples),
        );
        break;

      case "verified_comparable_cohorts":
        input = comparison();
        break;

      case "verified_current_configuration":
        input = config(1,0,0,0);
        break;

      case "verified_latency_sample_coverage":
        input = latency(30,30);
        break;

      default:
        assert.fail(rule.id);
    }

    yes(rule.id,input);
  }

  assert.equal(rules.length,21);
});

test("02 fail closed on wrong scope or evidence kind",()=>{
  no(
    "S02",fact(number(1),"store"),
    "RULE_SCOPE_MISMATCH",
  );

  no(
    "U01",{...absence(number(0),30),scopeKind:"global"},
    "RULE_SCOPE_MISMATCH",
  );

  no(
    "IA01",fact(number(1)),
    "RULE_EVIDENCE_KIND_MISMATCH",
  );

  no(
    "W01",fact(number(1),"other"),
    "RULE_SCOPE_MISMATCH",
  );

  no("W01",null,"RULE_SCOPE_MISMATCH");

  assert.throws(
    ()=>assess("UNKNOWN",fact(number(1))),
    /UNKNOWN_INSIGHT_RULE/,
  );
});

test("03 positive lower bounds do not establish absence",()=>{
  for(const id of [
    "Q01","Q02","C02","S01","M01","M02",
    "W01","W02","W03",
  ]) {
    yes(id,fact(number(1)));

    yes(id,fact(number(0)));

    const r = yes(id,fact(partial(1,LOWER)));

    assert.deepEqual(
      r.sourceReasons,
      ["RECORDED_SOURCE_LIMITATION"],
    );

    no(
      id,fact(partial(0,LOWER)),
      "UNVERIFIED_OBSERVATION",
    );

    no(
      id,fact(missing()),
      "UNVERIFIED_OBSERVATION",
    );

    no(
      id,fact(number(10,"available","unverified")),
      "UNVERIFIED_OBSERVATION",
    );
  }
});

test("04 absence requires full defined observation",()=>{
  yes("U01",absence(number(0),30));

  for(const days of [0,29,31,NaN,-1,29.5]) {
    no(
      "U01",absence(number(0),days),
      "INCOMPLETE_OBSERVATION_WINDOW",
    );
  }

  no(
    "U01",absence(partial(0,LOWER),30),
    "UNVERIFIED_OBSERVATION",
  );

  no(
    "U01",absence(missing(),30),
    "UNVERIFIED_OBSERVATION",
  );

  // Evidence can be sufficient to decide not to trigger.
  yes("U01",absence(number(5),30));
});

test("05 exact AI and OTP minimum sample boundaries",()=>{
  for(const [id,min] of [
    ["IA01",20],
    ["IA02",20],
    ["IA03",50],
    ["S03",20],
  ]) {
    no(
      id,cohort(number(1),number(min-1)),
      "INSUFFICIENT_SAMPLE",
    );

    yes(id,cohort(number(1),number(min)));
    yes(id,cohort(number(0),number(min)));
    yes(id,cohort(number(min),number(min)));

    no(
      id,cohort(number(0),number(0)),
      "INSUFFICIENT_SAMPLE",
    );
  }
});

test("06 reject invalid numerical evidence and impossible cohorts",()=>{
  for(const n of [
    -1,NaN,Infinity,1.5,
    Number.MAX_SAFE_INTEGER+1,
    "20",
  ]) {
    no(
      "IA01",cohort(number(n),number(20)),
      "UNVERIFIED_OBSERVATION",
    );
  }

  no(
    "IA01",cohort(number(21),number(20)),
    "INVALID_COHORT",
  );

  no(
    "IA01",cohort(missing(),number(20)),
    "UNVERIFIED_OBSERVATION",
  );

  no(
    "IA01",cohort(
      number(1,"available",COMPLETE,"INVALID"),
      number(20),
    ),
    "UNVERIFIED_OBSERVATION",
  );
});

test("07 partial cohort coverage must be explicitly certified",()=>{
  no(
    "S03",cohort(partial(10),partial(20)),
    "UNVERIFIED_OBSERVATION",
  );

  no(
    "S03",cohort(
      partial(10,LOWER,true),
      number(20),
    ),
    "UNVERIFIED_OBSERVATION",
  );

  const accepted = yes(
    "S03",
    cohort(
      partial(10,COMPLETE,true),
      partial(20,COMPLETE,true),
    ),
  );

  assert.deepEqual(
    accepted.sourceReasons,
    ["RECORDED_SOURCE_LIMITATION"],
  );

  no(
    "S03",cohort(
      number(10,"partial",COMPLETE,null,true),
      number(20),
    ),
    "UNVERIFIED_OBSERVATION",
  );
});

test("08 comparison baseline thresholds and observed zero",()=>{
  for(const id of ["U03","C03","M03"]) {
    no(
      id,comparison(19,25),
      "INSUFFICIENT_BASELINE",
    );

    no(
      id,comparison(0,25),
      "INSUFFICIENT_BASELINE",
    );

    yes(id,comparison(20,25));
    yes(id,comparison(20,0));

    const input = comparison();

    input.current.count = missing();

    no(
      id,input,"UNVERIFIED_OBSERVATION",
    );
  }
});

test("09 comparison requires matching identities and completed periods",()=>{
  for(const key of [
    "scopeKey","entityKey","sourceKey",
    "populationKey","semanticsKey",
  ]) {
    const input = comparison();

    input.current.identity[key] += "_different";

    no("U03",input,"INCOMPARABLE_IDENTITY");
  }

  for(const change of [
    x=>x.current.startDate="2026-11-02",
    x=>x.baseline.endDateExclusive="2026-10-31",
    x=>x.current.endDateExclusive="2026-12-02",
    x=>x.completedThroughExclusive="2026-12-02",
    x=>x.current.startDate="2026-02-30",
    x=>x.current.startDate="2026-1-01",
  ]) {
    const input = comparison();

    change(input);

    no("M03",input,"INCOMPARABLE_PERIOD");
  }

  const input = comparison();

  input.baseline.count = partial(20,LOWER);

  no("C03",input,"UNVERIFIED_OBSERVATION");
});

test("10 latency samples and complete eligible cohort",()=>{
  no(
    "Q03",latency(29,29),
    "INSUFFICIENT_SAMPLE",
  );

  no(
    "Q03",latency(30,31),
    "INSUFFICIENT_LATENCY_COVERAGE",
  );

  no(
    "Q03",latency(31,30),
    "INVALID_COHORT",
  );

  yes("Q03",latency(30,30));
  yes("Q03",latency(30,30,60000));
  yes("Q03",latency(30,30,60000.5));

  // Sufficiency is deliberately independent
  // from the future classification threshold.
  yes("Q03",latency(30,30,0));

  no(
    "Q03",latency(30,30,-1),
    "UNVERIFIED_OBSERVATION",
  );

  const input = latency(30,30);
  input.percentileMs = missing();

  no("Q03",input,"UNVERIFIED_OBSERVATION");
});

test("11 configuration absence is distinct from unknown state",()=>{
  yes("C01",config(10,0,0,0));
  yes("C01",config(10,1,0,1));
  yes("C01",config(10,1,1,0));

  no(
    "C01",config(10,1,0,0),
    "INCOMPLETE_CONFIGURATION",
  );

  no(
    "C01",config(10,1,1,1),
    "INCOMPLETE_CONFIGURATION",
  );

  const input = config(10,0,0,0);

  input.total = missing();

  no("C01",input,"UNVERIFIED_OBSERVATION");

  input.total = number(0);
  input.activity = partial(1,LOWER);

  yes("C01",input);

  input.activity = partial(0,LOWER);

  no("C01",input,"UNVERIFIED_OBSERVATION");
});

test("12 deterministic immutable decisions without classification",()=>{
  const input = cohort(
    partial(10,COMPLETE,true),
    number(20),
  );

  const before = JSON.stringify(input);

  const first = assess("IA01",input);
  const second = assess("IA01",input);

  assert.deepEqual(first,second);
  assert.equal(JSON.stringify(input),before);

  assert.equal(Object.isFrozen(first),true);
  assert.equal(Object.isFrozen(first.sourceReasons),true);

  assert.deepEqual(
    Object.keys(first).sort(),
    ["eligible","reason","sourceReasons"],
  );

  assert.equal(
    Object.hasOwn(first,"triggered"),false,
  );

  assert.equal(
    Object.hasOwn(first,"severity"),false,
  );

  assert.equal(
    Object.hasOwn(first,"resolved"),false,
  );

  // Critical and attention use the same evidence gate.
  assert.deepEqual(
    assess("IA01",input),
    assess("IA02",input),
  );
});
