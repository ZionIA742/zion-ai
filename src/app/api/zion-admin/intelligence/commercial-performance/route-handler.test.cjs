const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

require.extensions[".ts"] = function (module, filename) {
  const compiled = ts.transpileModule(
    fs.readFileSync(filename, "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: filename,
    },
  );

  module._compile(compiled.outputText, filename);
};

const {
  createCommercialPerformancePostHandler: createHandler,
} = require("./route-handler.ts");

const {
  COMMERCIAL_PERFORMANCE_METRIC_IDS: ids,
  COMMERCIAL_HISTORICAL_FIELDS: historyFields,
  COMMERCIAL_CURRENT_FIELDS: currentFields,
  DEFERRED_COMMERCIAL_METRIC_IDS: deferredIds,
  adaptCommercialPerformanceSnapshot: adapt,
} = require(
  "../../../../../lib/zion-admin-intelligence-commercial-performance-snapshot.ts"
);

const {
  analyzeCommercialPerformance: analyze,
} = require(
  "../../../../../lib/zion-admin-intelligence-commercial-performance-analysis.ts"
);

const clock = new Date("2026-11-30T19:00:00.000Z");
const asOf = clock.toISOString();
const currentAt = "2026-11-30T19:00:00.000001Z";

const storeId =
  "10000000-0000-4000-8000-000000000001";

const orgId =
  "20000000-0000-4000-8000-000000000001";

const otherStoreId =
  "10000000-0000-4000-8000-000000000002";

const validBody = {
  scope: { kind: "global" },
  period: { preset: "today" },
};

const endpoint =
  "http://localhost/api/zion-admin/intelligence/commercial-performance";

