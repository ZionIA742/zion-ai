const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const ts = require("typescript");

const previousLoader = require.extensions[".ts"];

let trends;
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

  trends = require(
    "./zion-admin-intelligence-trends.ts",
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

const compare = trends.compareIntelligencePeriods;

const storeA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const storeB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const orgA = "11111111-1111-4111-8111-111111111111";
const orgB = "22222222-2222-4222-8222-222222222222";

const now = new Date("2026-11-26T22:00:00.000Z");

const a = value => ({
  value,
  availability: "available",
  reason: null,
});

const p = value => ({
  value,
  availability: "partial",
  reason: "INCOMPLETE_SOURCE",
});

const u = () => ({
  value: null,
  availability: "unavailable",
  reason: "SOURCE_UNAVAILABLE",
});

const stores = [
  {
    storeId: storeA,
    organizationId: orgA,
    createdAt: "2026-01-01T12:00:00Z",
  },
  {
    storeId: storeB,
    organizationId: orgB,
    createdAt: "2026-02-01T12:00:00Z",
  },
];

function observation(
  startDate,
  endDate,
  metric,
  options = {},
) {
  const plan = planner.planIntelligencePeriod(
    options.scope || { kind: "global" },
    {
      preset: "custom",
      startDate,
      endDate,
    },
    {
      complete: true,
      stores: options.stores || stores,
    },
    options.clock || now,
  );

  return {
    metricId: options.metricId || "quotes_created",
    definitionVersion: options.definitionVersion || 1,
    unit: options.unit || "count",
    plan,
    metric,
    coverage: plan.cells.map(cell => ({
      storeId: cell.storeId,
      organizationId: cell.organizationId,
      observedFrom:
        cell.period.startDate + "T03:00:00Z",
      observedUntil:
        cell.period.endDateExclusive + "T03:00:00Z",
    })),
  };
}

function current(metric = a(60), options = {}) {
  return observation(
    "2026-11-19",
    "2026-11-25",
    metric,
    options,
  );
}

function reference(metric = a(40), options = {}) {
  return observation(
    "2026-11-12",
    "2026-11-18",
    metric,
    options,
  );
}

function inconclusive(result, reason, availability) {
  assert.equal(result.change.value, null);
  assert.equal(result.direction, null);
  assert.equal(result.change.reason, reason);

  if (availability) {
    assert.equal(
      result.change.availability,
      availability,
    );
  }
}

test("01 - compatible adjacent periods yield growth", () => {
  assert.deepEqual(
    compare(
      "relative_percent",
      current(),
      reference(),
    ),
    {
      change: a(50),
      direction: "increase",
    },
  );
});

test("02 - decrease and stability are arithmetic only", () => {
  assert.deepEqual(
    compare("absolute", current(a(30)), reference()),
    {
      change: a(-10),
      direction: "decrease",
    },
  );

  assert.deepEqual(
    compare("absolute", current(a(40)), reference()),
    {
      change: a(0),
      direction: "stable",
    },
  );
});

test("03 - percentage points require compatible units", () => {
  assert.deepEqual(
    compare(
      "percentage_points",
      current(a(90), { unit: "percent" }),
      reference(a(75), { unit: "percent" }),
    ),
    {
      change: a(15),
      direction: "increase",
    },
  );

  inconclusive(
    compare("percentage_points", current(), reference()),
    "INCOMPATIBLE_COMPARISON_UNIT",
    "unavailable",
  );
});

test("04 - rejects different metric definitions", () => {
  for (const options of [
    { metricId: "appointments_created" },
    { definitionVersion: 2 },
    { unit: "cents" },
  ]) {
    inconclusive(
      compare(
        "absolute",
        current(a(60), options),
        reference(),
      ),
      "INCOMPATIBLE_METRIC_DEFINITIONS",
      "unavailable",
    );
  }
});

test("05 - rejects different reference clocks", () => {
  inconclusive(
    compare(
      "absolute",
      current(a(60), {
        clock: new Date("2026-11-26T23:00:00Z"),
      }),
      reference(),
    ),
    "INCOMPATIBLE_REFERENCE_CLOCK",
    "unavailable",
  );
});

test("06 - rejects changing store cohorts", () => {
  inconclusive(
    compare(
      "absolute",
      current(),
      reference(a(40), {
        stores: [stores[0]],
      }),
    ),
    "INCOMPATIBLE_STORE_COHORT",
    "unavailable",
  );
});

test("07 - rejects changing organization identities", () => {
  inconclusive(
    compare(
      "absolute",
      current(),
      reference(a(40), {
        stores: [
          { ...stores[0], organizationId: orgB },
          stores[1],
        ],
      }),
    ),
    "INCOMPATIBLE_STORE_COHORT",
    "unavailable",
  );
});

test("08 - compatible individual scope works", () => {
  const options = {
    scope: {
      kind: "store",
      storeId: storeA,
    },
  };

  assert.deepEqual(
    compare(
      "absolute",
      current(a(60), options),
      reference(a(40), options),
    ),
    {
      change: a(20),
      direction: "increase",
    },
  );
});

test("09 - open day does not produce a conclusion", () => {
  inconclusive(
    compare(
      "absolute",
      observation(
        "2026-11-20",
        "2026-11-26",
        a(60),
      ),
      reference(),
    ),
    "OPEN_OBSERVATION_PERIOD",
    "partial",
  );
});

test("10 - rejects unequal, overlapping and gapped periods", () => {
  for (const dates of [
    ["2026-11-11", "2026-11-18"],
    ["2026-11-13", "2026-11-19"],
    ["2026-11-11", "2026-11-17"],
  ]) {
    inconclusive(
      compare(
        "absolute",
        current(),
        observation(dates[0], dates[1], a(40)),
      ),
      "INCOMPATIBLE_COMPARISON_PERIODS",
      "unavailable",
    );
  }
});

test("11 - store created after reference start is incomplete", () => {
  const options = {
    stores: [
      stores[0],
      {
        ...stores[1],
        createdAt: "2026-11-15T12:00:00Z",
      },
    ],
  };

  inconclusive(
    compare(
      "absolute",
      current(a(60), options),
      reference(a(40), options),
    ),
    "INCOMPLETE_OBSERVATION_COVERAGE",
    "partial",
  );
});

test("12 - shortened observation window blocks conclusion", () => {
  const before = reference();

  before.coverage[0].observedUntil =
    "2026-11-18T20:00:00Z";

  inconclusive(
    compare("absolute", current(), before),
    "INCOMPLETE_OBSERVATION_COVERAGE",
    "partial",
  );
});

test("13 - missing, duplicate or foreign coverage is rejected", () => {
  for (const mode of ["missing", "duplicate", "foreign"]) {
    const before = reference();

    if (mode === "missing") {
      before.coverage.pop();
    } else if (mode === "duplicate") {
      before.coverage[1] = before.coverage[0];
    } else {
      before.coverage[0].organizationId = orgB;
    }

    assert.throws(
      () => compare("absolute", current(), before),
      /INCOMPLETE_TREND_COVERAGE_ROWS|INVALID_TREND_COVERAGE_IDENTITY/,
    );
  }
});

test("14 - future coverage timestamps are rejected", () => {
  const before = reference();

  before.coverage[0].observedUntil =
    "2026-11-27T03:00:00Z";

  assert.throws(
    () => compare("absolute", current(), before),
    /INVALID_TREND_COVERAGE_CLOCK/,
  );
});

test("15 - partial metrics cannot produce trend direction", () => {
  inconclusive(
    compare(
      "relative_percent",
      current(p(60)),
      reference(),
    ),
    "INCOMPLETE_COMPARISON_COVERAGE",
    "partial",
  );
});

test("16 - unavailable source is not activity zero", () => {
  inconclusive(
    compare(
      "absolute",
      current(),
      reference(u()),
    ),
    "COMPARISON_SOURCE_UNAVAILABLE",
    "unavailable",
  );
});

test("17 - zero reference blocks relative trend", () => {
  inconclusive(
    compare(
      "relative_percent",
      current(),
      reference(a(0)),
    ),
    "INVALID_RELATIVE_REFERENCE",
    "unavailable",
  );
});

test("18 - invalid timestamps and metric contracts are rejected", () => {
  const before = reference();

  before.coverage[0].observedFrom =
    "2026-02-30T03:00:00Z";

  assert.throws(
    () => compare("absolute", current(), before),
    /INVALID_TREND_TIMESTAMP/,
  );

  assert.throws(
    () => compare(
      "absolute",
      current({
        value: 20,
        availability: "unavailable",
        reason: "SOURCE_UNAVAILABLE",
      }),
      reference(),
    ),
    /INVALID_INTELLIGENCE_METRIC/,
  );
});

test("19 - result is immutable and independent", () => {
  const input = current();

  const result = compare(
    "absolute",
    input,
    reference(),
  );

  input.metric.value = 1000;

  assert.deepEqual(result.change, a(20));
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.change), true);
});

test("20 - empty store cohort is not fabricated activity", () => {
  inconclusive(
    compare(
      "absolute",
      current(a(0), { stores: [] }),
      reference(a(0), { stores: [] }),
    ),
    "NO_COMPARABLE_OBSERVATIONS",
    "unavailable",
  );
});
