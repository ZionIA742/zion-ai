"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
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
  prepareContinuousImprovementSnapshot,
  adaptContinuousImprovementSnapshot,
  validateContinuousImprovementEvidence,
  CI_HISTORICAL_FIELDS,
  CI_CURRENT_FIELDS,
  CI_HISTORY_FIELDS,
  CI_RECOVERY_FIELDS,
  CI_CAPTURE_CURRENT_FIELDS,
  CI_CAPTURE_HISTORY_FIELDS,
  CI_DEFERRED_REASONS,
} = require(
  "./zion-admin-intelligence-continuous-improvement-snapshot.ts",
);

const STORE = "11111111-1111-4111-8111-111111111111";
const STORE2 = "22222222-2222-4222-8222-222222222222";
const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const CLOCK = new Date("2026-12-01T15:00:00.000Z");
const AS_OF = CLOCK.toISOString();
const CURRENT = "2026-12-01T15:00:00.000001Z";
const FROM = "2026-12-01T03:00:00.000Z";
const ACTIVATED = "2026-11-24T12:00:00.000Z";

const GLOBAL = { kind: "global" };
const INDIVIDUAL = { kind: "store", storeId: STORE };
const TODAY = { preset: "today" };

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

function dimension(code, n, incidents, stores) {
  return {
    code,
    occurrenceRecords: n,
    distinctIncidents: incidents,
    directlyAffectedStores: stores,
  };
}

function diagnostic({
  window = true,
  currentScope = true,
  events = 0,
  storeBreadth = 0,
  currentRecords = 0,
  currentBreadth = 0,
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
      directlyAffectedStores: storeBreadth,

      byCategory: [
        dimension(
          "client_browser_failure",
          events, 1, storeBreadth,
        ),
      ],

      byComponent: [
        dimension(
          "client_browser",
          events, 1, storeBreadth,
        ),
      ],

      bySource: [
        dimension(
          "client_browser",
          events, 1, storeBreadth,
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
      storesWithNonResolvedRecords: currentBreadth,
      nonResolvedAgeSumSeconds: 60 * currentRecords,
      nonResolvedMaxAgeSeconds: 60,
    });
  }

  return {
    hasObservationWindow: window,
    hasCurrentScope: currentScope,
    historical,
    current,
    history: zero(CI_HISTORY_FIELDS),
  };
}

function recovery({
  window = true,
  activation = ACTIVATED,
  failures = 0,
  direct = 0,
  indirect = 0,
} = {}) {
  const counts = {
    failureRecords: failures,
    directRecoveryRecords: direct,
    indirectlyCoveredRecords: indirect,
    coveredRecords: direct + indirect,
    withoutRecoveryEvidence: failures - direct - indirect,
  };

  return {
    activatedAt: activation,
    hasObservationWindow: window,
    ...counts,

    byFailureCode: failures > 0
      ? [{
          source: "channel_whatsapp_inbox",
          failureCode: "whatsapp_status_failed_final",
          ...counts,
        }]
      : [],
  };
}

function pipeline() {
  return {
    activatedAt: ACTIVATED,
    hasRequestedPeriodWindow: true,

    current: {
      ...zero(CI_CAPTURE_CURRENT_FIELDS),
      attemptRecords: 3,
      registeredRecords: 1,
      pendingRecords: 1,
      retryableFailedRecords: 1,
      dueRecords: 2,
      recordedAttemptCounterTotal: 3,
    },

    historical: {
      ...zero(CI_CAPTURE_HISTORY_FIELDS),
      historyRecords: 3,
      registeredStateRecords: 1,
      retryableFailedStateRecords: 1,
    },
  };
}

function aggregate(rows) {
  const result = diagnostic({
    window: rows.some(row => row.hasObservationWindow),
    currentScope: rows.some(row => row.hasCurrentScope),
  });

  for (const field of CI_HISTORICAL_FIELDS) {
    result.historical[field] =
      field === "maximumOccurrencesPerIncident"
        ? Math.max(
            0, ...rows.map(row => row.historical[field]),
          )
        : rows.reduce(
            (sum, row) => sum + row.historical[field], 0,
          );
  }

  for (const field of CI_CURRENT_FIELDS) {
    result.current[field] = rows.reduce(
      (sum, row) => sum + row.current[field], 0,
    );
  }

  const ages = rows.map(
    row => row.current.nonResolvedMaxAgeSeconds,
  ).filter(value => value !== null);

  result.current.nonResolvedMaxAgeSeconds =
    ages.length ? Math.max(...ages) : null;

  for (const field of CI_HISTORY_FIELDS) {
    result.history[field] = rows.reduce(
      (sum, row) => sum + row.history[field], 0,
    );
  }

  for (const key of [
    "byCategory",
    "byComponent",
    "bySource",
  ]) {
    const entries = new Map();

    for (const row of rows) {
      for (const item of row.historical[key]) {
        const current = entries.get(item.code) ||
          dimension(item.code, 0, 0, 0);

        for (const field of [
          "occurrenceRecords",
          "distinctIncidents",
          "directlyAffectedStores",
        ]) {
          current[field] += item[field];
        }

        entries.set(item.code, current);
      }
    }

    result.historical[key] = [...entries.values()];
  }

  return result;
}