function request(body = validBody) {
  return new Request(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

function zeros(keys) {
  return Object.fromEntries(
    keys.map(key => [key, 0]),
  );
}

function deferred() {
  return Object.fromEntries(
    deferredIds.map(id => [
      id,
      {
        value: null,
        availability: "unavailable",
        reason: "P9_COMMERCIAL_AUTHORITY_PENDING",
      },
    ]),
  );
}

/*
 * Synthetic RPC response with a complete, canonical
 * base snapshot. No adapter or analyzer is mocked.
 */

function fixture(scope = validBody.scope) {
  const startDate = "2026-11-30";
  const endDateExclusive = "2026-12-01";

  const observedFrom = "2026-11-30T03:00:00.000Z";
  const observedUntil = asOf;

  const metrics = Object.fromEntries(
    ids.map(id => [
      id,
      {
        value: 2,
        availability: "available",
        reason:
          id === "quotes_sent_recorded" ||
          id === "contracts_completed"
            ? "RECORDED_DATA_ONLY"
            : null,
      },
    ]),
  );

  const historical = {
    ...zeros(historyFields),

    earlyStageTransitionEvents: 3,
    opportunitiesWithEarlyTransitions: 2,
    transitionsIntoQualification: 2,
    transitionsIntoQuote: 1,

    humanLeadQuoteAcceptedOperations: 2,
    humanLeadQuotesWithAcceptance: 1,
    humanLeadQuoteVersionsWithAcceptance: 1,

    contractRecordsCreated: 2,
  };

  const current = {
    ...zeros(currentFields),

    opportunityRecords: 4,
    qualificationStageRecords: 3,
    paymentClosingStageRecords: 1,

    goalConfigurationRecords: 1,
    goalEnabledRecords: 1,
    goalEnabledValidAmountRecords: 1,
    goalEnabledValidAmountCents: 12000000,
  };

  const evidence = {
    hasObservationWindow: true,
    historical,
    current,
  };

  return {
    schemaVersion: 1,
    nucleusId: "commercial_performance",

    base: {
      schemaVersion: 1,
      timezone: "America/Sao_Paulo",
      asOf,
      scope,

      period: {
        startDate,
        endDateExclusive,
      },

      inventory: {
        complete: true,
        stores: [{
          storeId,
          organizationId: orgId,
          createdAt: "2026-11-01T03:00:00.000Z",
        }],
      },

      selectedStoreCount: 1,
      eligibleStoreCount: 1,

      batches: [{
        schemaVersion: 1,
        timezone: "America/Sao_Paulo",
        asOf,

        cells: [{
          storeId,
          organizationId: orgId,
          startDate,
          endDateExclusive,
          observedFrom,
          observedUntil,
          metrics,
        }],
      }],
    },

    currentObservedAt: currentAt,
    global: structuredClone(evidence),

    perStore: [{
      storeId,
      organizationId: orgId,
      observedFrom,
      observedUntil,
      ...structuredClone(evidence),
    }],

    deferredMetrics: deferred(),
  };
}

function harness(options = {}) {
  const calls = [];

  const handler = createHandler({
    authorize: async () => {
      calls.push(["authorize"]);

      if (options.authorizationError) {
        throw new Error("PRIVATE_AUTHORIZATION_ERROR");
      }

      return Object.hasOwn(options, "denial")
        ? options.denial
        : null;
    },

    now: () => {
      calls.push(["clock"]);

      return options.clock ?? clock;
    },

    readSnapshot: async args => {
      calls.push(["rpc", args]);

      if (options.rpcError) {
        throw new Error("PRIVATE_RPC_ERROR");
      }

      return Object.hasOwn(options, "raw")
        ? options.raw
        : fixture();
    },
  });

  return { handler, calls };
}

function rpcCalls(h) {
  return h.calls.filter(
    entry => entry[0] === "rpc",
  );
}

function assertNoStore(response) {
  assert.match(
    response.headers.get("cache-control") ?? "",
    /\bno-store\b/i,
  );
}

async function assertFailure(response, status, error) {
  assert.equal(response.status, status);
  assertNoStore(response);

  assert.deepEqual(await response.json(), {
    ok: false,
    error,
  });
}

const invalidRequest =
  "INVALID_COMMERCIAL_PERFORMANCE_REQUEST";

const unavailable =
  "COMMERCIAL_PERFORMANCE_DATA_UNAVAILABLE";

test("global route performs real adapter and analytical pipeline", async () => {
  const raw = fixture();

  const h = harness({ raw });

  const response = await h.handler(request());

  assert.equal(response.status, 200);
  assertNoStore(response);

  const result = await response.json();

  const expected = analyze(
    adapt(
      validBody.scope,
      validBody.period,
      clock,
      raw,
    ),
  );

  assert.deepEqual(result, {
    ok: true,
    ...JSON.parse(JSON.stringify(expected)),
  });

  assert.deepEqual(
    h.calls.map(entry => entry[0]),
    ["authorize", "clock", "rpc"],
  );

  assert.deepEqual(rpcCalls(h)[0][1], {
    p_store_id: null,
    p_start_date: "2026-11-30",
    p_end_date_exclusive: "2026-12-01",
    p_as_of: asOf,
  });
});

test("individual request preserves selected store identity", async () => {
  const scope = {
    kind: "store",
    storeId,
  };

  const h = harness({
    raw: fixture(scope),
  });

  const response = await h.handler(request({
    scope,
    period: validBody.period,
  }));

  assert.equal(response.status, 200);

  const result = await response.json();

  assert.equal(result.perStore.length, 1);
  assert.equal(result.perStore[0].storeId, storeId);
  assert.equal(rpcCalls(h).length, 1);

  assert.equal(
    rpcCalls(h)[0][1].p_store_id,
    storeId,
  );
});

test("response preserves every deferred P9 indicator", async () => {
  const h = harness();

  const response = await h.handler(request());

  assert.equal(response.status, 200);

  const result = await response.json();

  assert.deepEqual(
    result.deferredMetrics,
    deferred(),
  );
});

test("positive evidence is not interpreted as revenue or sales", async () => {
  const h = harness();

  const response = await h.handler(request());

  assert.equal(response.status, 200);

  const result = await response.json();

  assert.equal(
    result.global.historical.counts
      .humanLeadQuoteAcceptedOperations.value,
    2,
  );

  assert.equal(
    result.global.current.counts
      .goalEnabledValidAmountCents.value,
    12000000,
  );

  assert.equal(
    result.deferredMetrics.salesRevenueCents.value,
    null,
  );

  assert.equal(
    result.deferredMetrics.salesCompleted.value,
    null,
  );
});

test("response does not expose raw RPC snapshot or credentials", async () => {
  const h = harness();

  const response = await h.handler(request());

  assert.equal(response.status, 200);

  const result = await response.json();

  for (const key of [
    "base",
    "batches",
    "inventory",
    "raw",
    "serviceRoleKey",
    "sessionUserId",
  ]) {
    assert.equal(Object.hasOwn(result, key), false);
  }
});

for (const status of [401, 403]) {
  test(`authorization denial ${status} prevents all privileged work`, async () => {
    const denial = Response.json({
      ok: false,
      error: "DENIED",
    }, {
      status,
      headers: {
        "Cache-Control": "private, no-store",
      },
    });

    const h = harness({ denial });

    const req = new Request(endpoint, {
      method: "POST",
      body: "{invalid",
    });

    const result = await h.handler(req);

    assert.equal(result, denial);
    assert.equal(result.status, status);
    assertNoStore(result);
    assert.equal(req.bodyUsed, false);

    assert.deepEqual(h.calls, [
      ["authorize"],
    ]);
  });
}

test("authorization failure fails closed", async () => {
  const h = harness({
    authorizationError: true,
  });

  await assertFailure(
    await h.handler(request()),
    503,
    unavailable,
  );

  assert.equal(rpcCalls(h).length, 0);
});

test("invalid authorization dependency fails closed", async () => {
  const h = harness({
    denial: undefined,
  });

  await assertFailure(
    await h.handler(request()),
    503,
    unavailable,
  );

  assert.equal(rpcCalls(h).length, 0);
});

test("invalid server clock never reaches RPC", async () => {
  const h = harness({
    clock: new Date(NaN),
  });

  await assertFailure(
    await h.handler(request()),
    503,
    unavailable,
  );

  assert.equal(rpcCalls(h).length, 0);
});

const invalidBodies = [
  ["null body", null],

  ["array body", []],

  ["missing period", {
    scope: validBody.scope,
  }],

  ["missing scope", {
    period: validBody.period,
  }],

  ["invalid scope", {
    ...validBody,
    scope: { kind: "unknown" },
  }],

  ["invalid store UUID", {
    ...validBody,
    scope: {
      kind: "store",
      storeId: "invalid",
    },
  }],

  ["invalid period", {
    ...validBody,
    period: {
      preset: "unknown",
    },
  }],

  ["future period", {
    ...validBody,
    period: {
      preset: "custom",
      startDate: "2027-01-01",
      endDate: "2027-01-02",
    },
  }],

  ["caller-supplied clock", {
    ...validBody,
    asOf,
  }],

  ["caller-supplied organization", {
    ...validBody,
    organizationId: orgId,
  }],

  ["caller-supplied metric IDs", {
    ...validBody,
    metricIds: ["sales_completed"],
  }],

  ["caller-supplied RPC name", {
    ...validBody,
    rpc: "untrusted_function",
  }],

  ["caller-supplied inventory", {
    ...validBody,
    inventory: [],
  }],

  ["caller-supplied evidence", {
    ...validBody,
    global: {},
  }],
];

for (const [name, body] of invalidBodies) {
  test(`reject ${name} before privileged read`, async () => {
    const h = harness();

    await assertFailure(
      await h.handler(request(body)),
      400,
      invalidRequest,
    );

    assert.equal(rpcCalls(h).length, 0);
  });
}

test("malformed JSON never reaches RPC", async () => {
  const h = harness();

  const req = new Request(endpoint, {
    method: "POST",
    body: '{"scope":',
  });

  await assertFailure(
    await h.handler(req),
    400,
    invalidRequest,
  );

  assert.equal(rpcCalls(h).length, 0);
});

test("oversized request never reaches RPC", async () => {
  const h = harness();

  const req = new Request(endpoint, {
    method: "POST",
    body: JSON.stringify({
      ...validBody,
      excess: "x".repeat(70000),
    }),
  });

  await assertFailure(
    await h.handler(req),
    400,
    invalidRequest,
  );

  assert.equal(rpcCalls(h).length, 0);
});

test("RPC exception does not expose internal details", async () => {
  const h = harness({
    rpcError: true,
  });

  await assertFailure(
    await h.handler(request()),
    503,
    unavailable,
  );

  assert.equal(rpcCalls(h).length, 1);
});

test("null RPC response fails closed", async () => {
  const h = harness({ raw: null });

  await assertFailure(
    await h.handler(request()),
    503,
    unavailable,
  );

  assert.equal(rpcCalls(h).length, 1);
});

function invalidSnapshot(name, mutate) {
  test(name, async () => {
    const raw = fixture();

    mutate(raw);

    const h = harness({ raw });

    await assertFailure(
      await h.handler(request()),
      503,
      unavailable,
    );

    assert.equal(rpcCalls(h).length, 1);
  });
}

invalidSnapshot(
  "reject incorrect nucleus",
  raw => {
    raw.nucleusId = "invalid";
  },
);

invalidSnapshot(
  "reject incorrect schema version",
  raw => {
    raw.schemaVersion = 2;
  },
);

invalidSnapshot(
  "reject invalid canonical base",
  raw => {
    raw.base.inventory.complete = false;
  },
);

invalidSnapshot(
  "reject cross-organization evidence",
  raw => {
    raw.perStore[0].organizationId =
      "30000000-0000-4000-8000-000000000001";
  },
);

invalidSnapshot(
  "reject missing individual store",
  raw => {
    raw.perStore = [];
  },
);

invalidSnapshot(
  "reject unexpected individual store",
  raw => {
    raw.perStore[0].storeId = otherStoreId;
  },
);

invalidSnapshot(
  "reject divergent global totals",
  raw => {
    raw.global.historical.contractRecordsCreated += 1;
  },
);

invalidSnapshot(
  "reject fabricated completed sale value",
  raw => {
    raw.deferredMetrics.salesCompleted.value = 0;
  },
);

invalidSnapshot(
  "reject missing deferred metric",
  raw => {
    delete raw.deferredMetrics.salesRevenueCents;
  },
);

invalidSnapshot(
  "reject stale current observation clock",
  raw => {
    raw.currentObservedAt =
      "2026-11-30T18:59:59.999999Z";
  },
);

test("wrong requested store cannot receive another store snapshot", async () => {
  const scope = {
    kind: "store",
    storeId,
  };

  const h = harness({
    raw: fixture(scope),
  });

  await assertFailure(
    await h.handler(request({
      scope: {
        kind: "store",
        storeId: otherStoreId,
      },
      period: validBody.period,
    })),
    503,
    unavailable,
  );

  assert.equal(rpcCalls(h).length, 1);
});
