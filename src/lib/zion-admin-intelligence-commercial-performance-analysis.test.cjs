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
  COMMERCIAL_HISTORICAL_FIELDS: historyFields,
  COMMERCIAL_CURRENT_FIELDS: currentFields,
  DEFERRED_COMMERCIAL_METRIC_IDS: deferredIds,
  validateCommercialPerformanceEvidence: validate,
} = require(
  "./zion-admin-intelligence-commercial-performance-snapshot.ts"
);

const {
  COMMERCIAL_STAGE_FIELDS: stageFields,
  analyzeCommercialPerformance: analyze,
} = require(
  "./zion-admin-intelligence-commercial-performance-analysis.ts"
);

const asOf = "2026-11-30T19:00:00.000Z";
const currentAt = "2026-11-30T19:00:00.000001Z";

const org =
  "20000000-0000-4000-8000-000000000001";

function zero(fields) {
  return Object.fromEntries(
    fields.map(key => [key, 0]),
  );
}

function store(id, historical, current) {
  return {
    storeId:
      `10000000-0000-4000-8000-${String(id).padStart(12, "0")}`,

    organizationId: org,
    observedFrom: "2026-11-01T03:00:00.000Z",
    observedUntil: asOf,
    hasObservationWindow: true,

    historical: {
      ...zero(historyFields),
      ...historical,
    },

    current: {
      ...zero(currentFields),
      ...current,
    },
  };
}

function twoStores() {
  return [
    store(1, {
      earlyStageTransitionEvents: 4,
      opportunitiesWithEarlyTransitions: 2,
      transitionsIntoQualification: 3,
      transitionsIntoQuote: 1,
      humanLeadQuoteAcceptedOperations: 3,
      humanLeadQuoteVersionsWithAcceptance: 2,
      humanLeadQuotesWithAcceptance: 1,
      contractRecordsCreated: 2,
    }, {
      opportunityRecords: 4,
      qualificationStageRecords: 3,
      paymentClosingStageRecords: 1,
      goalConfigurationRecords: 1,
      goalEnabledRecords: 1,
      goalEnabledValidAmountRecords: 1,
      goalEnabledValidAmountCents: 12000000,
    }),

    store(2, {
      earlyStageTransitionEvents: 1,
      opportunitiesWithEarlyTransitions: 1,
      transitionsIntoQuote: 1,
      contractRecordsCreated: 1,
    }, {
      opportunityRecords: 6,
      quoteStageRecords: 6,
      goalConfigurationRecords: 1,
      goalEnabledRecords: 1,
      goalEnabledValidAmountRecords: 1,
      goalEnabledValidAmountCents: 1200000,
    }),
  ];
}

function sumFields(rows, section, fields) {
  return Object.fromEntries(
    fields.map(key => [
      key,
      rows.reduce(
        (total, row) => total + row[section][key],
        0,
      ),
    ]),
  );
}

function fixture(rows = twoStores()) {
  const base = {
    scope: { kind: "global" },
    asOf,
    period: {
      startDate: "2026-11-01",
      endDateExclusive: "2026-12-01",
    },
    selectedStoreCount: rows.length,
    eligibleStoreCount: rows.length,
    excludedFutureStoreIds: [],
    metrics: Object.freeze({
      leads_created: {
        metric: {
          value: 10,
          availability: "available",
          reason: null,
        },
        coverage: {},
      },
    }),
    sourceLimitations: Object.freeze({
      contracts_completed: "RECORDED_DATA_ONLY",
    }),
    perStore: rows.map(row => ({
      storeId: row.storeId,
      organizationId: row.organizationId,
      observedFrom: row.observedFrom,
      observedUntil: row.observedUntil,
      metrics: Object.freeze({}),
    })),
  };

  const global = {
    hasObservationWindow:
      rows.some(row => row.hasObservationWindow),

    historical: sumFields(
      rows, "historical", historyFields,
    ),

    current: sumFields(
      rows, "current", currentFields,
    ),
  };

  const deferred = Object.fromEntries(
    deferredIds.map(id => [
      id,
      {
        value: null,
        availability: "unavailable",
        reason: "P9_COMMERCIAL_AUTHORITY_PENDING",
      },
    ]),
  );

  const validated = validate(
    base,
    currentAt,
    global,
    rows,
    deferred,
  );

  return {
    schemaVersion: 1,
    nucleusId: "commercial_performance",
    base,
    ...validated,
  };
}

