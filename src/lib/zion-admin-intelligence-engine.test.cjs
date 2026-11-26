const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const ts = require("typescript");

const previousLoader = require.extensions[".ts"];

let engine;
let comparison;

try {
  require.extensions[".ts"] = (module, filename) => {
    const source = fs.readFileSync(filename, "utf8");

    const result = ts.transpileModule(source, {
      fileName: filename,
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
      },
    });

    const errors = (result.diagnostics || []).filter(
      item => item.category === ts.DiagnosticCategory.Error,
    );

    assert.equal(errors.length, 0);

    module._compile(result.outputText, filename);
  };

  engine = require("./zion-admin-intelligence-engine.ts");
  comparison = require("./zion-admin-comparison-engine.ts");
} finally {
  if (previousLoader) {
    require.extensions[".ts"] = previousLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const {
  INTELLIGENCE_SCHEMA_VERSION,
  INTELLIGENCE_TIMEZONE,
  INTELLIGENCE_NUCLEUS_IDS,
  isIntelligenceNucleusId,
  createIntelligenceMetric,
  unavailableIntelligenceMetric,
  getConfirmedIntelligenceValue,
} = engine;

const available = value => ({
  value,
  availability: "available",
  reason: null,
});

const partial = value => ({
  value,
  availability: "partial",
  reason: "INCOMPLETE_SOURCE_COVERAGE",
});

const unavailable = {
  value: null,
  availability: "unavailable",
  reason: "NO_CANONICAL_AUTHORITY",
};

function reject(input) {
  assert.throws(
    () => createIntelligenceMetric(input),
    /INVALID_INTELLIGENCE_METRIC/,
  );
}

test("01 - stable initial schema version", () => {
  assert.equal(INTELLIGENCE_SCHEMA_VERSION, 1);
});

test("02 - reuses comparison timezone", () => {
  assert.equal(
    INTELLIGENCE_TIMEZONE,
    comparison.COMPARISON_TIMEZONE,
  );
});

test("03 - exactly seven distinct nuclei", () => {
  assert.deepEqual(INTELLIGENCE_NUCLEUS_IDS, [
    "product_usage",
    "ai_performance",
    "conversation_quality",
    "commercial_performance",
    "security",
    "continuous_improvement",
    "whatsapp_meta",
  ]);

  assert.equal(
    new Set(INTELLIGENCE_NUCLEUS_IDS).size,
    7,
  );
});

test("04 - nucleus validation is strict", () => {
  for (const id of INTELLIGENCE_NUCLEUS_IDS) {
    assert.equal(isIntelligenceNucleusId(id), true);
  }

  for (const id of [
    null, undefined, 1, "", "unknown",
    "PRODUCT_USAGE", "constructor", "__proto__",
  ]) {
    assert.equal(isIntelligenceNucleusId(id), false);
  }
});

test("05 - confirmed numeric zero is preserved", () => {
  const metric = createIntelligenceMetric(available(0));

  assert.equal(metric.value, 0);
  assert.equal(getConfirmedIntelligenceValue(metric), 0);
});

test("06 - numeric precision and signed values", () => {
  for (const value of [15, 0.125, -3, 99.9]) {
    const metric = createIntelligenceMetric(available(value));
    assert.equal(metric.value, value);
  }
});

test("07 - partial numbers are not confirmed values", () => {
  for (const value of [0, 12, null]) {
    const metric = createIntelligenceMetric(partial(value));

    assert.equal(metric.value, value);
    assert.equal(metric.availability, "partial");
    assert.equal(getConfirmedIntelligenceValue(metric), null);
  }
});

test("08 - unavailable is never converted to zero", () => {
  const metric = unavailableIntelligenceMetric(
    "NO_CANONICAL_AUTHORITY",
  );

  assert.deepEqual(metric, unavailable);
  assert.equal(getConfirmedIntelligenceValue(metric), null);
});

test("09 - unavailable numeric value is rejected", () => {
  reject({ ...unavailable, value: 0 });
  reject({ ...unavailable, value: 50 });
});

test("10 - available null is rejected", () => {
  reject(available(null));
});

test("11 - partial and unavailable require reasons", () => {
  reject({ ...partial(12), reason: null });
  reject({ ...unavailable, reason: null });
});

test("12 - available cannot carry a limitation reason", () => {
  reject({
    ...available(5),
    reason: "INCOMPLETE_SOURCE_COVERAGE",
  });
});

test("13 - invalid numeric inputs are rejected", () => {
  for (const value of [
    NaN, Infinity, -Infinity, "42", true, undefined,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    reject(available(value));
  }
});

test("14 - invalid reason codes are rejected", () => {
  for (const reason of [
    "", "raw message", "lowercase",
    "A".repeat(101), 12, undefined,
  ]) {
    reject({ ...unavailable, reason });
  }
});

test("15 - invalid contracts are rejected", () => {
  reject(null);
  reject([]);
  reject("invalid");
  reject({});
  reject({ value: 1, availability: "available" });
  reject({ ...available(1), extra: true });
  reject({ ...available(1), availability: "unknown" });
});

test("16 - created metrics are immutable copies", () => {
  const input = available(10);
  const metric = createIntelligenceMetric(input);

  input.value = 100;

  assert.equal(metric.value, 10);
  assert.equal(Object.isFrozen(metric), true);
});

test("17 - rejects forged unavailable metric values", () => {
  assert.throws(
    () => getConfirmedIntelligenceValue({
      value: 99,
      availability: "unavailable",
      reason: "SOURCE_UNAVAILABLE",
    }),
    /INVALID_INTELLIGENCE_METRIC/,
  );
});

test("18 - compatible with existing comparison arithmetic", () => {
  const current = createIntelligenceMetric(available(20));
  const reference = createIntelligenceMetric(available(10));

  assert.equal(
    comparison.calculateRelativeChange(current, reference),
    100,
  );

  assert.equal(
    comparison.calculateRate(reference, current),
    50,
  );

  assert.equal(
    comparison.calculateDailyAverage(current, 5),
    4,
  );

  assert.equal(
    comparison.calculateRelativeChange(
      createIntelligenceMetric(partial(20)),
      reference,
    ),
    null,
  );
});