function fixture({
  individual = false,
  precreation = false,
  empty = false,
  secondStore = false,
} = {}) {
  const evidence = diagnostic({
    window: !precreation,
    events: precreation ? 0 : 3,
    storeBreadth: precreation ? 0 : 1,
    currentRecords: 1,
    currentBreadth: 1,
  });

  const storeRecovery = recovery({
    window: !precreation,
    failures: precreation ? 0 : 3,
    direct: precreation ? 0 : 1,
    indirect: precreation ? 0 : 1,
  });

  const store = {
    storeId: STORE,
    organizationId: ORG,
    observedFrom: FROM,

    observedUntil:
      precreation ? "2026-11-30T03:00:00.000Z" : AS_OF,

    ...evidence,
    operationalRecovery: storeRecovery,
  };

  const perStore = empty ? [] : [store];

  if (secondStore) {
    perStore.push({
      ...structuredClone(store),
      storeId: STORE2,

      ...diagnostic({
        events: 1,
        storeBreadth: 1,
        currentRecords: 1,
        currentBreadth: 1,
      }),

      operationalRecovery: recovery(),
    });
  }

  const global = {
    ...aggregate(perStore),

    operationalRecovery: empty
      ? recovery({ window: false })
      : structuredClone(storeRecovery),
  };

  const organizationOnly = diagnostic();

  const systemOnly = diagnostic({
    events: 2,
    currentRecords: 1,
  });

  const allIncludedDiagnostics = aggregate([
    global,
    organizationOnly,
    systemOnly,
  ]);

  allIncludedDiagnostics.hasCurrentScope = true;
  allIncludedDiagnostics.hasObservationWindow = true;

  const base = {
    scope: individual ? INDIVIDUAL : GLOBAL,
    asOf: AS_OF,
    eligibleStoreCount: perStore.length,

    perStore: perStore.map(row => ({
      storeId: row.storeId,
      organizationId: row.organizationId,
      observedFrom: row.observedFrom,
      observedUntil: row.observedUntil,

      metrics: {
        diagnostic_occurrences: row.hasObservationWindow
          ? {
              value: row.historical.occurrenceRecords,
              availability: "partial",
              reason: "CAPTURED_INCIDENTS_ONLY",
            }
          : {
              value: null,
              availability: "unavailable",
              reason: "NO_OBSERVATION_WINDOW",
            },
      },
    })),
  };

  return {
    base,
    requestedWindow: true,
    currentObservedAt: CURRENT,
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
          ai_run: pipeline(),
          operational: pipeline(),
        },

    deferredMetrics: deferred(),
  };
}

function validate(f) {
  return validateContinuousImprovementEvidence(
    f.base,
    f.requestedWindow,
    f.currentObservedAt,
    f.global,
    f.perStore,
    f.globalOnlyDiagnostics,
    f.capturePipeline,
    f.deferredMetrics,
  );
}

function rejected(mutation, options) {
  const f = fixture(options);
  mutation(f);

  assert.throws(
    () => validate(f),
    /INVALID_CONTINUOUS_IMPROVEMENT_SNAPSHOT/,
  );
}

test("CI01: fixed RPC argument contract", () => {
  const result = prepareContinuousImprovementSnapshot(
    GLOBAL, TODAY, CLOCK,
  );

  assert.deepEqual(result.rpcArgs, {
    p_store_id: null,
    p_start_date: "2026-12-01",
    p_end_date_exclusive: "2026-12-02",
    p_as_of: AS_OF,
  });

  assert.ok(Object.isFrozen(result.rpcArgs));
});

test("CI02: individual all-time request", () => {
  const result = prepareContinuousImprovementSnapshot(
    INDIVIDUAL, { preset: "all_time" }, CLOCK,
  );

  assert.equal(result.rpcArgs.p_store_id, STORE);
  assert.equal(result.rpcArgs.p_start_date, null);
});

test("CI03: invalid client scope rejected", () => {
  assert.throws(() =>
    prepareContinuousImprovementSnapshot(
      { kind: "unknown" }, TODAY, CLOCK,
    )
  );
});

