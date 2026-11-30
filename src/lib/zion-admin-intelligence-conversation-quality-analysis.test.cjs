const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => {
  const source = fs.readFileSync(filename, "utf8");

  const result = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: filename,
  });

  module._compile(result.outputText, filename);
};

const {
  analyzeConversationQuality,
} = require(
  "./zion-admin-intelligence-conversation-quality-analysis.ts"
);

const {
  validateConversationQualityEvidence,
} = require(
  "./zion-admin-intelligence-conversation-quality-snapshot.ts"
);

const STORE = "11111111-1111-4111-8111-111111111111";
const STORE2 = "22222222-2222-4222-8222-222222222222";
const ORG = "33333333-3333-4333-8333-333333333333";

const clone = value =>
  JSON.parse(JSON.stringify(value));

function close(actual, expected) {
  assert.ok(
    Math.abs(actual - expected) < 1e-9,
    `${actual} differs from ${expected}`,
  );
}

function zeroHistorical() {
  return {
    messages: {
      recorded: 0,
      deletedRecords: 0,
      retainedRecords: 0,
      customerIncoming: 0,
      salesAiOutgoing: 0,
      humanOutgoing: 0,
      otherSenderDirection: 0,
      capturedContext: 0,
      legacyUnknownContext: 0,
      pendingContext: 0,
      noActiveSession: 0,
      aiProviderAccepted: 0,
      humanProviderAccepted: 0,
    },
    salesReplies: {
      recordedSets: 0,
      validPairs: 0,
      invalidOrIncompletePairs: 0,
      providerAcceptedPairs: 0,
      pairsWithoutAcceptanceEvidence: 0,
      pairsWithDeliveryTimestamp: 0,
      pairsWithReadTimestamp: 0,
      latencySamples: 0,
      latencySumMs: null,
      latencyP50Ms: null,
      latencyP95Ms: null,
    },
    assistantReplies: {
      outgoingRecords: 0,
      referenceKeyRecords: 0,
      nonblankReferenceRecords: 0,
      matchedRequestRecords: 0,
      validLinkedReplyRecords: 0,
      distinctMatchedRequests: 0,
      latencySamples: 0,
      latencySumMs: null,
      latencyP50Ms: null,
      latencyP95Ms: null,
    },
    humanTakeovers: {
      recordedHumanTakeoverEvents: 0,
      distinctConversations: 0,
    },
    commitments: {
      recordedCommitments: 0,
      invalidRecordedCommitments: 0,
      recordedFulfilledTransitions: 0,
      recordedCancelledTransitions: 0,
      recordedExpiredTransitions: 0,
    },
  };
}

function zeroCurrent() {
  return {
    conversations: {
      scopedConversations: 0,
      closedConversations: 0,
      withoutEligibleMessages: 0,
      withCustomerMessages: 0,
      humanControlFlag: 0,
      leaseRecords: 0,
      unreleasedLeases: 0,
      releasedLeaseRecords: 0,
      hardHolds: 0,
      flagAndUnreleasedLease: 0,
      flagWithoutUnreleasedLease: 0,
      unreleasedLeaseWithoutFlag: 0,
      invalidLeaseChronology: 0,
      recordedWaitingSignals: 0,
      nonclosedWaitingSignals: 0,
      nonclosedWaitingUnderHumanControl: 0,
      missingLaterAcceptanceEvidence: 0,
      outgoingRecordedWithoutLaterAcceptanceEvidence: 0,
      customerOutgoingTimestampTies: 0,
      projectionLastTimestampMismatches: 0,
      projectionCustomerLast: 0,
      nonclosedWaitingAgeSamples: 0,
      nonclosedWaitingAgeSumMs: null,
      nonclosedLongestWaitingAgeMs: null,
    },
    commitments: {
      recordedCommitments: 0,
      invalidEvidenceRecords: 0,
      activeCommitments: 0,
      overdueActiveCommitments: 0,
      fulfilledCommitmentRecords: 0,
      cancelledCommitmentRecords: 0,
      expiredCommitmentRecords: 0,
      amendedCommitmentRecords: 0,
      fulfilledMissingValidTimestamp: 0,
    },
  };
}

