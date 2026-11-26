const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const ts = require("typescript");

const previousLoader = require.extensions[".ts"];

let engine;
let planner;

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

  engine = require(
    "./zion-admin-intelligence-aggregation.ts",
  );

  planner = require(
    "./zion-admin-intelligence-period.ts",
  );
} finally {
  if (previousLoader) {
    require.extensions[".ts"] = previousLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const { aggregateIntelligenceBatches } = engine;

const now = new Date("2026-11-26T22:00:00.000Z");

const metricId = "quotes_created";
const ids = [metricId];

const orgA = "11111111-1111-4111-8111-111111111111";
const orgB = "22222222-2222-4222-8222-222222222222";

function available(value) {
  return { value, availability: "available", reason: null };
}

function partial(value) {
  return {
    value,
    availability: "partial",
    reason: "INCOMPLETE_SOURCE_COVERAGE",
  };
}

function unavailable() {
  return {
    value: null,
    availability: "unavailable",
    reason: "NO_CANONICAL_AUTHORITY",
  };
}

function makePlan(count = 3, scope) {
  const stores = Array.from(
    { length: count },
    (_, index) => ({
      storeId:
        `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      organizationId: index % 2 === 0 ? orgA : orgB,
      createdAt: "2026-01-01T12:00:00Z",
    }),
  );

  return planner.planIntelligencePeriod(
    scope || { kind: "global" },
    { preset: "last_30_days" },
    { complete: true, stores },
    now,
  );
}

function responses(plan, metricIds, valueFor) {
  let rowIndex = 0;

  return plan.batches.map(batch => ({
    schemaVersion: 1,
    timezone: "America/Sao_Paulo",
    asOf: plan.asOf,
    cells: batch.map(cell => {
      const index = rowIndex++;

      return {
        storeId: cell.storeId,
        organizationId: cell.organizationId,
        startDate: cell.period.startDate,
        endDateExclusive: cell.period.endDateExclusive,
        observedFrom: cell.period.startDate + "T03:00:00Z",
        observedUntil: plan.asOf,
        metrics: Object.fromEntries(
          metricIds.map(id => [id, valueFor(index, id)]),
        ),
      };
    }),
  }));
}

function run(values, id = metricId) {
  const plan = makePlan(values.length);

  return aggregateIntelligenceBatches(
    plan,
    [id],
    responses(plan, [id], index => values[index]),
  ).metrics[id];
}

test("01 - sums complete store metrics", () => {
  const result = run([
    available(25),
    available(15),
    available(10),
  ]);

  assert.deepEqual(result.metric, available(50));
  assert.equal(result.coverage.availableStores, 3);
});

test("02 - preserves confirmed zero", () => {
  const result = run([available(0), available(0)]);

  assert.deepEqual(result.metric, available(0));
});

test("03 - incomplete stores produce partial total", () => {
  const result = run([
    available(25),
    available(15),
    unavailable(),
  ]);

  assert.equal(result.metric.value, 40);
  assert.equal(result.metric.availability, "partial");
  assert.equal(result.coverage.availableStores, 2);
  assert.equal(result.coverage.unavailableStores, 1);
});

test("04 - partial numeric contribution stays partial", () => {
  const result = run([available(10), partial(5)]);

  assert.equal(result.metric.value, 15);
  assert.equal(result.metric.availability, "partial");
  assert.equal(result.coverage.partialStores, 1);
});

test("05 - partial zero never becomes confirmed", () => {
  const result = run([partial(0), unavailable()]);

  assert.equal(result.metric.value, 0);
  assert.equal(result.metric.availability, "partial");
});

test("06 - partial null stays unknown", () => {
  const result = run([partial(null), unavailable()]);

  assert.equal(result.metric.value, null);
  assert.equal(result.metric.availability, "partial");
  assert.equal(result.coverage.numericStores, 0);
});

test("07 - entirely unavailable is not zero", () => {
  const result = run([unavailable(), unavailable()]);

  assert.equal(result.metric.value, null);
  assert.equal(result.metric.availability, "unavailable");
});

test("08 - no eligible stores yields unavailable", () => {
  const result = run([]);

  assert.equal(result.metric.reason, "NO_ELIGIBLE_STORES");
  assert.equal(result.metric.value, null);
});

test("09 - aggregates individual store without others", () => {
  const original = makePlan();

  const plan = makePlan(3, {
    kind: "store",
    storeId: original.cells[1].storeId,
  });

  const result = aggregateIntelligenceBatches(
    plan,
    ids,
    responses(plan, ids, () => available(12)),
  );

  assert.equal(result.receivedStores, 1);
  assert.equal(result.perStore[0].organizationId, orgB);
  assert.equal(result.metrics[metricId].metric.value, 12);
});

test("10 - aggregates 125 stores across all batches", () => {
  const plan = makePlan(125);

  const result = aggregateIntelligenceBatches(
    plan,
    ids,
    responses(plan, ids, () => available(2)),
  );

  assert.equal(result.receivedStores, 125);
  assert.equal(result.metrics[metricId].metric.value, 250);
});

test("11 - rejects missing and extra transport batches", () => {
  const plan = makePlan(125);
  const raw = responses(plan, ids, () => available(1));

  for (const invalid of [
    raw.slice(0, 2),
    [...raw, raw[0]],
  ]) {
    assert.throws(
      () => aggregateIntelligenceBatches(plan, ids, invalid),
      /INCOMPLETE_INTELLIGENCE_BATCHES/,
    );
  }
});

test("12 - rejects missing result cell", () => {
  const plan = makePlan();
  const raw = responses(plan, ids, () => available(1));

  raw[0].cells.pop();

  assert.throws(
    () => aggregateIntelligenceBatches(plan, ids, raw),
    /INVALID_COMPARISON_RESPONSE/,
  );
});

test("13 - rejects duplicate and reordered cells", () => {
  const plan = makePlan();

  for (const mode of ["duplicate", "reorder"]) {
    const raw = responses(plan, ids, () => available(1));

    if (mode === "duplicate") {
      raw[0].cells[1] = raw[0].cells[0];
    } else {
      raw[0].cells.reverse();
    }

    assert.throws(
      () => aggregateIntelligenceBatches(plan, ids, raw),
      /INVALID_COMPARISON_RESPONSE/,
    );
  }
});

test("14 - rejects incorrect organization", () => {
  const plan = makePlan();
  const raw = responses(plan, ids, () => available(1));

  raw[0].cells[0].organizationId = orgB;

  assert.throws(
    () => aggregateIntelligenceBatches(plan, ids, raw),
    /INVALID_COMPARISON_RESPONSE/,
  );
});

test("15 - rejects mismatched time windows and clocks", () => {
  const plan = makePlan();

  const wrongClock = responses(
    plan, ids, () => available(1),
  );

  wrongClock[0].asOf = "2026-11-25T22:00:00.000Z";

  const wrongPeriod = responses(
    plan, ids, () => available(1),
  );

  wrongPeriod[0].cells[0].startDate = "2026-11-01";

  for (const raw of [wrongClock, wrongPeriod]) {
    assert.throws(
      () => aggregateIntelligenceBatches(plan, ids, raw),
      /INVALID_COMPARISON_RESPONSE/,
    );
  }
});

test("16 - rejects unapproved and non-additive metrics", () => {
  const plan = makePlan();

  for (const invalid of [
    [],
    [metricId, metricId],
    ["commercial_conversion_rate"],
    ["average_ticket_cents"],
    ["ai_execution_latency_ms"],
    ["ai_cost_usd"],
    ["unknown"],
    ["__proto__"],
  ]) {
    assert.throws(
      () => aggregateIntelligenceBatches(plan, invalid, []),
      /INVALID_ADDITIVE_METRIC_IDS/,
    );
  }
});

test("17 - rejects negative and fractional counts", () => {
  for (const value of [-1, 1.5]) {
    assert.throws(
      () => run([available(value)]),
      /INVALID_ADDITIVE_METRIC_VALUE/,
    );
  }
});

test("18 - signed net payment is permitted", () => {
  const result = run(
    [available(100), available(-150)],
    "payment_net_cents",
  );

  assert.equal(result.metric.value, -50);
});

test("19 - rejects numeric overflow", () => {
  assert.throws(
    () => run([
      available(Number.MAX_SAFE_INTEGER),
      available(1),
    ]),
    /INTELLIGENCE_AGGREGATION_OVERFLOW/,
  );
});

test("20 - multiple metrics remain independent", () => {
  const plan = makePlan(2);

  const selected = [
    "quotes_created",
    "appointments_created",
  ];

  const result = aggregateIntelligenceBatches(
    plan,
    selected,
    responses(plan, selected, (index, id) =>
      id === "quotes_created"
        ? available(10)
        : index === 0 ? available(3) : unavailable(),
    ),
  );

  assert.deepEqual(
    result.metrics.quotes_created.metric,
    available(20),
  );

  assert.equal(
    result.metrics.appointments_created.metric.value,
    3,
  );

  assert.equal(
    result.metrics.appointments_created.metric.availability,
    "partial",
  );
});

test("21 - retains immutable per-store evidence", () => {
  const plan = makePlan();

  const raw = responses(plan, ids, () => available(4));

  const result = aggregateIntelligenceBatches(
    plan,
    ids,
    raw,
  );

  raw[0].cells[0].metrics[metricId].value = 999;

  assert.equal(
    result.perStore[0].metrics[metricId].value,
    4,
  );

  for (const item of [
    result,
    result.perStore,
    result.perStore[0],
    result.perStore[0].metrics,
    result.perStore[0].metrics[metricId],
    result.metrics,
    result.metrics[metricId],
    result.metrics[metricId].coverage,
  ]) {
    assert.equal(Object.isFrozen(item), true);
  }
});

test("22 - rejects missing or unexpected metric fields", () => {
  const plan = makePlan();

  for (const mode of ["missing", "extra"]) {
    const raw = responses(plan, ids, () => available(1));

    if (mode === "missing") {
      delete raw[0].cells[0].metrics[metricId];
    } else {
      raw[0].cells[0].metrics.extra = available(2);
    }

    assert.throws(
      () => aggregateIntelligenceBatches(plan, ids, raw),
      /INVALID_COMPARISON_RESPONSE/,
    );
  }
});

test("23 - rejects incoherent availability contract", () => {
  const plan = makePlan(1);

  const raw = responses(plan, ids, () => ({
    value: 10,
    availability: "partial",
    reason: null,
  }));

  assert.throws(
    () => aggregateIntelligenceBatches(plan, ids, raw),
    /INVALID_INTELLIGENCE_METRIC/,
  );
});

test("24 - rejects duplicated store in forged batch plan", () => {
  const original = makePlan(1);

  const forged = {
    ...original,
    cells: [original.cells[0], original.cells[0]],
    batches: [[original.cells[0], original.cells[0]]],
  };

  assert.throws(
    () => aggregateIntelligenceBatches(
      forged,
      ids,
      responses(forged, ids, () => available(1)),
    ),
    /DUPLICATE_INTELLIGENCE_RESULT_STORE/,
  );
});

test("25 - preserves historical future-store exclusion", () => {
  const base = makePlan(2);

  const plan = planner.planIntelligencePeriod(
    { kind: "global" },
    { preset: "all_time" },
    {
      complete: true,
      stores: base.cells.map((cell, index) => ({
        storeId: cell.storeId,
        organizationId: cell.organizationId,
        createdAt: index === 0
          ? "2026-01-01T12:00:00Z"
          : "2026-12-01T12:00:00Z",
      })),
    },
    now,
  );

  const result = aggregateIntelligenceBatches(
    plan,
    ids,
    responses(plan, ids, () => available(2)),
  );

  assert.equal(result.selectedStoreCount, 2);
  assert.equal(result.eligibleStoreCount, 1);
  assert.equal(result.receivedStores, 1);
  assert.equal(result.excludedFutureStoreIds.length, 1);
});