function expectUnavailable(metric, reason) {
  assert.equal(metric.value, null);
  assert.equal(metric.availability, "unavailable");
  assert.equal(metric.reason, reason);
}

test("global current opportunity records are additive", () => {
  const result = analyze(fixture());

  assert.equal(
    result.global.current.counts.opportunityRecords.value,
    10,
  );
});

test("global stage distribution uses pooled population", () => {
  const result = analyze(fixture());
  const stages =
    result.global.current.stageDistributionPercent;

  assert.equal(stages.qualificationStageRecords.value, 30);
  assert.equal(stages.quoteStageRecords.value, 60);
  assert.equal(stages.paymentClosingStageRecords.value, 10);

  assert.equal(
    stageFields.reduce(
      (sum, key) => sum + stages[key].value,
      0,
    ),
    100,
  );
});

test("individual stage distribution has its own denominator", () => {
  const result = analyze(fixture());

  assert.equal(
    result.perStore[0].current
      .stageDistributionPercent.qualificationStageRecords.value,
    75,
  );

  assert.equal(
    result.perStore[1].current
      .stageDistributionPercent.quoteStageRecords.value,
    100,
  );
});

test("historical early transitions are additive", () => {
  const h = analyze(fixture()).global.historical;

  assert.equal(h.counts.earlyStageTransitionEvents.value, 5);

  assert.equal(
    h.counts.opportunitiesWithEarlyTransitions.value,
    3,
  );
});

test("transition share uses events and not sales conversion", () => {
  const result = analyze(fixture());

  const distribution =
    result.global.historical.earlyTransitionDistributionPercent;

  assert.equal(
    distribution.transitionsIntoQualification.value,
    60,
  );

  assert.equal(
    distribution.transitionsIntoQuote.value,
    40,
  );

  assert.equal(
    distribution.transitionsIntoQuote.reason,
    "SHARE_OF_RECORDED_EARLY_TRANSITION_EVENTS",
  );
});

test("human provider acceptance preserves operation and identity counts", () => {
  const h = analyze(fixture()).global.historical.counts;

  assert.equal(h.humanLeadQuoteAcceptedOperations.value, 3);
  assert.equal(h.humanLeadQuoteVersionsWithAcceptance.value, 2);
  assert.equal(h.humanLeadQuotesWithAcceptance.value, 1);

  assert.equal(
    h.humanLeadQuoteAcceptedOperations.availability,
    "partial",
  );
});

test("provider acceptance does not establish customer receipt", () => {
  const result = analyze(fixture());

  expectUnavailable(
    result.global.unavailableAssessments
      .verifiedCustomerReceiptRatePercent,

    "NO_CANONICAL_CUSTOMER_RECEIPT_AUTHORITY",
  );
});

test("send success rate does not invent a denominator", () => {
  const result = analyze(fixture());

  expectUnavailable(
    result.global.unavailableAssessments
      .quoteAcceptanceSuccessRatePercent,

    "NO_MATCHED_ELIGIBLE_SEND_ATTEMPT_DENOMINATOR",
  );
});

test("contract records are not recognized revenue", () => {
  const result = analyze(fixture());

  assert.equal(
    result.global.historical.counts.contractRecordsCreated.value,
    3,
  );

  expectUnavailable(
    result.deferredMetrics.salesRevenueCents,
    "P9_COMMERCIAL_AUTHORITY_PENDING",
  );
});

test("monthly goals are summed in cents", () => {
  const result = analyze(fixture());

  assert.equal(
    result.global.current.counts
      .goalEnabledValidAmountCents.value,
    13200000,
  );
});

test("average monthly goal uses only valid enabled goals", () => {
  const result = analyze(fixture());

  assert.equal(
    result.global.current.goals.averageConfiguredGoalCents.value,
    6600000,
  );

  assert.equal(
    result.perStore[0].current.goals
      .averageConfiguredGoalCents.value,
    12000000,
  );
});

