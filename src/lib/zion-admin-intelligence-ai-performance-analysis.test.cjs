const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

const previousLoader = require.extensions[".ts"];

let analysis;

try {
  require.extensions[".ts"] = (module, filename) => {
    const result = ts.transpileModule(
      fs.readFileSync(filename, "utf8"),
      {
        fileName: filename,
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
        },
      },
    );

    module._compile(result.outputText, filename);
  };

  analysis = require(
    "./zion-admin-intelligence-ai-performance-analysis.ts"
  );
} finally {
  if (previousLoader) {
    require.extensions[".ts"] = previousLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const {
  analyzeAiPerformanceGroup: groupAnalysis,
  analyzeAiPerformanceScope: scopeAnalysis,
  analyzeAiPerformance: analyze,
  AI_PERFORMANCE_SOURCE_POLICY: policy,
} = analysis;

function blank(evidenceClass) {
  return {
    evidenceClass,
    recordedRuns: 0,
    recordedSucceeded: 0,
    recordedFailed: 0,
    recordedQueuedOrRunning: 0,
    recordedOtherStatus: 0,
    terminalWithoutFinishedAt: 0,
    salesCaptureRecords: 0,
    assistantCaptureRecords: 0,
    costSamples: 0,
    costUsd: null,
    tokenSamples: 0,
    inputTokens: null,
    outputTokens: null,
    completedSucceeded: 0,
    completedFailed: 0,
    latencySamples: 0,
    zeroLatencySamples: 0,
    positiveLatencySamples: 0,
    latencySumMs: null,
    latencyP50Ms: null,
    latencyP95Ms: null,
    positiveLatencySumMs: null,
    positiveLatencyP50Ms: null,
    positiveLatencyP95Ms: null,
  };
}

function sales() {
  return {
    ...blank("sales_explicit_type"),
    recordedRuns: 10,
    recordedSucceeded: 6,
    recordedFailed: 1,
    recordedQueuedOrRunning: 3,
    terminalWithoutFinishedAt: 1,
    completedSucceeded: 5,
    completedFailed: 1,
    costSamples: 4,
    costUsd: "0.123456789012345678",
    tokenSamples: 4,
    inputTokens: 120,
    outputTokens: 30,
    salesCaptureRecords: 4,
    latencySamples: 4,
    zeroLatencySamples: 3,
    positiveLatencySamples: 1,
    latencySumMs: 60000,
    latencyP50Ms: 0,
    latencyP95Ms: 60000,
    positiveLatencySumMs: 60000,
    positiveLatencyP50Ms: 60000,
    positiveLatencyP95Ms: 60000,
  };
}

function evidenceScope() {
  const s = sales();

  const a = {
    ...blank("assistant_explicit"),
    recordedRuns: 2,
    recordedSucceeded: 2,
    completedSucceeded: 2,
  };

  const u = {
    ...blank("unclassified"),
    recordedRuns: 3,
    recordedFailed: 3,
    completedFailed: 3,
  };

  const candidate = {
    ...blank("sales_capture_only"),
    recordedRuns: 1,
    recordedFailed: 1,
    completedFailed: 1,
  };

  const all = {
    ...s,
    evidenceClass: "all",
    recordedRuns: 16,
    recordedSucceeded: 8,
    recordedFailed: 5,
    completedSucceeded: 7,
    completedFailed: 5,
  };

  return {
    hasObservationWindow: true,
    groups: [
      all,
      s,
      a,
      blank("sales_other_marker"),
      candidate,
      blank("assistant_capture_only"),
      blank("conflicting_markers"),
      u,
    ],
  };
}

test("success rate uses completed outcomes only", () => {
  const result = groupAnalysis(sales(), true);

  assert.equal(result.executions.completed.value, 6);

  assert.equal(
    result.executions.successRatePercent.value,
    5 / 6 * 100,
  );

  assert.equal(
    result.executions.successRatePercent.availability,
    "partial",
  );
});

test("failure rate excludes queued and incomplete outcomes", () => {
  const result = groupAnalysis(sales(), true);

  assert.equal(
    result.executions.failureRatePercent.value,
    1 / 6 * 100,
  );
});

test("no completed outcomes does not imply perfect success", () => {
  const result = groupAnalysis(blank("all"), true);

  assert.equal(
    result.executions.successRatePercent.value,
    null,
  );

  assert.equal(
    result.executions.successRatePercent.reason,
    "ZERO_DENOMINATOR",
  );
});

test("exact decimal cost is never converted to floating point", () => {
  const result = groupAnalysis(sales(), true);

  assert.equal(
    result.costs.recordedUsd.value,
    "0.123456789012345678",
  );

  assert.equal(result.costs.coveragePercent.value, 40);
  assert.equal(result.costs.missingSamples.value, 6);
});

test("recorded zero cost differs from unavailable cost", () => {
  const group = {
    ...sales(),
    costUsd: "0.000000",
  };

  const zero = groupAnalysis(group, true);
  const missing = groupAnalysis(blank("all"), true);

  assert.equal(zero.costs.recordedUsd.value, "0.000000");
  assert.equal(missing.costs.recordedUsd.value, null);
});

test("complete recorded cost coverage is not provider billing", () => {
  const group = {
    ...sales(),
    costSamples: 10,
  };

  const result = groupAnalysis(group, true);

  assert.equal(result.costs.coveragePercent.value, 100);

  assert.equal(
    result.costs.recordedUsd.availability,
    "partial",
  );

  assert.equal(
    result.costs.recordedUsd.reason,
    "RECORDED_COST_NOT_PROVIDER_INVOICE",
  );
});

test("input output and total tokens retain recorded coverage", () => {
  const result = groupAnalysis(sales(), true);

  assert.equal(result.tokens.input.value, 120);
  assert.equal(result.tokens.output.value, 30);
  assert.equal(result.tokens.total.value, 150);
  assert.equal(result.tokens.coveragePercent.value, 40);

  assert.equal(
    result.tokens.total.reason,
    "INCOMPLETE_RECORDED_TOKEN_USAGE",
  );
});

test("zero latency samples are measured without pretending instant response", () => {
  const result = groupAnalysis(sales(), true);

  assert.equal(result.latency.zeroSampleRatePercent.value, 75);
  assert.equal(result.latency.recordedP50Ms.value, 0);

  assert.equal(
    result.latency.recordedP50Ms.reason,
    "ZERO_LATENCY_SAMPLES_PRESENT",
  );
});

test("latency means preserve their different denominators", () => {
  const result = groupAnalysis(sales(), true);

  assert.equal(result.latency.recordedAverageMs.value, 15000);
  assert.equal(result.latency.positiveAverageMs.value, 60000);
  assert.equal(result.latency.coveragePercent.value, 80);
  assert.equal(result.latency.missingSamples.value, 1);

  assert.equal(
    result.latency.positiveAverageMs.reason,
    "POSITIVE_LATENCY_SUBSET_ONLY",
  );
});

test("all-zero latency has no positive-subset estimate", () => {
  const group = {
    ...sales(),
    zeroLatencySamples: 4,
    positiveLatencySamples: 0,
    latencySumMs: 0,
    latencyP50Ms: 0,
    latencyP95Ms: 0,
    positiveLatencySumMs: null,
    positiveLatencyP50Ms: null,
    positiveLatencyP95Ms: null,
  };

  const result = groupAnalysis(group, true);

  assert.equal(result.latency.recordedAverageMs.value, 0);
  assert.equal(result.latency.positiveAverageMs.value, null);

  assert.equal(
    result.latency.positiveAverageMs.reason,
    "NO_POSITIVE_LATENCY_SAMPLES",
  );
});

test("missing finish ratio uses recorded terminal statuses", () => {
  const result = groupAnalysis(sales(), true);

  assert.equal(result.executions.terminalWithoutFinishedAt.value, 1);

  assert.equal(
    result.executions.terminalMissingFinishRatePercent.value,
    1 / 7 * 100,
  );
});

test("empty observation window never becomes numeric inactivity", () => {
  const result = groupAnalysis(blank("all"), false);

  assert.equal(result.executions.recorded.value, null);
  assert.equal(result.costs.samples.value, null);
  assert.equal(result.tokens.total.value, null);
  assert.equal(result.latency.samples.value, null);

  assert.equal(
    result.executions.recorded.reason,
    "NO_OBSERVATION_WINDOW",
  );
});

test("observed window with no records keeps factual recorded zero", () => {
  const result = groupAnalysis(blank("all"), true);

  assert.equal(result.executions.recorded.value, 0);
  assert.equal(result.executions.recorded.availability, "partial");
  assert.equal(result.costs.coveragePercent.value, null);
  assert.equal(result.latency.recordedAverageMs.value, null);
});

test("candidate and unclassified evidence never becomes confirmed AI attribution", () => {
  const result = scopeAnalysis(evidenceScope());

  assert.equal(result.identification.explicitRecorded.value, 12);
  assert.equal(result.identification.candidateRecorded.value, 1);
  assert.equal(result.identification.unclassifiedRecorded.value, 3);
  assert.equal(result.identification.unresolvedRecorded.value, 4);

  assert.equal(
    result.identification.explicitRecordedCoveragePercent.value,
    75,
  );

  assert.equal(
    result.groups.find(
      group => group.evidenceClass === "sales_capture_only",
    ).attribution,
    "candidate_sales_ai",
  );

  assert.equal(
    result.identification.unresolvedCompletedFailures.value,
    4,
  );

  assert.equal(
    result.identification.unclassifiedCompletedFailures.value,
    3,
  );

  assert.equal(
    result.identification.explicitCompletedCoveragePercent.value,
    8 / 12 * 100,
  );
});

test("global percentiles are preserved from pooled SQL observations", () => {
  const evidence = evidenceScope();

  const storeEvidence = structuredClone(evidence);

  storeEvidence.groups[0].latencyP95Ms = 100;
  storeEvidence.groups[1].latencyP95Ms = 100;

  const snapshot = {
    base: {
      scope: { kind: "global" },
      asOf: "2026-11-30T15:00:00.000Z",
      period: null,
      selectedStoreCount: 1,
      eligibleStoreCount: 1,
      excludedFutureStoreIds: [],
      metrics: {},
      sourceLimitations: {},
    },
    global: evidence,
    perStore: [{
      ...storeEvidence,
      storeId: "store-a",
      organizationId: "org-a",
      observedFrom: "2026-11-30T03:00:00.000Z",
      observedUntil: "2026-11-30T15:00:00.000Z",
    }],
  };

  const result = analyze(snapshot);

  assert.equal(
    result.global.groups[0].latency.recordedP95Ms.value,
    60000,
  );

  assert.equal(
    result.perStore[0].groups[0].latency.recordedP95Ms.value,
    100,
  );

  assert.equal(result.observedPopulation, 1);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.perStore));
  assert.ok(Object.isFrozen(result.global.groups[0].latency));
});