function fixture() {
  const identity = {
    storeId: STORE,
    organizationId: ORG,
    observedFrom: "2026-11-01T03:00:00.000Z",
    observedUntil: "2026-11-30T15:00:00.000Z",
  };

  const historical = zeroHistorical();
  const current = zeroCurrent();

  Object.assign(historical.messages, {
    recorded: 22,
    deletedRecords: 2,
    retainedRecords: 20,
    customerIncoming: 10,
    salesAiOutgoing: 6,
    humanOutgoing: 4,
    capturedContext: 12,
    legacyUnknownContext: 7,
    pendingContext: 1,
    aiProviderAccepted: 3,
    humanProviderAccepted: 2,
  });

  Object.assign(historical.salesReplies, {
    recordedSets: 6,
    validPairs: 5,
    invalidOrIncompletePairs: 1,
    providerAcceptedPairs: 3,
    pairsWithoutAcceptanceEvidence: 2,
    pairsWithDeliveryTimestamp: 3,
    pairsWithReadTimestamp: 1,
    latencySamples: 3,
    latencySumMs: 12000,
    latencyP50Ms: 3000,
    latencyP95Ms: 8000,
  });

  Object.assign(historical.assistantReplies, {
    outgoingRecords: 20,
    referenceKeyRecords: 10,
    nonblankReferenceRecords: 8,
    matchedRequestRecords: 5,
    validLinkedReplyRecords: 4,
    distinctMatchedRequests: 3,
    latencySamples: 4,
    latencySumMs: 20000,
    latencyP50Ms: 4000,
    latencyP95Ms: 10000,
  });

  Object.assign(historical.humanTakeovers, {
    recordedHumanTakeoverEvents: 7,
    distinctConversations: 3,
  });

  Object.assign(historical.commitments, {
    recordedCommitments: 1,
    recordedFulfilledTransitions: 3,
  });

  Object.assign(current.conversations, {
    scopedConversations: 10,
    closedConversations: 1,
    withoutEligibleMessages: 1,
    withCustomerMessages: 8,
    humanControlFlag: 3,
    leaseRecords: 4,
    unreleasedLeases: 3,
    releasedLeaseRecords: 1,
    flagAndUnreleasedLease: 2,
    flagWithoutUnreleasedLease: 1,
    unreleasedLeaseWithoutFlag: 1,
    recordedWaitingSignals: 2,
    nonclosedWaitingSignals: 2,
    nonclosedWaitingUnderHumanControl: 1,
    missingLaterAcceptanceEvidence: 6,
    outgoingRecordedWithoutLaterAcceptanceEvidence: 4,
    projectionCustomerLast: 2,
    nonclosedWaitingAgeSamples: 2,
    nonclosedWaitingAgeSumMs: 90000,
    nonclosedLongestWaitingAgeMs: 60000,
  });

  Object.assign(current.commitments, {
    recordedCommitments: 8,
    invalidEvidenceRecords: 1,
    activeCommitments: 4,
    overdueActiveCommitments: 2,
    fulfilledCommitmentRecords: 2,
    cancelledCommitmentRecords: 1,
    expiredCommitmentRecords: 1,
    amendedCommitmentRecords: 2,
    fulfilledMissingValidTimestamp: 1,
  });

  const global = {
    hasObservationWindow: true,
    historical,
    current,
  };

  return {
    base: {
      scope: { kind: "global" },
      asOf: "2026-11-30T15:00:00.000Z",
      period: { preset: "last_30_days" },
      eligibleStoreCount: 1,
      selectedStoreCount: 1,
      excludedFutureStoreIds: [],
      perStore: [clone(identity)],
      metrics: Object.freeze({}),
      sourceLimitations: Object.freeze([]),
    },

    currentObservedAt:
      "2026-11-30T15:00:00.001234+00:00",

    global,

    perStore: [
      {
        ...identity,
        ...clone(global),
      },
    ],
  };
}

function syncSingle(f) {
  Object.assign(
    f.perStore[0],
    clone(f.global),
  );

  return f;
}

function analyze(f = fixture()) {
  const validated = validateConversationQualityEvidence(
    f.base,
    f.currentObservedAt,
    f.global,
    f.perStore,
  );

  return analyzeConversationQuality({
    schemaVersion: 1,
    nucleusId: "conversation_quality",
    base: f.base,
    ...validated,
  });
}

