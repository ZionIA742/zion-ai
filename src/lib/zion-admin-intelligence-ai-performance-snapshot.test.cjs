const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

const previousLoader = require.extensions[".ts"];

let adapter;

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

  adapter = require(
    "./zion-admin-intelligence-ai-performance-snapshot.ts"
  );
} finally {
  if (previousLoader) {
    require.extensions[".ts"] = previousLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const {
  AI_PERFORMANCE_EVIDENCE_CLASSES: classes,
  AI_PERFORMANCE_METRIC_IDS: ids,
  prepareAiPerformanceSnapshot: prepare,
  adaptAiPerformanceSnapshot: adapt,
  validateAiPerformanceEvidence: validate,
} = adapter;

const clock = new Date("2026-11-30T15:00:00.000Z");

const scope = { kind: "global" };
const period = { preset: "today" };

const storeId = "11111111-1111-4111-8111-111111111111";
const organizationId = "22222222-2222-4222-8222-222222222222";

const from = "2026-11-30T03:00:00.000Z";
const until = clock.toISOString();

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

function groups() {
  const result = classes.map(blank);

  Object.assign(result[1], {
    recordedRuns: 2,
    recordedSucceeded: 1,
    recordedQueuedOrRunning: 1,
    salesCaptureRecords: 1,
    costSamples: 1,
    costUsd: "0.123456",
    tokenSamples: 1,
    inputTokens: 10,
    outputTokens: 2,
    completedSucceeded: 1,
    latencySamples: 1,
    zeroLatencySamples: 1,
    latencySumMs: 0,
    latencyP50Ms: 0,
    latencyP95Ms: 0,
  });

  Object.assign(result[2], {
    recordedRuns: 1,
    recordedSucceeded: 1,
    assistantCaptureRecords: 1,
    costSamples: 1,
    costUsd: "0.000000",
    tokenSamples: 1,
    inputTokens: 20,
    outputTokens: 3,
    completedSucceeded: 1,
    latencySamples: 1,
    positiveLatencySamples: 1,
    latencySumMs: 100,
    latencyP50Ms: 100,
    latencyP95Ms: 100,
    positiveLatencySumMs: 100,
    positiveLatencyP50Ms: 100,
    positiveLatencyP95Ms: 100,
  });

  Object.assign(result[0], {
    recordedRuns: 3,
    recordedSucceeded: 2,
    recordedQueuedOrRunning: 1,
    salesCaptureRecords: 1,
    assistantCaptureRecords: 1,
    costSamples: 2,
    costUsd: "0.123456",
    tokenSamples: 2,
    inputTokens: 30,
    outputTokens: 5,
    completedSucceeded: 2,
    latencySamples: 2,
    zeroLatencySamples: 1,
    positiveLatencySamples: 1,
    latencySumMs: 100,
    latencyP50Ms: 0,
    latencyP95Ms: 100,
    positiveLatencySumMs: 100,
    positiveLatencyP50Ms: 100,
    positiveLatencyP95Ms: 100,
  });

  return result;
}

function available(value) {
  return {
    value,
    availability: "available",
    reason: null,
  };
}

function canonicalFixture() {
  const metrics = Object.fromEntries(
    ids.map(id => [id, available(0)]),
  );

  metrics.ai_runs_recorded = available(3);
  metrics.ai_runs_succeeded = available(2);
  metrics.ai_runs_failed = available(0);
  metrics.ai_runs_with_cost = available(2);
  metrics.ai_tokens_total = available(35);

  metrics.ai_runs_succeeded.reason = "RECORDED_DATA_ONLY";
  metrics.ai_runs_failed.reason = "RECORDED_DATA_ONLY";

  return {
    schemaVersion: 1,
    timezone: "America/Sao_Paulo",
    asOf: until,
    scope,
    period: {
      startDate: "2026-11-30",
      endDateExclusive: "2026-12-01",
    },
    inventory: {
      complete: true,
      stores: [{
        storeId,
        organizationId,
        createdAt: "2026-11-29T03:00:00.000Z",
      }],
    },
    selectedStoreCount: 1,
    eligibleStoreCount: 1,
    batches: [{
      schemaVersion: 1,
      timezone: "America/Sao_Paulo",
      asOf: until,
      cells: [{
        storeId,
        organizationId,
        startDate: "2026-11-30",
        endDateExclusive: "2026-12-01",
        observedFrom: from,
        observedUntil: until,
        metrics,
      }],
    }],
  };
}

function fixture() {
  return {
    schemaVersion: 1,
    nucleusId: "ai_performance",
    base: canonicalFixture(),
    global: {
      hasObservationWindow: true,
      groups: groups(),
    },
    perStore: [{
      storeId,
      organizationId,
      observedFrom: from,
      observedUntil: until,
      hasObservationWindow: true,
      groups: groups(),
    }],
  };
}

function execute(raw = fixture()) {
  return adapt(scope, period, clock, raw);
}

test("prepares exactly four trusted RPC arguments", () => {
  const prepared = prepare(scope, period, clock);

  assert.deepEqual(prepared.rpcArgs, {
    p_store_id: null,
    p_start_date: "2026-11-30",
    p_end_date_exclusive: "2026-12-01",
    p_as_of: until,
  });

  assert.equal(ids.length, 8);
});

test("accepts a complete canonical and complementary snapshot", () => {
  const result = execute();

  assert.equal(result.nucleusId, "ai_performance");
  assert.equal(result.perStore.length, 1);
  assert.equal(result.global.groups[0].recordedRuns, 3);
  assert.equal(result.global.groups[0].completedSucceeded, 2);

  assert.equal(
    result.base.perStore[0].metrics.ai_runs_succeeded.availability,
    "partial",
  );

  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.global.groups));
  assert.ok(Object.isFrozen(result.global.groups[0]));
});

