"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

require.extensions[".ts"] = function(module, filename) {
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
  createContinuousImprovementPostHandler: createHandler,
} = require("./route-handler.ts");

const {
  prepareContinuousImprovementSnapshot: prepare,
  adaptContinuousImprovementSnapshot: adapt,
  CI_HISTORICAL_FIELDS,
  CI_CURRENT_FIELDS,
  CI_HISTORY_FIELDS,
  CI_RECOVERY_FIELDS,
  CI_CAPTURE_CURRENT_FIELDS,
  CI_CAPTURE_HISTORY_FIELDS,
  CI_DEFERRED_REASONS,
} = require(
  "../../../../../lib/zion-admin-intelligence-continuous-improvement-snapshot.ts",
);

const {
  analyzeContinuousImprovement: analyze,
} = require(
  "../../../../../lib/zion-admin-intelligence-continuous-improvement-analysis.ts",
);

const STORE = "11111111-1111-4111-8111-111111111111";
const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const CLOCK = new Date("2026-12-01T15:00:00.000Z");
const AS_OF = CLOCK.toISOString();
const CURRENT = "2026-12-01T15:00:00.000001Z";
const FROM = "2026-12-01T03:00:00.000Z";
const ACTIVATED = "2026-11-24T12:00:00.000Z";

const GLOBAL = { kind: "global" };
const INDIVIDUAL = {
  kind: "store",
  storeId: STORE,
};

const TODAY = { preset: "today" };

const PERIOD = {
  startDate: "2026-12-01",
  endDateExclusive: "2026-12-02",
};

const VALID = {
  scope: GLOBAL,
  period: TODAY,
};

function zero(fields) {
  return Object.fromEntries(
    fields.map(key => [key, 0]),
  );
}

function deferred() {
  return Object.fromEntries(
    Object.entries(CI_DEFERRED_REASONS).map(
      ([key, reason]) => [
        key,
        {
          value: null,
          availability: "unavailable",
          reason,
        },
      ],
    ),
  );
}

function dimension(code, events, incidents, stores) {
  return {
    code,
    occurrenceRecords: events,
    distinctIncidents: incidents,
    directlyAffectedStores: stores,
  };
}

function diagnostic({
  events = 0,
  stores = 0,
  currentRecords = 0,
  currentStoreBreadth = 0,
} = {}) {
  const historical = {
    ...zero(CI_HISTORICAL_FIELDS),
    byCategory: [],
    byComponent: [],
    bySource: [],
  };

  if (events > 0) {
    Object.assign(historical, {
      occurrenceRecords: events,
      distinctIncidents: 1,
      singleOccurrenceIncidents: events === 1 ? 1 : 0,
      repeatedOccurrenceIncidents: events > 1 ? 1 : 0,
      additionalOccurrences: events - 1,
      maximumOccurrencesPerIncident: events,
      directlyAffectedStores: stores,

      byCategory: [
        dimension(
          "client_browser_failure",
          events, 1, stores,
        ),
      ],

      byComponent: [
        dimension(
          "client_browser",
          events, 1, stores,
        ),
      ],

      bySource: [
        dimension(
          "client_browser",
          events, 1, stores,
        ),
      ],
    });
  }

  const current = {
    ...zero(CI_CURRENT_FIELDS),
    nonResolvedMaxAgeSeconds: null,
  };

  if (currentRecords > 0) {
    Object.assign(current, {
      currentRecords,
      includedRecords: currentRecords,
      openRecords: currentRecords,
      nonResolvedRecords: currentRecords,
      errorRecords: currentRecords,
      unknownCauseRecords: currentRecords,

      storesWithNonResolvedRecords:
        currentStoreBreadth,

      nonResolvedAgeSumSeconds:
        60 * currentRecords,

      nonResolvedMaxAgeSeconds: 60,
    });
  }

  return {
    hasObservationWindow: true,
    hasCurrentScope: true,
    historical,
    current,
    history: zero(CI_HISTORY_FIELDS),
  };
}

