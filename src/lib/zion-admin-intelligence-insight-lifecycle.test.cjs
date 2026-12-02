"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const ts=require("typescript");

const previousLoader=require.extensions[".ts"];

let history,engine,lifecycle,catalog;

try {
  require.extensions[".ts"]=(mod,filename)=>{
    const result=ts.transpileModule(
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
      (result.diagnostics||[]).filter(
        d=>d.category===ts.DiagnosticCategory.Error
      ).length,
      0,
    );

    mod._compile(result.outputText,filename);
  };

  history=require(
    "./zion-admin-intelligence-insight-history.ts"
  );

  engine=require(
    "./zion-admin-intelligence-insight-engine.ts"
  );

  lifecycle=require(
    "./zion-admin-intelligence-insight-lifecycle.ts"
  );

  catalog=require(
    "./zion-admin-intelligence-insight-rules.ts"
  );
} finally {
  if(previousLoader) {
    require.extensions[".ts"]=previousLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const advance=lifecycle.advanceInsightLifecycle;

const G={kind:"global"};

const A={
  kind:"store",
  storeId:"00000000-0000-4000-8000-000000000001",
};

const B={
  kind:"store",
  storeId:"00000000-0000-4000-8000-000000000002",
};

const clocks=[
  "2026-11-28T09:00:00.000000Z",
  "2026-11-28T10:00:00.000000Z",
  "2026-11-28T11:00:00.000000Z",
  "2026-11-29T09:00:00.000000Z",
  "2026-11-30T09:00:00.000000Z",
  "2026-12-01T09:00:00.000000Z",
  "2026-12-02T09:00:00.000000Z",
];

function metric(
  value,
  proof="complete_defined_population",
  availability="available",
  reason=null,
) {
  return {
    metric:{value,availability,reason},
    proof,
  };
}

function missing() {
  return metric(
    null,"unverified","unavailable","NO_TEST_EVIDENCE",
  );
}

function fact(value,scope=G) {
  return {
    ruleId:"Q01",
    scope,
    entityKey:"human_commitments",
    evidence:{
      kind:"observed_positive_fact",
      scopeKind:scope.kind,
      fact:typeof value==="number"
        ? metric(value)
        : value,
    },
  };
}

function cohort(ruleId,n,d,scope=G) {
  return {
    ruleId,
    scope,
    entityKey:"sales_explicit_type",
    evidence:{
      kind:"sufficient_observed_cohort",
      scopeKind:scope.kind,
      numerator:metric(n),
      denominator:metric(d),
    },
  };
}

function ai(n,d,scope=G) {
  return ["IA01","IA02"].map(
    id=>cohort(id,n,d,scope),
  );
}

function plan(inputs,index,prior=null,scope=G) {
  return history.planInsightHistory(
    {
      ...engine.evaluateInsightEvidenceBatch(inputs),
      scope,
      asOf:clocks[index],
      evaluatedNuclei:
        engine.INSIGHT_ENGINE_POLICY.requiredNuclei,
      comparedNuclei:
        engine.INSIGHT_ENGINE_POLICY.comparativeNuclei,
    },
    prior===null ? [] : [prior.head],
  );
}

function step(inputs,index,prior=null,scope=G) {
  const p=plan(inputs,index,prior,scope);

  assert.equal(p.changes.length,1);

  const change=p.changes[0];

  const reduced=advance(
    change,
    prior?.lifecycle??null,
  );

  return {
    head:change.next,
    change,
    ...reduced,
  };
}

test("01 initial problem and complete negative evidence",()=>{
  const first=step([fact(1)],0);
  const clear=step([fact(0)],1,first);

  assert.equal(first.lifecycle.status,"active");
  assert.equal(first.transition,null);
  assert.equal(clear.lifecycle.status,"normalized");
  assert.equal(clear.transition,"normalized");
  assert.equal(clear.lifecycle.lastNormalizedAt,clocks[1]);
  assert.equal(clear.lifecycle.recurrenceCount,0);
  assert.equal(clear.lifecycle.lastRecurredAt,null);

  assert.equal(
    clear.head.lastTriggeredAt,
    first.head.lastTriggeredAt,
  );

  assert.equal(
    clear.head.firstIdentifiedAt,
    first.head.firstIdentifiedAt,
  );
});

test("02 real recurrence and repeated complete cycles",()=>{
  const first=step([fact(1)],0);
  const clear=step([fact(0)],1,first);
  const again=step([fact(1)],2,clear);
  const persistent=step([fact(2)],3,again);
  const secondClear=step([fact(0)],4,persistent);
  const secondReturn=step([fact(1)],5,secondClear);

  assert.equal(again.transition,"recurring");
  assert.equal(again.lifecycle.recurrenceCount,1);
  assert.equal(again.lifecycle.lastRecurredAt,clocks[2]);
  assert.equal(persistent.transition,null);
  assert.equal(persistent.lifecycle.recurrenceCount,1);
  assert.equal(secondClear.transition,"normalized");
  assert.equal(secondReturn.transition,"recurring");
  assert.equal(secondReturn.lifecycle.recurrenceCount,2);

  assert.equal(
    secondReturn.lifecycle.lastNormalizedAt,
    clocks[4],
  );

  assert.equal(
    secondReturn.lifecycle.lastRecurredAt,
    clocks[5],
  );

  assert.equal(
    secondReturn.head.identity,
    first.head.identity,
  );
});

test("03 unknown and incomplete coverage never resolve active problems",()=>{
  const first=step([fact(1)],0);
  const unknown=step([fact(missing())],1,first);

  const partial=step(
    [fact(metric(0,"observed_lower_bound"))],
    2,unknown,
  );

  const positive=step([fact(1)],3,partial);

  for(const item of [unknown,partial,positive]) {
    assert.equal(item.lifecycle.status,"active");
    assert.equal(item.transition,null);
    assert.equal(item.lifecycle.recurrenceCount,0);
    assert.equal(item.lifecycle.lastNormalizedAt,null);
  }

  assert.equal(
    partial.change.event.evolution,
    "evidence_insufficient",
  );
});

test("04 uncertainty after proven normalization preserves proof",()=>{
  const first=step([fact(1)],0);
  const clear=step([fact(0)],1,first);
  const unknown=step([fact(missing())],2,clear);

  assert.equal(unknown.lifecycle.status,"normalized");
  assert.equal(unknown.transition,null);
  assert.equal(
    unknown.lifecycle.lastNormalizedAt,
    clocks[1],
  );

  const again=step([fact(1)],3,unknown);

  assert.equal(again.transition,"recurring");
  assert.equal(again.lifecycle.recurrenceCount,1);
});

test("05 whole AI family and severity evolution remain distinct",()=>{
  const first=step(ai(3,20),0);
  const critical=step(ai(7,20),1,first);
  const improved=step(ai(3,20),2,critical);
  const insufficient=step(ai(0,5),3,improved);
  const clear=step(ai(1,20),4,insufficient);
  const recurrence=step(ai(7,20),5,clear);

  assert.equal(critical.change.event.evolution,"aggravated");
  assert.equal(improved.change.event.evolution,"improved");

  for(const item of [critical,improved,insufficient]) {
    assert.equal(item.lifecycle.status,"active");
    assert.equal(item.transition,null);
    assert.equal(item.lifecycle.recurrenceCount,0);
  }

  assert.equal(clear.transition,"normalized");
  assert.equal(recurrence.transition,"recurring");
  assert.equal(recurrence.head.lastTriggeredSeverity,"critical");
  assert.equal(recurrence.lifecycle.recurrenceCount,1);
});

test("06 same-day suppression and exact replay never inflate counters",()=>{
  const first=step([fact(1)],0);

  const identical=step([fact(1)],1,first);

  assert.equal(identical.change.event,null);
  assert.equal(identical.transition,null);

  const replay=plan([fact(1)],1,identical);

  assert.equal(replay.changes.length,0);
  assert.equal(replay.counts.exactReplays,1);

  const clear=step([fact(0)],2,identical);
  const repeatedClear=step([fact(0)],3,clear);

  assert.equal(clear.transition,"normalized");
  assert.equal(repeatedClear.transition,null);
  assert.equal(
    repeatedClear.lifecycle.lastNormalizedAt,
    clocks[2],
  );
  assert.equal(repeatedClear.lifecycle.recurrenceCount,0);
});

test("07 absent identities and independent stores cannot close problems",()=>{
  const a=step([fact(1,A)],0,null,A);
  const b=step([fact(1,B)],0,null,B);

  assert.notEqual(a.head.identity,b.head.identity);

  const absent=plan([],1,a,A);

  assert.equal(absent.changes.length,0);
  assert.deepEqual(
    absent.unobservedPreviousIdentities,
    [a.head.identity],
  );

  assert.equal(plan([fact(0)],0).changes.length,0);

  const clearA=step([fact(0,A)],1,a,A);

  assert.equal(clearA.lifecycle.status,"normalized");
  assert.equal(b.lifecycle.status,"active");

  assert.throws(
    ()=>advance(clearA.change,b.lifecycle),
    /PREVIOUS_LIFECYCLE_VERSION_MISMATCH/,
  );
});

test("08 positive families retain history without problem transitions",()=>{
  const first=step([cohort("IA03",50,50)],0);
  const lower=step([cohort("IA03",45,50)],1,first);
  const again=step([cohort("IA03",50,50)],2,lower);

  for(const item of [first,lower,again]) {
    assert.equal(item.lifecycle.status,"not_applicable");
    assert.equal(item.lifecycle.recurrenceCount,0);
    assert.equal(item.lifecycle.lastNormalizedAt,null);
    assert.equal(item.lifecycle.lastRecurredAt,null);
    assert.equal(item.transition,null);
  }

  const families=new Map();

  for(const rule of catalog.INSIGHT_RULES) {
    const key=JSON.stringify([rule.nucleusId,rule.family]);

    if(!families.has(key)) families.set(key,[]);

    families.get(key).push(rule.severity);
  }

  assert.equal(families.size,20);

  assert.equal(
    [...families.values()].filter(severities=>
      severities.every(
        s=>s==="attention" || s==="critical"
      )
    ).length,
    15,
  );
});

test("09 malformed prior state and forged transitions fail closed",()=>{
  const first=step([fact(1)],0);
  const clear=step([fact(0)],1,first);

  assert.throws(
    ()=>advance(clear.change,null),
    /LIFECYCLE_INPUT_MISMATCH/,
  );

  assert.throws(
    ()=>advance(clear.change,{
      ...first.lifecycle,
      recurrenceCount:1,
    }),
    /INVALID_RECURRENCE_COUNTER/,
  );

  assert.throws(
    ()=>advance(clear.change,{
      ...first.lifecycle,
      latestObservedAt:clocks[2],
    }),
    /PREVIOUS_LIFECYCLE_VERSION_MISMATCH/,
  );

  assert.throws(
    ()=>advance({
      ...clear.change,
      event:null,
    },first.lifecycle),
    /TRANSITION_WITHOUT_HISTORY_EVENT/,
  );

  const a=step(ai(7,20),0);
  const b=step(ai(1,20),1,a);

  const forged=structuredClone(b.change);

  forged.next.latestObservation.evaluations.pop();

  assert.throws(
    ()=>advance(forged,a.lifecycle),
    /INCOMPLETE_OR_INVALID_PROBLEM_FAMILY/,
  );
});

test("10 deterministic immutable non-operational contract",()=>{
  const first=step([fact(1)],0);

  const clear=step([fact(0)],1,first);

  const before=JSON.stringify(first.lifecycle);

  const repeated=advance(
    clear.change,
    first.lifecycle,
  );

  assert.deepEqual(repeated,{
    lifecycle:clear.lifecycle,
    transition:clear.transition,
  });

  assert.equal(
    JSON.stringify(first.lifecycle),
    before,
  );

  assert.equal(Object.isFrozen(repeated),true);
  assert.equal(Object.isFrozen(repeated.lifecycle),true);

  const policy=lifecycle.INSIGHT_LIFECYCLE_POLICY;

  assert.equal(policy.productionWiringEnabled,false);
  assert.equal(policy.persistenceEnabled,false);
  assert.equal(policy.paidAiRequired,false);
  assert.equal(policy.automaticOperationalActions,false);

  const source=fs.readFileSync(
    require.resolve(
      "./zion-admin-intelligence-insight-lifecycle.ts"
    ),
    "utf8",
  );

  assert.doesNotMatch(
    source,
    /process\.env|createClient\(|fetch\(|\.from\(|setInterval\(/,
  );

  console.log("EVIDENCE|PURE_LIFECYCLE_CONTRACT|PASS");
  console.log("EVIDENCE|CANONICAL_HISTORY_REUSED|PASS");
  console.log("EVIDENCE|NORMALIZATION_RECURRENCE_DISTINCT|PASS");
  console.log("LIMITATION|PERSISTENCE_NOT_YET_INTEGRATED");
});
