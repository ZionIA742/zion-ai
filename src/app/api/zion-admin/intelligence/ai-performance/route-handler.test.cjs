const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const previousLoader = require.extensions[".ts"];

let createHandler;
let ids;
let classes;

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

  ({
    createAiPerformancePostHandler: createHandler,
  } = require("./route-handler.ts"));

  ({
    AI_PERFORMANCE_METRIC_IDS: ids,
    AI_PERFORMANCE_EVIDENCE_CLASSES: classes,
  } = require(
    "../../../../../lib/zion-admin-intelligence-ai-performance-snapshot.ts"
  ));
} finally {
  if (previousLoader) {
    require.extensions[".ts"] = previousLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const clock = new Date("2026-11-30T15:00:00.000Z");

const storeId =
  "11111111-1111-4111-8111-111111111111";

const organizationId =
  "22222222-2222-4222-8222-222222222222";

const from = "2026-11-30T03:00:00.000Z";
const until = clock.toISOString();

const endpoint =
  "http://localhost/api/zion-admin/intelligence/ai-performance";

const globalScope = { kind: "global" };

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

function evidenceGroups() {
  const groups = classes.map(blank);

  const evidence = {
    recordedRuns: 1,
    recordedSucceeded: 1,
    assistantCaptureRecords: 1,
    costSamples: 1,
    costUsd: "0.000000",
    tokenSamples: 1,
    inputTokens: 10,
    outputTokens: 2,
    completedSucceeded: 1,
    latencySamples: 1,
    positiveLatencySamples: 1,
    latencySumMs: 100,
    latencyP50Ms: 100,
    latencyP95Ms: 100,
    positiveLatencySumMs: 100,
    positiveLatencyP50Ms: 100,
    positiveLatencyP95Ms: 100,
  };

  Object.assign(groups[0], evidence);
  Object.assign(groups[2], evidence);

  return groups;
}

function available(value) {
  return {
    value,
    availability: "available",
    reason: null,
  };
}

function fixture(scope = globalScope) {
  const metrics = Object.fromEntries(
    ids.map(id => [id, available(0)]),
  );

  metrics.ai_runs_recorded = available(1);
  metrics.ai_runs_succeeded = available(1);
  metrics.ai_runs_failed = available(0);
  metrics.ai_runs_with_cost = available(1);
  metrics.ai_tokens_total = available(12);

  metrics.ai_runs_succeeded.reason = "RECORDED_DATA_ONLY";
  metrics.ai_runs_failed.reason = "RECORDED_DATA_ONLY";

  return {
    schemaVersion: 1,
    nucleusId: "ai_performance",

    base: {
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
    },

    global: {
      hasObservationWindow: true,
      groups: evidenceGroups(),
    },

    perStore: [{
      storeId,
      organizationId,
      observedFrom: from,
      observedUntil: until,
      hasObservationWindow: true,
      groups: evidenceGroups(),
    }],
  };
}

function request(body) {
  return new Request(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

function validBody(scope = globalScope) {
  return {
    scope,
    period: { preset: "today" },
  };
}

function setup(options = {}) {
  const calls = {
    authorize: 0,
    now: 0,
    read: 0,
    args: null,
    order: [],
  };

  const post = createHandler({
    authorize: async () => {
      calls.authorize++;
      calls.order.push("authorize");

      return options.denial ?? null;
    },

    now: () => {
      calls.now++;
      calls.order.push("now");

      return options.clock ?? clock;
    },

    readSnapshot: async args => {
      calls.read++;
      calls.args = args;
      calls.order.push("read");

      if (options.readError) {
        throw options.readError;
      }

      return options.payload === undefined
        ? fixture()
        : options.payload;
    },
  });

  return { post, calls };
}

function assertNoCache(response) {
  assert.match(
    response.headers.get("cache-control") || "",
    /no-store/i,
  );
}

function assertNoPrivilegedRead(calls) {
  assert.equal(calls.read, 0);
  assert.equal(calls.args, null);
}

for (const status of [401, 403, 409]) {
  test(`authorization denial ${status} occurs before privileged reads`, async () => {
    const denial = Response.json(
      { ok: false, error: "DENIED" },
      {
        status,
        headers: {
          "Cache-Control": "private, no-store",
        },
      },
    );

    const { post, calls } = setup({ denial });

    // Intentionally malformed request. Authorization
    // must take precedence over body validation.
    const response = await post(new Request(endpoint, {
      method: "POST",
      body: "{",
    }));

    assert.equal(response, denial);
    assert.equal(response.status, status);
    assert.equal(calls.authorize, 1);
    assert.equal(calls.now, 0);
    assertNoPrivilegedRead(calls);
  });
}

test("global scope returns validated analysis with exactly one RPC read", async () => {
  const { post, calls } = setup();

  const response = await post(request(validBody()));

  assert.equal(response.status, 200);
  assertNoCache(response);

  const body = await response.json();

  assert.equal(body.ok, true);
  assert.equal(body.nucleusId, "ai_performance");
  assert.equal(body.schemaVersion, 1);
  assert.equal(body.eligibleStoreCount, 1);
  assert.equal(body.observedPopulation, 1);

  assert.equal(
    body.global.groups[2].attribution,
    "assistant_ai",
  );

  assert.equal(
    body.global.groups[2].costs.recordedUsd.value,
    "0.000000",
  );

  assert.equal(
    body.global.groups[2].latency.recordedP95Ms.value,
    100,
  );

  assert.equal(calls.read, 1);
  assert.equal(calls.authorize, 1);
  assert.equal(calls.now, 1);

  assert.deepEqual(calls.order, [
    "authorize",
    "now",
    "read",
  ]);

  assert.deepEqual(calls.args, {
    p_store_id: null,
    p_start_date: "2026-11-30",
    p_end_date_exclusive: "2026-12-01",
    p_as_of: until,
  });
});

test("individual store scope retains the authorized selection", async () => {
  const scope = {
    kind: "store",
    storeId,
  };

  const { post, calls } = setup({
    payload: fixture(scope),
  });

  const response = await post(
    request(validBody(scope)),
  );

  assert.equal(response.status, 200);
  assertNoCache(response);

  const body = await response.json();

  assert.deepEqual(body.scope, scope);
  assert.equal(body.perStore.length, 1);
  assert.equal(body.perStore[0].storeId, storeId);

  assert.equal(calls.read, 1);
  assert.equal(calls.args.p_store_id, storeId);
});

const invalidBodies = [
  ["null body", null],

  ["arbitrary metric IDs", {
    ...validBody(),
    metricIds: ["ai_runs_recorded"],
  }],

  ["injected organization", {
    ...validBody(),
    organizationId,
  }],

  ["injected reference clock", {
    ...validBody(),
    asOf: until,
  }],

  ["unexpected scope kind", {
    ...validBody(),
    scope: { kind: "organization" },
  }],

  ["invalid preset", {
    ...validBody(),
    period: { preset: "invalid" },
  }],

  ["reversed custom dates", {
    ...validBody(),
    period: {
      preset: "custom",
      startDate: "2026-11-29",
      endDate: "2026-11-28",
    },
  }],

  ["invalid store identifier", {
    ...validBody(),
    scope: {
      kind: "store",
      storeId: "invalid",
    },
  }],
];

for (const [label, body] of invalidBodies) {
  test(`rejects ${label} without database read`, async () => {
    const { post, calls } = setup();

    const response = await post(request(body));

    assert.equal(response.status, 400);
    assertNoCache(response);

    assert.equal(
      (await response.json()).error,
      "INVALID_AI_PERFORMANCE_REQUEST",
    );

    assert.equal(calls.authorize, 1);
    assertNoPrivilegedRead(calls);
  });
}

test("rejects malformed JSON without privileged read", async () => {
  const { post, calls } = setup();

  const response = await post(new Request(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: "{",
  }));

  assert.equal(response.status, 400);
  assertNoCache(response);
  assertNoPrivilegedRead(calls);
});

test("rejects oversized request body", async () => {
  const { post, calls } = setup();

  const response = await post(new Request(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ...validBody(),
      extra: "x".repeat(70000),
    }),
  }));

  assert.equal(response.status, 400);
  assertNoCache(response);
  assertNoPrivilegedRead(calls);
});

