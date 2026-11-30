const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

require.extensions[".ts"] = function (module, filename) {
  const source = fs.readFileSync(filename, "utf8");

  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: filename,
  });

  module._compile(compiled.outputText, filename);
};

const {
  COMMERCIAL_PERFORMANCE_METRIC_IDS: metricIds,
  COMMERCIAL_HISTORICAL_FIELDS: historicalFields,
  COMMERCIAL_CURRENT_FIELDS: currentFields,
  DEFERRED_COMMERCIAL_METRIC_IDS: deferredIds,
  prepareCommercialPerformanceSnapshot: prepare,
  adaptCommercialPerformanceSnapshot: adapt,
  validateCommercialPerformanceEvidence: validate,
} = require(
  "./zion-admin-intelligence-commercial-performance-snapshot.ts"
);

const storeA =
  "10000000-0000-4000-8000-000000000001";

const storeB =
  "10000000-0000-4000-8000-000000000002";

const orgA =
  "20000000-0000-4000-8000-000000000001";

const orgB =
  "20000000-0000-4000-8000-000000000002";

const clock = new Date("2026-11-30T19:00:00.000Z");
const asOf = clock.toISOString();
const currentAt = "2026-11-30T19:00:00.000001+00:00";

const scope = { kind: "global" };
const period = { preset: "all_time" };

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

function store(storeId, organizationId) {
  return {
    storeId,
    organizationId,
    observedFrom: "2026-11-01T03:00:00.000Z",
    observedUntil: asOf,
    hasObservationWindow: true,

    historical: {
      ...zeros(historicalFields),

      earlyStageTransitionEvents: 3,
      opportunitiesWithEarlyTransitions: 2,
      transitionsIntoQualification: 2,
      transitionsIntoQuote: 1,

      humanLeadQuoteAcceptedOperations: 3,
      humanLeadQuotesWithAcceptance: 1,
      humanLeadQuoteVersionsWithAcceptance: 2,

      contractRecordsCreated: 2,
    },

    current: {
      ...zeros(currentFields),

      opportunityRecords: 4,
      newLeadStageRecords: 1,
      qualificationStageRecords: 2,
      paymentClosingStageRecords: 1,

      goalConfigurationRecords: 1,
      goalEnabledRecords: 1,
      goalEnabledValidAmountRecords: 1,
      goalEnabledValidAmountCents: 100000,
    },
  };
}

function globalFrom(stores) {
  return {
    hasObservationWindow:
      stores.some(s => s.hasObservationWindow),

    historical: Object.fromEntries(
      historicalFields.map(key => [
        key,
        stores.reduce(
          (total, s) => total + s.historical[key], 0,
        ),
      ]),
    ),

    current: Object.fromEntries(
      currentFields.map(key => [
        key,
        stores.reduce(
          (total, s) => total + s.current[key], 0,
        ),
      ]),
    ),
  };
}

function fixture(stores = [
  store(storeA, orgA),
  store(storeB, orgB),
]) {
  return {
    base: {
      asOf,
      eligibleStoreCount: stores.length,
      perStore: stores.map(s => ({
        storeId: s.storeId,
        organizationId: s.organizationId,
        observedFrom: s.observedFrom,
        observedUntil: s.observedUntil,
        metrics: {},
      })),
    },

    currentAt,
    global: globalFrom(stores),
    stores,
    deferred: deferred(),
  };
}

function run(f) {
  return validate(
    f.base,
    f.currentAt,
    f.global,
    f.stores,
    f.deferred,
  );
}

function bad(name, mutate) {
  test(name, () => {
    const f = fixture();
    mutate(f);

    assert.throws(
      () => run(f),
      /INVALID_COMMERCIAL_PERFORMANCE_SNAPSHOT/,
    );
  });
}

test("fixed commercial contract has correct field counts", () => {
  assert.equal(metricIds.length, 5);
  assert.equal(historicalFields.length, 11);
  assert.equal(currentFields.length, 18);
  assert.equal(deferredIds.length, 16);
});

