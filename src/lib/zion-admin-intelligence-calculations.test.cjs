const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const ts = require("typescript");

const previousLoader = require.extensions[".ts"];

let engine;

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
    "./zion-admin-intelligence-calculations.ts",
  );
} finally {
  if (previousLoader) {
    require.extensions[".ts"] = previousLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const {
  calculateIntelligenceRatio: ratio,
  compareIntelligenceValues: change,
} = engine;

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

const pair = (numerator, denominator) => ({
  numerator,
  denominator,
});

test("01 - weighted global rate", () => {
  const result = ratio("rate", [
    pair(a(90), a(100)),
    pair(a(5), a(10)),
  ]);

  assert.equal(result.availability, "available");

  assert.ok(
    Math.abs(result.value - 95 / 110 * 100) < 1e-10,
  );
});

test("02 - exact totals and samples yield weighted mean", () => {
  const result = ratio("weighted_mean", [
    pair(a(10000), a(10)),
    pair(a(180000), a(90)),
  ]);

  assert.deepEqual(result, a(1900));
});

test("03 - confirmed zero and empty cohorts", () => {
  assert.deepEqual(
    ratio("rate", [
      pair(a(0), a(0)),
      pair(a(0), a(10)),
    ]),
    a(0),
  );
});

test("04 - zero denominator is not zero percent", () => {
  for (const kind of ["rate", "weighted_mean"]) {
    const result = ratio(kind, [
      pair(a(0), a(0)),
    ]);

    assert.equal(result.value, null);
    assert.equal(result.availability, "unavailable");
    assert.equal(result.reason, "ZERO_DENOMINATOR");
  }
});

test("05 - incomplete ratio does not emit biased value", () => {
  for (const incomplete of [
    pair(p(5), a(10)),
    pair(a(5), u()),
    pair(p(null), p(null)),
    pair(u(), u()),
  ]) {
    const result = ratio("rate", [
      pair(a(90), a(100)),
      incomplete,
    ]);

    assert.equal(result.value, null);
    assert.equal(result.availability, "partial");
  }
});

test("06 - all unavailable evidence", () => {
  const result = ratio("rate", [
    pair(u(), u()),
    pair(u(), u()),
  ]);

  assert.equal(result.value, null);
  assert.equal(result.availability, "unavailable");
});

test("07 - no eligible observations", () => {
  const result = ratio("rate", []);

  assert.equal(result.value, null);
  assert.equal(result.reason, "NO_ELIGIBLE_OBSERVATIONS");
});

test("08 - invalid numeric ratio inputs", () => {
  for (const value of [-1, 0.5, -100]) {
    assert.throws(
      () => ratio("rate", [
        pair(a(value), a(10)),
      ]),
      /INVALID_INTELLIGENCE_RATIO_VALUE/,
    );
  }
});

test("09 - invalid cohort arithmetic", () => {
  assert.throws(
    () => ratio("rate", [
      pair(a(11), a(10)),
    ]),
    /INVALID_INTELLIGENCE_RATIO_PAIR/,
  );

  assert.throws(
    () => ratio("weighted_mean", [
      pair(a(1), a(0)),
    ]),
    /INVALID_INTELLIGENCE_RATIO_PAIR/,
  );

  assert.throws(
    () => ratio("rate", [{}]),
    /INVALID_INTELLIGENCE_RATIO_PAIR/,
  );
});

test("10 - overflow in ratio components", () => {
  assert.throws(
    () => ratio("rate", [
      pair(a(1), a(Number.MAX_SAFE_INTEGER)),
      pair(a(1), a(1)),
    ]),
    /INTELLIGENCE_CALCULATION_OVERFLOW/,
  );
});

test("11 - relative growth and reduction", () => {
  assert.deepEqual(
    change("relative_percent", a(150), a(100)),
    a(50),
  );

  assert.deepEqual(
    change("relative_percent", a(75), a(100)),
    a(-25),
  );

  assert.deepEqual(
    change("relative_percent", a(0), a(100)),
    a(-100),
  );
});

test("12 - percentage point difference", () => {
  assert.deepEqual(
    change("percentage_points", a(90), a(75)),
    a(15),
  );

  const result = change(
    "percentage_points",
    a(110),
    a(75),
  );

  assert.equal(result.value, null);
  assert.equal(
    result.reason,
    "INVALID_PERCENTAGE_POINT_VALUES",
  );
});

test("13 - absolute signed differences", () => {
  assert.deepEqual(
    change("absolute", a(12), a(20)),
    a(-8),
  );

  assert.deepEqual(
    change("absolute", a(20), a(20)),
    a(0),
  );

  assert.deepEqual(
    change("absolute", a(-50), a(-100)),
    a(50),
  );
});

test("14 - invalid relative reference", () => {
  for (const baseline of [0, -1]) {
    const result = change(
      "relative_percent",
      a(10),
      a(baseline),
    );

    assert.equal(result.value, null);
    assert.equal(result.availability, "unavailable");
  }
});

test("15 - incomplete comparison is not conclusive", () => {
  const partial = change(
    "absolute",
    p(20),
    a(10),
  );

  assert.equal(partial.value, null);
  assert.equal(partial.availability, "partial");

  const unavailable = change(
    "absolute",
    a(20),
    u(),
  );

  assert.equal(unavailable.value, null);
  assert.equal(unavailable.availability, "unavailable");
});

test("16 - rejects unsupported calculation modes", () => {
  assert.throws(
    () => ratio("invalid", []),
    /INVALID_INTELLIGENCE_RATIO_KIND/,
  );

  assert.throws(
    () => change("invalid", a(1), a(1)),
    /INVALID_INTELLIGENCE_CHANGE_KIND/,
  );

  assert.throws(
    () => ratio("rate", {}),
    /INVALID_INTELLIGENCE_RATIO_PAIRS/,
  );
});

test("17 - immutable independent calculation result", () => {
  const input = pair(a(5), a(10));
  const result = ratio("rate", [input]);

  input.numerator.value = 10;

  assert.deepEqual(result, a(50));
  assert.equal(Object.isFrozen(result), true);
});

test("18 - comparison overflow protection", () => {
  assert.throws(
    () => change(
      "absolute",
      a(Number.MAX_SAFE_INTEGER),
      a(-Number.MAX_SAFE_INTEGER),
    ),
    /INTELLIGENCE_CALCULATION_OVERFLOW/,
  );

  assert.throws(
    () => change(
      "relative_percent",
      a(Number.MAX_SAFE_INTEGER),
      a(1),
    ),
    /INTELLIGENCE_CALCULATION_OVERFLOW/,
  );
});