test("CI04: invalid client period rejected", () => {
  assert.throws(() =>
    prepareContinuousImprovementSnapshot(
      GLOBAL, { preset: "unknown" }, CLOCK,
    )
  );
});

test("CI05: invalid clock rejected", () => {
  assert.throws(() =>
    prepareContinuousImprovementSnapshot(
      GLOBAL, TODAY, new Date(NaN),
    )
  );
});

test("CI06: global evidence and positive recovery", () => {
  const result = validate(fixture());

  assert.equal(
    result.global.historical.occurrenceRecords, 3,
  );

  assert.equal(
    result.globalOnlyDiagnostics
      .allIncludedDiagnostics.historical.occurrenceRecords,
    5,
  );

  assert.equal(
    result.globalOnlyDiagnostics
      .allIncludedDiagnostics.historical
      .maximumOccurrencesPerIncident,
    3,
  );

  assert.equal(
    result.global.operationalRecovery.coveredRecords, 2,
  );

  assert.equal(
    result.global.operationalRecovery.directRecoveryRecords, 1,
  );

  assert.equal(
    result.global.operationalRecovery.indirectlyCoveredRecords, 1,
  );
});

test("CI07: exact individual isolation", () => {
  const result = validate(fixture({ individual: true }));

  assert.equal(result.globalOnlyDiagnostics, null);
  assert.equal(result.capturePipeline, null);
  assert.equal(result.perStore.length, 1);
});

test("CI08: precreation history versus current", () => {
  const result = validate(fixture({
    individual: true,
    precreation: true,
  }));

  assert.equal(result.global.hasObservationWindow, false);
  assert.equal(result.global.current.openRecords, 1);

  assert.equal(
    result.global.operationalRecovery.hasObservationWindow,
    false,
  );
});

test("CI09: global system evidence with no stores", () => {
  const result = validate(fixture({ empty: true }));

  assert.equal(result.global.hasCurrentScope, false);

  assert.equal(
    result.globalOnlyDiagnostics.systemOnly
      .historical.occurrenceRecords,
    2,
  );
});

test("CI10: multiple stores in same organization", () => {
  const result = validate(fixture({ secondStore: true }));

  assert.equal(result.perStore.length, 2);
  assert.equal(result.global.historical.directlyAffectedStores, 2);
  assert.equal(result.global.historical.occurrenceRecords, 4);

  assert.equal(
    result.global.historical.maximumOccurrencesPerIncident,
    3,
  );
});

test("CI11: frozen output and unchanged input", () => {
  const f = fixture();
  const before = JSON.stringify(f);
  const result = validate(f);

  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.perStore));
  assert.ok(Object.isFrozen(result.perStore[0]));
  assert.ok(Object.isFrozen(result.global.current));
  assert.ok(Object.isFrozen(result.global.historical.byCategory[0]));
  assert.ok(Object.isFrozen(result.capturePipeline.operational.current));
  assert.equal(JSON.stringify(f), before);
});

test("CI12: positive resolution and reopening", () => {
  const f = fixture({ individual: true });

  const h = {
    ...zero(CI_HISTORY_FIELDS),
    historyRecords: 4,
    incidentsWithHistory: 1,
    creationRecords: 1,
    resolutionTransitions: 1,
    reopeningTransitions: 1,
    resolutionRefreshRecords: 1,
    distinctResolvedIncidents: 1,
    distinctReopenedIncidents: 1,
  };

  f.perStore[0].history = structuredClone(h);
  f.global.history = structuredClone(h);

  const result = validate(f);

  assert.equal(result.global.history.resolutionTransitions, 1);
  assert.equal(result.global.history.reopeningTransitions, 1);
});

test("CI13: capture clock inversions retained", () => {
  const f = fixture({ individual: true });

  f.perStore[0].historical.captureClockInversions = 2;
  f.global.historical.captureClockInversions = 2;

  const result = validate(f);

  assert.equal(result.global.historical.occurrenceRecords, 3);
  assert.equal(result.global.historical.captureClockInversions, 2);
});

test("CI14: source incident counts are non-additive", () => {
  const f = fixture({ individual: true });

  const groups = [
    dimension("client_browser", 2, 1, 1),
    dimension("backend_api", 1, 1, 1),
  ];

  f.perStore[0].historical.bySource = structuredClone(groups);
  f.global.historical.bySource = structuredClone(groups);

  assert.equal(
    validate(f).global.historical.distinctIncidents, 1,
  );
});

test("CI15: exact nine deferred indicators", () => {
  const result = validate(fixture());

  assert.deepEqual(result.deferredMetrics, deferred());
  assert.equal(Object.keys(result.deferredMetrics).length, 9);
});