function recovery(empty = false) {
  const values = empty
    ? zero(CI_RECOVERY_FIELDS)
    : {
        failureRecords: 3,
        directRecoveryRecords: 1,
        indirectlyCoveredRecords: 1,
        coveredRecords: 2,
        withoutRecoveryEvidence: 1,
      };

  return {
    activatedAt: ACTIVATED,
    hasObservationWindow: true,

    ...values,

    byFailureCode: empty
      ? []
      : [{
          source: "channel_whatsapp_inbox",
          failureCode: "whatsapp_status_failed_final",
          ...values,
        }],
  };
}

function pipeline(empty = false) {
  return {
    activatedAt: ACTIVATED,
    hasRequestedPeriodWindow: true,

    current: empty
      ? zero(CI_CAPTURE_CURRENT_FIELDS)
      : {
          ...zero(CI_CAPTURE_CURRENT_FIELDS),
          attemptRecords: 2,
          registeredRecords: 1,
          pendingRecords: 1,
          dueRecords: 1,
          recordedAttemptCounterTotal: 2,
        },

    historical: empty
      ? zero(CI_CAPTURE_HISTORY_FIELDS)
      : {
          ...zero(CI_CAPTURE_HISTORY_FIELDS),
          historyRecords: 2,
          registeredStateRecords: 1,
        },
  };
}

function aggregateDiagnostics(rows) {
  const result = diagnostic();

  for (const key of CI_HISTORICAL_FIELDS) {
    result.historical[key] =
      key === "maximumOccurrencesPerIncident"
        ? Math.max(
            0,
            ...rows.map(row => row.historical[key]),
          )
        : rows.reduce(
            (sum, row) => sum + row.historical[key],
            0,
          );
  }

  for (const key of CI_CURRENT_FIELDS) {
    result.current[key] = rows.reduce(
      (sum, row) => sum + row.current[key],
      0,
    );
  }

  const ages = rows
    .map(row => row.current.nonResolvedMaxAgeSeconds)
    .filter(value => value !== null);

  result.current.nonResolvedMaxAgeSeconds =
    ages.length ? Math.max(...ages) : null;

  for (const key of CI_HISTORY_FIELDS) {
    result.history[key] = rows.reduce(
      (sum, row) => sum + row.history[key],
      0,
    );
  }

  for (const key of [
    "byCategory",
    "byComponent",
    "bySource",
  ]) {
    const groups = new Map();

    for (const row of rows) {
      for (const item of row.historical[key]) {
        const group = groups.get(item.code) ||
          dimension(item.code, 0, 0, 0);

        for (const field of [
          "occurrenceRecords",
          "distinctIncidents",
          "directlyAffectedStores",
        ]) {
          group[field] += item[field];
        }

        groups.set(item.code, group);
      }
    }

    result.historical[key] = [...groups.values()];
  }

  return result;
}

