const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

const previousLoader = require.extensions[".ts"];

let foundation;
let adapter;
let analysis;

try {
  require.extensions[".ts"] = (module, filename) => {
    const compiled = ts.transpileModule(
      fs.readFileSync(filename, "utf8"),
      {
        fileName: filename,
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
        },
      },
    );

    module._compile(compiled.outputText, filename);
  };

  foundation = require(
    "./zion-admin-intelligence-product-usage.ts",
  );

  adapter = require(
    "./zion-admin-intelligence-product-usage-snapshot.ts",
  );

  analysis = require(
    "./zion-admin-intelligence-product-usage-analysis.ts",
  );
} finally {
  if (previousLoader) {
    require.extensions[".ts"] = previousLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const ids = foundation.PRODUCT_USAGE_METRIC_IDS;
const extraIds = adapter.PRODUCT_USAGE_COMPLEMENTARY_IDS;

const a = value => ({
  value,
  availability: "available",
  reason: null,
});

const p = (value, reason = "RECORDED_DATA_ONLY") => ({
  value,
  availability: "partial",
  reason,
});

const u = reason => ({
  value: null,
  availability: "unavailable",
  reason,
});

const from = "2026-11-20T03:00:00Z";
const until = "2026-11-23T03:00:00Z";

function extraEvidence() {
  return {
    metric: p(0),
    activeDays: p(0),
    lastRecordedAt: null,
    duplicateSourceRows: 0,
    timestampConflicts: 0,
  };
}

function fixture(count = 3) {
  const sourceLimitations = {
    quotes_sent_recorded: "RECORDED_DATA_ONLY",
    contracts_completed: "RECORDED_DATA_ONLY",
  };

  const perStore = Array.from(
    { length: count },
    (_, i) => ({
      storeId:
        "00000000-0000-4000-8000-" +
        String(i + 1).padStart(12, "0"),

      organizationId:
        "00000000-0000-4000-8000-000000000099",

      observedFrom: from,
      observedUntil: until,

      metrics: Object.fromEntries(
        ids.map(id => [
          id,
          sourceLimitations[id]
            ? p(0)
            : a(0),
        ]),
      ),
    }),
  );

  const base = {
    scope: { kind: "global" },
    asOf: "2026-11-23T12:00:00Z",

    period: {
      startDate: "2026-11-20",
      endDateExclusive: "2026-11-23",
      days: 3,
    },

    selectedStoreCount: count,
    eligibleStoreCount: count,
    receivedStores: count,
    excludedFutureStoreIds: [],

    sourceLimitations,

    metrics: Object.fromEntries(
      ids.map(id => [id, {
        metric: a(0),
        coverage: {
          eligibleStores: count,
        },
      }]),
    ),

    perStore,
  };

  const complementary = perStore.map(store => ({
    storeId: store.storeId,
    organizationId: store.organizationId,
    observedFrom: store.observedFrom,
    observedUntil: store.observedUntil,

    signals: Object.fromEntries(
      extraIds.map(id => [
        id,
        extraEvidence(),
      ]),
    ),
  }));

  return { base, complementary };
}

function run(f) {
  return analysis.analyzeProductUsage({
    nucleusId: "product_usage",
    schemaVersion: 1,

    base: f.base,

    initialEvidence:
      foundation.projectProductUsageEvidence(f.base),

    complementary:
      adapter.validateProductUsageComplementary(
        f.base,
        f.complementary,
      ),
  });
}

const feature = (result, id) =>
  result.features.find(row => row.featureId === id);

function setExtra(f, store, id, count, days, last) {
  Object.assign(
    f.complementary[store].signals[id],
    {
      metric: p(count),
      activeDays: p(days),
      lastRecordedAt: last,
    },
  );
}

test("1 - all eleven features and source distinctions", () => {
  const result = run(fixture());

  assert.equal(result.features.length, 11);

  assert.equal(
    result.features.filter(
      row => row.sourceStatus === "mapped_signals_only",
    ).length,
    10,
  );

  assert.equal(
    feature(result, "documents").sourceStatus,
    "not_mapped",
  );

  assert.ok(Object.isFrozen(result.features));
});

test("2 - observed usage percentage and lower bound", () => {
  const f = fixture(4);

  f.base.perStore[0].metrics.leads_created = a(3);
  f.base.perStore[1].metrics.opportunities_created = a(2);

  const result = feature(run(f), "crm");

  assert.equal(result.observedStores, 2);
  assert.equal(result.observedPopulation, 4);
  assert.equal(result.noRecordedActivityStores, 2);

  assert.deepEqual(result.observedStoreRate, a(50));

  assert.deepEqual(
    result.adoptionLowerBound,
    p(50, "OBSERVED_USAGE_LOWER_BOUND_ONLY"),
  );
});

test("3 - partial zero never proves no usage", () => {
  const result = feature(run(fixture()), "commercial_finance");

  assert.equal(result.observedStores, 0);
  assert.equal(result.insufficientEvidenceStores, 3);
  assert.equal(result.noRecordedActivityStores, 0);

  assert.equal(
    result.adoptionLowerBound.availability,
    "partial",
  );
});

test("4 - overlapping evidence is counted once per store", () => {
  const f = fixture();

  f.base.perStore[0].metrics.quotes_created = a(2);

  f.base.perStore[0].metrics.quotes_sent_recorded = p(2);

  setExtra(
    f, 0, "quote_pdf_versions_recorded",
    2, 1, "2026-11-20T12:00:00Z",
  );

  const row = feature(run(f), "quotes");

  assert.equal(row.observedStores, 1);
  assert.equal(row.stores[0].state, "observed");
  assert.equal("totalActions" in row, false);

  assert.equal(
    row.signalSummaries.find(s =>
      s.signalId === "quotes_created",
    ).recordedEvents.value,
    2,
  );
});

test("5 - recurrence requires evidence on multiple days", () => {
  const f = fixture();

  setExtra(
    f, 0, "followup_events_recorded",
    4, 1, "2026-11-20T12:00:00Z",
  );

  setExtra(
    f, 1, "followup_events_recorded",
    3, 2, "2026-11-21T12:00:00Z",
  );

  const row = feature(run(f), "follow_up");

  assert.equal(row.observedStores, 2);
  assert.equal(row.recurringStoresObserved, 1);
  assert.equal(row.stores[0].recurringActivityObserved, false);
  assert.equal(row.stores[1].recurringActivityObserved, true);

  assert.equal(
    row.signalSummaries[0].recordedStoreDays.value,
    3,
  );
});

test("6 - latest timestamp retains microsecond ordering", () => {
  const f = fixture();

  setExtra(
    f, 0, "whatsapp_incoming_recorded",
    2, 1, "2026-11-20T12:00:00.123455Z",
  );

  setExtra(
    f, 0, "whatsapp_accepted_recorded",
    2, 1, "2026-11-20T09:00:00.123456-03:00",
  );

  const row = feature(run(f), "whatsapp");

  assert.equal(
    row.latestKnownRecordedAt,
    "2026-11-20T09:00:00.123456-03:00",
  );

  assert.equal(row.stores[0].temporalEvidenceIncomplete, true);
});

test("7 - actor attribution does not infer human adoption", () => {
  const f = fixture();

  f.base.perStore[0].metrics.human_quote_customer_sends = a(1);
  f.base.perStore[1].metrics.quotes_created = a(5);

  f.base.perStore[0].metrics.sales_ai_messages = a(8);

  const result = run(f);

  const quotes = feature(result, "quotes");
  const sales = feature(result, "sales_ai");

  assert.equal(quotes.humanActivityObservedStores, 1);
  assert.equal(quotes.unspecifiedActivityObservedStores, 1);

  assert.equal(sales.aiActivityObservedStores, 1);
  assert.equal(sales.humanActivityObservedStores, 0);
});

test("8 - document production is not Documents UI usage", () => {
  const f = fixture();

  setExtra(
    f, 0, "quote_pdf_versions_recorded",
    5, 2, "2026-11-21T12:00:00Z",
  );

  setExtra(
    f, 0, "contract_pdf_versions_recorded",
    3, 1, "2026-11-21T12:00:00Z",
  );

  const result = run(f);
  const docs = feature(result, "documents");

  assert.equal(docs.observedStores, 0);
  assert.equal(docs.insufficientEvidenceStores, 3);

  assert.equal(
    docs.observedStoreRate.availability,
    "unavailable",
  );

  assert.equal(
    result.documentProduction.provesDocumentsInterfaceUsage,
    false,
  );

  assert.equal(
    result.documentProduction.signals[0].recordedEvents.value,
    5,
  );
});

test("9 - timestamp conflicts do not invent recurrence", () => {
  const f = fixture();

  Object.assign(
    f.complementary[0].signals.whatsapp_accepted_recorded,
    {
      metric: p(3),
      activeDays: p(null, "CONFLICTING_EVENT_TIMESTAMPS"),
      lastRecordedAt: null,
      duplicateSourceRows: 1,
      timestampConflicts: 1,
    },
  );

  const row = feature(run(f), "whatsapp");

  assert.equal(row.observedStores, 1);
  assert.equal(row.recurringStoresObserved, 0);
  assert.equal(row.latestKnownRecordedAt, null);

  assert.equal(
    row.signalSummaries.find(s =>
      s.signalId === "whatsapp_accepted_recorded",
    ).storesWithTimestampConflicts,
    1,
  );
});

test("10 - empty observation window excluded from denominator", () => {
  const f = fixture();

  const store = f.base.perStore[2];
  const extra = f.complementary[2];

  store.observedFrom = until;
  extra.observedFrom = until;

  for (const id of ids) {
    store.metrics[id] = u("NO_OBSERVATION_WINDOW");
  }

  for (const id of extraIds) {
    extra.signals[id] = {
      metric: u("NO_OBSERVATION_WINDOW"),
      activeDays: u("NO_OBSERVATION_WINDOW"),
      lastRecordedAt: null,
      duplicateSourceRows: null,
      timestampConflicts: null,
    };
  }

  f.base.perStore[0].metrics.leads_created = a(2);

  const row = feature(run(f), "crm");

  assert.equal(row.observedPopulation, 2);
  assert.equal(row.outsideObservationStores, 1);
  assert.equal(row.observedStoreRate.value, 50);
});

test("11 - empty population never becomes zero adoption", () => {
  const result = run(fixture(0));

  assert.equal(result.observedPopulation, 0);

  for (const row of result.features) {
    assert.equal(row.observedStoreRate.value, null);
    assert.equal(
      row.observedStoreRate.availability,
      "unavailable",
    );
  }
});

test("12 - base signals have no fabricated daily frequency", () => {
  const f = fixture();

  f.base.perStore[0].metrics.sales_ai_messages = a(50);

  const row = feature(run(f), "sales_ai");

  assert.equal(row.observedStores, 1);
  assert.equal(row.recurringStoresObserved, 0);
  assert.equal(row.latestKnownRecordedAt, null);

  assert.equal(
    row.signalSummaries[0].recordedStoreDays.value,
    null,
  );
});

test("13 - individual scope preserves store population", () => {
  const f = fixture(1);

  f.base.scope = {
    kind: "store",
    storeId: f.base.perStore[0].storeId,
  };

  setExtra(
    f, 0, "catalog_quote_items_recorded",
    1, 1, "2026-11-20T12:00:00Z",
  );

  const result = run(f);
  const row = feature(result, "catalog");

  assert.equal(result.scope.kind, "store");
  assert.equal(row.stores.length, 1);
  assert.equal(row.observedStoreRate.value, 100);

  assert.equal(
    row.adoptionLowerBound.availability,
    "partial",
  );
});

test("14 - signal aggregation overflow fails closed", () => {
  const f = fixture(2);

  f.base.perStore[0].metrics.leads_created =
    a(Number.MAX_SAFE_INTEGER);

  f.base.perStore[1].metrics.leads_created = a(1);

  assert.throws(
    () => run(f),
    /PRODUCT_USAGE_AGGREGATION_OVERFLOW/,
  );
});

test("15 - substituted complementary organization is rejected", () => {
  const f = fixture();

  f.complementary[0].organizationId =
    f.base.perStore[0].storeId;

  assert.throws(
    () => run(f),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );
});

test("16 - future stores remain excluded", () => {
  const f = fixture(2);

  const future =
    "00000000-0000-4000-8000-000000000090";

  f.base.selectedStoreCount = 3;
  f.base.excludedFutureStoreIds = [future];

  const result = run(f);

  assert.equal(result.selectedStoreCount, 3);
  assert.equal(result.eligibleStoreCount, 2);
  assert.equal(result.observedPopulation, 2);

  assert.deepEqual(
    result.excludedFutureStoreIds,
    [future],
  );
});