const mutations = [
  [
    "current clock before asOf",
    f => {
      f.currentObservedAt = "2026-12-01T14:59:59.999999Z";
    },
  ],
  [
    "invalid current timestamp",
    f => {
      f.currentObservedAt = "2026-02-30T00:00:00Z";
    },
  ],
  [
    "incomplete store inventory",
    f => { f.perStore = []; },
  ],
  [
    "incorrect store identity",
    f => { f.perStore[0].storeId = STORE2; },
  ],
  [
    "incorrect organization identity",
    f => { f.perStore[0].organizationId = STORE2; },
  ],
  [
    "duplicate store",
    f => {
      f.perStore[1] = structuredClone(f.perStore[0]);
    },
    { secondStore: true },
  ],
  [
    "microsecond observation boundary mismatch",
    f => {
      f.perStore[0].observedUntil =
        "2026-12-01T15:00:00.000001Z";
    },
  ],
  [
    "unexpected raw diagnostic material",
    f => { f.perStore[0].sanitized_evidence = {}; },
  ],
  [
    "false observation window",
    f => { f.perStore[0].hasObservationWindow = false; },
  ],
  [
    "negative occurrence count",
    f => { f.perStore[0].historical.occurrenceRecords = -1; },
  ],
  [
    "fractional occurrence count",
    f => { f.perStore[0].historical.occurrenceRecords = 1.5; },
  ],
  [
    "unsafe integer",
    f => {
      f.perStore[0].historical.occurrenceRecords =
        Number.MAX_SAFE_INTEGER + 1;
    },
  ],
  [
    "invalid recurrence partition",
    f => { f.perStore[0].historical.additionalOccurrences = 1; },
  ],
  [
    "impossible maximum occurrences",
    f => {
      f.perStore[0].historical.maximumOccurrencesPerIncident = 10;
    },
  ],
  [
    "invalid historical breadth",
    f => { f.perStore[0].historical.directlyAffectedStores = 2; },
  ],
  [
    "capture timestamp exclusions exceed records",
    f => { f.perStore[0].historical.captureClockInversions = 4; },
  ],
  [
    "unknown category",
    f => {
      f.perStore[0].historical.byCategory[0].code = "raw_unknown";
    },
  ],
  [
    "duplicate dimension code",
    f => {
      const rows = f.perStore[0].historical.byCategory;
      rows.push(structuredClone(rows[0]));
    },
  ],
  [
    "invalid dimension partition",
    f => {
      f.perStore[0].historical.byCategory[0].occurrenceRecords = 2;
    },
  ],
  [
    "canonical occurrence mismatch",
    f => {
      f.base.perStore[0].metrics.diagnostic_occurrences.value = 9;
    },
  ],
  [
    "global current aggregation mismatch",
    f => {
      f.global.current.nonResolvedAgeSumSeconds = 61;
      f.global.current.nonResolvedMaxAgeSeconds = 61;
    },
  ],
  [
    "global historical aggregation mismatch",
    f => { f.global.historical.captureClockInversions = 1; },
  ],
  [
    "invalid current status partition",
    f => { f.perStore[0].current.resolvedRecords = 1; },
  ],
  [
    "invalid severity partition",
    f => { f.perStore[0].current.errorRecords = 0; },
  ],
  [
    "invalid cause confidence partition",
    f => { f.perStore[0].current.unknownCauseRecords = 0; },
  ],
  [
    "missing age sample",
    f => {
      f.perStore[0].current.nonResolvedMaxAgeSeconds = null;
    },
  ],
  [
    "age threshold inconsistency",
    f => { f.perStore[0].current.nonResolvedAtLeast30Days = 1; },
  ],
  [
    "history partition mismatch",
    f => { f.perStore[0].history.resolutionTransitions = 1; },
  ],
  [
    "invalid recovery partition",
    f => { f.perStore[0].operationalRecovery.coveredRecords = 3; },
  ],
  [
    "invalid recovery group total",
    f => {
      f.perStore[0].operationalRecovery
        .byFailureCode[0].failureRecords = 4;
    },
  ],
  [
    "unknown recovery code",
    f => {
      f.perStore[0].operationalRecovery
        .byFailureCode[0].failureCode = "unknown";
    },
  ],
  [
    "recovery window inconsistent with activation",
    f => {
      f.perStore[0].operationalRecovery.activatedAt =
        "2026-12-01T15:00:00.000001Z";
    },
  ],
  [
    "activation in the future",
    f => {
      f.capturePipeline.ai_run.activatedAt =
        "2026-12-02T00:00:00Z";
    },
  ],
  [
    "recovery activation disagreement",
    f => {
      f.global.operationalRecovery.activatedAt =
        "2026-11-23T00:00:00Z";
    },
  ],
  [
    "invalid capture state partition",
    f => {
      f.capturePipeline.operational.current.pendingRecords = 2;
    },
  ],
  [
    "due capture count exceeds pending states",
    f => {
      f.capturePipeline.operational.current.dueRecords = 3;
    },
  ],
  [
    "invalid capture attempt counters",
    f => {
      f.capturePipeline.operational.current.recordedAttemptCounterTotal = 31;
    },
  ],
  [
    "invalid capture history subsets",
    f => {
      f.capturePipeline.operational.historical.needsReviewStateRecords = 3;
    },
  ],
  [
    "incorrect operational activation parity",
    f => {
      f.capturePipeline.operational.activatedAt =
        "2026-11-25T00:00:00Z";
    },
  ],
  [
    "global-only data in individual response",
    f => { f.globalOnlyDiagnostics = {}; },
    { individual: true },
  ],
  [
    "capture pipeline in individual response",
    f => { f.capturePipeline = {}; },
    { individual: true },
  ],
  [
    "store attribution in system-only evidence",
    f => {
      f.globalOnlyDiagnostics.systemOnly
        .historical.directlyAffectedStores = 1;
    },
  ],
  [
    "all included aggregation mismatch",
    f => {
      f.globalOnlyDiagnostics.allIncludedDiagnostics
        .historical.captureClockInversions = 1;
    },
  ],
  [
    "invented numeric deferred value",
    f => { f.deferredMetrics.storeSatisfaction.value = 0; },
  ],
  [
    "invented deferred reason",
    f => { f.deferredMetrics.featureRequests.reason = "UNKNOWN"; },
  ],
  [
    "missing deferred indicator",
    f => { delete f.deferredMetrics.currentOperationalImpact; },
  ],
  [
    "extra deferred indicator",
    f => {
      f.deferredMetrics.fake = {
        value: null,
        availability: "unavailable",
        reason: "FAKE",
      };
    },
  ],
];

