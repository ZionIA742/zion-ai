const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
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
  createConversationQualityPostHandler,
} = require("./route-handler.ts");

const CLOCK = "2026-11-30T15:00:00.000Z";
const STORE = "11111111-1111-4111-8111-111111111111";
const ORG = "33333333-3333-4333-8333-333333333333";

const METRICS = [
  "sales_ai_messages",
  "assistant_messages",
  "assistant_incoming_messages",
];

const GLOBAL = { kind: "global" };

const INDIVIDUAL = {
  kind: "store",
  storeId: STORE,
};

const PERIOD = { preset: "today" };

const VALID = {
  scope: GLOBAL,
  period: PERIOD,
};

const PRIVATE_CACHE = "private, no-store, max-age=0";

const clone = value => JSON.parse(JSON.stringify(value));

function request(body = VALID) {
  return new Request(
    "http://localhost/api/zion-admin/intelligence/conversation-quality",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
}

function rawRequest(body) {
  return new Request(
    "http://localhost/api/zion-admin/intelligence/conversation-quality",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body,
    },
  );
}

function snapshot(scope = GLOBAL) {
  const identity = {
    storeId: STORE,
    organizationId: ORG,
    observedFrom: "2026-11-30T03:00:00.000Z",
    observedUntil: CLOCK,
  };

  const metrics = Object.fromEntries(
    METRICS.map((id, index) => [
      id,
      {
        value: [2, 3, 2][index],
        availability: "partial",
        reason: "RECORDED_DATA_ONLY",
      },
    ]),
  );

  const historical = {
    messages: {
      recorded: 5,
      deletedRecords: 0,
      retainedRecords: 5,
      customerIncoming: 2,
      salesAiOutgoing: 2,
      humanOutgoing: 1,
      otherSenderDirection: 0,
      capturedContext: 4,
      legacyUnknownContext: 1,
      pendingContext: 0,
      noActiveSession: 0,
      aiProviderAccepted: 1,
      humanProviderAccepted: 0,
    },

    salesReplies: {
      recordedSets: 2,
      validPairs: 2,
      invalidOrIncompletePairs: 0,
      providerAcceptedPairs: 1,
      pairsWithoutAcceptanceEvidence: 1,
      pairsWithDeliveryTimestamp: 1,
      pairsWithReadTimestamp: 0,
      latencySamples: 1,
      latencySumMs: 15000,
      latencyP50Ms: 15000,
      latencyP95Ms: 15000,
    },

    assistantReplies: {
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
    },

    humanTakeovers: {
      recordedHumanTakeoverEvents: 2,
      distinctConversations: 1,
    },

    commitments: {
      recordedCommitments: 1,
      invalidRecordedCommitments: 0,
      recordedFulfilledTransitions: 0,
      recordedCancelledTransitions: 0,
      recordedExpiredTransitions: 0,
    },
  };

  const current = {
    conversations: {
      scopedConversations: 3,
      closedConversations: 0,
      withoutEligibleMessages: 1,
      withCustomerMessages: 2,
      humanControlFlag: 1,
      leaseRecords: 1,
      unreleasedLeases: 1,
      releasedLeaseRecords: 0,
      hardHolds: 0,
      flagAndUnreleasedLease: 1,
      flagWithoutUnreleasedLease: 0,
      unreleasedLeaseWithoutFlag: 0,
      invalidLeaseChronology: 0,
      recordedWaitingSignals: 1,
      nonclosedWaitingSignals: 1,
      nonclosedWaitingUnderHumanControl: 1,
      missingLaterAcceptanceEvidence: 2,
      outgoingRecordedWithoutLaterAcceptanceEvidence: 1,
      customerOutgoingTimestampTies: 0,
      projectionLastTimestampMismatches: 0,
      projectionCustomerLast: 1,
      nonclosedWaitingAgeSamples: 1,
      nonclosedWaitingAgeSumMs: 30000,
      nonclosedLongestWaitingAgeMs: 30000,
    },

    commitments: {
      recordedCommitments: 1,
      invalidEvidenceRecords: 0,
      activeCommitments: 1,
      overdueActiveCommitments: 1,
      fulfilledCommitmentRecords: 0,
      cancelledCommitmentRecords: 0,
      expiredCommitmentRecords: 0,
      amendedCommitmentRecords: 0,
      fulfilledMissingValidTimestamp: 0,
    },
  };

  const evidence = {
    hasObservationWindow: true,
    historical,
    current,
  };

  return {
    schemaVersion: 1,
    nucleusId: "conversation_quality",

    base: {
      schemaVersion: 1,
      timezone: "America/Sao_Paulo",
      asOf: CLOCK,
      scope: clone(scope),

      period: {
        startDate: "2026-11-30",
        endDateExclusive: "2026-12-01",
      },

      inventory: {
        complete: true,
        stores: [
          {
            storeId: STORE,
            organizationId: ORG,
            createdAt: "2026-10-01T03:00:00.000Z",
          },
        ],
      },

      selectedStoreCount: 1,
      eligibleStoreCount: 1,

      batches: [
        {
          schemaVersion: 1,
          timezone: "America/Sao_Paulo",
          asOf: CLOCK,

          cells: [
            {
              ...identity,
              startDate: "2026-11-30",
              endDateExclusive: "2026-12-01",
              metrics,
            },
          ],
        },
      ],
    },

    currentObservedAt:
      "2026-11-30T15:00:00.000123+00:00",

    global: evidence,

    perStore: [
      {
        ...identity,
        ...clone(evidence),
      },
    ],
  };
}

