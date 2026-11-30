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
  CONVERSATION_QUALITY_METRIC_IDS,
  prepareConversationQualitySnapshot,
  adaptConversationQualitySnapshot,
  validateConversationQualityEvidence,
} = require(
  "./zion-admin-intelligence-conversation-quality-snapshot.ts"
);

const CLOCK = new Date("2026-11-30T15:00:00.000Z");

const STORE = "11111111-1111-4111-8111-111111111111";
const STORE2 = "22222222-2222-4222-8222-222222222222";
const ORG = "33333333-3333-4333-8333-333333333333";

const clone = value => JSON.parse(JSON.stringify(value));

function emptyHistorical() {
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

function emptyCurrent() {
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
    observedFrom: "2026-11-30T03:00:00+00:00",
    observedUntil: "2026-11-30T15:00:00+00:00",
  };

  const base = {
    asOf: CLOCK.toISOString(),
    eligibleStoreCount: 1,
    perStore: [clone(identity)],
  };

  const historical = emptyHistorical();
  const current = emptyCurrent();

  Object.assign(historical.messages, {
    recorded: 4,
    deletedRecords: 1,
    retainedRecords: 3,
    customerIncoming: 1,
    salesAiOutgoing: 1,
    humanOutgoing: 1,
    capturedContext: 2,
    legacyUnknownContext: 1,
    aiProviderAccepted: 1,
  });

  Object.assign(historical.salesReplies, {
    recordedSets: 2,
    validPairs: 2,
    providerAcceptedPairs: 1,
    pairsWithoutAcceptanceEvidence: 1,
    pairsWithDeliveryTimestamp: 1,
    pairsWithReadTimestamp: 1,
    latencySamples: 1,
    latencySumMs: 15000,
    latencyP50Ms: 15000,
    latencyP95Ms: 15000,
  });

  Object.assign(historical.assistantReplies, {
    outgoingRecords: 3,
    referenceKeyRecords: 2,
    nonblankReferenceRecords: 2,
    matchedRequestRecords: 1,
    validLinkedReplyRecords: 1,
    distinctMatchedRequests: 1,
    latencySamples: 1,
    latencySumMs: 3000,
    latencyP50Ms: 3000,
    latencyP95Ms: 3000,
  });

  Object.assign(historical.humanTakeovers, {
    recordedHumanTakeoverEvents: 2,
    distinctConversations: 1,
  });

  // A fulfilled transition may refer to a commitment
  // created before the selected historical interval.
  historical.commitments.recordedFulfilledTransitions = 1;

  Object.assign(current.conversations, {
    scopedConversations: 3,
    withoutEligibleMessages: 1,
    withCustomerMessages: 2,
    humanControlFlag: 1,
    leaseRecords: 1,
    unreleasedLeases: 1,
    flagAndUnreleasedLease: 1,
    recordedWaitingSignals: 1,
    nonclosedWaitingSignals: 1,
    nonclosedWaitingUnderHumanControl: 1,
    missingLaterAcceptanceEvidence: 2,
    outgoingRecordedWithoutLaterAcceptanceEvidence: 1,
    projectionCustomerLast: 1,
    nonclosedWaitingAgeSamples: 1,
    nonclosedWaitingAgeSumMs: 20000,
    nonclosedLongestWaitingAgeMs: 20000,
  });

  Object.assign(current.commitments, {
    recordedCommitments: 5,
    invalidEvidenceRecords: 1,
    activeCommitments: 2,
    overdueActiveCommitments: 1,
    fulfilledCommitmentRecords: 1,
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
    base,
    currentObservedAt: "2026-11-30T15:00:00.000123+00:00",
    global,
    perStore: [
      {
        ...identity,
        ...clone(global),
      },
    ],
  };
}

function validate(f) {
  return validateConversationQualityEvidence(
    f.base,
    f.currentObservedAt,
    f.global,
    f.perStore,
  );
}

test("prepare uses canonical metric inventory and four RPC arguments", () => {
  const result = prepareConversationQualitySnapshot(
    { kind: "global" },
    { preset: "today" },
    CLOCK,
  );

  assert.deepEqual(
    [...CONVERSATION_QUALITY_METRIC_IDS],
    [
      "sales_ai_messages",
      "assistant_messages",
      "assistant_incoming_messages",
    ],
  );

  assert.deepEqual(
    Object.keys(result.rpcArgs).sort(),
    [
      "p_as_of",
      "p_end_date_exclusive",
      "p_start_date",
      "p_store_id",
    ],
  );

  assert.equal(result.rpcArgs.p_store_id, null);
  assert.equal(result.rpcArgs.p_start_date, "2026-11-30");
  assert.equal(result.rpcArgs.p_end_date_exclusive, "2026-12-01");
});

test("valid snapshot preserves distinct historical and current evidence", () => {
  const result = validate(fixture());

  assert.equal(result.global.historical.salesReplies.validPairs, 2);
  assert.equal(result.global.current.conversations.humanControlFlag, 1);
  assert.equal(result.global.current.commitments.overdueActiveCommitments, 1);

  assert.ok(Object.isFrozen(result.global));
  assert.ok(Object.isFrozen(result.global.current.commitments));
  assert.ok(Object.isFrozen(result.perStore));
});

test("historical transition may exceed commitment creations in interval", () => {
  const result = validate(fixture());

  assert.equal(
    result.global.historical.commitments.recordedCommitments,
    0,
  );

  assert.equal(
    result.global.historical.commitments.recordedFulfilledTransitions,
    1,
  );
});

test("empty historical window retains current state", () => {
  const f = fixture();

  f.base.perStore[0].observedUntil =
    "2026-11-29T03:00:00+00:00";

  f.perStore[0].observedUntil =
    f.base.perStore[0].observedUntil;

  for (const scope of [f.global, f.perStore[0]]) {
    scope.hasObservationWindow = false;
    scope.historical = emptyHistorical();
  }

  const result = validate(f);

  assert.equal(result.global.hasObservationWindow, false);
  assert.equal(result.global.historical.salesReplies.latencySumMs, null);
  assert.equal(result.global.current.conversations.scopedConversations, 3);
  assert.equal(result.global.current.commitments.activeCommitments, 2);
});

test("zero eligible stores preserves empty evidence", () => {
  const f = fixture();

  f.base.eligibleStoreCount = 0;
  f.base.perStore = [];
  f.perStore = [];

  f.global = {
    hasObservationWindow: false,
    historical: emptyHistorical(),
    current: emptyCurrent(),
  };

  const result = validate(f);

  assert.equal(result.perStore.length, 0);
  assert.equal(result.global.current.conversations.scopedConversations, 0);
  assert.equal(result.global.historical.salesReplies.latencyP95Ms, null);
});

test("second store with zero evidence does not distort global totals", () => {
  const f = fixture();

  const identity = {
    ...f.base.perStore[0],
    storeId: STORE2,
  };

  f.base.perStore.push(identity);
  f.base.eligibleStoreCount = 2;

  f.perStore.unshift({
    ...identity,
    hasObservationWindow: true,
    historical: emptyHistorical(),
    current: emptyCurrent(),
  });

  const result = validate(f);

  assert.equal(result.perStore.length, 2);
  assert.equal(result.perStore[0].storeId, STORE);
  assert.equal(result.global.historical.salesReplies.latencyP95Ms, 15000);
});

test("microsecond precision accepts equivalent timestamp offsets", () => {
  const f = fixture();

  f.perStore[0].observedFrom =
    "2026-11-30T00:00:00.000000-03:00";

  assert.doesNotThrow(() => validate(f));
});

test("rejects invalid root before canonical adaptation", () => {
  assert.throws(
    () => adaptConversationQualitySnapshot(
      { kind: "global" },
      { preset: "today" },
      CLOCK,
      {
        schemaVersion: 2,
        nucleusId: "conversation_quality",
        base: {},
        currentObservedAt: CLOCK.toISOString(),
        global: {},
        perStore: [],
      },
    ),
    /INVALID_CONVERSATION_QUALITY_SNAPSHOT/,
  );
});

const mutations = [
  [
    "unknown root scope field",
    f => { f.global.unknownField = 1; },
  ],
  [
    "missing required metric",
    f => { delete f.global.historical.messages.recorded; },
  ],
  [
    "negative count",
    f => { f.global.historical.messages.recorded = -1; },
  ],
  [
    "unsafe integer",
    f => {
      f.global.historical.messages.recorded =
        Number.MAX_SAFE_INTEGER + 1;
    },
  ],
  [
    "invalid message partition",
    f => { f.global.historical.messages.recorded = 5; },
  ],
  [
    "acceptance count exceeds outbound population",
    f => { f.global.historical.messages.aiProviderAccepted = 2; },
  ],
  [
    "invalid sales reply partition",
    f => { f.global.historical.salesReplies.validPairs = 3; },
  ],
  [
    "read evidence exceeds delivery evidence",
    f => { f.global.historical.salesReplies.pairsWithReadTimestamp = 2; },
  ],
  [
    "latency samples without values",
    f => { f.global.historical.salesReplies.latencySumMs = null; },
  ],
  [
    "impossible percentile distribution",
    f => { f.global.historical.salesReplies.latencyP95Ms = 16000; },
  ],
  [
    "invalid assistant reference coverage",
    f => { f.global.historical.assistantReplies.matchedRequestRecords = 3; },
  ],
  [
    "distinct takeover conversations exceed events",
    f => { f.global.historical.humanTakeovers.distinctConversations = 3; },
  ],
  [
    "invalid human control partition",
    f => { f.global.current.conversations.humanControlFlag = 2; },
  ],
  [
    "waiting age sum inconsistent with one sample",
    f => { f.global.current.conversations.nonclosedWaitingAgeSumMs = 21000; },
  ],
  [
    "overdue commitments exceed active commitments",
    f => { f.global.current.commitments.overdueActiveCommitments = 3; },
  ],
  [
    "commitment status population overflow",
    f => { f.global.current.commitments.expiredCommitmentRecords = 2; },
  ],
  [
    "fulfilled timestamp gaps exceed fulfilled population",
    f => { f.global.current.commitments.fulfilledMissingValidTimestamp = 2; },
  ],
  [
    "organization mismatch",
    f => { f.perStore[0].organizationId = STORE2; },
  ],
  [
    "store cardinality mismatch",
    f => { f.perStore = []; },
  ],
  [
    "observation boundary differs by one microsecond",
    f => {
      f.perStore[0].observedFrom =
        "2026-11-30T03:00:00.000001+00:00";
    },
  ],
  [
    "current clock precedes canonical reference",
    f => {
      f.currentObservedAt =
        "2026-11-30T14:59:59.999999+00:00";
    },
  ],
  [
    "global historical aggregate mismatch",
    f => {
      f.global.historical.commitments.recordedCommitments = 1;
    },
  ],
  [
    "global current aggregate mismatch",
    f => {
      f.global.current.commitments.amendedCommitmentRecords = 3;
    },
  ],
  [
    "historical data inside empty observation window",
    f => {
      f.base.perStore[0].observedUntil =
        "2026-11-29T03:00:00+00:00";

      f.perStore[0].observedUntil =
        f.base.perStore[0].observedUntil;

      f.perStore[0].hasObservationWindow = false;
      f.global.hasObservationWindow = false;
    },
  ],
];

for (const [name, mutate] of mutations) {
  test(`rejects ${name}`, () => {
    const f = fixture();

    mutate(f);

    assert.throws(
      () => validate(f),
      /INVALID_CONVERSATION_QUALITY_SNAPSHOT/,
    );
  });
}


test("rejects null latency sample count instead of treating it as zero", () => {
  const f = fixture();

  for (const scope of [f.global, f.perStore[0]]) {
    scope.historical.salesReplies.latencySamples = null;
  }

  assert.throws(
    () => validate(f),
    /latencySamples:INVALID_COUNT/,
  );
});

test("rejects absent latency sample count instead of synthesizing zero", () => {
  const f = fixture();

  for (const scope of [f.global, f.perStore[0]]) {
    delete scope.historical.salesReplies.latencySamples;
  }

  assert.throws(
    () => validate(f),
    /INVALID_CONVERSATION_QUALITY_SNAPSHOT/,
  );
});

test("preserves an explicit zero sample count with null duration evidence", () => {
  const f = fixture();

  for (const scope of [f.global, f.perStore[0]]) {
    Object.assign(scope.historical.salesReplies, {
      providerAcceptedPairs: 0,
      pairsWithoutAcceptanceEvidence: 2,
      latencySamples: 0,
      latencySumMs: null,
      latencyP50Ms: null,
      latencyP95Ms: null,
    });
  }

  const result = validate(f);

  assert.equal(
    result.global.historical.salesReplies.latencySamples,
    0,
  );

  assert.equal(
    result.global.historical.salesReplies.latencySumMs,
    null,
  );

  assert.equal(
    result.global.historical.salesReplies.latencyP50Ms,
    null,
  );

  assert.equal(
    result.global.historical.salesReplies.latencyP95Ms,
    null,
  );
});