mutations.forEach(([label, mutation, options], index) => {
  test(
    `CI${String(index + 16).padStart(2, "0")}: ${label}`,
    () => rejected(mutation, options),
  );
});

test("CI integration: central adapter plus CI evidence", () => {
  const f = fixture({ individual: true });

  const period = {
    startDate: "2026-12-01",
    endDateExclusive: "2026-12-02",
  };

  const root = {
    schemaVersion: 1,
    nucleusId: "continuous_improvement",
    currentObservedAt: CURRENT,

    base: {
      schemaVersion: 1,
      timezone: "America/Sao_Paulo",
      asOf: AS_OF,
      scope: INDIVIDUAL,
      period,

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
          ...period,
          observedFrom: FROM,
          observedUntil: AS_OF,

          metrics: {
            diagnostic_occurrences: {
              value: 3,
              availability: "available",
              reason: "CAPTURED_INCIDENTS_ONLY",
            },
          },
        }],
      }],
    },

    global: f.global,
    perStore: f.perStore,
    globalOnlyDiagnostics: null,
    capturePipeline: null,
    deferredMetrics: f.deferredMetrics,
  };

  const result = adaptContinuousImprovementSnapshot(
    INDIVIDUAL, TODAY, CLOCK, root,
  );

  assert.equal(result.nucleusId, "continuous_improvement");
  assert.equal(result.base.eligibleStoreCount, 1);
  assert.equal(result.global.historical.occurrenceRecords, 3);

  assert.equal(
    result.base.sourceLimitations.diagnostic_occurrences,
    "CAPTURED_INCIDENTS_ONLY",
  );

  const invalid = structuredClone(root);
  invalid.schemaVersion = 2;

  assert.throws(() =>
    adaptContinuousImprovementSnapshot(
      INDIVIDUAL, TODAY, CLOCK, invalid,
    )
  );
});

test("CI integration: unexpected root property rejected", () => {
  assert.throws(
    () => adaptContinuousImprovementSnapshot(
      GLOBAL,
      TODAY,
      CLOCK,
      {
        schemaVersion: 1,
        nucleusId: "continuous_improvement",
        base: {},
        currentObservedAt: CURRENT,
        global: {},
        perStore: [],
        globalOnlyDiagnostics: {},
        capturePipeline: {},
        deferredMetrics: deferred(),
        credentialMaterial: "forbidden",
      },
    ),
    /INVALID_CONTINUOUS_IMPROVEMENT_SNAPSHOT/,
  );
});
