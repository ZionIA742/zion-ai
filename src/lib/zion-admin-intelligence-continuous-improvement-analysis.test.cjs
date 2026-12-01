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

const adapter = require(
  "./zion-admin-intelligence-continuous-improvement-snapshot.ts",
);

const {
  analyzeContinuousImprovement: analyze,
} = require(
  "./zion-admin-intelligence-continuous-improvement-analysis.ts",
);

const {
  adaptContinuousImprovementSnapshot: adapt,
  validateContinuousImprovementEvidence: validate,
  CI_HISTORICAL_FIELDS: HIST,
  CI_CURRENT_FIELDS: CURRENT_FIELDS,
  CI_HISTORY_FIELDS: HISTORY,
  CI_RECOVERY_FIELDS: RECOVERY,
  CI_CAPTURE_CURRENT_FIELDS: CAPTURE_CURRENT,
  CI_CAPTURE_HISTORY_FIELDS: CAPTURE_HISTORY,
  CI_DEFERRED_REASONS,
} = adapter;

const S1 = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";
const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const CLOCK = new Date("2026-12-01T15:00:00.000Z");
const AS_OF = CLOCK.toISOString();
const NOW = "2026-12-01T15:00:00.000001Z";
const FROM = "2026-12-01T03:00:00.000Z";
const ACTIVATED = "2026-11-24T12:00:00.000Z";

