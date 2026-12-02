"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

const previous = require.extensions[".ts"];

let mapping;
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

  mapping = require(
    "./zion-admin-intelligence-insight-mapping.ts"
  );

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

const {
  mapSingleWindowInsightEvidence: map,
  completedInsightWindow: window,
  SINGLE_WINDOW_INSIGHT_RULE_IDS: mappedIds,
  COMPARATIVE_INSIGHT_RULE_IDS: comparisonIds,
} = mapping;

const CLOCK = "2026-12-01T21:00:00.000Z";

const STORE = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const ORG = "00000000-0000-4000-8000-000000000003";

const available = value => ({
  value,availability:"available",reason:null,
});

const partial = (
  value,
  reason="RECORDED_DATA_ONLY",
) => ({
  value,availability:"partial",reason,
});

const unavailable = (
  reason="NO_OBSERVATION_WINDOW",
) => ({
  value:null,availability:"unavailable",reason,
});

function identity(days,id=STORE) {
  const w = window(CLOCK,days);

  return {
    storeId:id,
    organizationId:ORG,
    observedFrom:
      w.startDate + "T03:00:00.000Z",
    observedUntil:
      w.endDateExclusive + "T03:00:00.000Z",
  };
}

function root(
  nucleusId,
  days,
  global,
  row,
  individual=false,
) {
  return {
    schemaVersion:1,
    nucleusId,
    asOf:CLOCK,
    scope:individual
      ? {kind:"store",storeId:STORE}
      : {kind:"global"},
    period:window(CLOCK,days),
    global,
    perStore:[
      {...row,...identity(days)},
    ],
  };
}

function product() {
  const feature = {
    featureId:"catalog",
    sourceStatus:"mapped_signals_only",
    stores:[{
      ...identity(30),
      state:"observed",
      temporalEvidenceIncomplete:true,
      recurringActivityObserved:true,

      signals:[{
        signalId:"catalog_quote_items_recorded",
        metric:partial(5),
        activeDays:partial(2),
      }],
    }],
  };

  return {
    schemaVersion:1,
    nucleusId:"product_usage",
    asOf:CLOCK,
    scope:{kind:"global"},
    period:window(CLOCK,30),
    features:[feature],
  };
}

function ai(failed=6,succeeded=14) {
  const row = {
    hasObservationWindow:true,
    groups:[{
      evidenceClass:"sales_explicit_type",
      attribution:"sales_ai",
      hasObservationWindow:true,

      executions:{
        completed:partial(failed+succeeded),
        completedSucceeded:partial(succeeded),
        completedFailed:partial(failed),
      },
    }],
  };

  return root(
    "ai_performance",7,row,row,
  );
}

function quality() {
  const row = {
    hasObservationWindow:true,

    historical:{
      salesAi:{
        acceptanceLatency:{
          samples:partial(30),
          eligibleRecords:partial(30),
          p95Ms:partial(
            61000,
            "RECORDED_ANCHOR_TO_PROVIDER_ACCEPTANCE_ONLY",
          ),
        },
      },
    },

    current:{
      observed:true,

      commitments:{
        overdueActiveCommitments:partial(
          1,
          "CURRENT_RECORDED_COMMITMENT_STATE_ONLY",
        ),

        invalidEvidenceRecords:partial(0),
      },

      humanControl:{
        flagLeaseMismatchCount:partial(
          2,
          "CURRENT_DISJOINT_FLAG_LEASE_MISMATCHES",
        ),

        flagWithoutUnreleasedLease:partial(1),
        unreleasedLeaseWithoutFlag:partial(1),
        invalidLeaseChronology:partial(0),
      },
    },
  };

  return root(
    "conversation_quality",7,row,row,
  );
}