test("preserves exact decimal costs and distinguishes zero from null", () => {
  const result = execute();

  assert.equal(result.global.groups[0].costUsd, "0.123456");
  assert.equal(result.global.groups[2].costUsd, "0.000000");
  assert.equal(result.global.groups[3].costUsd, null);

  assert.equal(result.global.groups[1].latencyP95Ms, 0);
  assert.equal(result.global.groups[3].latencyP95Ms, null);
});

test("accepts equivalent decimal amounts with different scale", () => {
  const raw = fixture();

  raw.global.groups[0].costUsd = "0.123456000";
  raw.perStore[0].groups[0].costUsd = "0.1234560";

  assert.equal(
    execute(raw).global.groups[0].costUsd,
    "0.123456000",
  );
});

test("rejects forged RPC scope and invalid reference clock", () => {
  assert.throws(() =>
    prepare(
      { kind: "global", organizationId },
      period,
      clock,
    ),
  );

  assert.throws(() =>
    prepare(scope, period, new Date(NaN)),
  );
});

test("empty global observation preserves null amounts and explicit window state", () => {
  const base = {
    eligibleStoreCount: 0,
    perStore: [],
  };

  const result = validate(
    base,
    {
      hasObservationWindow: false,
      groups: classes.map(blank),
    },
    [],
  );

  assert.equal(result.global.hasObservationWindow, false);
  assert.equal(result.global.groups[0].recordedRuns, 0);
  assert.equal(result.global.groups[0].costUsd, null);
});

const mutations = [
  ["wrong nucleus", raw => {
    raw.nucleusId = "product_usage";
  }],

  ["unexpected root field", raw => {
    raw.rawInput = "PRIVATE";
  }],

  ["incomplete classification inventory", raw => {
    raw.global.groups.pop();
  }],

  ["duplicate classification", raw => {
    raw.global.groups[2].evidenceClass = classes[1];
  }],

  ["missing store", raw => {
    raw.perStore = [];
  }],

  ["wrong store identity", raw => {
    raw.perStore[0].storeId =
      "33333333-3333-4333-8333-333333333333";
  }],

  ["wrong organization", raw => {
    raw.perStore[0].organizationId = storeId;
  }],

  ["incorrect microsecond observation bounds", raw => {
    raw.perStore[0].observedUntil =
      "2026-11-30T15:00:00.000001Z";
  }],

  ["incorrect observation window", raw => {
    raw.global.hasObservationWindow = false;
  }],

  ["unsafe count", raw => {
    raw.global.groups[0].recordedRuns =
      Number.MAX_SAFE_INTEGER + 1;
  }],

  ["negative count", raw => {
    raw.global.groups[1].recordedFailed = -1;
  }],

  ["fractional count", raw => {
    raw.global.groups[1].recordedRuns = 1.5;
  }],

  ["inconsistent recorded statuses", raw => {
    raw.global.groups[1].recordedQueuedOrRunning = 0;
  }],

  ["nondecimal cost", raw => {
    raw.global.groups[1].costUsd = "1e-6";
  }],

  ["cost without samples", raw => {
    raw.global.groups[3].costUsd = "0.000000";
  }],

  ["missing token total", raw => {
    raw.global.groups[1].inputTokens = null;
  }],

  ["latency sample partition mismatch", raw => {
    raw.global.groups[1].zeroLatencySamples = 0;
  }],

  ["percentile rank inconsistent with zero samples", raw => {
    raw.global.groups[0].latencyP50Ms = 1;
  }],

  ["positive latency sum mismatch", raw => {
    raw.global.groups[0].positiveLatencySumMs = 101;
  }],

  ["exact decimal partition mismatch", raw => {
    raw.global.groups[0].costUsd = "0.123457";
  }],

  ["global and store cost mismatch", raw => {
    raw.global.groups[0].costUsd = "0.223456";
    raw.global.groups[1].costUsd = "0.223456";
  }],

  ["canonical run count mismatch", raw => {
    raw.base.batches[0].cells[0]
      .metrics.ai_runs_recorded.value = 4;
  }],

  ["canonical token count mismatch", raw => {
    raw.base.batches[0].cells[0]
      .metrics.ai_tokens_total.value = 36;
  }],

  ["unexpected private evidence field", raw => {
    raw.global.groups[0].input = "PRIVATE";
  }],
];

for (const [name, mutate] of mutations) {
  test(`rejects ${name}`, () => {
    const raw = fixture();
    mutate(raw);

    assert.throws(() => execute(raw));
  });
}