test("prepare reuses the canonical global all-time period", () => {
  const result = prepare(scope, period, clock);

  assert.equal(result.rpcArgs.p_store_id, null);
  assert.equal(result.rpcArgs.p_start_date, null);
  assert.equal(result.rpcArgs.p_end_date_exclusive, "2026-12-01");
  assert.equal(result.rpcArgs.p_as_of, asOf);

  assert.equal(
    Object.hasOwn(result.rpcArgs, "p_metric_ids"),
    false,
  );

  assert.equal(
    Object.keys(result.rpcArgs).length,
    4,
  );
});

test("prepare keeps the requested individual store", () => {
  const result = prepare(
    { kind: "store", storeId: storeA },
    { preset: "today" },
    clock,
  );

  assert.equal(result.rpcArgs.p_store_id, storeA);
  assert.equal(result.rpcArgs.p_start_date, "2026-11-30");
});

test("prepare rejects an invalid server clock", () => {
  assert.throws(() =>
    prepare(scope, period, new Date(NaN)),
  );
});

test("positive global evidence validates with two stores", () => {
  const result = run(fixture());

  assert.equal(result.perStore.length, 2);
  assert.equal(
    result.global.historical.earlyStageTransitionEvents,
    6,
  );

  assert.equal(
    result.global.historical.humanLeadQuoteAcceptedOperations,
    6,
  );

  assert.equal(
    result.global.current.goalEnabledValidAmountCents,
    200000,
  );
});

test("single store validates and retains exact scope", () => {
  const result = run(fixture([store(storeA, orgA)]));

  assert.equal(result.perStore.length, 1);
  assert.equal(result.perStore[0].storeId, storeA);
  assert.deepEqual(
    result.global.current,
    result.perStore[0].current,
  );
});

test("canonical empty population is structurally valid", () => {
  const result = run(fixture([]));

  assert.equal(result.perStore.length, 0);
  assert.equal(result.global.hasObservationWindow, false);
  assert.equal(result.global.current.opportunityRecords, 0);

  assert.equal(
    result.deferredMetrics.salesCompleted.value,
    null,
  );
});

test("precreation history is empty but current data survives", () => {
  const s = store(storeA, orgA);

  s.observedUntil = "2026-10-31T03:00:00.000Z";
  s.hasObservationWindow = false;
  s.historical = zeros(historicalFields);

  const result = run(fixture([s]));

  assert.equal(result.global.hasObservationWindow, false);
  assert.equal(result.global.current.opportunityRecords, 4);
});

test("equivalent timestamp offsets retain microsecond precision", () => {
  const f = fixture();

  f.stores[0].observedFrom =
    "2026-11-01T00:00:00-03:00";

  assert.doesNotThrow(() => run(f));
});

test("validated evidence is immutable", () => {
  const r = run(fixture());

  for (const value of [
    r, r.global, r.global.current,
    r.global.historical, r.perStore,
    r.perStore[0], r.perStore[0].historical,
    r.deferredMetrics,
    r.deferredMetrics.salesCompleted,
  ]) {
    assert.ok(Object.isFrozen(value));
  }
});

test("all P9 indicators remain explicitly unavailable", () => {
  const result = run(fixture());

  assert.deepEqual(result.deferredMetrics, deferred());
});

bad("reject malformed current observation clock", f => {
  f.currentAt = "not-a-date";
});

bad("reject observation one microsecond before asOf", f => {
  f.currentAt = "2026-11-30T18:59:59.999999Z";
});

bad("reject impossible calendar date", f => {
  f.currentAt = "2026-11-31T19:00:00Z";
});

bad("reject missing store", f => {
  f.stores.pop();
});

bad("reject extra store", f => {
  f.stores.push(store(storeA, orgA));
});

bad("reject duplicate store", f => {
  f.stores[1] = structuredClone(f.stores[0]);
});

bad("reject unexpected store identity", f => {
  f.stores[0].storeId =
    "30000000-0000-4000-8000-000000000003";
});

bad("reject cross-organization evidence", f => {
  f.stores[0].organizationId = orgB;
});

bad("reject missing evidence field", f => {
  delete f.stores[0].historical.contractRecordsCreated;
});

bad("reject extra evidence field", f => {
  f.stores[0].current.salesCompleted = 12;
});

bad("reject inconsistent observation window", f => {
  f.stores[0].hasObservationWindow = false;
});

