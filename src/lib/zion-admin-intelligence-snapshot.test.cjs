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
    "./zion-admin-intelligence-snapshot.ts",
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

const {
  prepareIntelligenceSnapshot: prepare,
  adaptIntelligenceSnapshot: adapt,
} = engine;

const clock = new Date(
  "2026-11-26T22:00:00.000Z",
);

const scope = { kind: "global" };
const period = { preset: "last_7_days" };

const ids = ["quotes_created"];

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

function stores(count) {
  return Array.from(
    { length: count },
    (_, index) => ({
      storeId:
        `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      organizationId:
        index % 2 === 0
          ? "11111111-1111-4111-8111-111111111111"
          : "22222222-2222-4222-8222-222222222222",
      createdAt: "2026-01-01T12:00:00Z",
    }),
  );
}

function fixture(options = {}) {
  const selectedScope = options.scope || scope;
  const selectedPeriod = options.period || period;
  const selectedIds = options.ids || ids;

  const inventory = {
    complete: true,
    stores: options.stores || stores(3),
  };

  const request = prepare(
    selectedScope,
    selectedPeriod,
    selectedIds,
    clock,
  );

  const plan = planner.planIntelligencePeriod(
    selectedScope,
    selectedPeriod,
    inventory,
    clock,
  );

  const raw = {
    schemaVersion: 1,
    timezone: "America/Sao_Paulo",
    asOf: clock.toISOString(),
    scope: { ...selectedScope },
    period: {
      startDate: plan.period?.startDate ?? null,
      endDateExclusive:
        request.rpcArgs.p_end_date_exclusive,
    },
    inventory,
    selectedStoreCount: plan.selectedStoreCount,
    eligibleStoreCount: plan.cells.length,
    batches: plan.batches.map(batch => ({
      schemaVersion: 1,
      timezone: "America/Sao_Paulo",
      asOf: clock.toISOString(),
      cells: batch.map(cell => {
        const start =
          cell.period.startDate + "T03:00:00Z";

        const end =
          cell.period.endDateExclusive + "T03:00:00Z";

        const from =
          Date.parse(cell.storeCreatedAt) > Date.parse(start)
            ? cell.storeCreatedAt
            : start;

        const until =
          Date.parse(end) < clock.getTime()
            ? end
            : clock.toISOString();

        return {
          storeId: cell.storeId,
          organizationId: cell.organizationId,
          startDate: cell.period.startDate,
          endDateExclusive:
            cell.period.endDateExclusive,
          observedFrom: from,
          observedUntil: until,
          metrics: Object.fromEntries(
            selectedIds.map(id => [
              id,
              Date.parse(from) >= Date.parse(until)
                ? u("NO_OBSERVATION_WINDOW")
                : Date.parse(from) > Date.parse(start)
                  ? p(2, "PERIOD_BEFORE_STORE_CREATION")
                  : a(2),
            ]),
          ),
        };
      }),
    })),
  };

  return {
    raw,
    run: () => adapt(
      selectedScope,
      selectedPeriod,
      selectedIds,
      clock,
      raw,
    ),
  };
}

test("01 - prepares exact read-only RPC arguments", () => {
  const result = prepare(scope, period, ids, clock);

  assert.deepEqual(result.rpcArgs, {
    p_store_id: null,
    p_start_date: "2026-11-20",
    p_end_date_exclusive: "2026-11-27",
    p_metric_ids: ids,
    p_as_of: clock.toISOString(),
  });
});

test("02 - all-time uses null start", () => {
  const result = prepare(
    scope,
    { preset: "all_time" },
    ids,
    clock,
  );

  assert.equal(result.rpcArgs.p_start_date, null);
  assert.equal(
    result.rpcArgs.p_end_date_exclusive,
    "2026-11-27",
  );
});

test("03 - rejects invalid metric requests", () => {
  for (const invalid of [
    [],
    ["quotes_created", "quotes_created"],
    ["average_ticket_cents"],
    ["unknown"],
  ]) {
    assert.throws(
      () => prepare(scope, period, invalid, clock),
      /INVALID_INTELLIGENCE_METRIC_IDS/,
    );
  }
});

test("04 - validates and aggregates global snapshot", () => {
  const result = fixture().run();

  assert.equal(result.receivedStores, 3);
  assert.deepEqual(
    result.metrics.quotes_created.metric,
    a(6),
  );
});

test("05 - validates 125 stores in three batches", () => {
  const f = fixture({ stores: stores(125) });

  assert.equal(f.raw.batches.length, 3);

  const result = f.run();

  assert.equal(result.receivedStores, 125);
  assert.equal(
    result.metrics.quotes_created.metric.value,
    250,
  );
});

test("06 - validates individual store authority", () => {
  const selected = stores(1);

  const f = fixture({
    stores: selected,
    scope: {
      kind: "store",
      storeId: selected[0].storeId,
    },
  });

  assert.equal(f.run().receivedStores, 1);
});

test("07 - rejects foreign individual scope", () => {
  const selected = stores(2);

  const f = fixture({
    stores: [selected[0]],
    scope: {
      kind: "store",
      storeId: selected[0].storeId,
    },
  });

  f.raw.inventory.stores.push(selected[1]);

  assert.throws(
    f.run,
    /INVALID_INTELLIGENCE_SNAPSHOT/,
  );
});

test("08 - rejects invalid root contracts", () => {
  for (const mutation of [
    raw => { raw.schemaVersion = 2; },
    raw => { raw.timezone = "UTC"; },
    raw => { raw.scope = { kind: "store" }; },
    raw => { raw.selectedStoreCount = 99; },
    raw => { raw.eligibleStoreCount = 99; },
    raw => { raw.inventory.complete = false; },
    raw => { raw.period.startDate = "2026-01-01"; },
    raw => { raw.extra = true; },
  ]) {
    const f = fixture();
    mutation(f.raw);
    assert.throws(f.run);
  }
});

test("09 - rejects incomplete batches and identities", () => {
  for (const mutation of [
    raw => { raw.batches.pop(); },
    raw => { raw.batches[0].cells.pop(); },
    raw => {
      raw.batches[0].cells[0].organizationId =
        raw.batches[0].cells[1].organizationId;
    },
    raw => { raw.batches[0].cells.reverse(); },
  ]) {
    const f = fixture();
    mutation(f.raw);
    assert.throws(f.run);
  }
});

test("10 - rejects incorrect observation boundaries", () => {
  for (const mutation of [
    row => {
      row.observedFrom = "2026-11-19T03:00:00Z";
    },
    row => {
      row.observedFrom = "2026-11-20T04:00:00Z";
    },
    row => {
      row.observedUntil = "2026-11-26T21:59:00Z";
    },
    row => {
      row.observedUntil = "2026-11-26T22:00:00.000001Z";
    },
  ]) {
    const f = fixture();
    mutation(f.raw.batches[0].cells[0]);

    assert.throws(
      f.run,
      /INVALID_INTELLIGENCE_OBSERVATION_BOUNDARY/,
    );
  }
});

test("11 - validates equivalent timestamp offsets", () => {
  const f = fixture();

  f.raw.asOf = "2026-11-26T19:00:00-03:00";
  f.raw.batches[0].asOf = f.raw.asOf;

  f.raw.batches[0].cells[0].observedFrom =
    "2026-11-20T00:00:00-03:00";

  f.raw.batches[0].cells[0].observedUntil =
    f.raw.asOf;

  assert.equal(f.run().receivedStores, 3);
});

test("12 - rejects sub-millisecond clock mismatch", () => {
  const f = fixture();

  f.raw.asOf =
    "2026-11-26T22:00:00.000001Z";

  assert.throws(
    f.run,
    /INVALID_INTELLIGENCE_SNAPSHOT/,
  );
});

test("13 - preserves partial pre-creation coverage", () => {
  const selected = stores(2);

  selected[0].createdAt =
    "2026-11-23T12:00:00.123456Z";

  const f = fixture({ stores: selected });

  const result = f.run();

  assert.equal(
    result.metrics.quotes_created.metric.availability,
    "partial",
  );

  assert.equal(
    result.perStore[0].metrics.quotes_created.reason,
    "PERIOD_BEFORE_STORE_CREATION",
  );

  f.raw.batches[0].cells[0].metrics.quotes_created =
    a(2);

  assert.throws(
    f.run,
    /INVALID_INTELLIGENCE_OBSERVATION_METRIC/,
  );
});

test("14 - no observation window is not confirmed zero", () => {
  const selected = stores(1);

  selected[0].createdAt =
    "2026-11-25T12:00:00Z";

  const f = fixture({
    stores: selected,
    period: {
      preset: "custom",
      startDate: "2026-11-01",
      endDate: "2026-11-07",
    },
  });

  assert.equal(
    f.run().metrics.quotes_created.metric.value,
    null,
  );

  f.raw.batches[0].cells[0].metrics.quotes_created =
    a(0);

  assert.throws(
    f.run,
    /INVALID_INTELLIGENCE_OBSERVATION_METRIC/,
  );
});

test("15 - captured diagnostics retain their limitation", () => {
  const f = fixture({
    ids: ["diagnostic_occurrences"],
    stores: stores(1),
  });

  f.raw.batches[0].cells[0].metrics.diagnostic_occurrences = {
    value: 5,
    availability: "available",
    reason: "CAPTURED_INCIDENTS_ONLY",
  };

  const result = f.run();

  assert.equal(
    result.metrics.diagnostic_occurrences.metric.value,
    5,
  );

  assert.equal(
    result.metrics.diagnostic_occurrences.metric.availability,
    "partial",
  );

  assert.equal(
    result.sourceLimitations.diagnostic_occurrences,
    "CAPTURED_INCIDENTS_ONLY",
  );
});

test("16 - unknown available limitation is not stripped", () => {
  const f = fixture();

  f.raw.batches[0].cells[0].metrics.quotes_created = {
    value: 2,
    availability: "available",
    reason: "UNKNOWN_LIMITATION",
  };

  assert.throws(
    f.run,
    /INVALID_INTELLIGENCE_METRIC/,
  );
});

test("17 - handles empty all-time inventory", () => {
  const f = fixture({
    stores: [],
    period: { preset: "all_time" },
  });

  const result = f.run();

  assert.equal(result.period, null);
  assert.equal(result.receivedStores, 0);
  assert.equal(
    result.metrics.quotes_created.metric.value,
    null,
  );
});

test("18 - historical future stores remain explicit", () => {
  const selected = stores(2);

  selected[1].createdAt =
    "2026-12-01T12:00:00Z";

  const f = fixture({
    stores: selected,
    period: { preset: "all_time" },
  });

  const result = f.run();

  assert.equal(result.selectedStoreCount, 2);
  assert.equal(result.eligibleStoreCount, 1);

  assert.deepEqual(
    result.excludedFutureStoreIds,
    [selected[1].storeId],
  );
});

test("19 - rejects store creation precision disagreement", () => {
  const selected = stores(1);

  selected[0].createdAt =
    "2026-11-26T22:00:00.000001Z";

  const f = fixture({ stores: selected });

  assert.throws(
    f.run,
    /INTELLIGENCE_TIMESTAMP_PRECISION_MISMATCH/,
  );
});

test("20 - result preserves independent immutable evidence", () => {
  const f = fixture();

  const result = f.run();

  f.raw.batches[0].cells[0].metrics.quotes_created.value =
    999;

  assert.equal(
    result.perStore[0].metrics.quotes_created.value,
    2,
  );

  assert.equal(
    result.metrics.quotes_created.metric.value,
    6,
  );

  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.perStore), true);
  assert.equal(
    Object.isFrozen(result.sourceLimitations),
    true,
  );
});

test("21 - verifies historical Sao Paulo DST boundaries", () => {
  const selected = stores(1);

  selected[0].createdAt =
    "2018-01-01T12:00:00Z";

  const f = fixture({
    stores: selected,
    period: {
      preset: "custom",
      startDate: "2018-11-04",
      endDate: "2018-11-04",
    },
  });

  f.raw.batches[0].cells[0].observedUntil =
    "2018-11-05T02:00:00Z";

  const result = f.run();

  assert.equal(result.receivedStores, 1);
  assert.equal(
    result.metrics.quotes_created.metric.value,
    2,
  );
});

test("22 - rejects unexpected response cell fields", () => {
  const f = fixture();

  f.raw.batches[0].cells[0].unexpected = true;

  assert.throws(
    f.run,
    /INVALID_INTELLIGENCE_SNAPSHOT/,
  );
});

test("23 - recorded-only metrics retain their limitations", () => {
  const recordedIds = [
    "ai_runs_failed",
    "ai_runs_succeeded",
    "contracts_completed",
    "quotes_sent_recorded",
  ];

  const f = fixture({
    ids: recordedIds,
    stores: stores(1),
  });

  const row = f.raw.batches[0].cells[0];

  for (const id of recordedIds) {
    row.metrics[id] = {
      value: 7,
      availability: "available",
      reason: "RECORDED_DATA_ONLY",
    };
  }

  const result = f.run();

  for (const id of recordedIds) {
    assert.equal(result.metrics[id].metric.value, 7);

    assert.equal(
      result.metrics[id].metric.availability,
      "partial",
    );

    assert.deepEqual(
      result.perStore[0].metrics[id],
      p(7, "RECORDED_DATA_ONLY"),
    );

    assert.equal(
      result.sourceLimitations[id],
      "RECORDED_DATA_ONLY",
    );
  }
});

test("24 - source limitation survives temporal partial reason", () => {
  const f = fixture({
    ids: ["contracts_completed"],
    stores: stores(1),
  });

  f.raw.batches[0].cells[0].metrics.contracts_completed =
    p(3, "PERIOD_BEFORE_STORE_CREATION");

  const result = f.run();

  assert.equal(
    result.sourceLimitations.contracts_completed,
    "RECORDED_DATA_ONLY",
  );

  assert.equal(
    result.perStore[0].metrics.contracts_completed.reason,
    "PERIOD_BEFORE_STORE_CREATION",
  );
});

test("25 - creation-day coverage is partial, including zero", () => {
  for (const value of [0, 2]) {
    const selected = stores(1);

    selected[0].createdAt =
      "2026-11-20T15:00:00.123456Z";

    const f = fixture({ stores: selected });

    f.raw.batches[0].cells[0].metrics.quotes_created =
      a(value);

    const result = f.run();

    assert.equal(
      result.metrics.quotes_created.metric.value,
      value,
    );

    assert.deepEqual(
      result.perStore[0].metrics.quotes_created,
      p(value, "PERIOD_BEFORE_STORE_CREATION"),
    );
  }
});

test("26 - creation-day coverage preserves both limitations", () => {
  const selected = stores(1);

  selected[0].createdAt =
    "2026-11-20T15:00:00Z";

  const f = fixture({
    stores: selected,
    ids: ["ai_runs_failed"],
  });

  f.raw.batches[0].cells[0].metrics.ai_runs_failed = {
    value: 4,
    availability: "available",
    reason: "RECORDED_DATA_ONLY",
  };

  const result = f.run();

  assert.deepEqual(
    result.perStore[0].metrics.ai_runs_failed,
    p(4, "PERIOD_BEFORE_STORE_CREATION"),
  );

  assert.equal(
    result.sourceLimitations.ai_runs_failed,
    "RECORDED_DATA_ONLY",
  );
});

test("27 - earlier calendar days cannot bypass coverage guard", () => {
  const selected = stores(1);

  selected[0].createdAt =
    "2026-11-23T15:00:00Z";

  const f = fixture({
    stores: selected,
    ids: ["ai_runs_failed"],
  });

  f.raw.batches[0].cells[0].metrics.ai_runs_failed = {
    value: 4,
    availability: "available",
    reason: "RECORDED_DATA_ONLY",
  };

  assert.throws(
    f.run,
    /INVALID_INTELLIGENCE_OBSERVATION_METRIC/,
  );
});

test("28 - known reason on wrong metric remains invalid", () => {
  for (const reason of [
    "RECORDED_DATA_ONLY",
    "CAPTURED_INCIDENTS_ONLY",
  ]) {
    const f = fixture();

    f.raw.batches[0].cells[0].metrics.quotes_created = {
      value: 4,
      availability: "available",
      reason,
    };

    assert.throws(
      f.run,
      /INVALID_INTELLIGENCE_METRIC/,
    );
  }
});

test("29 - unavailable sources are never promoted", () => {
  const f = fixture({
    ids: ["ai_tokens_total", "contracts_completed"],
    stores: stores(1),
  });

  const row = f.raw.batches[0].cells[0];

  row.metrics.ai_tokens_total = u("NO_RUNS");

  row.metrics.contracts_completed =
    u("NO_RECORDED_HISTORY");

  const result = f.run();

  assert.deepEqual(
    result.perStore[0].metrics.ai_tokens_total,
    u("NO_RUNS"),
  );

  assert.deepEqual(
    result.perStore[0].metrics.contracts_completed,
    u("NO_RECORDED_HISTORY"),
  );

  assert.equal(
    result.metrics.ai_tokens_total.metric.value,
    null,
  );

  assert.equal(
    result.metrics.contracts_completed.metric.value,
    null,
  );
});