function commercial() {
  const goal = value => partial(
    value,"CURRENT_GOAL_CONFIGURATION_ONLY",
  );

  const row = {
    hasObservationWindow:true,
    currentObserved:true,

    historical:{
      counts:{
        earlyStageTransitionEvents:partial(5),
        humanLeadQuoteAcceptedOperations:partial(2),
        contractRecordsCreated:partial(1),
      },
    },

    current:{
      counts:{
        goalConfigurationRecords:goal(0),
        goalEnabledRecords:goal(0),
        goalDisabledRecords:goal(0),
        goalEnabledInvalidAmountRecords:goal(0),
      },
    },
  };

  return root(
    "commercial_performance",30,row,row,
  );
}

function security() {
  const login = value => partial(
    value,"RECORDED_STORE_LOGIN_EVENTS_ONLY",
  );

  const row = {
    hasObservationWindow:true,

    login:{
      counts:{
        repeatedFailedOtpReferenceGroups:
          partial(
            1,
            "REPEATED_RECORDED_FAILURES_PER_SCOPED_OTP_REFERENCE",
          ),

        otpValidateFailedRecords:login(6),
        otpValidateSucceededRecords:login(14),
      },

      recordedValidationEvents:partial(
        20,
        "RECORDED_OTP_VALIDATION_EVENTS_ONLY",
      ),
    },
  };

  const a = root(
    "security",7,row,row,
  );

  a.globalOnlyAudit = {
    hasRequestedPeriodWindow:true,

    invalidScope:{
      counts:{
        eventRecords:partial(
          1,
          "RECORDED_ADMINISTRATIVE_AUDIT_EVENTS_ONLY",
        ),
      },
    },
  };

  return a;
}

function diagnostic(n) {
  const current = value => partial(
    value,
    "CURRENT_RECORDED_INCIDENT_PROJECTION_ONLY",
  );

  return {
    hasCurrentScope:true,

    current:{
      counts:{
        nonResolvedCriticalRecords:current(n),
        nonResolvedAtLeast30Days:current(n+1),
        excludedInvalidDateRecords:current(0),
      },
    },
  };
}

function improvement() {
  const store = diagnostic(1);

  const a = root(
    "continuous_improvement",
    7,
    store,
    store,
  );

  a.globalOnlyDiagnostics = {
    allIncludedDiagnostics:diagnostic(3),
  };

  return a;
}

function whatsapp() {
  const row = {
    current:{
      hasCurrentScope:true,

      counts:{
        inboxClaimableOver24HoursRecords:
          available(2),

        commercialUncertainRecords:
          available(1),

        inboxInconsistentClaimRecords:
          available(3),
      },
    },
  };

  return root(
    "whatsapp_meta",7,row,row,
  );
}

function find(
  a,id,kind="store",
) {
  const entries = map(a).filter(
    r=>r.ruleId===id &&
      r.scope.kind===kind,
  );

  assert.equal(entries.length,1,id);

  return classify(entries[0]);
}

test("01 exact 18 mapped rules and three comparative exclusions",()=>{
  const analyses = [
    product(),ai(),quality(),commercial(),
    security(),improvement(),whatsapp(),
  ];

  const inputs = analyses.flatMap(map);

  const actual = [...new Set(
    inputs.map(r=>r.ruleId),
  )].sort();

  assert.deepEqual(
    actual,[...mappedIds].sort(),
  );

  assert.deepEqual(
    [...mappedIds,...comparisonIds].sort(),
    rules.map(r=>r.id).sort(),
  );

  assert.equal(
    inputs.some(r=>comparisonIds.includes(r.ruleId)),
    false,
  );

  for(const input of inputs) {
    const result = classify(input);

    assert.ok([
      "triggered",
      "not_triggered",
      "insufficient_evidence",
    ].includes(result.state));
  }

  console.log(
    "EVIDENCE|RULES_MAPPED|18",
  );

  console.log(
    "EVIDENCE|NUCLEI_MAPPED|7",
  );
});