test("preserves root scope, period, clocks and canonical evidence", () => {
  const f = fixture();
  const result = analyze(f);

  assert.equal(result.schemaVersion, 1);
  assert.equal(result.nucleusId, "conversation_quality");
  assert.equal(result.scope, f.base.scope);
  assert.equal(result.period, f.base.period);
  assert.equal(result.asOf, f.base.asOf);
  assert.equal(result.currentObservedAt, f.currentObservedAt);
  assert.equal(result.canonicalMetrics, f.base.metrics);
  assert.equal(result.canonicalSourceLimitations, f.base.sourceLimitations);
});

test("CRM shares use retained records, not deleted records", () => {
  const m = analyze().global.historical.crmMessages;

  assert.equal(m.recorded.value, 22);
  assert.equal(m.retainedRecords.value, 20);
  close(m.customerIncomingSharePercent.value, 50);
  close(m.aiOutgoingSharePercent.value, 30);
  close(m.humanOutgoingSharePercent.value, 20);
});

test("context capture coverage is not a semantic quality score", () => {
  const m = analyze().global.historical.crmMessages;

  close(m.capturedContextCoveragePercent.value, 60);

  assert.equal(
    m.capturedContextCoveragePercent.availability,
    "partial",
  );

  assert.equal(
    m.capturedContextCoveragePercent.reason,
    "RECORDED_CONTEXT_CAPTURE_COVERAGE_ONLY",
  );
});

test("provider acceptance denominators remain sender specific", () => {
  const m = analyze().global.historical.crmMessages;

  close(m.aiAcceptanceCoveragePercent.value, 50);
  close(m.humanAcceptanceCoveragePercent.value, 50);

  assert.equal(
    m.actualCustomerReceiptRatePercent.value,
    null,
  );
});

test("sales reply link and acceptance coverages use distinct denominators", () => {
  const s = analyze().global.historical.salesAi;

  close(s.validPairCoveragePercent.value, 5 / 6 * 100);
  close(s.acceptanceCoveragePercent.value, 60);
  close(s.readTimestampCoveragePercent.value, 20);

  assert.equal(
    s.pairsWithoutAcceptanceEvidence.value,
    2,
  );
});

test("sales acceptance duration uses sample sum and SQL percentiles", () => {
  const d = analyze().global.historical.salesAi.acceptanceLatency;

  assert.equal(d.unit, "ms");
  assert.equal(d.samples.value, 3);
  assert.equal(d.eligibleRecords.value, 5);
  close(d.sampleCoveragePercent.value, 60);
  close(d.averageMs.value, 4000);
  assert.equal(d.p50Ms.value, 3000);
  assert.equal(d.p95Ms.value, 8000);
  assert.equal(d.averageMs.availability, "partial");
});

test("missing acceptance is never converted to proven send failure", () => {
  const s = analyze().global.historical.salesAi;

  assert.equal(s.pairsWithoutAcceptanceEvidence.value, 2);
  assert.equal(s.provenSendFailureRatePercent.value, null);
  assert.equal(s.actualCustomerResponseRatePercent.value, null);
});

test("assistant reference and linked reply coverage remain distinct", () => {
  const a = analyze().global.historical.assistantAi;

  close(a.referenceCoveragePercent.value, 40);
  close(a.referenceMatchCoveragePercent.value, 62.5);
  close(a.explicitReplyCoveragePercent.value, 20);

  assert.equal(a.distinctMatchedRequests.value, 3);
  assert.equal(a.validLinkedReplyRecords.value, 4);
});

test("assistant linked duration is not first response time", () => {
  const a = analyze().global.historical.assistantAi;

  close(a.recordedReplyLatency.averageMs.value, 5000);
  assert.equal(a.recordedReplyLatency.p50Ms.value, 4000);
  assert.equal(a.recordedReplyLatency.p95Ms.value, 10000);
  assert.equal(a.firstResponseTimeMs.value, null);
  assert.equal(a.actualRequestResponseRatePercent.value, null);
});

test("takeover events are not interpreted as AI failures", () => {
  const t = analyze().global.historical.humanTakeovers;

  assert.equal(t.recordedHumanTakeoverEvents.value, 7);
  assert.equal(t.distinctConversations.value, 3);

  assert.equal(
    t.aiFailureRateFromTakeoversPercent.value,
    null,
  );
});