function harness(options = {}) {
  const calls = {
    authorize: 0,
    read: 0,
    now: 0,
    args: [],
  };

  const post = createConversationQualityPostHandler({
    authorize: async () => {
      calls.authorize++;

      if (options.authorize) {
        return options.authorize();
      }

      return null;
    },

    now: () => {
      calls.now++;

      return options.now
        ? options.now()
        : new Date(CLOCK);
    },

    readSnapshot: async args => {
      calls.read++;
      calls.args.push(clone(args));

      if (options.readSnapshot) {
        return options.readSnapshot(args);
      }

      return snapshot(options.scope ?? GLOBAL);
    },
  });

  return { post, calls };
}

function assertNoStore(response) {
  assert.match(
    response.headers.get("cache-control") ?? "",
    /no-store/i,
  );
}

async function assertError(response, status, code) {
  assert.equal(response.status, status);
  assertNoStore(response);

  assert.deepEqual(
    await response.json(),
    {
      ok: false,
      error: code,
    },
  );
}

for (const status of [401, 403, 409]) {
  test(`authorization denial ${status} precedes privileged work`, async () => {
    const denial = Response.json(
      {
        ok: false,
        error: "TEST_AUTHORIZATION_DENIAL",
      },
      {
        status,
        headers: {
          "Cache-Control": PRIVATE_CACHE,
        },
      },
    );

    const { post, calls } = harness({
      authorize: () => denial,
    });

    const req = rawRequest("{invalid-json");

    const response = await post(req);

    assert.equal(response, denial);
    assert.equal(response.status, status);
    assertNoStore(response);

    assert.equal(req.bodyUsed, false);
    assert.equal(calls.authorize, 1);
    assert.equal(calls.read, 0);
    assert.equal(calls.now, 0);
  });
}

for (const scope of [GLOBAL, INDIVIDUAL]) {
  test(`real adapter and analysis integration for ${scope.kind}`, async () => {
    const { post, calls } = harness({ scope });

    const response = await post(
      request({ scope, period: PERIOD }),
    );

    const body = await response.json();

    assert.equal(
      response.status,
      200,
      JSON.stringify(body),
    );

    assertNoStore(response);

    assert.equal(body.ok, true);
    assert.equal(body.schemaVersion, 1);
    assert.equal(body.nucleusId, "conversation_quality");

    assert.deepEqual(body.scope, scope);
    assert.equal(body.asOf, CLOCK);

    assert.equal(
      body.currentObservedAt,
      "2026-11-30T15:00:00.000123+00:00",
    );

    assert.equal(body.eligibleStoreCount, 1);
    assert.equal(body.selectedStoreCount, 1);
    assert.equal(body.observedPopulation, 1);
    assert.equal(body.currentObservedPopulation, 1);
    assert.equal(body.outsideObservationStores, 0);

    assert.equal(body.perStore.length, 1);
    assert.equal(body.perStore[0].storeId, STORE);
    assert.equal(body.perStore[0].organizationId, ORG);

    const s = body.global.historical.salesAi;

    assert.equal(s.validPairs.value, 2);
    assert.equal(s.acceptanceCoveragePercent.value, 50);
    assert.equal(s.acceptanceLatency.averageMs.value, 15000);
    assert.equal(s.acceptanceLatency.p50Ms.value, 15000);
    assert.equal(s.provenSendFailureRatePercent.value, null);

    const a = body.global.historical.assistantAi;

    assert.equal(a.validLinkedReplyRecords.value, 1);
    assert.equal(a.recordedReplyLatency.averageMs.value, 3000);
    assert.equal(a.firstResponseTimeMs.value, null);

    assert.equal(
      body.global.current.waiting.recordedWaitingSignals.value,
      1,
    );

    assert.equal(
      body.global.current.waiting.age.averageMs.value,
      30000,
    );

    assert.equal(
      body.global.current.waiting.provenUnansweredCustomers.value,
      null,
    );

    assert.equal(
      body.global.current.commitments.overdueActiveCommitments.value,
      1,
    );

    assert.equal(
      body.global.current.commitments.overdueActiveSharePercent.value,
      100,
    );

    assert.equal(
      body.global.current.commitments.fulfillmentRatePercent.value,
      null,
    );

    assert.deepEqual(
      body.global.historical,
      body.perStore[0].historical,
    );

    assert.deepEqual(
      body.global.current,
      body.perStore[0].current,
    );

    assert.equal(
      body.global.qualityAssessment.semanticQualityScore.value,
      null,
    );

    assert.ok(body.canonicalMetrics);
    assert.ok(body.sourcePolicy);

    assert.equal(calls.authorize, 1);
    assert.equal(calls.now, 1);
    assert.equal(calls.read, 1);

    assert.deepEqual(calls.args[0], {
      p_store_id: scope.kind === "store"
        ? STORE
        : null,

      p_start_date: "2026-11-30",
      p_end_date_exclusive: "2026-12-01",
      p_as_of: CLOCK,
    });
  });
}