test("02 completed days use Sao Paulo boundaries and exact microseconds",()=>{
  assert.deepEqual(window(CLOCK,7),{
    startDate:"2026-11-24",
    endDateExclusive:"2026-12-01",
  });

  assert.deepEqual(
    window("2026-12-01T02:59:59.999Z",30),
    {
      startDate:"2026-10-31",
      endDateExclusive:"2026-11-30",
    },
  );

  const a = ai();

  assert.equal(
    find(a,"IA02").state,"triggered",
  );

  a.perStore[0].observedFrom =
    "2026-11-24T03:00:00.000001Z";

  assert.equal(
    find(a,"IA02").state,
    "insufficient_evidence",
  );

  assert.equal(
    find(a,"IA02","global").state,
    "insufficient_evidence",
  );

  const b = ai();

  b.period = {
    startDate:"2026-11-25",
    endDateExclusive:"2026-12-02",
  };

  assert.equal(
    find(b,"IA02").state,
    "insufficient_evidence",
  );
});

test("03 product recurrence never sums overlapping days or promotes partial zero",()=>{
  const a = product();

  assert.equal(
    find(a,"U01").state,
    "insufficient_evidence",
  );

  assert.equal(
    find(a,"U02").state,
    "triggered",
  );

  const row = a.features[0].stores[0];

  row.signals = [
    {
      signalId:"first",
      metric:partial(5),
      activeDays:partial(1),
    },
    {
      signalId:"second",
      metric:partial(8),
      activeDays:partial(1),
    },
  ];

  row.recurringActivityObserved = false;

  assert.equal(
    find(a,"U02").state,
    "insufficient_evidence",
  );

  row.signals = [{
    signalId:"first",
    metric:partial(0),
    activeDays:unavailable(),
  }];

  assert.equal(
    find(a,"U01").state,
    "insufficient_evidence",
  );

  row.signals[0].metric = available(0);

  assert.equal(
    find(a,"U01").state,
    "triggered",
  );

  a.features[0].sourceStatus = "not_mapped";

  assert.equal(
    find(a,"U01").state,
    "insufficient_evidence",
  );
});

test("04 AI execution cohorts retain classes and exact terminal partition",()=>{
  const a = ai();

  assert.equal(
    find(a,"IA01").state,"not_triggered",
  );

  assert.equal(
    find(a,"IA02").state,"triggered",
  );

  assert.equal(
    find(a,"IA03").state,
    "insufficient_evidence",
  );

  const b = ai(1,49);

  assert.equal(
    find(b,"IA03").state,"triggered",
  );

  b.perStore[0].groups[0].evidenceClass =
    "sales_capture_only";

  b.perStore[0].groups[0].attribution =
    "candidate_sales_ai";

  assert.equal(
    find(b,"IA03").entityKey,
    "sales_capture_only",
  );

  b.perStore[0].groups[0]
    .executions.completed = partial(51);

  assert.equal(
    find(b,"IA03").state,
    "insufficient_evidence",
  );
});

test("05 quality preserves current commitments, mismatch and latency coverage",()=>{
  const a = quality();

  for(const id of ["Q01","Q02","Q03"]) {
    assert.equal(
      find(a,id).state,"triggered",
    );
  }

  a.perStore[0].historical
    .salesAi.acceptanceLatency.eligibleRecords =
      partial(31);

  assert.equal(
    find(a,"Q03").reason,
    "INSUFFICIENT_LATENCY_COVERAGE",
  );

  a.perStore[0].current.commitments
    .overdueActiveCommitments = partial(
      0,"CURRENT_RECORDED_COMMITMENT_STATE_ONLY",
    );

  a.perStore[0].current.commitments
    .invalidEvidenceRecords = partial(1);

  assert.equal(
    find(a,"Q01").state,
    "insufficient_evidence",
  );

  a.period = null;

  assert.equal(
    find(a,"Q02").state,"triggered",
  );

  assert.equal(
    find(a,"Q03").state,
    "insufficient_evidence",
  );
});