test("database failure returns generic no-store response", async () => {
  const { post, calls } = setup({
    readError: new Error("PRIVATE_DATABASE_ERROR"),
  });

  const response = await post(request(validBody()));

  assert.equal(response.status, 503);
  assertNoCache(response);
  assert.equal(calls.read, 1);

  const text = await response.text();

  assert.doesNotMatch(text, /PRIVATE_DATABASE_ERROR/);

  assert.equal(
    JSON.parse(text).error,
    "AI_PERFORMANCE_DATA_UNAVAILABLE",
  );
});

test("malformed privileged snapshot fails closed", async () => {
  const raw = fixture();

  raw.global.groups[0].recordedRuns = 999;

  const { post, calls } = setup({
    payload: raw,
  });

  const response = await post(request(validBody()));

  assert.equal(response.status, 503);
  assertNoCache(response);
  assert.equal(calls.read, 1);

  const body = await response.json();

  assert.equal(
    body.error,
    "AI_PERFORMANCE_DATA_UNAVAILABLE",
  );

  assert.equal(body.global, undefined);
  assert.equal(body.perStore, undefined);
});

test("invalid server clock fails before privileged read", async () => {
  const { post, calls } = setup({
    clock: new Date(NaN),
  });

  const response = await post(request(validBody()));

  assert.equal(response.status, 503);
  assertNoCache(response);
  assertNoPrivilegedRead(calls);
});

test("route retains canonical administrative security and fixed RPC", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "route.ts"),
    "utf8",
  );

  assert.match(source, /resolveZionAdminApiAccess/);
  assert.match(source, /createZionAdminApiDeniedResponse/);
  assert.match(source, /manage_accounts/);
  assert.match(source, /createAiPerformancePostHandler/);
  assert.match(source, /force-dynamic/);

  assert.match(
    source,
    /read_zion_admin_ai_performance_snapshot_by_system/,
  );

  assert.doesNotMatch(
    source,
    /read_zion_admin_product_usage_snapshot_by_system/,
  );
});