test("source policy separates technical execution and customer service", () => {
  assert.equal(
    policy.latency,
    "EXECUTION_LATENCY_NOT_CUSTOMER_RESPONSE",
  );

  assert.equal(
    policy.quality,
    "TECHNICAL_SUCCESS_NOT_COMMERCIAL_QUALITY",
  );

  assert.equal(
    policy.recordedStatus,
    "CURRENT_RECORDED_STATE_NOT_HISTORICAL_RECONSTRUCTION",
  );

  assert.equal(
    policy.trends,
    "CROSS_PERIOD_EVOLUTION_NOT_CALCULATED",
  );

  assert.ok(Object.isFrozen(policy));
});

test("unsafe additive arithmetic fails closed", () => {
  const group = {
    ...sales(),
    inputTokens: Number.MAX_SAFE_INTEGER,
    outputTokens: 1,
  };

  assert.throws(
    () => groupAnalysis(group, true),
    /AI_PERFORMANCE_COUNT_OVERFLOW/,
  );
});

test("conflicting markers remain a separate attribution class", () => {
  const result = groupAnalysis(
    {
      ...blank("conflicting_markers"),
      recordedRuns: 1,
      recordedQueuedOrRunning: 1,
    },
    true,
  );

  assert.equal(
    result.attribution,
    "conflicting_evidence",
  );
});