function fixture({
  individual = false,
  empty = false,
} = {}) {
  const scope = individual
    ? INDIVIDUAL
    : GLOBAL;

  const evidence = diagnostic({
    events: empty ? 0 : 3,
    stores: empty ? 0 : 1,
    currentRecords: 1,
    currentStoreBreadth: 1,
  });

  if (!empty) {
    evidence.history = {
      ...zero(CI_HISTORY_FIELDS),
      historyRecords: 3,
      incidentsWithHistory: 1,
      creationRecords: 1,
      resolutionTransitions: 1,
      reopeningTransitions: 1,
      distinctResolvedIncidents: 1,
      distinctReopenedIncidents: 1,
    };
  }

  const perStore = [{
    storeId: STORE,
    organizationId: ORG,
    observedFrom: FROM,
    observedUntil: AS_OF,

    ...structuredClone(evidence),

    operationalRecovery:
      recovery(empty),
  }];

  const global = {
    ...structuredClone(evidence),

    operationalRecovery:
      recovery(empty),
  };

  const organizationOnly =
    diagnostic();

  const systemOnly = diagnostic({
    events: empty ? 0 : 2,
    currentRecords: 1,
  });

  const allIncludedDiagnostics =
    aggregateDiagnostics([
      global,
      organizationOnly,
      systemOnly,
    ]);

  return {
    schemaVersion: 1,
    nucleusId: "continuous_improvement",

    currentObservedAt: CURRENT,

    base: {
      schemaVersion: 1,
      timezone: "America/Sao_Paulo",
      asOf: AS_OF,
      scope,

      period: PERIOD,

      inventory: {
        complete: true,

        stores: [{
          storeId: STORE,
          organizationId: ORG,
          createdAt: "2026-11-01T12:00:00.000Z",
        }],
      },

      selectedStoreCount: 1,
      eligibleStoreCount: 1,

      batches: [{
        schemaVersion: 1,
        timezone: "America/Sao_Paulo",
        asOf: AS_OF,

        cells: [{
          storeId: STORE,
          organizationId: ORG,

          ...PERIOD,

          observedFrom: FROM,
          observedUntil: AS_OF,

          metrics: {
            diagnostic_occurrences: {
              value: empty ? 0 : 3,
              availability: "available",
              reason: "CAPTURED_INCIDENTS_ONLY",
            },
          },
        }],
      }],
    },

    global,
    perStore,

    globalOnlyDiagnostics: individual
      ? null
      : {
          hasRequestedPeriodWindow: true,
          organizationOnly,
          systemOnly,
          allIncludedDiagnostics,
        },

    capturePipeline: individual
      ? null
      : {
          ai_run: pipeline(true),
          operational: pipeline(empty),
        },

    deferredMetrics: deferred(),
  };
}

function request(body) {
  return new Request(
    "http://localhost/api/zion-admin/intelligence/continuous-improvement",
    {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
      },

      body: JSON.stringify(body),
    },
  );
}

function harness({
  raw = fixture(),
  authorize,
  readSnapshot,
} = {}) {
  const calls = [];
  const argumentsReceived = [];

  const handler = createHandler({
    authorize: async () => {
      calls.push("authorize");

      return authorize
        ? authorize()
        : null;
    },

    now: () => {
      calls.push("clock");
      return new Date(CLOCK);
    },

    readSnapshot: async args => {
      calls.push("rpc");
      argumentsReceived.push(args);

      if (readSnapshot) {
        return readSnapshot(args);
      }

      return raw;
    },
  });

  return {
    handler,
    calls,
    argumentsReceived,
  };
}

function assertNoStore(response) {
  assert.match(
    response.headers.get("cache-control") || "",
    /no-store/i,
  );
}

async function assertFailure(
  response,
  status,
  code,
) {
  assert.equal(response.status, status);
  assertNoStore(response);

  const body = await response.json();

  assert.equal(body.ok, false);
  assert.equal(body.error, code);

  assert.doesNotMatch(
    JSON.stringify(body),
    /FORBIDDEN_SECRET|sanitized_evidence|credentialMaterial|service_role_key/,
  );

  return body;
}

function assertValue(metric, expected) {
  assert.equal(metric.availability, "partial");
  assert.equal(typeof metric.value, "number");

  assert.ok(
    Math.abs(metric.value - expected) < 0.000000001,
  );
}

// ==============================================
// 01-03: Successful end-to-end handler execution.
// ==============================================