test("goal coverage uses the eligible store population", () => {
  const rows = twoStores();
  rows.push(store(3, {}, {}));

  const result = analyze(fixture(rows));

  const goals = result.global.current.goals;

  assert.ok(Math.abs(
    goals.goalConfigurationCoveragePercent.value -
    200 / 3,
  ) < 1e-10);

  assert.ok(Math.abs(
    goals.goalEnabledStoreSharePercent.value -
    200 / 3,
  ) < 1e-10);
});

test("invalid enabled goal is excluded from value average", () => {
  const rows = twoStores();

  rows[1].current.goalEnabledValidAmountRecords = 0;
  rows[1].current.goalEnabledInvalidAmountRecords = 1;
  rows[1].current.goalEnabledValidAmountCents = 0;

  const result = analyze(fixture(rows));
  const goals = result.global.current.goals;

  assert.equal(
    goals.validEnabledGoalCoveragePercent.value,
    50,
  );

  assert.equal(
    goals.averageConfiguredGoalCents.value,
    12000000,
  );
});

test("disabled goal is distinct from an enabled goal", () => {
  const result = analyze(fixture([
    store(1, {}, {
      goalConfigurationRecords: 1,
      goalDisabledRecords: 1,
    }),
  ]));

  assert.equal(
    result.global.current.goals
      .goalConfigurationCoveragePercent.value,
    100,
  );

  assert.equal(
    result.global.current.goals
      .goalEnabledStoreSharePercent.value,
    0,
  );

  expectUnavailable(
    result.global.current.counts.goalEnabledValidAmountCents,
    "NO_VALID_ENABLED_GOAL",
  );
});

test("observed zero historical activity remains numeric zero", () => {
  const result = analyze(fixture([
    store(1, {}, {}),
  ]));

  const metric =
    result.global.historical.counts.earlyStageTransitionEvents;

  assert.equal(metric.value, 0);
  assert.equal(metric.availability, "partial");
});

test("empty observed funnel is not a fabricated zero percent", () => {
  const result = analyze(fixture([
    store(1, {}, {}),
  ]));

  expectUnavailable(
    result.global.current.stageDistributionPercent.quoteStageRecords,
    "NO_ELIGIBLE_DENOMINATOR",
  );
});

test("zero recorded transitions has no distribution denominator", () => {
  const result = analyze(fixture([
    store(1, {}, {}),
  ]));

  expectUnavailable(
    result.global.historical
      .earlyTransitionDistributionPercent.transitionsIntoQuote,

    "NO_ELIGIBLE_DENOMINATOR",
  );
});

test("precreation period preserves current state but hides history", () => {
  const row = twoStores()[0];

  row.observedUntil = "2026-10-31T03:00:00.000Z";
  row.hasObservationWindow = false;
  row.historical = zero(historyFields);

  const result = analyze(fixture([row]));

  assert.equal(result.observedPopulation, 0);
  assert.equal(result.currentObservedPopulation, 1);

  for (
    const metric of Object.values(
      result.global.historical.counts,
    )
  ) {
    expectUnavailable(metric, "NO_OBSERVATION_WINDOW");
  }

  assert.equal(
    result.global.current.counts.opportunityRecords.value,
    4,
  );
});

test("mixed population retains historical coverage distinction", () => {
  const rows = twoStores();

  rows[1].observedUntil = "2026-10-31T03:00:00.000Z";
  rows[1].hasObservationWindow = false;
  rows[1].historical = zero(historyFields);

  const result = analyze(fixture(rows));

  assert.equal(result.observedPopulation, 1);
  assert.equal(result.outsideObservationStores, 1);
  assert.equal(result.currentObservedPopulation, 2);

  assert.equal(
    result.global.historical.counts.earlyStageTransitionEvents.value,
    4,
  );

  assert.equal(
    result.global.current.counts.opportunityRecords.value,
    10,
  );
});

test("empty eligible population hides all current counts", () => {
  const result = analyze(fixture([]));

  assert.equal(result.eligibleStoreCount, 0);
  assert.equal(result.perStore.length, 0);

  for (
    const metric of Object.values(
      result.global.current.counts,
    )
  ) {
    expectUnavailable(metric, "NO_ELIGIBLE_STORES");
  }

  expectUnavailable(
    result.global.current.goals.averageConfiguredGoalCents,
    "NO_ELIGIBLE_STORES",
  );
});