const PERIOD = {
  startDate: "2026-12-01",
  endDateExclusive: "2026-12-02",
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

function dimension(code, n, i, stores) {
  return {
    code,
    occurrenceRecords: n,
    distinctIncidents: i,
    directlyAffectedStores: stores,
  };
}

function diagnostic({
  events = 0,
  stores = 0,
  current = {},
  history = {},
  inversions = 0,
  window = true,
  currentScope = true,
} = {}) {
  const historical = {
    ...zero(HIST),
    byCategory: [],
    byComponent: [],
    bySource: [],
  };

  if (events > 0) {
    Object.assign(historical, {
      occurrenceRecords: events,
      distinctIncidents: 1,
      singleOccurrenceIncidents:
        events === 1 ? 1 : 0,
      repeatedOccurrenceIncidents:
        events > 1 ? 1 : 0,
      additionalOccurrences: events - 1,
      maximumOccurrencesPerIncident: events,
      directlyAffectedStores: stores,
      captureClockInversions: inversions,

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

  return {
    hasObservationWindow: window,
    hasCurrentScope: currentScope,
    historical,

    current: {
      ...zero(CURRENT_FIELDS),
      nonResolvedMaxAgeSeconds: null,
      ...current,
    },

    history: {
      ...zero(HISTORY),
      ...history,
    },
  };
}

function recovery({
  failures = 0,
  direct = 0,
  indirect = 0,
  window = true,
  activation = ACTIVATED,
} = {}) {
  const fields = {
    failureRecords: failures,
    directRecoveryRecords: direct,
    indirectlyCoveredRecords: indirect,
    coveredRecords: direct + indirect,
    withoutRecoveryEvidence:
      failures - direct - indirect,
  };

  return {
    activatedAt: activation,
    hasObservationWindow: window,
    ...fields,

    byFailureCode: failures > 0
      ? [{
          source: "channel_whatsapp_inbox",
          failureCode: "whatsapp_status_failed_final",
          ...fields,
        }]
      : [],
  };
}

function aggregate(rows) {
  const result = diagnostic({
    window: rows.some(
      row => row.hasObservationWindow,
    ),

    currentScope: rows.some(
      row => row.hasCurrentScope,
    ),
  });

  for (const key of HIST) {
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

  for (const key of CURRENT_FIELDS) {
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

  for (const key of HISTORY) {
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

function pipeline(empty = false) {
  return {
    activatedAt: ACTIVATED,
    hasRequestedPeriodWindow: true,

    current: empty
      ? zero(CAPTURE_CURRENT)
      : {
          ...zero(CAPTURE_CURRENT),
          attemptRecords: 4,
          pendingRecords: 1,
          retryableFailedRecords: 1,
          registeredRecords: 1,
          needsReviewRecords: 1,
          dueRecords: 1,
          recordedAttemptCounterTotal: 6,
        },

    historical: empty
      ? zero(CAPTURE_HISTORY)
      : {
          ...zero(CAPTURE_HISTORY),
          historyRecords: 5,
          registeredStateRecords: 2,
          retryableFailedStateRecords: 1,
          needsReviewStateRecords: 1,
        },
  };
}

function fixture({
  individual = false,
  emptyHistory = false,
  noActivation = false,
  overlap = false,
  noStores = false,
  beforeCreation = false,
} = {}) {
  const hasHistory =
    !emptyHistory && !beforeCreation;

  const first = {
    storeId: S1,
    organizationId: ORG,
    observedFrom: FROM,
    observedUntil: beforeCreation
      ? "2026-11-30T03:00:00.000Z"
      : AS_OF,

    ...diagnostic({
      window: !beforeCreation,
      events: hasHistory ? 3 : 0,
      stores: hasHistory ? 1 : 0,
      inversions: hasHistory ? 1 : 0,

      current: {
        currentRecords: 2,
        includedRecords: 2,
        openRecords: 1,
        resolvedRecords: 1,
        nonResolvedRecords: 1,
        errorRecords: 2,
        confirmedCauseRecords: 1,
        unknownCauseRecords: 1,
        resolvedValidTimestampRecords: 1,
        storesWithNonResolvedRecords: 1,
        nonResolvedAgeSumSeconds: 60,
        nonResolvedMaxAgeSeconds: 60,
      },

      history: hasHistory
        ? {
            historyRecords: 4,
            incidentsWithHistory: 1,
            creationRecords: 1,
            resolutionTransitions: 1,
            reopeningTransitions: 1,
            resolutionRefreshRecords: 1,
            distinctResolvedIncidents: 1,
            distinctReopenedIncidents: 1,
          }
        : {},
    }),

    operationalRecovery: recovery({
      window:
        !noActivation && !beforeCreation,

      activation:
        noActivation ? null : ACTIVATED,

      failures:
        hasHistory && !noActivation ? 3 : 0,

      direct:
        hasHistory && !noActivation ? 1 : 0,

      indirect:
        hasHistory && !noActivation ? 1 : 0,
    }),
  };

  if (overlap && hasHistory) {
    first.historical.bySource = [
      dimension("client_browser", 2, 1, 1),
      dimension("backend_api", 1, 1, 1),
    ];
  }

  const second = {
    storeId: S2,
    organizationId: ORG,
    observedFrom: FROM,
    observedUntil: AS_OF,

    ...diagnostic({
      events: hasHistory ? 1 : 0,
      stores: hasHistory ? 1 : 0,

      current: {
        currentRecords: 1,
        includedRecords: 1,
        investigatingRecords: 1,
        nonResolvedRecords: 1,
        warningRecords: 1,
        hypothesisCauseRecords: 1,
        storesWithNonResolvedRecords: 1,
        nonResolvedAgeSumSeconds: 180,
        nonResolvedMaxAgeSeconds: 180,
      },
    }),

    operationalRecovery: recovery({
      window: !noActivation,
      activation: noActivation ? null : ACTIVATED,
      failures:
        hasHistory && !noActivation ? 1 : 0,
    }),
  };

  const rows = noStores
    ? []
    : individual
      ? [first]
      : [first, second];

  const totals = Object.fromEntries(
    RECOVERY.map(key => [
      key,

      rows.reduce(
        (sum, row) =>
          sum + row.operationalRecovery[key],
        0,
      ),
    ]),
  );

  const globalRecovery = recovery({
    window: rows.some(
      row => row.operationalRecovery.hasObservationWindow,
    ),

    activation: noActivation ? null : ACTIVATED,
    failures: totals.failureRecords,
    direct: totals.directRecoveryRecords,
    indirect: totals.indirectlyCoveredRecords,
  });

  const global = {
    ...aggregate(rows),
    operationalRecovery: globalRecovery,
  };

  const organizationOnly = diagnostic({
    events: hasHistory ? 1 : 0,
  });

  const systemOnly = diagnostic({
    events: hasHistory ? 2 : 0,

    current: {
      currentRecords: 1,
      includedRecords: 1,
      openRecords: 1,
      nonResolvedRecords: 1,
      nonResolvedCriticalRecords: 1,
      nonResolvedAtLeast30Days: 1,
      criticalRecords: 1,
      unknownCauseRecords: 1,
      nonResolvedAgeSumSeconds: 2592010,
      nonResolvedMaxAgeSeconds: 2592010,
    },
  });

  const all = aggregate([
    global,
    organizationOnly,
    systemOnly,
  ]);

  all.hasCurrentScope = true;
  all.hasObservationWindow = true;

  const globalOnlyDiagnostics = individual
    ? null
    : {
        hasRequestedPeriodWindow: true,
        organizationOnly,
        systemOnly,
        allIncludedDiagnostics: all,
      };

  const capturePipeline = individual
    ? null
    : {
        ai_run: pipeline(true),
        operational: pipeline(emptyHistory),
      };

  if (capturePipeline && noActivation) {
    capturePipeline.operational.activatedAt = null;
  }

  const scope = individual
    ? { kind: "store", storeId: S1 }
    : { kind: "global" };

  // Full central-adapter integration for normal windows.
  // Additional population edge cases use the exported
  // validated evidence boundary, not a real database.

  const root = {
    schemaVersion: 1,
    nucleusId: "continuous_improvement",
    currentObservedAt: NOW,

    base: {
      schemaVersion: 1,
      timezone: "America/Sao_Paulo",
      asOf: AS_OF,
      scope,

      period: PERIOD,

      inventory: {
        complete: true,

        stores: rows.map(row => ({
          storeId: row.storeId,
          organizationId: row.organizationId,
          createdAt: "2026-11-01T12:00:00.000Z",
        })),
      },

      selectedStoreCount: rows.length,
      eligibleStoreCount: rows.length,

      batches: rows.length === 0
        ? []
        : [{
            schemaVersion: 1,
            timezone: "America/Sao_Paulo",
            asOf: AS_OF,

            cells: rows.map(row => ({
              storeId: row.storeId,
              organizationId: row.organizationId,
              ...PERIOD,
              observedFrom: row.observedFrom,
              observedUntil: row.observedUntil,

              metrics: {
                diagnostic_occurrences: {
                  value: row.historical.occurrenceRecords,
                  availability: "available",
                  reason: "CAPTURED_INCIDENTS_ONLY",
                },
              },
            })),
          }],
    },

    global,
    perStore: rows,
    globalOnlyDiagnostics,
    capturePipeline,
    deferredMetrics: deferred(),
  };

  if (!noStores && !beforeCreation) {
    return adapt(
      scope,
      { preset: "today" },
      CLOCK,
      root,
    );
  }

  const reference = fixture({
    individual: true,
  });

  const base = {
    ...reference.base,
    scope,

    selectedStoreCount: rows.length,
    eligibleStoreCount: rows.length,

    perStore: rows.map(row => ({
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
    schemaVersion: 1,
    nucleusId: "continuous_improvement",
    base,

    ...validate(
      base,
      true,
      NOW,
      global,
      rows,
      globalOnlyDiagnostics,
      capturePipeline,
      deferred(),
    ),
  };
}

function value(metric, expected) {
  assert.equal(metric.availability, "partial");
  assert.equal(typeof metric.value, "number");

  assert.ok(
    Math.abs(metric.value - expected) < 0.000000001,

    `Expected ${expected}, received ${metric.value}`,
  );

  assert.equal(typeof metric.reason, "string");
}

function missing(metric, reason) {
  assert.deepEqual(metric, {
    value: null,
    availability: "unavailable",
    reason,
  });
}

test("CI analysis 01: full canonical integration", () => {
  const result = analyze(fixture());

  assert.equal(result.nucleusId, "continuous_improvement");
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.eligibleStoreCount, 2);

  assert.equal(
    result.canonicalSourceLimitations.diagnostic_occurrences,
    "CAPTURED_INCIDENTS_ONLY",
  );

  value(
    result.global.historical.counts.occurrenceRecords,
    4,
  );
});

test("CI analysis 02: population remains explicit", () => {
  const result = analyze(fixture());

  assert.equal(result.selectedStoreCount, 2);
  assert.equal(result.observedPopulation, 2);
  assert.equal(result.currentObservedPopulation, 2);
  assert.equal(result.outsideObservationStores, 0);
  assert.equal(result.perStore.length, 2);
});

test("CI analysis 03: weighted incident recurrence", () => {
  const result = analyze(fixture());

  value(
    result.global.historical.repeatedIncidentSharePercent,
    50,
  );

  value(
    result.global.historical.singleOccurrenceIncidentSharePercent,
    50,
  );
});

test("CI analysis 04: mean occurrences per incident", () => {
  value(
    analyze(fixture()).global.historical
      .averageOccurrencesPerIncident,
    2,
  );
});

test("CI analysis 05: maximum is not summed", () => {
  value(
    analyze(fixture()).global.historical.counts
      .maximumOccurrencesPerIncident,
    3,
  );
});

test("CI analysis 06: additional occurrence share", () => {
  value(
    analyze(fixture()).global.historical
      .additionalOccurrenceSharePercent,
    50,
  );
});

test("CI analysis 07: distinct store breadth", () => {
  const result = analyze(fixture());

  value(
    result.global.historical.affectedStoreSharePercent,
    100,
  );

  value(
    result.global.historical.counts.directlyAffectedStores,
    2,
  );
});

test("CI analysis 08: clock anomalies retained", () => {
  const h = analyze(fixture()).global.historical;

  value(h.counts.captureClockInversions, 1);
  value(h.captureClockInversionSharePercent, 25);
  value(h.captureTimestampAnomalySharePercent, 25);
  value(h.invalidCaptureTimestampSharePercent, 0);
  value(h.counts.occurrenceRecords, 4);
});

test("CI analysis 09: dimension occurrence conservation", () => {
  const h = analyze(fixture()).global.historical;

  for (const key of [
    "byCategory",
    "byComponent",
    "bySource",
  ]) {
    assert.equal(h[key].length, 1);
    value(h[key][0].occurrenceRecords, 4);
    value(h[key][0].occurrenceSharePercent, 100);
  }
});

test("CI analysis 10: overlapping source incidents", () => {
  const h = analyze(
    fixture({ individual: true, overlap: true }),
  ).global.historical;

  value(h.counts.distinctIncidents, 1);
  assert.equal(h.bySource.length, 2);

  assert.equal(
    h.bySource.reduce(
      (sum, row) => sum + row.distinctIncidents.value,
      0,
    ),
    2,
  );
});

test("CI analysis 11: current status distribution", () => {
  const c = analyze(fixture()).global.current;

  value(c.statusDistributionPercent.openRecords, 100 / 3);
  value(c.statusDistributionPercent.investigatingRecords, 100 / 3);
  value(c.statusDistributionPercent.resolvedRecords, 100 / 3);
  value(c.nonResolvedIncidentSharePercent, 200 / 3);
});

test("CI analysis 12: recorded severity distribution", () => {
  const c = analyze(fixture()).global.current;

  value(c.severityDistributionPercent.errorRecords, 200 / 3);
  value(c.severityDistributionPercent.warningRecords, 100 / 3);
  value(c.severityDistributionPercent.criticalRecords, 0);
});

test("CI analysis 13: cause confidence distribution", () => {
  const c = analyze(fixture()).global.current;

  for (const metric of Object.values(
    c.causeConfidenceDistributionPercent,
  )) {
    value(metric, 100 / 3);
  }
});

test("CI analysis 14: weighted current age", () => {
  const c = analyze(fixture()).global.current;

  value(
    c.averageNonResolvedAgeSinceFirstSeenSeconds,
    120,
  );

  value(
    c.maximumNonResolvedAgeSinceFirstSeenSeconds,
    180,
  );

  assert.match(
    c.averageNonResolvedAgeSinceFirstSeenSeconds.reason,
    /NOT_OUTAGE_DURATION/,
  );
});

test("CI analysis 15: current resolution timestamp evidence", () => {
  const c = analyze(fixture()).global.current;

  value(c.resolvedValidTimestampSharePercent, 100);
  value(c.excludedInvalidDateSharePercent, 0);
  value(c.nonResolvedWithResolutionTimestampSharePercent, 0);
});

test("CI analysis 16: resolution and reopening transitions", () => {
  const h = analyze(fixture()).global.history;

  value(h.counts.resolutionTransitions, 1);
  value(h.counts.reopeningTransitions, 1);
  value(h.counts.resolutionRefreshRecords, 1);
  value(h.resolutionTransitionIncidentSharePercent, 100);
  value(h.reopeningTransitionIncidentSharePercent, 100);
  value(h.averageHistoryRecordsPerIncident, 4);
});

test("CI analysis 17: history distribution uses records", () => {
  const h = analyze(fixture()).global.history;

  value(h.eventDistributionPercent.creationRecords, 25);
  value(h.eventDistributionPercent.resolutionTransitions, 25);
  value(h.eventDistributionPercent.reopeningTransitions, 25);
  value(h.eventDistributionPercent.resolutionRefreshRecords, 25);
});

test("CI analysis 18: weighted recovery coverage", () => {
  const r = analyze(fixture()).global.operationalRecovery;

  value(r.counts.failureRecords, 4);
  value(r.directRecoveryEvidenceSharePercent, 25);
  value(r.indirectRecoveryEvidenceSharePercent, 25);
  value(r.recoveryEvidenceCoveragePercent, 50);
  value(r.withoutRecoveryEvidenceSharePercent, 50);
});

test("CI analysis 19: recovery groups preserve totals", () => {
  const r = analyze(fixture()).global.operationalRecovery;

  assert.equal(r.byFailureCode.length, 1);
  value(r.byFailureCode[0].counts.failureRecords, 4);
  value(r.byFailureCode[0].recoveryEvidenceCoveragePercent, 50);
});

test("CI analysis 20: no activation means unavailable", () => {
  const r = analyze(
    fixture({ noActivation: true }),
  ).global.operationalRecovery;

  assert.equal(r.activatedAt, null);

  missing(
    r.counts.failureRecords,
    "NO_VERIFIED_OPERATIONAL_CAPTURE_ACTIVATION",
  );

  missing(
    r.recoveryEvidenceCoveragePercent,
    "NO_VERIFIED_OPERATIONAL_CAPTURE_ACTIVATION",
  );
});

test("CI analysis 21: observed zero is not unavailable count", () => {
  const result = analyze(
    fixture({ emptyHistory: true }),
  );

  value(result.global.historical.counts.occurrenceRecords, 0);
  value(result.global.operationalRecovery.counts.failureRecords, 0);

  missing(
    result.global.historical.repeatedIncidentSharePercent,
    "NO_ELIGIBLE_DENOMINATOR",
  );

  missing(
    result.global.historical.counts.maximumOccurrencesPerIncident,
    "NO_VALID_SAMPLES",
  );

  missing(
    result.global.operationalRecovery.recoveryEvidenceCoveragePercent,
    "NO_ELIGIBLE_DENOMINATOR",
  );
});

test("CI analysis 22: zero observed incidents retain store breadth", () => {
  const h = analyze(
    fixture({ emptyHistory: true }),
  ).global.historical;

  value(h.affectedStoreSharePercent, 0);
});

test("CI analysis 23: individual scope isolation", () => {
  const result = analyze(
    fixture({ individual: true }),
  );

  assert.equal(result.globalOnlyDiagnostics, null);
  assert.equal(result.capturePipeline, null);
  assert.equal(result.perStore.length, 1);

  value(result.global.historical.counts.occurrenceRecords, 3);

  value(
    result.global.operationalRecovery.recoveryEvidenceCoveragePercent,
    200 / 3,
  );
});

test("CI analysis 24: global nonstore attribution", () => {
  const result = analyze(fixture());
  const g = result.globalOnlyDiagnostics;

  value(g.organizationOnly.historical.counts.occurrenceRecords, 1);
  value(g.systemOnly.historical.counts.occurrenceRecords, 2);

  value(
    g.allIncludedDiagnostics.historical.counts.occurrenceRecords,
    7,
  );

  value(
    g.allIncludedDiagnostics.historical.counts.distinctIncidents,
    4,
  );

  value(
    g.occurrenceAttributionPercent.storeAttributed,
    400 / 7,
  );

  value(
    g.occurrenceAttributionPercent.organizationOnly,
    100 / 7,
  );

  value(
    g.occurrenceAttributionPercent.systemOnly,
    200 / 7,
  );
});

test("CI analysis 25: system evidence never implies affected stores", () => {
  const g = analyze(fixture()).globalOnlyDiagnostics;

  missing(
    g.systemOnly.historical.affectedStoreSharePercent,
    "NOT_APPLICABLE_TO_NONSTORE_SCOPE",
  );

  missing(
    g.organizationOnly.current.affectedStoreSharePercent,
    "NOT_APPLICABLE_TO_NONSTORE_SCOPE",
  );

  value(
    g.allIncludedDiagnostics.historical.affectedStoreSharePercent,
    100,
  );
});

test("CI analysis 26: system critical age remains separate", () => {
  const g = analyze(fixture()).globalOnlyDiagnostics;

  value(g.systemOnly.current.criticalNonResolvedSharePercent, 100);

  value(
    g.systemOnly.current.nonResolvedAtLeast30DaysSharePercent,
    100,
  );

  value(
    g.allIncludedDiagnostics.current
      .maximumNonResolvedAgeSinceFirstSeenSeconds,
    2592010,
  );
});

test("CI analysis 27: capture current states and denominators", () => {
  const c = analyze(fixture())
    .capturePipeline.operational.current;

  value(c.awaitingCaptureRecords, 2);
  value(c.dueAwaitingCaptureSharePercent, 50);
  value(c.needsReviewSharePercent, 25);
  value(c.averageRecordedAttemptCounter, 1.5);
  value(c.stateDistributionPercent.registeredRecords, 25);
});

test("CI analysis 28: capture history is not current state", () => {
  const h = analyze(fixture())
    .capturePipeline.operational.historical;

  value(h.counts.historyRecords, 5);
  value(h.registeredStateRecordSharePercent, 40);
  value(h.retryableFailedStateRecordSharePercent, 20);
  value(h.needsReviewStateRecordSharePercent, 20);
});

test("CI analysis 29: empty capture pipeline is not success", () => {
  const c = analyze(fixture()).capturePipeline.ai_run.current;

  value(c.counts.attemptRecords, 0);

  missing(
    c.stateDistributionPercent.registeredRecords,
    "NO_ELIGIBLE_DENOMINATOR",
  );

  missing(
    c.averageRecordedAttemptCounter,
    "NO_ELIGIBLE_DENOMINATOR",
  );
});

test("CI analysis 30: precreation preserves current projection", () => {
  const result = analyze(fixture({
    individual: true,
    beforeCreation: true,
  }));

  assert.equal(result.observedPopulation, 0);
  assert.equal(result.currentObservedPopulation, 1);
  assert.equal(result.outsideObservationStores, 1);

  missing(
    result.global.historical.counts.occurrenceRecords,
    "NO_OBSERVATION_WINDOW",
  );

  missing(
    result.global.history.counts.historyRecords,
    "NO_OBSERVATION_WINDOW",
  );

  value(result.global.current.counts.openRecords, 1);
});

test("CI analysis 31: no stores does not hide system evidence", () => {
  const result = analyze(fixture({ noStores: true }));

  assert.equal(result.perStore.length, 0);

  missing(
    result.global.current.counts.currentRecords,
    "NO_ELIGIBLE_STORES",
  );

  value(
    result.globalOnlyDiagnostics.systemOnly
      .historical.counts.occurrenceRecords,
    2,
  );
});

test("CI analysis 32: all nine deferred metrics preserved", () => {
  const result = analyze(fixture());

  assert.deepEqual(result.deferredMetrics, deferred());

  for (const [id, reason] of Object.entries(
    CI_DEFERRED_REASONS,
  )) {
    missing(result.deferredMetrics[id], reason);
  }
});

test("CI analysis 33: policy forbids unsupported conclusions", () => {
  const result = analyze(fixture());

  assert.equal(
    result.sourcePolicy.recoveryAbsence,
    "NO_EVIDENCE_DOES_NOT_PROVE_CURRENT_FAILURE",
  );

  assert.equal(
    result.sourcePolicy.resolution,
    "RECORDED_RESOLUTION_NOT_DEFINITIVE_ROOT_CAUSE_CORRECTION",
  );

  assert.equal(
    result.sourcePolicy.historicalKnowledge,
    "HISTORICAL_EVENTS_FROM_CURRENTLY_AVAILABLE_RECORDS",
  );
});

test("CI analysis 34: immutable output and preserved input", () => {
  const snapshot = fixture();
  const before = JSON.stringify(snapshot);
  const result = analyze(snapshot);

  assert.equal(JSON.stringify(snapshot), before);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.global));
  assert.ok(Object.isFrozen(result.perStore));
  assert.ok(Object.isFrozen(result.global.historical.counts));
  assert.ok(Object.isFrozen(result.global.historical.byCategory));
  assert.ok(Object.isFrozen(result.global.historical.byCategory[0]));
  assert.ok(Object.isFrozen(result.sourcePolicy));
});

test("CI analysis 35: population mismatch rejected", () => {
  const snapshot = {
    ...fixture(),
    perStore: [],
  };

  assert.throws(
    () => analyze(snapshot),
    /INVALID_CONTINUOUS_IMPROVEMENT_ANALYSIS:STORE_POPULATION/,
  );
});

test("CI analysis 36: individual global-only leakage rejected", () => {
  const snapshot = {
    ...fixture({ individual: true }),

    capturePipeline:
      fixture().capturePipeline,
  };

  assert.throws(
    () => analyze(snapshot),
    /INDIVIDUAL_GLOBAL_ONLY_LEAK/,
  );
});

test("CI analysis 37: raw evidence fields are not exposed", () => {
  const result = JSON.stringify(analyze(fixture()));

  assert.doesNotMatch(
    result,

    /"(incident_key|occurrence_key|source_record_id|actor_user_id|sanitized_evidence|sanitized_details|sanitized_stack_trace)"\s*:/,
  );
});

test("CI analysis 38: invalid numerator rejected", () => {
  const snapshot = structuredClone(fixture());

  snapshot.global.historical.captureClockInversions = 5;

  assert.throws(
    () => analyze(snapshot),
    /NUMERATOR_EXCEEDS_DENOMINATOR/,
  );
});

test("CI analysis 39: unsafe counts rejected", () => {
  const snapshot = structuredClone(fixture());

  snapshot.global.historical.occurrenceRecords =
    Number.MAX_SAFE_INTEGER + 1;

  assert.throws(
    () => analyze(snapshot),
    /UNSAFE_COUNT/,
  );
});

test("CI analysis 40: missing global-only evidence rejected", () => {
  const snapshot = {
    ...fixture(),
    globalOnlyDiagnostics: null,
  };

  assert.throws(
    () => analyze(snapshot),
    /MISSING_GLOBAL_ONLY_EVIDENCE/,
  );
});


test("CI analysis 41: current affected store percentages", () => {
  const result = analyze(fixture());

  value(
    result.global.current.affectedStoreSharePercent,
    100,
  );

  value(
    result.globalOnlyDiagnostics.allIncludedDiagnostics
      .current.affectedStoreSharePercent,
    100,
  );

  for (const row of result.perStore) {
    value(
      row.current.affectedStoreSharePercent,
      100,
    );
  }
});

test("CI analysis 42: partial affected store breadth is fifty percent", () => {
  const result = analyze(
    fixture({ overlap: true }),
  );

  const historical = result.global.historical;

  const backend = historical.bySource.find(
    row => row.code === "backend_api",
  );

  assert.ok(backend);

  value(
    backend.directlyAffectedStores,
    1,
  );

  assert.equal(
    result.observedPopulation,
    2,
  );

  value(
    backend.affectedStoreSharePercent,
    50,
  );

  value(
    historical.affectedStoreSharePercent,
    100,
  );
});

test("CI analysis 43: exact empty-population breadth reasons", () => {
  const result = analyze(
    fixture({ noStores: true }),
  );

  const all = result.globalOnlyDiagnostics
    .allIncludedDiagnostics;

  missing(
    all.historical.affectedStoreSharePercent,
    "NO_OBSERVED_STORES",
  );

  missing(
    all.current.affectedStoreSharePercent,
    "NO_ELIGIBLE_STORES",
  );

  missing(
    result.global.historical.affectedStoreSharePercent,
    "NO_OBSERVATION_WINDOW",
  );

  missing(
    result.global.current.affectedStoreSharePercent,
    "NO_ELIGIBLE_STORES",
  );

  value(
    result.globalOnlyDiagnostics.systemOnly
      .historical.counts.occurrenceRecords,
    2,
  );
});

test("CI analysis 44: historical zero and current breadth remain separate", () => {
  const result = analyze(
    fixture({ emptyHistory: true }),
  );

  value(
    result.global.historical.affectedStoreSharePercent,
    0,
  );

  value(
    result.global.current.affectedStoreSharePercent,
    100,
  );

  const beforeCreation = analyze(
    fixture({
      individual: true,
      beforeCreation: true,
    }),
  );

  missing(
    beforeCreation.global.historical
      .affectedStoreSharePercent,
    "NO_OBSERVATION_WINDOW",
  );

  value(
    beforeCreation.global.current
      .affectedStoreSharePercent,
    100,
  );
});
