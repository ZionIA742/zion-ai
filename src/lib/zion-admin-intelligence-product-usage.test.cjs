const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

const previousLoader = require.extensions[".ts"];

let usage;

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

  usage = require("./zion-admin-intelligence-product-usage.ts");
} finally {
  if (previousLoader) {
    require.extensions[".ts"] = previousLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const ids = usage.PRODUCT_USAGE_METRIC_IDS;

const a = value => ({
  value,
  availability: "available",
  reason: null,
});

const p = (value, reason) => ({
  value,
  availability: "partial",
  reason,
});

const u = reason => ({
  value: null,
  availability: "unavailable",
  reason,
});

function fixture(count = 2) {
  const sourceLimitations = {
    quotes_sent_recorded: "RECORDED_DATA_ONLY",
    contracts_completed: "RECORDED_DATA_ONLY",
  };

  const perStore = Array.from(
    { length: count },
    (_, index) => ({
      storeId:
        "00000000-0000-4000-8000-" +
        String(index + 1).padStart(12, "0"),
      organizationId:
        "00000000-0000-4000-8000-000000000099",
      observedFrom: "2026-11-20T03:00:00Z",
      observedUntil: "2026-11-21T03:00:00Z",
      metrics: Object.fromEntries(
        ids.map(id => [
          id,
          sourceLimitations[id]
            ? p(0, sourceLimitations[id])
            : a(0),
        ]),
      ),
    }),
  );

  return {
    scope: { kind: "global" },
    asOf: "2026-11-22T12:00:00Z",
    period: {
      startDate: "2026-11-20",
      endDateExclusive: "2026-11-21",
    },
    selectedStoreCount: count,
    eligibleStoreCount: count,
    receivedStores: count,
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
}

const run = snapshot =>
  usage.projectProductUsageEvidence(snapshot);

const feature = (result, id) =>
  result.features.find(row => row.featureId === id);

test("1 - stable feature and signal catalog", () => {
  assert.equal(
    usage.PRODUCT_USAGE_FEATURE_IDS.length,
    11,
  );

  assert.equal(ids.length, 10);
  assert.equal(new Set(ids).size, 10);
  assert.ok(Object.isFrozen(ids));

  const result = run(fixture());

  assert.equal(result.nucleusId, "product_usage");
  assert.equal(result.features.length, 11);
  assert.ok(Object.isFrozen(result.features));
});

test("2 - unmapped feature is never classified as unused", () => {
  const result = run(fixture());

  for (const id of [
    "follow_up",
    "documents",
    "catalog",
    "whatsapp",
    "commercial_finance",
  ]) {
    const row = feature(result, id);

    assert.equal(row.sourceStatus, "not_mapped");

    for (const store of row.stores) {
      assert.equal(store.state, "insufficient_evidence");
      assert.deepEqual(store.signals, []);
    }
  }
});

test("3 - positive activity remains isolated by store", () => {
  const f = fixture();

  f.perStore[0].metrics.leads_created = a(3);
  f.perStore[0].metrics.opportunities_created = a(3);

  const row = feature(run(f), "crm");

  assert.equal(row.stores[0].state, "observed");

  assert.equal(
    row.stores[1].state,
    "no_recorded_activity",
  );

  assert.deepEqual(
    row.stores[0].signals.map(s => s.metric.value),
    [3, 3],
  );

  assert.equal("totalActions" in row.stores[0], false);
});

test("4 - positive partial counts preserve limitations", () => {
  const f = fixture();

  f.perStore[0].metrics.contracts_completed =
    p(2, "RECORDED_DATA_ONLY");

  const row = feature(run(f), "contracts").stores[0];

  assert.equal(row.state, "observed");

  assert.deepEqual(
    row.signals[0].metric,
    p(2, "RECORDED_DATA_ONLY"),
  );

  assert.equal(
    row.signals[0].sourceLimitation,
    "RECORDED_DATA_ONLY",
  );
});

test("5 - confirmed zero is only no recorded activity", () => {
  const row = feature(run(fixture()), "crm");

  assert.equal(
    row.stores[0].state,
    "no_recorded_activity",
  );

  assert.equal(
    row.sourceStatus,
    "mapped_signals_only",
  );
});

test("6 - partial zero cannot prove no activity", () => {
  const f = fixture();

  f.perStore[0].metrics.leads_created =
    p(0, "PERIOD_BEFORE_STORE_CREATION");

  assert.equal(
    feature(run(f), "crm").stores[0].state,
    "insufficient_evidence",
  );
});

test("7 - unavailable evidence is not converted to zero", () => {
  const f = fixture();

  f.perStore[0].metrics.sales_ai_messages =
    u("NO_AVAILABLE_SOURCE");

  const row = feature(run(f), "sales_ai").stores[0];

  assert.equal(row.state, "insufficient_evidence");
  assert.equal(row.signals[0].metric.value, null);
});

test("8 - empty inventory creates no fictional stores", () => {
  const result = run(fixture(0));

  assert.equal(result.receivedStores, 0);

  for (const row of result.features) {
    assert.deepEqual(row.stores, []);
  }
});

test("9 - missing requested or store metric fails closed", () => {
  const f = fixture();

  delete f.metrics.leads_created;

  assert.throws(
    () => run(f),
    /PRODUCT_USAGE_METRIC_NOT_REQUESTED/,
  );

  const g = fixture();

  delete g.perStore[0].metrics.leads_created;

  assert.throws(
    () => run(g),
    /MISSING_PRODUCT_USAGE_METRIC/,
  );
});

test("10 - invalid activity counts fail closed", () => {
  for (const count of [-1, 1.5, Infinity]) {
    const f = fixture();

    f.perStore[0].metrics.leads_created = a(count);

    assert.throws(
      () => run(f),
      /INVALID_PRODUCT_USAGE_COUNT|INVALID_INTELLIGENCE_METRIC/,
    );
  }
});

test("11 - actor attribution remains conservative", () => {
  const result = run(fixture());

  const quotes = feature(result, "quotes").stores[0];
  const sales = feature(result, "sales_ai").stores[0];

  assert.equal(
    quotes.signals.find(s =>
      s.metricId === "human_quote_customer_sends",
    ).actor,
    "human",
  );

  assert.equal(
    quotes.signals.find(s =>
      s.metricId === "quotes_created",
    ).actor,
    "unspecified",
  );

  assert.equal(sales.signals[0].actor, "ai");
});

test("12 - duplicate or incomplete inventories fail closed", () => {
  const f = fixture();

  f.perStore[1].storeId = f.perStore[0].storeId;

  assert.throws(
    () => run(f),
    /DUPLICATE_PRODUCT_USAGE_STORE/,
  );

  const g = fixture();

  g.receivedStores = 1;

  assert.throws(
    () => run(g),
    /INCOMPLETE_PRODUCT_USAGE_INVENTORY/,
  );
});