test("06 commercial activity is never summed and goal absence is verified",()=>{
  const a = commercial();

  const r = find(a,"C01");

  assert.equal(r.state,"triggered");
  assert.equal(r.evidenceValues.activityCount,5);

  assert.equal(
    map(a).some(
      x=>x.ruleId==="C01" &&
        x.scope.kind==="global",
    ),
    false,
  );

  assert.equal(
    find(a,"C02").state,"not_triggered",
  );

  a.perStore[0].current.counts
    .goalConfigurationRecords = unavailable();

  assert.equal(
    find(a,"C01").state,
    "insufficient_evidence",
  );

  a.perStore[0].current.counts
    .goalEnabledInvalidAmountRecords = partial(
      1,"CURRENT_GOAL_CONFIGURATION_ONLY",
    );

  assert.equal(
    find(a,"C02").state,"triggered",
  );
});

test("07 security uses recorded validation events and isolates global-only audit",()=>{
  const a = security();

  assert.equal(
    find(a,"S01").state,"triggered",
  );

  assert.equal(
    find(a,"S03").state,"triggered",
  );

  assert.equal(
    find(a,"S02","global").state,"triggered",
  );

  assert.equal(
    map(a).some(
      r=>r.ruleId==="S02" &&
        r.scope.kind==="store",
    ),
    false,
  );

  a.scope = {kind:"store",storeId:STORE};

  assert.throws(
    ()=>map(a),
    /GLOBAL_AUDIT_LEAK/,
  );

  a.globalOnlyAudit = null;

  assert.equal(
    map(a).some(r=>r.scope.kind==="global"),
    false,
  );

  assert.equal(
    find(a,"S03").state,"triggered",
  );

  a.perStore[0].login.recordedValidationEvents =
    partial(
      19,"RECORDED_OTP_VALIDATION_EVENTS_ONLY",
    );

  assert.equal(
    find(a,"S03").state,
    "insufficient_evidence",
  );
});

test("08 diagnostic global authority is used exactly once",()=>{
  const a = improvement();

  assert.equal(
    find(a,"M01","global")
      .evidenceValues.observedCount,
    3,
  );

  assert.equal(
    find(a,"M01")
      .evidenceValues.observedCount,
    1,
  );

  assert.equal(
    find(a,"M02","global")
      .evidenceValues.observedCount,
    4,
  );

  a.globalOnlyDiagnostics = null;

  assert.throws(
    ()=>map(a),
    /MISSING_ALL_INCLUDED_DIAGNOSTICS/,
  );
});

test("09 WhatsApp current canonical buckets preserve zero and unknown",()=>{
  const a = whatsapp();

  for(const id of ["W01","W02","W03"]) {
    assert.equal(
      find(a,id).state,"triggered",
    );
  }

  a.perStore[0].current.counts
    .inboxClaimableOver24HoursRecords =
      available(0);

  assert.equal(
    find(a,"W01").state,
    "not_triggered",
  );

  a.perStore[0].current.hasCurrentScope =
    false;

  assert.equal(
    find(a,"W01").state,
    "insufficient_evidence",
  );
});

test("10 immutable deterministic output and store isolation",()=>{
  const a = ai();
  const before = JSON.stringify(a);

  const first = map(a);
  const second = map(a);

  assert.deepEqual(first,second);

  assert.equal(
    JSON.stringify(a),before,
  );

  assert.equal(
    Object.isFrozen(first),true,
  );

  for(const input of first) {
    assert.equal(
      Object.isFrozen(input),true,
    );

    assert.equal(
      Object.isFrozen(input.evidence),true,
    );

    assert.equal(
      Object.isFrozen(
        input.evidence.denominator,
      ),
      true,
    );
  }

  a.perStore.push(a.perStore[0]);

  assert.throws(
    ()=>map(a),
    /SCOPE_OR_DUPLICATE_STORE/,
  );

  a.perStore.pop();

  a.scope = {kind:"store",storeId:OTHER};

  assert.throws(
    ()=>map(a),
    /SCOPE_OR_DUPLICATE_STORE/,
  );
});