test("observed store without goal configuration has zero coverage", () => {
  const result = analyze(fixture([
    store(1, {}, {}),
  ]));

  assert.equal(
    result.global.current.goals
      .goalConfigurationCoveragePercent.value,
    0,
  );

  expectUnavailable(
    result.global.current.goals.averageConfiguredGoalCents,
    "NO_VALID_ENABLED_GOAL",
  );
});

test("all sixteen deferred P9 metrics remain unavailable", () => {
  const result = analyze(fixture());

  assert.equal(
    Object.keys(result.deferredMetrics).length,
    16,
  );

  for (const id of deferredIds) {
    expectUnavailable(
      result.deferredMetrics[id],
      "P9_COMMERCIAL_AUTHORITY_PENDING",
    );
  }
});

test("advanced opportunity stage never becomes completed sale", () => {
  const result = analyze(fixture());

  assert.equal(
    result.global.current.counts.paymentClosingStageRecords.value,
    1,
  );

  expectUnavailable(
    result.deferredMetrics.salesCompleted,
    "P9_COMMERCIAL_AUTHORITY_PENDING",
  );
});

test("current stage projection never becomes historical snapshot", () => {
  const result = analyze(fixture());

  expectUnavailable(
    result.global.unavailableAssessments.historicalStageDistribution,
    "CURRENT_PROJECTION_IS_NOT_HISTORICAL_STAGE_SNAPSHOT",
  );
});

test("current goals never become historical goal configuration", () => {
  const result = analyze(fixture());

  expectUnavailable(
    result.global.unavailableAssessments.historicalMonthlyGoal,
    "NO_HISTORICAL_GOAL_CONFIGURATION_AUTHORITY",
  );
});

test("canonical metrics and limitations are preserved without rewriting", () => {
  const snapshot = fixture();
  const result = analyze(snapshot);

  assert.equal(
    result.canonicalMetrics,
    snapshot.base.metrics,
  );

  assert.equal(
    result.canonicalSourceLimitations,
    snapshot.base.sourceLimitations,
  );

  assert.equal(
    result.perStore[0].canonicalMetrics,
    snapshot.base.perStore[0].metrics,
  );
});

test("output retains original scope and observation clocks", () => {
  const snapshot = fixture();
  const result = analyze(snapshot);

  assert.equal(result.nucleusId, "commercial_performance");
  assert.equal(result.asOf, asOf);
  assert.equal(result.currentObservedAt, currentAt);
  assert.equal(result.scope, snapshot.base.scope);
  assert.equal(result.period, snapshot.base.period);
});

test("analytical evidence is immutable", () => {
  const result = analyze(fixture());

  for (const value of [
    result,
    result.sourcePolicy,
    result.global,
    result.global.historical,
    result.global.historical.counts,
    result.global.current,
    result.global.current.counts,
    result.global.current.goals,
    result.global.current.stageDistributionPercent,
    result.global.unavailableAssessments,
    result.perStore,
    result.perStore[0],
    result.deferredMetrics,
  ]) {
    assert.equal(Object.isFrozen(value), true);
  }
});

test("analysis never mutates its validated input", () => {
  const snapshot = fixture();
  const before = JSON.stringify(snapshot);

  analyze(snapshot);

  assert.equal(JSON.stringify(snapshot), before);
});

test("analysis rejects population divergence", () => {
  const snapshot = fixture();

  snapshot.base.eligibleStoreCount = 3;

  assert.throws(
    () => analyze(snapshot),
    /COMMERCIAL_ANALYSIS_POPULATION_MISMATCH/,
  );
});

test("analysis rejects organization scope divergence", () => {
  const snapshot = fixture();

  snapshot.base.perStore[0].organizationId =
    "30000000-0000-4000-8000-000000000001";

  assert.throws(
    () => analyze(snapshot),
    /COMMERCIAL_ANALYSIS_STORE_SCOPE_MISMATCH/,
  );
});
