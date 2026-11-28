const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

const previousLoader = require.extensions[".ts"];

let usage;
let adapter;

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

  usage = require(
    "./zion-admin-intelligence-product-usage.ts",
  );

  adapter = require(
    "./zion-admin-intelligence-product-usage-snapshot.ts",
  );
} finally {
  if (previousLoader) {
    require.extensions[".ts"] = previousLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const ids = adapter.PRODUCT_USAGE_COMPLEMENTARY_IDS;

const storeId =
  "00000000-0000-4000-8000-000000000001";

const organizationId =
  "00000000-0000-4000-8000-000000000002";

const from = "2026-11-20T03:00:00Z";
const until = "2026-11-21T03:00:00Z";

const clock = new Date("2026-11-21T12:00:00Z");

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

function evidence() {
  return {
    metric: p(0),
    activeDays: p(0),
    lastRecordedAt: null,
    duplicateSourceRows: 0,
    timestampConflicts: 0,
  };
}

function fixture() {
  const base = {
    eligibleStoreCount: 1,
    receivedStores: 1,
    period: { days: 1 },
    perStore: [{
      storeId,
      organizationId,
      observedFrom: from,
      observedUntil: until,
    }],
  };

  const complementary = [{
    storeId,
    organizationId,
    observedFrom: from,
    observedUntil: until,

    signals: Object.fromEntries(
      ids.map(id => [id, evidence()]),
    ),
  }];

  return { base, complementary };
}

const validate = f =>
  adapter.validateProductUsageComplementary(
    f.base,
    f.complementary,
  );

const signal = f =>
  f.complementary[0].signals.whatsapp_accepted_recorded;

function positive(f) {
  Object.assign(signal(f), {
    metric: p(3),
    activeDays: p(1),
    lastRecordedAt: "2026-11-20T15:00:00.123456Z",
    duplicateSourceRows: 1,
    timestampConflicts: 0,
  });
}

test("1 - fixed RPC arguments and metric inventory", () => {
  const result = adapter.prepareProductUsageSnapshot(
    { kind: "global" },
    { preset: "yesterday" },
    clock,
  );

  assert.equal(result.metricIds.length, 10);
  assert.equal(ids.length, 7);

  assert.deepEqual(result.rpcArgs, {
    p_store_id: null,
    p_start_date: "2026-11-20",
    p_end_date_exclusive: "2026-11-21",
    p_as_of: clock.toISOString(),
  });

  assert.ok(Object.isFrozen(result.rpcArgs));
});

test("2 - partial zeros remain partial", () => {
  const result = validate(fixture());

  assert.equal(result.length, 1);
  assert.ok(Object.isFrozen(result));

  assert.deepEqual(
    result[0].signals.payment_events_recorded.metric,
    p(0),
  );
});

test("3 - valid positive evidence and timestamps", () => {
  const f = fixture();

  positive(f);

  const result = validate(f);

  assert.deepEqual(
    result[0].signals.whatsapp_accepted_recorded,
    signal(f),
  );

  assert.ok(Object.isFrozen(result[0].signals));
});

test("4 - tenant identity and store identity are mandatory", () => {
  const f = fixture();

  f.complementary[0].organizationId = storeId;

  assert.throws(
    () => validate(f),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );

  const g = fixture();

  g.complementary[0].storeId = organizationId;

  assert.throws(
    () => validate(g),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );
});

test("5 - incomplete and duplicate inventory is rejected", () => {
  const f = fixture();

  f.complementary = [];

  assert.throws(
    () => validate(f),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );

  const g = fixture();

  g.base.eligibleStoreCount = 2;
  g.base.receivedStores = 2;

  g.base.perStore.push({
    ...g.base.perStore[0],
    storeId: organizationId,
  });

  g.complementary.push({
    ...g.complementary[0],
  });

  assert.throws(
    () => validate(g),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );
});

test("6 - exact observation boundaries are enforced", () => {
  const f = fixture();

  f.complementary[0].observedFrom =
    "2026-11-20T03:00:00.000001Z";

  assert.throws(
    () => validate(f),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );

  const g = fixture();

  positive(g);

  signal(g).lastRecordedAt = until;

  assert.throws(
    () => validate(g),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );
});

test("7 - missing and unexpected signals fail closed", () => {
  const f = fixture();

  delete f.complementary[0].signals.payment_events_recorded;

  assert.throws(
    () => validate(f),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );

  const g = fixture();

  g.complementary[0].signals.unknown = evidence();

  assert.throws(
    () => validate(g),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );
});

test("8 - recorded-only evidence cannot be promoted", () => {
  const f = fixture();

  signal(f).metric = a(1);

  assert.throws(
    () => validate(f),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );
});

test("9 - invalid counts and impossible frequency fail", () => {
  for (const value of [-1, 0.5, Infinity]) {
    const f = fixture();

    signal(f).metric = p(value);

    assert.throws(
      () => validate(f),
      /INVALID_PRODUCT_USAGE_SNAPSHOT|INVALID_INTELLIGENCE_METRIC/,
    );
  }

  const g = fixture();

  positive(g);
  signal(g).activeDays = p(2);

  assert.throws(
    () => validate(g),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );

  const h = fixture();

  signal(h).duplicateSourceRows = 1;

  assert.throws(
    () => validate(h),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );
});

test("10 - conflicting timestamps suppress frequency and last use", () => {
  const f = fixture();

  positive(f);

  Object.assign(signal(f), {
    activeDays: p(null, "CONFLICTING_EVENT_TIMESTAMPS"),
    lastRecordedAt: null,
    timestampConflicts: 1,
  });

  const result = validate(f);

  assert.equal(
    result[0].signals.whatsapp_accepted_recorded
      .activeDays.value,
    null,
  );

  signal(f).lastRecordedAt = from;

  assert.throws(
    () => validate(f),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );
});

test("11 - no observation window cannot contain activity", () => {
  const f = fixture();

  f.base.perStore[0].observedFrom = until;
  f.complementary[0].observedFrom = until;

  for (const id of ids) {
    f.complementary[0].signals[id] = {
      metric: u("NO_OBSERVATION_WINDOW"),
      activeDays: u("NO_OBSERVATION_WINDOW"),
      lastRecordedAt: null,
      duplicateSourceRows: null,
      timestampConflicts: null,
    };
  }

  const result = validate(f);

  assert.equal(
    result[0].signals.payment_events_recorded
      .metric.availability,
    "unavailable",
  );

  signal(f).metric = p(1);

  assert.throws(
    () => validate(f),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );
});

test("12 - zero events cannot have a last timestamp", () => {
  const f = fixture();

  signal(f).lastRecordedAt = from;

  assert.throws(
    () => validate(f),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );
});

test("13 - exact microsecond boundaries and invalid dates", () => {
  const f = fixture();

  positive(f);

  f.base.perStore[0].observedFrom =
    "2026-11-20T03:00:00.000002Z";

  f.complementary[0].observedFrom =
    "2026-11-20T03:00:00.000002Z";

  signal(f).lastRecordedAt =
    "2026-11-20T03:00:00.000001Z";

  assert.throws(
    () => validate(f),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );

  const g = fixture();

  positive(g);

  signal(g).lastRecordedAt =
    "2026-02-30T12:00:00Z";

  assert.throws(
    () => validate(g),
    /INVALID_PRODUCT_USAGE_SNAPSHOT/,
  );
});

test("14 - empty inventory contains no invented stores", () => {
  const result =
    adapter.validateProductUsageComplementary(
      {
        eligibleStoreCount: 0,
        receivedStores: 0,
        perStore: [],
        period: null,
      },
      [],
    );

  assert.deepEqual(result, []);
});

test("15 - full canonical snapshot integration", () => {
  const f = fixture();

  positive(f);

  const metrics = Object.fromEntries(
    usage.PRODUCT_USAGE_METRIC_IDS.map(id => [
      id,
      [
        "contracts_completed",
        "quotes_sent_recorded",
      ].includes(id)
        ? p(0)
        : a(0),
    ]),
  );

  metrics.sales_ai_messages = a(2);

  const raw = {
    schemaVersion: 1,
    nucleusId: "product_usage",

    base: {
      schemaVersion: 1,
      timezone: "America/Sao_Paulo",
      asOf: clock.toISOString(),
      scope: { kind: "global" },

      period: {
        startDate: "2026-11-20",
        endDateExclusive: "2026-11-21",
      },

      inventory: {
        complete: true,
        stores: [{
          storeId,
          organizationId,
          createdAt: "2026-11-19T03:00:00Z",
        }],
      },

      selectedStoreCount: 1,
      eligibleStoreCount: 1,

      batches: [{
        schemaVersion: 1,
        timezone: "America/Sao_Paulo",
        asOf: clock.toISOString(),

        cells: [{
          storeId,
          organizationId,
          startDate: "2026-11-20",
          endDateExclusive: "2026-11-21",
          observedFrom: from,
          observedUntil: until,
          metrics,
        }],
      }],
    },

    complementary: f.complementary,
  };

  const result = adapter.adaptProductUsageSnapshot(
    { kind: "global" },
    { preset: "yesterday" },
    clock,
    raw,
  );

  assert.equal(result.nucleusId, "product_usage");
  assert.equal(result.base.receivedStores, 1);
  assert.equal(result.complementary.length, 1);

  const sales = result.initialEvidence.features.find(
    item => item.featureId === "sales_ai",
  );

  assert.equal(sales.stores[0].state, "observed");

  const docs = result.initialEvidence.features.find(
    item => item.featureId === "documents",
  );

  assert.equal(
    docs.stores[0].state,
    "insufficient_evidence",
  );

  assert.ok(Object.isFrozen(result));
});

test("16 - malformed or substituted root is rejected", () => {
  for (const raw of [
    null,
    {},
    {
      schemaVersion: 2,
      nucleusId: "product_usage",
      base: {},
      complementary: [],
    },
    {
      schemaVersion: 1,
      nucleusId: "security",
      base: {},
      complementary: [],
    },
    {
      schemaVersion: 1,
      nucleusId: "product_usage",
      base: {},
      complementary: [],
      injected: true,
    },
  ]) {
    assert.throws(
      () => adapter.adaptProductUsageSnapshot(
        { kind: "global" },
        { preset: "yesterday" },
        clock,
        raw,
      ),
      /INVALID_PRODUCT_USAGE_SNAPSHOT/,
    );
  }
});