test("CI API 01: global analytical parity and one RPC", async () => {
  const raw = fixture();
  const before = JSON.stringify(raw);

  const h = harness({ raw });

  const response = await h.handler(
    request(VALID),
  );

  assert.equal(response.status, 200);
  assertNoStore(response);

  const body = await response.json();

  const expected = analyze(
    adapt(GLOBAL, TODAY, CLOCK, raw),
  );

  assert.deepEqual(
    body,
    {
      ok: true,
      ...expected,
    },
  );

  assert.deepEqual(
    h.calls,
    ["authorize", "clock", "rpc"],
  );

  assert.equal(
    h.argumentsReceived.length,
    1,
  );

  assert.deepEqual(
    h.argumentsReceived[0],
    prepare(GLOBAL, TODAY, CLOCK).rpcArgs,
  );

  assert.deepEqual(
    Object.keys(h.argumentsReceived[0]).sort(),
    [
      "p_as_of",
      "p_end_date_exclusive",
      "p_start_date",
      "p_store_id",
    ],
  );

  assertValue(
    body.global.historical.counts.occurrenceRecords,
    3,
  );

  assertValue(
    body.globalOnlyDiagnostics.allIncludedDiagnostics
      .historical.counts.occurrenceRecords,
    5,
  );

  assertValue(
    body.global.historical.affectedStoreSharePercent,
    100,
  );

  assertValue(
    body.global.operationalRecovery
      .recoveryEvidenceCoveragePercent,
    200 / 3,
  );

  assertValue(
    body.global.history.counts.resolutionTransitions,
    1,
  );

  assertValue(
    body.global.history.counts.reopeningTransitions,
    1,
  );

  assert.equal(
    body.canonicalSourceLimitations
      .diagnostic_occurrences,
    "CAPTURED_INCIDENTS_ONLY",
  );

  assert.equal(
    Object.keys(body.deferredMetrics).length,
    9,
  );

  assert.equal(
    JSON.stringify(raw),
    before,
  );

  assert.doesNotMatch(
    JSON.stringify(body),
    /"(incident_key|source_record_id|actor_user_id|sanitized_evidence|sanitized_details|sanitized_stack_trace)"\s*:/,
  );
});

test("CI API 02: individual scope isolation", async () => {
  const h = harness({
    raw: fixture({ individual: true }),
  });

  const response = await h.handler(
    request({
      scope: INDIVIDUAL,
      period: TODAY,
    }),
  );

  assert.equal(response.status, 200);
  assertNoStore(response);

  const body = await response.json();

  assert.equal(body.ok, true);
  assert.equal(body.perStore.length, 1);
  assert.equal(body.perStore[0].storeId, STORE);
  assert.equal(body.globalOnlyDiagnostics, null);
  assert.equal(body.capturePipeline, null);

  assert.deepEqual(
    h.argumentsReceived[0],
    prepare(INDIVIDUAL, TODAY, CLOCK).rpcArgs,
  );

  assert.equal(
    h.calls.filter(x => x === "rpc").length,
    1,
  );
});

test("CI API 03: observed zero versus unavailable", async () => {
  const h = harness({
    raw: fixture({ empty: true }),
  });

  const response = await h.handler(request(VALID));

  assert.equal(response.status, 200);
  assertNoStore(response);

  const body = await response.json();

  assertValue(
    body.global.historical.counts.occurrenceRecords,
    0,
  );

  assertValue(
    body.global.current.counts.openRecords,
    1,
  );

  assertValue(
    body.global.historical.affectedStoreSharePercent,
    0,
  );

  assertValue(
    body.global.current.affectedStoreSharePercent,
    100,
  );

  assert.deepEqual(
    body.global.operationalRecovery
      .recoveryEvidenceCoveragePercent,
    {
      value: null,
      availability: "unavailable",
      reason: "NO_ELIGIBLE_DENOMINATOR",
    },
  );
});

// ==============================================
// 04-06: Authorization precedes privileged reads.
// ==============================================

for (const status of [401, 403]) {
  test(`CI API authorization denial ${status}`, async () => {
    const denial = Response.json(
      {
        ok: false,
        error: "ZION_ADMIN_API_FORBIDDEN",
      },
      {
        status,

        headers: {
          "Cache-Control": "private, no-store",
        },
      },
    );

    const h = harness({
      authorize: async () => denial,
    });

    const response = await h.handler(
      request(VALID),
    );

    assert.equal(response.status, status);
    assertNoStore(response);

    assert.deepEqual(
      h.calls,
      ["authorize"],
    );

    assert.equal(
      h.argumentsReceived.length,
      0,
    );
  });
}

