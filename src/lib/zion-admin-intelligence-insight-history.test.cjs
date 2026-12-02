"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

const previousLoader =
  require.extensions[".ts"];

let history;
let engine;

try {
  require.extensions[".ts"] =
    (mod,filename)=>{
      const result = ts.transpileModule(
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
          d=>d.category===
            ts.DiagnosticCategory.Error,
        ).length,
        0,
      );

      mod._compile(
        result.outputText,filename,
      );
    };

  history = require(
    "./zion-admin-intelligence-insight-history.ts"
  );

  engine = require(
    "./zion-admin-intelligence-insight-engine.ts"
  );

} finally {
  if(previousLoader) {
    require.extensions[".ts"] =
      previousLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const plan = history.planInsightHistory;

const A = {
  kind:"store",
  storeId:"00000000-0000-4000-8000-000000000001",
};

const B = {
  kind:"store",
  storeId:"00000000-0000-4000-8000-000000000002",
};

const G = {kind:"global"};

const D1 = "2026-12-01T09:00:00.000000Z";
const D2 = "2026-12-02T09:00:00.000000Z";
const D3 = "2026-12-03T09:00:00.000000Z";

function metric(n) {
  return {
    metric:{
      value:n,
      availability:"available",
      reason:null,
    },
    proof:"complete_defined_population",
  };
}

function missing() {
  return {
    metric:{
      value:null,
      availability:"unavailable",
      reason:"NO_TEST_EVIDENCE",
    },
    proof:"unverified",
  };
}

function fact(
  id,n,scope=A,
  entity="human_commitments",
) {
  return {
    ruleId:id,
    scope,
    entityKey:entity,
    evidence:{
      kind:"observed_positive_fact",
      scopeKind:scope.kind,
      fact:typeof n==="number"
        ? metric(n)
        : n,
    },
  };
}

function ai(n,d,scope=A) {
  return ["IA01","IA02"].map(
    ruleId=>({
      ruleId,
      scope,
      entityKey:"sales_explicit_type",
      evidence:{
        kind:"sufficient_observed_cohort",
        scopeKind:scope.kind,
        numerator:metric(n),
        denominator:metric(d),
      },
    }),
  );
}

/**
 * Real approved batch engine with a synthetic
 * trusted run envelope.
 */
function run(inputs,clock=D1,scope=A) {
  return Object.freeze({
    ...engine.evaluateInsightEvidenceBatch(
      inputs,
    ),
    scope,
    asOf:clock,
    evaluatedNuclei:
      engine.INSIGHT_ENGINE_POLICY.requiredNuclei,
    comparedNuclei:
      engine.INSIGHT_ENGINE_POLICY.comparativeNuclei,
  });
}

function heads(output) {
  return output.changes.map(
    change=>change.next,
  );
}

function only(output) {
  assert.equal(output.changes.length,1);
  return output.changes[0];
}

test("01 initial finding preserves exact identity and original evidence",()=>{
  const r = run([fact("Q01",1)]);

  const p = plan(r,[]);

  const change = only(p);

  assert.equal(
    change.identity,r.insights[0].identity,
  );

  assert.equal(
    change.expectedLatestObservedAt,null,
  );

  assert.equal(
    change.event.evolution,"new",
  );

  assert.equal(
    change.next.firstIdentifiedAt,D1,
  );

  assert.equal(
    change.next.lastTriggeredAt,D1,
  );

  assert.equal(
    change.next.lastTriggeredSeverity,
    "attention",
  );

  assert.deepEqual(
    change.event.observation
      .presentation.classification,
    r.insights[0],
  );

  assert.equal(p.counts.newIdentities,1);
  assert.equal(p.counts.appendedEvents,1);

  assert.equal(
    change.event.observation
      .presentation.recommendation
      .automaticExecution,
    false,
  );
});

test("02 exact replay is idempotent across global and individual origin",()=>{
  const input = fact("Q01",1);

  const global = plan(
    run([input],D1,G),[],
  );

  const individual = plan(
    run([input],D1,A),
    heads(global),
  );

  assert.equal(
    individual.counts.exactReplays,1,
  );

  assert.equal(
    individual.counts.headUpdates,0,
  );

  assert.equal(
    individual.counts.appendedEvents,0,
  );

  const equivalentClock = plan(
    run(
      [input],
      "2026-12-01T06:00:00-03:00",
    ),
    heads(global),
  );

  assert.equal(
    equivalentClock.counts.exactReplays,
    1,
  );

  console.log(
    "EVIDENCE|CROSS_ORIGIN_REPLAY_DEDUPLICATION|PASS",
  );
});

test("03 identical same-day evidence advances head without new event",()=>{
  const r = run([fact("Q01",1)]);

  const first = plan(r,[]);

  const clock =
    "2026-12-01T12:00:00.000000Z";

  const second = plan(
    run([fact("Q01",1)],clock),
    heads(first),
  );

  const change = only(second);

  assert.equal(change.event,null);

  assert.equal(
    change.expectedLatestObservedAt,D1,
  );

  assert.equal(
    change.next.latestObservedAt,clock,
  );

  assert.equal(
    change.next.lastTriggeredAt,clock,
  );

  assert.equal(
    change.next.firstIdentifiedAt,D1,
  );

  assert.equal(
    second.counts.sameDayEventsSuppressed,1,
  );
});

test("04 same-day relevant evidence changes are retained",()=>{
  const first = plan(
    run([fact("Q01",1)]),[],
  );

  const next = plan(
    run(
      [fact("Q01",2)],
      "2026-12-01T10:00:00.000000Z",
    ),
    heads(first),
  );

  assert.equal(
    only(next).event.evolution,
    "persistent",
  );

  assert.equal(
    only(next).event.observation
      .presentation.classification
      .evidenceValues.observedCount,
    2,
  );

  assert.equal(next.counts.appendedEvents,1);
  assert.equal(next.counts.newIdentities,0);

  assert.equal(
    only(next).identity,
    only(first).identity,
  );
});

test("05 new Sao Paulo calendar day preserves persistent observation",()=>{
  const first = plan(
    run(
      [fact("Q01",1)],
      "2026-12-02T02:59:59.999999Z",
    ),
    [],
  );

  const second = plan(
    run(
      [fact("Q01",1)],
      "2026-12-02T03:00:00.000000Z",
    ),
    heads(first),
  );

  assert.equal(
    first.observedDay,"2026-12-01",
  );

  assert.equal(
    second.observedDay,"2026-12-02",
  );

  assert.equal(
    only(second).event.evolution,
    "persistent",
  );

  assert.equal(second.counts.newIdentities,0);
  assert.equal(second.counts.appendedEvents,1);

  console.log(
    "EVIDENCE|SAO_PAULO_DAY_BOUNDARY|PASS",
  );
});

test("06 attention critical improvement use one family identity",()=>{
  const first = plan(
    run(ai(2,20)),[],
  );

  const critical = plan(
    run(
      ai(7,20),
      "2026-12-01T12:00:00.000000Z",
    ),
    heads(first),
  );

  const improved = plan(
    run(ai(3,20),D2),
    heads(critical),
  );

  const one = only(first);
  const two = only(critical);
  const three = only(improved);

  assert.equal(
    new Set([
      one.identity,
      two.identity,
      three.identity,
    ]).size,
    1,
  );

  assert.equal(
    two.event.evolution,"aggravated",
  );

  assert.equal(
    two.next.lastTriggeredSeverity,
    "critical",
  );

  assert.equal(
    three.event.evolution,"improved",
  );

  assert.equal(
    three.next.lastTriggeredSeverity,
    "attention",
  );

  assert.equal(
    three.next.firstIdentifiedAt,D1,
  );

  assert.equal(
    two.event.observation.evaluations.length,
    2,
  );

  console.log(
    "EVIDENCE|AI_FAMILY_EVOLUTION|PASS",
  );
});

test("07 insufficient evidence never resolves history and complete negative normalizes",()=>{
  const first = plan(
    run(ai(7,20)),[],
  );

  const insufficient = plan(
    run(ai(1,2),D2),
    heads(first),
  );

  const a = only(insufficient);

  assert.equal(
    a.event.evolution,
    "evidence_insufficient",
  );

  assert.equal(
    a.next.lastTriggeredSeverity,
    "critical",
  );

  assert.equal(a.next.lastTriggeredAt,D1);

  const notTriggered = plan(
    run(ai(0,20),D3),
    heads(insufficient),
  );

  const b = only(notTriggered);

  assert.equal(
    b.event.evolution,"normalized",
  );

  assert.equal(
    b.next.lastTriggeredSeverity,
    "critical",
  );

  assert.equal(b.next.lastTriggeredAt,D1);
  assert.equal(b.next.lifecycle.status,"normalized");
  assert.equal(a.next.lifecycle.status,"active");

  assert.equal(
    b.next.latestObservation
      .presentation.recommendation,
    null,
  );

  assert.equal(
    notTriggered.policy.normalizationEnabled,
    true,
  );

  assert.equal(
    notTriggered.policy.recurrenceEnabled,
    true,
  );

  console.log(
    "EVIDENCE|NO_UNSUPPORTED_NORMALIZATION|PASS",
  );
});

test("08 non-findings never create identities and missing entities remain unchanged",()=>{
  const first = plan(
    run([fact("Q01",1)]),[],
  );

  const result = plan(
    run([
      fact(
        "Q02",missing(),A,"human_control",
      ),
      fact(
        "W01",0,A,"whatsapp_inbox_claimable",
      ),
    ],D2),
    heads(first),
  );

  assert.equal(result.changes.length,0);

  assert.equal(
    result.counts.untrackedNonFindings,2,
  );

  assert.deepEqual(
    result.unobservedPreviousIdentities,
    [only(first).identity],
  );

  const observed = plan(
    run([fact("Q01",missing())],D2),
    heads(first),
  );

  assert.deepEqual(
    only(observed).next.latestObservation
      .presentation.classification.sourceReasons,
    ["NO_TEST_EVIDENCE"],
  );

  assert.equal(
    only(observed).next.lastTriggeredAt,D1,
  );
});

test("09 conflicting and stale replay reject the entire plan",()=>{
  const first = plan(
    run([fact("Q01",1)]),[],
  );

  const prior = heads(first);

  const original = JSON.stringify(prior);

  assert.throws(
    ()=>plan(
      run([fact("Q01",2)]),
      prior,
    ),
    /CONFLICTING_REPLAY/,
  );

  assert.throws(
    ()=>plan(
      run(
        [fact("Q01",1)],
        "2026-12-01T08:59:59.999999Z",
      ),
      prior,
    ),
    /STALE_OBSERVATION/,
  );

  assert.equal(
    JSON.stringify(prior),original,
  );

  const later = plan(
    run(
      [fact("Q01",2)],
      "2026-12-01T09:00:00.000001Z",
    ),
    prior,
  );

  assert.equal(later.counts.appendedEvents,1);

  console.log(
    "EVIDENCE|MICROSECOND_ORDERING|PASS",
  );
});

test("10 global and store scope identities remain isolated",()=>{
  const all = plan(
    run([
      fact("Q01",1,G),
      fact("Q01",1,A),
      fact("Q01",1,B),
    ],D1,G),
    [],
  );

  assert.equal(
    all.counts.newIdentities,3,
  );

  assert.equal(
    new Set(
      all.changes.map(
        item=>item.identity,
      ),
    ).size,
    3,
  );

  const a = all.changes.find(
    item=>item.next.scope.storeId===
      A.storeId,
  ).next;

  const b = all.changes.find(
    item=>item.next.scope.storeId===
      B.storeId,
  ).next;

  const replay = plan(
    run([fact("Q01",1,A)]),
    [a],
  );

  assert.equal(replay.counts.exactReplays,1);

  assert.throws(
    ()=>plan(
      run([fact("Q01",1,A)]),
      [b],
    ),
    /INDIVIDUAL_SCOPE_LEAK/,
  );

  assert.throws(
    ()=>plan(
      run([fact("Q01",1,B)],D1,A),
      [],
    ),
    /INDIVIDUAL_SCOPE_LEAK/,
  );
});

test("11 malformed family metadata and prior heads fail closed",()=>{
  const r = run(ai(7,20));

  const first = plan(r,[]);

  assert.throws(
    ()=>plan(
      run([ai(7,20)[1]]),
      [],
    ),
    /INCOMPLETE_OR_DUPLICATED_FAMILY/,
  );

  const head = only(first).next;

  assert.throws(
    ()=>plan(r,[head,head]),
    /DUPLICATE_PREVIOUS_HEAD/,
  );

  assert.throws(
    ()=>plan(r,[{
      ...head,
      identity:"forged",
    }]),
    /PREVIOUS_HEAD_IDENTITY_MISMATCH/,
  );

  assert.throws(
    ()=>plan(r,[{
      ...head,
      latestObservedDay:"2026-12-31",
    }]),
    /PREVIOUS_CLOCK_INCONSISTENCY/,
  );

  assert.throws(
    ()=>history.canonicalInsightHistoryInstant(
      "2026-02-30T09:00:00Z",
    ),
    /INVALID_OBSERVATION_DATE/,
  );

  assert.throws(
    ()=>history.canonicalInsightHistoryInstant(
      "2026-12-01T09:00:00",
    ),
    /INVALID_OBSERVATION_CLOCK/,
  );
});

test("12 deterministic immutable history retains findings and administrative boundaries",()=>{
  const input = [
    fact("Q01",1),
    ...ai(7,20),
  ];

  const r = run(input);

  const before = JSON.stringify(r);

  const a = plan(r,[]);
  const b = plan(
    run([...input].reverse()),[],
  );

  assert.deepEqual(a,b);

  assert.equal(
    JSON.stringify(r),before,
  );

  assert.deepEqual(
    JSON.parse(JSON.stringify(a)),
    a,
  );

  for(const change of a.changes) {
    for(const item of [
      change,
      change.next,
      change.event,
      change.event.observation,
      change.event.observation.evaluations,
      change.event.observation.presentation,
      change.event.observation.presentation
        .provenance,
    ]) {
      assert.equal(
        Object.isFrozen(item),true,
      );
    }

    assert.equal(
      change.event.eventKey,
      JSON.stringify([
        change.identity,
        change.next.latestObservedAt,
      ]),
    );

    assert.deepEqual(
      change.event.observation,
      change.next.latestObservation,
    );
  }

  assert.equal(a.policy.paidAiRequired,false);
  assert.equal(a.policy.persistenceEnabled,false);
  assert.equal(a.policy.classificationAuthority,false);

  assert.equal(
    a.policy.automaticOperationalActions,
    false,
  );

  assert.equal(
    a.policy.databaseAtomicityRequired,
    true,
  );

  assert.equal(
    history.canonicalInsightHistoryInstant(
      "2026-12-01T06:00:00.123456-03:00",
    ),
    "2026-12-01T09:00:00.123456Z",
  );

  console.log(
    "EVIDENCE|DETERMINISTIC_HISTORY_PLAN|PASS",
  );
});