test("historical commitment transitions need not belong to creation cohort", () => {
  const h = analyze().global.historical.commitments;

  assert.equal(h.recordedCommitments.value, 1);
  assert.equal(h.recordedFulfilledTransitions.value, 3);
  assert.equal(h.fulfillmentRatePercent.value, null);
  assert.equal(h.onTimeFulfillmentRatePercent.value, null);
});

test("current human control counts disjoint flag lease mismatches", () => {
  const h = analyze().global.current.humanControl;

  assert.equal(h.flagLeaseMismatchCount.value, 2);
  close(h.humanControlFlagSharePercent.value, 30);
  close(h.flagLeaseAgreementCoveragePercent.value, 2 / 3 * 100);
});

test("waiting signals and missing acceptance are independent evidence", () => {
  const w = analyze().global.current.waiting;

  assert.equal(w.recordedWaitingSignals.value, 2);
  assert.equal(w.missingLaterAcceptanceEvidence.value, 6);

  close(w.waitingSignalSharePercent.value, 25);
  close(w.missingAcceptanceEvidenceSharePercent.value, 75);
  close(w.waitingUnderHumanControlSharePercent.value, 50);

  assert.equal(w.provenUnansweredCustomers.value, null);
});

test("waiting age uses SQL sample sum and maximum", () => {
  const w = analyze().global.current.waiting.age;

  assert.equal(w.samples.value, 2);
  close(w.averageMs.value, 45000);
  assert.equal(w.longestMs.value, 60000);
  assert.equal(w.unit, "ms");
});

test("filled commitment fixtures preserve limited coverage and overdue rate", () => {
  const h = analyze().global.current.commitments;

  assert.equal(h.recordedCommitments.value, 8);
  assert.equal(h.invalidEvidenceRecords.value, 1);

  close(h.overdueActiveSharePercent.value, 50);
  close(h.fulfilledTimestampCoveragePercent.value, 50);
  close(h.amendedRecordSharePercent.value, 25);

  assert.equal(h.fulfillmentRatePercent.value, null);
  assert.equal(h.onTimeFulfillmentRatePercent.value, null);
});

test("empty commitment population does not produce a success rate", () => {
  const f = fixture();

  f.global.current.commitments =
    zeroCurrent().commitments;

  syncSingle(f);

  const h = analyze(f).global.current.commitments;

  assert.equal(h.recordedCommitments.value, 0);
  assert.equal(h.overdueActiveSharePercent.value, null);
  assert.equal(h.fulfilledTimestampCoveragePercent.value, null);
  assert.equal(h.fulfillmentRatePercent.value, null);
});

test("zero recorded samples preserve null durations", () => {
  const f = fixture();

  f.global.historical = zeroHistorical();

  syncSingle(f);

  const result = analyze(f);

  const d = result.global.historical.salesAi.acceptanceLatency;

  assert.equal(d.samples.value, 0);
  assert.equal(d.averageMs.value, null);
  assert.equal(d.p50Ms.value, null);
  assert.equal(d.p95Ms.value, null);
  assert.equal(d.sampleCoveragePercent.value, null);

  assert.equal(
    d.averageMs.reason,
    "NO_VALID_DURATION_SAMPLES",
  );
});

test("actual zero duration is preserved when a valid sample exists", () => {
  const f = fixture();

  const s = f.global.historical.salesReplies;

  s.latencySumMs = 0;
  s.latencyP50Ms = 0;
  s.latencyP95Ms = 0;

  syncSingle(f);

  const d = analyze(f).global.historical.salesAi.acceptanceLatency;

  assert.equal(d.averageMs.value, 0);
  assert.equal(d.p50Ms.value, 0);
  assert.equal(d.p95Ms.value, 0);
  assert.equal(d.averageMs.availability, "partial");
});

test("historical precreation window is unavailable while current remains observed", () => {
  const f = fixture();

  f.base.perStore[0].observedUntil =
    "2026-10-31T03:00:00.000Z";

  f.perStore[0].observedUntil =
    f.base.perStore[0].observedUntil;

  f.global.hasObservationWindow = false;
  f.global.historical = zeroHistorical();

  syncSingle(f);

  const result = analyze(f);

  assert.equal(result.observedPopulation, 0);
  assert.equal(result.outsideObservationStores, 1);
  assert.equal(result.currentObservedPopulation, 1);

  assert.equal(
    result.global.historical.crmMessages.recorded.value,
    null,
  );

  assert.equal(
    result.global.historical.crmMessages.recorded.reason,
    "NO_OBSERVATION_WINDOW",
  );

  assert.equal(result.global.current.observed, true);

  assert.equal(
    result.global.current.conversations.scopedConversations.value,
    10,
  );
});