const invalidBodies = [
  ["null body", null],

  ["array body", []],

  [
    "browser-supplied clock",
    {
      ...VALID,
      asOf: CLOCK,
    },
  ],

  [
    "browser-supplied metric inventory",
    {
      ...VALID,
      metricIds: METRICS,
    },
  ],

  [
    "browser-supplied organization",
    {
      ...VALID,
      organizationId: ORG,
    },
  ],

  [
    "unknown scope",
    {
      ...VALID,
      scope: { kind: "organization" },
    },
  ],

  [
    "unknown period",
    {
      ...VALID,
      period: { preset: "unsupported" },
    },
  ],

  [
    "invalid store identity",
    {
      ...VALID,
      scope: {
        kind: "store",
        storeId: "not-a-uuid",
      },
    },
  ],
];

for (const [label, body] of invalidBodies) {
  test(`rejects ${label} before RPC access`, async () => {
    const { post, calls } = harness();

    await assertError(
      await post(request(body)),
      400,
      "INVALID_CONVERSATION_QUALITY_REQUEST",
    );

    assert.equal(calls.authorize, 1);
    assert.equal(calls.read, 0);
  });
}

test("malformed JSON is rejected without RPC access", async () => {
  const { post, calls } = harness();

  await assertError(
    await post(rawRequest("{invalid")),
    400,
    "INVALID_CONVERSATION_QUALITY_REQUEST",
  );

  assert.equal(calls.read, 0);
});

test("oversized request is rejected without RPC access", async () => {
  const { post, calls } = harness();

  const body = JSON.stringify(VALID) + " ".repeat(70000);

  await assertError(
    await post(rawRequest(body)),
    400,
    "INVALID_CONVERSATION_QUALITY_REQUEST",
  );

  assert.equal(calls.read, 0);
});

test("RPC failure returns sanitized 503", async () => {
  const { post, calls } = harness({
    readSnapshot: async () => {
      throw new Error(
        "PRIVATE_DATABASE_ERROR_MUST_NOT_LEAK",
      );
    },
  });

  await assertError(
    await post(request()),
    503,
    "CONVERSATION_QUALITY_DATA_UNAVAILABLE",
  );

  assert.equal(calls.read, 1);
});

test("inconsistent privileged snapshot fails closed", async () => {
  const raw = snapshot();

  raw.global.current.commitments.overdueActiveCommitments = 2;

  const { post, calls } = harness({
    readSnapshot: async () => raw,
  });

  await assertError(
    await post(request()),
    503,
    "CONVERSATION_QUALITY_DATA_UNAVAILABLE",
  );

  assert.equal(calls.read, 1);
});

test("invalid server clock is rejected before RPC access", async () => {
  const { post, calls } = harness({
    now: () => new Date("invalid"),
  });

  await assertError(
    await post(request()),
    503,
    "CONVERSATION_QUALITY_DATA_UNAVAILABLE",
  );

  assert.equal(calls.read, 0);
});

test("production route uses only the protected conversation quality RPC", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "route.ts"),
    "utf8",
  );

  assert.match(source, /resolveZionAdminApiAccess/);
  assert.match(source, /manage_accounts/);
  assert.match(source, /createConversationQualityPostHandler/);
  assert.match(source, /read_zion_admin_conversation_quality_snapshot_by_system/);

  assert.match(source, /force-dynamic/);
  assert.match(source, /nodejs/);

  assert.equal(
    (
      source.match(
        /read_zion_admin_conversation_quality_snapshot_by_system/g,
      ) ?? []
    ).length,
    1,
  );

  assert.doesNotMatch(
    source,
    /read_zion_admin_ai_performance_snapshot_by_system/,
  );

  assert.doesNotMatch(
    source,
    /\.insert\s*\(|\.update\s*\(|\.delete\s*\(|\.upsert\s*\(/,
  );
});
