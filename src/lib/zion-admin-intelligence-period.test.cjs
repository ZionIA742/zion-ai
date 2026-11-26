const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const ts = require("typescript");

const previousLoader = require.extensions[".ts"];

let engine;
let comparison;

try {
  require.extensions[".ts"] = (module, filename) => {
    const result = ts.transpileModule(
      fs.readFileSync(filename, "utf8"),
      {
        fileName: filename,
        reportDiagnostics: true,
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
        },
      },
    );

    assert.equal(
      (result.diagnostics || []).filter(
        item => item.category ===
          ts.DiagnosticCategory.Error,
      ).length,
      0,
    );

    module._compile(result.outputText, filename);
  };

  engine = require("./zion-admin-intelligence-period.ts");
  comparison = require("./zion-admin-comparison-engine.ts");
} finally {
  if (previousLoader) {
    require.extensions[".ts"] = previousLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const {
  INTELLIGENCE_PERIOD_PRESETS,
  INTELLIGENCE_BATCH_SIZE,
  parseIntelligencePeriod,
  planIntelligencePeriod,
} = engine;

const now = new Date("2026-11-26T22:00:00.000Z");

const storeA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const storeB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const orgA = "11111111-1111-4111-8111-111111111111";
const orgB = "22222222-2222-4222-8222-222222222222";

const globalScope = { kind: "global" };

function store(storeId, organizationId, createdAt) {
  return { storeId, organizationId, createdAt };
}

const a = store(
  storeA,
  orgA,
  "2026-03-10T12:00:00.000Z",
);

const b = store(
  storeB,
  orgB,
  "2026-09-20T12:00:00.000Z",
);

function inventory(...stores) {
  return { complete: true, stores };
}

function plan(
  period,
  stores = inventory(a, b),
  scope = globalScope,
  clock = now,
) {
  return planIntelligencePeriod(
    scope,
    period,
    stores,
    clock,
  );
}

test("01 - shares all fifteen comparison presets", () => {
  assert.equal(INTELLIGENCE_PERIOD_PRESETS.length, 15);

  assert.deepEqual(
    INTELLIGENCE_PERIOD_PRESETS,
    comparison.COMPARISON_PRESETS,
  );
});

test("02 - resolves every supported preset", () => {
  for (const preset of INTELLIGENCE_PERIOD_PRESETS) {
    const request = preset === "custom"
      ? {
          preset,
          startDate: "2026-11-01",
          endDate: "2026-11-20",
        }
      : { preset };

    const result = plan(request);

    assert.ok(result.period);
    assert.equal(result.period.preset, preset);
    assert.equal(result.period.asOf, now.toISOString());
  }
});

test("03 - global cells use the same period and clock", () => {
  const result = plan({ preset: "last_30_days" });

  assert.equal(result.cells.length, 2);
  assert.equal(result.period.startDate, "2026-10-28");
  assert.equal(result.period.endDateExclusive, "2026-11-27");

  for (const cell of result.cells) {
    assert.equal(cell.period, result.period);
    assert.equal(cell.period.asOf, result.asOf);
  }
});

test("04 - global all-time uses earliest store date", () => {
  const result = plan({ preset: "all_time" });

  assert.equal(result.period.startDate, "2026-03-10");

  assert.equal(
    result.cells[1].period.startDate,
    "2026-03-10",
  );

  assert.equal(
    result.cells[1].storeCreatedAt,
    b.createdAt,
  );
});

test("05 - individual all-time uses selected store date", () => {
  const result = plan(
    { preset: "all_time" },
    inventory(a, b),
    { kind: "store", storeId: storeB },
  );

  assert.equal(result.period.startDate, "2026-09-20");
  assert.equal(result.cells.length, 1);
  assert.equal(result.cells[0].organizationId, orgB);
});

test("06 - Sao Paulo midnight boundary", () => {
  const result = plan(
    { preset: "today" },
    inventory(a, b),
    globalScope,
    new Date("2026-11-27T02:59:59.999Z"),
  );

  assert.equal(result.period.startDate, "2026-11-26");
  assert.equal(result.period.endDateExclusive, "2026-11-27");
});

test("07 - current week starts on Monday", () => {
  const result = plan({ preset: "current_week" });

  assert.equal(result.period.startDate, "2026-11-23");
});

test("08 - custom final date is inclusive", () => {
  const result = plan({
    preset: "custom",
    startDate: "2026-11-01",
    endDate: "2026-11-15",
  });

  assert.equal(result.period.days, 15);
  assert.equal(result.period.endDateExclusive, "2026-11-16");
});

test("09 - future custom dates are rejected", () => {
  assert.throws(
    () => plan({
      preset: "custom",
      startDate: "2026-11-01",
      endDate: "2026-11-27",
    }),
    /FUTURE_COMPARISON_RANGE/,
  );
});

test("10 - malformed period requests are rejected", () => {
  for (const input of [
    null,
    {},
    [],
    { preset: "invalid" },
    { preset: "today", extra: true },
    { preset: "today", startDate: "2026-11-01" },
    { preset: "custom" },
    {
      preset: "custom",
      startDate: "2026-02-30",
      endDate: "2026-03-02",
    },
    {
      preset: "custom",
      startDate: "2026-11-20",
      endDate: "2026-11-01",
    },
  ]) {
    assert.throws(
      () => parseIntelligencePeriod(input),
      /INVALID_INTELLIGENCE_PERIOD/,
    );
  }
});

test("11 - invalid clock is rejected", () => {
  assert.throws(
    () => plan(
      { preset: "today" },
      inventory(a),
      globalScope,
      new Date("invalid"),
    ),
    /INVALID_INTELLIGENCE_CLOCK/,
  );
});

test("12 - incomplete inventory is rejected", () => {
  assert.throws(
    () => plan(
      { preset: "today" },
      { complete: false, stores: [a] },
    ),
    /INCOMPLETE_INTELLIGENCE_INVENTORY/,
  );
});

test("13 - invalid creation timestamps are rejected", () => {
  for (const createdAt of [
    "invalid",
    "2026-03-01",
    "2026-02-30T12:00:00Z",
    "2026-03-01T24:00:00Z",
    "2026-03-01T12:00:00",
  ]) {
    assert.throws(
      () => plan(
        { preset: "today" },
        inventory({ ...a, createdAt }),
      ),
      /INVALID_STORE_CREATION_TIME/,
    );
  }
});

test("14 - accepts PostgreSQL timestamps with offset", () => {
  const result = plan(
    { preset: "all_time" },
    inventory({
      ...a,
      createdAt: "2026-03-10T02:30:00.123456+00:00",
    }),
  );

  assert.equal(result.period.startDate, "2026-03-09");
});

test("15 - historical plan explicitly excludes future stores", () => {
  const result = plan(
    { preset: "all_time" },
    inventory(a, b),
    globalScope,
    new Date("2026-06-01T12:00:00Z"),
  );

  assert.equal(result.selectedStoreCount, 2);
  assert.equal(result.cells.length, 1);

  assert.deepEqual(
    result.excludedFutureStoreIds,
    [storeB],
  );
});

test("16 - empty inventory is not fabricated activity", () => {
  const fixed = plan(
    { preset: "today" },
    inventory(),
  );

  const allTime = plan(
    { preset: "all_time" },
    inventory(),
  );

  assert.equal(fixed.cells.length, 0);
  assert.ok(fixed.period);

  assert.equal(allTime.period, null);
  assert.equal(allTime.cells.length, 0);
  assert.equal(allTime.batches.length, 0);
});

test("17 - future individual store has no observation plan", () => {
  const result = plan(
    { preset: "all_time" },
    inventory(a, b),
    { kind: "store", storeId: storeB },
    new Date("2026-06-01T12:00:00Z"),
  );

  assert.equal(result.period, null);
  assert.equal(result.selectedStoreCount, 1);
  assert.deepEqual(result.excludedFutureStoreIds, [storeB]);
});

test("18 - batches 125 stores without truncation", () => {
  const stores = Array.from(
    { length: 125 },
    (_, index) => store(
      `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      orgA,
      a.createdAt,
    ),
  );

  const result = plan(
    { preset: "last_30_days" },
    inventory(...stores),
  );

  assert.equal(INTELLIGENCE_BATCH_SIZE, 50);
  assert.equal(result.cells.length, 125);

  assert.deepEqual(
    result.batches.map(batch => batch.length),
    [50, 50, 25],
  );

  assert.deepEqual(result.batches.flat(), result.cells);
});

test("19 - duplicate inventory identities are rejected", () => {
  assert.throws(
    () => plan(
      { preset: "today" },
      inventory(
        a,
        { ...a, storeId: storeA.toUpperCase() },
      ),
    ),
    /DUPLICATE_INTELLIGENCE_STORE/,
  );
});

test("20 - deterministic immutable plan", () => {
  const first = plan(
    { preset: "today" },
    inventory(b, a),
  );

  const second = plan(
    { preset: "today" },
    inventory(a, b),
  );

  assert.deepEqual(first, second);

  for (const item of [
    first,
    first.period,
    first.cells,
    first.cells[0],
    first.batches,
    first.batches[0],
    first.excludedFutureStoreIds,
  ]) {
    assert.equal(Object.isFrozen(item), true);
  }
});

test("21 - unknown store is rejected", () => {
  assert.throws(
    () => plan(
      { preset: "today" },
      inventory(a),
      { kind: "store", storeId: storeB },
    ),
    /UNKNOWN_INTELLIGENCE_STORE/,
  );
});

test("22 - preserves pre-creation coverage for database validation", () => {
  const result = plan({
    preset: "custom",
    startDate: "2026-01-01",
    endDate: "2026-01-31",
  });

  assert.equal(result.cells.length, 2);
  assert.equal(result.period.startDate, "2026-01-01");
  assert.equal(result.cells[0].storeCreatedAt, a.createdAt);
  assert.equal(result.cells[1].storeCreatedAt, b.createdAt);
});