test("zero eligible stores makes current and historical evidence unavailable", () => {
  const f = fixture();

  f.base.eligibleStoreCount = 0;
  f.base.selectedStoreCount = 0;
  f.base.perStore = [];
  f.perStore = [];

  f.global = {
    hasObservationWindow: false,
    historical: zeroHistorical(),
    current: zeroCurrent(),
  };

  const result = analyze(f);

  assert.equal(result.currentObservedPopulation, 0);
  assert.equal(result.global.current.observed, false);

  assert.equal(
    result.global.current.conversations.scopedConversations.value,
    null,
  );

  assert.equal(
    result.global.current.conversations.scopedConversations.reason,
    "NO_ELIGIBLE_STORES",
  );

  assert.equal(
    result.global.historical.salesAi.validPairs.value,
    null,
  );
});

test("global pooled percentiles are preserved rather than averaged", () => {
  const f = fixture();

  const second = clone(f.perStore[0]);
  second.storeId = STORE2;

  const a = f.perStore[0].historical.salesReplies;
  const b = second.historical.salesReplies;

  Object.assign(a, {
    latencySumMs: 12000,
    latencyP50Ms: 3000,
    latencyP95Ms: 8000,
  });

  Object.assign(b, {
    latencySumMs: 24000,
    latencyP50Ms: 6000,
    latencyP95Ms: 16000,
  });

  f.perStore.push(second);

  f.base.perStore.push({
    ...f.base.perStore[0],
    storeId: STORE2,
  });

  f.base.eligibleStoreCount = 2;
  f.base.selectedStoreCount = 2;

  for (const section of ["historical", "current"]) {
    for (const group of Object.keys(f.global[section])) {
      for (const key of Object.keys(f.global[section][group])) {
        const values = f.perStore.map(
          store => store[section][group][key],
        );

        if (
          key === "latencyP50Ms" ||
          key === "latencyP95Ms"
        ) {
          f.global[section][group][key] =
            values[0];

          continue;
        }

        const known = values.filter(
          value => value !== null,
        );

        f.global[section][group][key] =
          key === "nonclosedLongestWaitingAgeMs"

            ? (known.length ? Math.max(...known) : null)

            : (known.length
              ? known.reduce((sum, value) => sum + value, 0)
              : null);
      }
    }
  }

  f.global.historical.salesReplies.latencyP50Ms = 3000;
  f.global.historical.salesReplies.latencyP95Ms = 16000;

  const result = analyze(f);

  const d = result.global.historical.salesAi.acceptanceLatency;

  close(d.averageMs.value, 6000);
  assert.equal(d.p50Ms.value, 3000);
  assert.equal(d.p95Ms.value, 16000);

  assert.equal(result.perStore[0].historical.salesAi.acceptanceLatency.p95Ms.value, 8000);
  assert.equal(result.perStore[1].historical.salesAi.acceptanceLatency.p95Ms.value, 16000);
});

test("output preserves identity, immutability and explicit unsupported quality measures", () => {
  const result = analyze();

  assert.equal(result.perStore[0].storeId, STORE);
  assert.equal(result.perStore[0].organizationId, ORG);
  assert.equal(result.observedPopulation, 1);

  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.perStore));
  assert.ok(Object.isFrozen(result.global.historical.salesAi));
  assert.ok(Object.isFrozen(result.global.current.waiting.age));
  assert.ok(Object.isFrozen(result.sourcePolicy));

  assert.equal(
    result.global.qualityAssessment.semanticQualityScore.value,
    null,
  );

  assert.equal(
    result.global.qualityAssessment.commercialQualityScore.value,
    null,
  );

  assert.equal(
    result.global.qualityAssessment.customerSatisfactionScore.value,
    null,
  );

  assert.equal(
    result.sourcePolicy.insights,
    "CRITICALITY_CLASSIFICATION_NOT_PERFORMED",
  );
});