bad("reject one microsecond of boundary divergence", f => {
  f.stores[0].observedFrom =
    "2026-11-01T03:00:00.000001Z";
});

bad("reject historical activity outside observation window", f => {
  f.stores[0].observedUntil =
    "2026-10-31T03:00:00.000Z";

  f.base.perStore[0].observedUntil =
    f.stores[0].observedUntil;

  f.stores[0].hasObservationWindow = false;
});

bad("reject negative count", f => {
  f.stores[0].historical.contractRecordsCreated = -1;
});

bad("reject fractional count", f => {
  f.stores[0].historical.contractRecordsCreated = 1.5;
});

bad("reject unsafe integer", f => {
  f.stores[0].historical.contractRecordsCreated =
    Number.MAX_SAFE_INTEGER + 1;
});

bad("reject numeric string", f => {
  f.stores[0].historical.contractRecordsCreated = "2";
});

bad("reject null count", f => {
  f.stores[0].historical.contractRecordsCreated = null;
});

bad("reject transition partition mismatch", f => {
  f.stores[0].historical.transitionsIntoQuote = 2;
});

bad("reject stage partition mismatch", f => {
  f.stores[0].current.newLeadStageRecords = 8;
});

bad("reject goal configuration partition mismatch", f => {
  f.stores[0].current.goalDisabledRecords = 1;
});

bad("reject enabled goal partition mismatch", f => {
  f.stores[0].current.goalEnabledInvalidAmountRecords = 1;
});

bad("reject impossible positive goal without amount", f => {
  f.stores[0].current.goalEnabledValidAmountCents = 0;
});

bad("reject multiple goal configurations in one store", f => {
  const c = f.stores[0].current;
  c.goalConfigurationRecords = 2;
  c.goalDisabledRecords = 1;
  f.global = globalFrom(f.stores);
});

bad("reject quote version count above operation count", f => {
  f.stores[0].historical.humanLeadQuoteVersionsWithAcceptance = 4;
});

bad("reject quote count above version count", f => {
  f.stores[0].historical.humanLeadQuotesWithAcceptance = 3;
});

bad("reject nonempty accepted operations with zero quote identities", f => {
  f.stores[0].historical.humanLeadQuotesWithAcceptance = 0;
});

bad("reject opportunity count above transition events", f => {
  f.stores[0].historical.opportunitiesWithEarlyTransitions = 4;
});

bad("reject inconsistent global historical field", f => {
  f.global.historical.contractRecordsCreated += 1;
});

bad("reject inconsistent global current field", f => {
  f.global.current.goalEnabledValidAmountCents += 1;
});

bad("reject inconsistent global window", f => {
  f.global.hasObservationWindow = false;
});

bad("reject absent deferred metric", f => {
  delete f.deferred.salesCompleted;
});

bad("reject unexpected deferred metric", f => {
  f.deferred.unexpected = {
    value: null,
    availability: "unavailable",
    reason: "P9_COMMERCIAL_AUTHORITY_PENDING",
  };
});

bad("reject fabricated zero for deferred sales", f => {
  f.deferred.salesCompleted.value = 0;
});

bad("reject fabricated availability for deferred revenue", f => {
  f.deferred.salesRevenueCents.availability = "available";
});

bad("reject incorrect P9 dependency reason", f => {
  f.deferred.commercialConversionRate.reason =
    "NO_SALES";
});

test("root adapter rejects malformed snapshot", () => {
  assert.throws(() =>
    adapt(scope, period, clock, {}),
  );
});

test("root adapter rejects a wrong nucleus", () => {
  const f = fixture();

  assert.throws(() => adapt(scope, period, clock, {
    schemaVersion: 1,
    nucleusId: "different_nucleus",
    base: f.base,
    currentObservedAt: f.currentAt,
    global: f.global,
    perStore: f.stores,
    deferredMetrics: f.deferred,
  }));
});

test("root adapter rejects invalid canonical source", () => {
  const f = fixture();

  assert.throws(() => adapt(scope, period, clock, {
    schemaVersion: 1,
    nucleusId: "commercial_performance",
    base: {},
    currentObservedAt: f.currentAt,
    global: f.global,
    perStore: f.stores,
    deferredMetrics: f.deferred,
  }));
});