test("CI API 06: authorization failure is sanitized", async () => {
  const h = harness({
    authorize: async () => {
      throw new Error("FORBIDDEN_SECRET");
    },
  });

  const response = await h.handler(
    request(VALID),
  );

  await assertFailure(
    response,
    503,
    "CONTINUOUS_IMPROVEMENT_DATA_UNAVAILABLE",
  );

  assert.deepEqual(
    h.calls,
    ["authorize"],
  );
});

// ==============================================
// 07-18: Strict request validation.
// ==============================================

const invalidRequests = [
  ["null root", null],
  ["array root", []],
  ["empty root", {}],

  [
    "missing scope",
    { period: TODAY },
  ],

  [
    "missing period",
    { scope: GLOBAL },
  ],

  [
    "unknown scope",
    {
      scope: { kind: "invalid" },
      period: TODAY,
    },
  ],

  [
    "invalid store identity",
    {
      scope: {
        kind: "store",
        storeId: "invalid",
      },
      period: TODAY,
    },
  ],

  [
    "unknown period",
    {
      scope: GLOBAL,
      period: { preset: "invalid" },
    },
  ],

  [
    "metric override",
    {
      ...VALID,
      metricIds: ["diagnostic_occurrences"],
    },
  ],

  [
    "clock override",
    {
      ...VALID,
      asOf: AS_OF,
    },
  ],

  [
    "rpc override",
    {
      ...VALID,
      rpc: "different_function",
    },
  ],

  [
    "inventory override",
    {
      ...VALID,
      inventory: [],
    },
  ],
];

for (const [label, body] of invalidRequests) {
  test(`CI API invalid request: ${label}`, async () => {
    const h = harness();

    const response = await h.handler(
      request(body),
    );

    await assertFailure(
      response,
      400,
      "INVALID_CONTINUOUS_IMPROVEMENT_REQUEST",
    );

    assert.equal(h.calls[0], "authorize");
    assert.equal(h.calls.includes("rpc"), false);
  });
}

// ==============================================
// 19-20: Invalid request transport.
// ==============================================

test("CI API 19: malformed JSON", async () => {
  const h = harness();

  const response = await h.handler(
    new Request(
      "http://localhost/api/zion-admin/intelligence/continuous-improvement",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: '{"scope":',
      },
    ),
  );

  await assertFailure(
    response,
    400,
    "INVALID_CONTINUOUS_IMPROVEMENT_REQUEST",
  );

  assert.equal(h.calls.includes("rpc"), false);
});

test("CI API 20: unsupported content type", async () => {
  const h = harness();

  const response = await h.handler(
    new Request(
      "http://localhost/api/zion-admin/intelligence/continuous-improvement",
      {
        method: "POST",
        headers: {
          "Content-Type": "text/plain",
        },
        body: JSON.stringify(VALID),
      },
    ),
  );

  await assertFailure(
    response,
    400,
    "INVALID_CONTINUOUS_IMPROVEMENT_REQUEST",
  );

  assert.equal(h.calls.includes("rpc"), false);
});

// ==============================================
// 21-22: RPC failures.
// ==============================================

test("CI API 21: RPC exception sanitized", async () => {
  const h = harness({
    readSnapshot: async () => {
      throw new Error("FORBIDDEN_SECRET");
    },
  });

  const response = await h.handler(request(VALID));

  await assertFailure(
    response,
    503,
    "CONTINUOUS_IMPROVEMENT_DATA_UNAVAILABLE",
  );

  assert.deepEqual(
    h.calls,
    ["authorize", "clock", "rpc"],
  );
});

test("CI API 22: missing snapshot rejected", async () => {
  const h = harness({ raw: null });

  const response = await h.handler(request(VALID));

  await assertFailure(
    response,
    503,
    "CONTINUOUS_IMPROVEMENT_DATA_UNAVAILABLE",
  );

  assert.equal(
    h.calls.filter(x => x === "rpc").length,
    1,
  );
});

// ==============================================
// 23-30: Malformed privileged responses.
// ==============================================

const corruptions = [
  [
    "wrong nucleus",
    raw => {
      raw.nucleusId = "incorrect";
    },
  ],

  [
    "incomplete store inventory",
    raw => {
      raw.perStore = [];
    },
  ],

  [
    "global occurrence inconsistency",
    raw => {
      raw.global.historical.occurrenceRecords += 1;
    },
  ],

  [
    "invalid recovery partition",
    raw => {
      raw.global.operationalRecovery.coveredRecords = 3;
    },
  ],

  [
    "system evidence attributed to store",
    raw => {
      raw.globalOnlyDiagnostics.systemOnly
        .historical.directlyAffectedStores = 1;
    },
  ],

  [
    "invalid capture state",
    raw => {
      raw.capturePipeline.operational.current.dueRecords = 3;
    },
  ],

  [
    "invented deferred metric",
    raw => {
      raw.deferredMetrics.storeSatisfaction.value = 0;
    },
  ],

  [
    "unexpected sensitive field",
    raw => {
      raw.sanitized_evidence = {
        material: "FORBIDDEN_SECRET",
      };
    },
  ],
];

for (const [label, mutate] of corruptions) {
  test(`CI API malformed snapshot: ${label}`, async () => {
    const raw = fixture();
    mutate(raw);

    const h = harness({ raw });

    const response = await h.handler(
      request(VALID),
    );

    await assertFailure(
      response,
      503,
      "CONTINUOUS_IMPROVEMENT_DATA_UNAVAILABLE",
    );

    assert.equal(
      h.calls.filter(x => x === "rpc").length,
      1,
    );
  });
}

// ==============================================
// 31-32: Individual scope must never leak.
// ==============================================

for (const field of [
  "globalOnlyDiagnostics",
  "capturePipeline",
]) {
  test(`CI API individual leakage: ${field}`, async () => {
    const raw = fixture({
      individual: true,
    });

    raw[field] = fixture()[field];

    const h = harness({ raw });

    const response = await h.handler(
      request({
        scope: INDIVIDUAL,
        period: TODAY,
      }),
    );

    await assertFailure(
      response,
      503,
      "CONTINUOUS_IMPROVEMENT_DATA_UNAVAILABLE",
    );
  });
}

// ==============================================
// 33: Production route wiring.
// ==============================================

test("CI API 33: shared authorization and read-only RPC wiring", () => {
  const route = fs.readFileSync(
    path.join(__dirname, "route.ts"),
    "utf8",
  );

  const handler = fs.readFileSync(
    path.join(__dirname, "route-handler.ts"),
    "utf8",
  );

  assert.match(
    route,
    /resolveZionAdminApiAccess/,
  );

  assert.match(
    route,
    /manage_accounts/,
  );

  assert.match(
    route,
    /createContinuousImprovementPostHandler/,
  );

  assert.equal(
    (
      route.match(
        /read_zion_admin_continuous_improvement_snapshot_by_system/g,
      ) || []
    ).length,
    1,
  );

  assert.doesNotMatch(
    route,
    /read_zion_admin_security_snapshot_by_system/,
  );

  assert.doesNotMatch(
    route + handler,
    /\.(insert|update|delete|upsert)\s*\(/,
  );

  assert.match(
    handler,
    /prepareContinuousImprovementSnapshot/,
  );

  assert.match(
    handler,
    /adaptContinuousImprovementSnapshot/,
  );

  assert.match(
    handler,
    /analyzeContinuousImprovement/,
  );

  assert.match(
    handler,
    /no-store/,
  );
});
