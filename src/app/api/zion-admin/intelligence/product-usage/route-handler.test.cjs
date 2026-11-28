const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const previousLoader = require.extensions[".ts"];

let createHandler;
let metricIds;
let complementaryIds;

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

  createHandler =
    require("./route-handler.ts")
      .createProductUsagePostHandler;

  metricIds = require(
    "../../../../../lib/zion-admin-intelligence-product-usage.ts",
  ).PRODUCT_USAGE_METRIC_IDS;

  complementaryIds = require(
    "../../../../../lib/zion-admin-intelligence-product-usage-snapshot.ts",
  ).PRODUCT_USAGE_COMPLEMENTARY_IDS;

} finally {
  if (previousLoader) {
    require.extensions[".ts"] = previousLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const clock =
  new Date("2026-11-21T12:00:00.000Z");

const storeId =
  "00000000-0000-4000-8000-000000000001";

const organizationId =
  "00000000-0000-4000-8000-000000000002";

const from = "2026-11-20T03:00:00Z";
const until = "2026-11-21T03:00:00Z";

const a = value => ({
  value,
  availability: "available",
  reason: null,
});

const p = value => ({
  value,
  availability: "partial",
  reason: "RECORDED_DATA_ONLY",
});

const globalInput = {
  scope: { kind: "global" },
  period: { preset: "yesterday" },
};

const individualInput = {
  scope: { kind: "store", storeId },
  period: { preset: "yesterday" },
};

function request(body = globalInput) {
  return new Request(
    "http://127.0.0.1/api/zion-admin/intelligence/product-usage",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
}

function rawRequest(body) {
  return new Request(
    "http://127.0.0.1/api/zion-admin/intelligence/product-usage",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body,
    },
  );
}

function fixture(scope = globalInput.scope) {
  const metrics = Object.fromEntries(
    metricIds.map(id => [
      id,
      [
        "quotes_sent_recorded",
        "contracts_completed",
      ].includes(id)
        ? p(0)
        : a(0),
    ]),
  );

  metrics.sales_ai_messages = a(4);

  const signals = Object.fromEntries(
    complementaryIds.map(id => [
      id,
      {
        metric: p(0),
        activeDays: p(0),
        lastRecordedAt: null,
        duplicateSourceRows: 0,
        timestampConflicts: 0,
      },
    ]),
  );

  signals.whatsapp_accepted_recorded = {
    metric: p(3),
    activeDays: p(1),
    lastRecordedAt: "2026-11-20T15:00:00Z",
    duplicateSourceRows: 0,
    timestampConflicts: 0,
  };

  return {
    schemaVersion: 1,
    nucleusId: "product_usage",

    base: {
      schemaVersion: 1,
      timezone: "America/Sao_Paulo",
      asOf: clock.toISOString(),
      scope,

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

    complementary: [{
      storeId,
      organizationId,
      observedFrom: from,
      observedUntil: until,
      signals,
    }],
  };
}

function harness(options = {}) {
  const calls = [];

  const POST = createHandler({
    authorize: async () => {
      calls.push("authorize");

      if (options.authError) {
        throw new Error("PRIVATE_AUTH_ERROR");
      }

      return options.denial ?? null;
    },

    now: () => {
      calls.push("clock");

      return options.invalidClock
        ? new Date(NaN)
        : new Date(clock.getTime());
    },

    readSnapshot: async args => {
      calls.push({ rpc: args });

      if (options.rpcError) {
        throw new Error("PRIVATE_DATABASE_ERROR");
      }

      if ("raw" in options) {
        return options.raw;
      }

      return fixture(
        args.p_store_id === null
          ? globalInput.scope
          : individualInput.scope,
      );
    },
  });

  return { POST, calls };
}

function rpcCalls(h) {
  return h.calls.filter(
    value =>
      typeof value === "object" &&
      value !== null &&
      "rpc" in value,
  );
}

async function assertError(response, status, error) {
  assert.equal(response.status, status);

  assert.match(
    response.headers.get("Cache-Control"),
    /no-store/i,
  );

  assert.deepEqual(
    await response.json(),
    { ok: false, error },
  );
}

test("1 - global usage response with one privileged read", async () => {
  const h = harness();

  const response = await h.POST(request());

  assert.equal(response.status, 200);

  assert.match(
    response.headers.get("Cache-Control"),
    /no-store/i,
  );

  const body = await response.json();

  assert.equal(body.ok, true);
  assert.equal(body.nucleusId, "product_usage");
  assert.equal(body.features.length, 11);
  assert.equal(body.observedPopulation, 1);

  const sales = body.features.find(
    row => row.featureId === "sales_ai",
  );

  assert.equal(sales.observedStores, 1);

  const whatsapp = body.features.find(
    row => row.featureId === "whatsapp",
  );

  assert.equal(whatsapp.observedStores, 1);

  assert.equal(
    body.documentProduction.provesDocumentsInterfaceUsage,
    false,
  );

  assert.equal("base" in body, false);
  assert.equal("complementary" in body, false);
  assert.equal("inventory" in body, false);

  assert.deepEqual(
    h.calls,
    [
      "authorize",
      "clock",
      {
        rpc: {
          p_store_id: null,
          p_start_date: "2026-11-20",
          p_end_date_exclusive: "2026-11-21",
          p_as_of: clock.toISOString(),
        },
      },
    ],
  );
});

test("2 - individual store isolation", async () => {
  const h = harness();

  const response = await h.POST(
    request(individualInput),
  );

  assert.equal(response.status, 200);

  const body = await response.json();

  assert.deepEqual(
    body.scope,
    individualInput.scope,
  );

  for (const feature of body.features) {
    assert.equal(feature.stores.length, 1);
    assert.equal(feature.stores[0].storeId, storeId);
  }

  assert.equal(
    rpcCalls(h)[0].rpc.p_store_id,
    storeId,
  );
});

test("3 - anonymous denial precedes body processing", async () => {
  const denial = Response.json(
    { ok: false, error: "UNAUTHORIZED" },
    {
      status: 401,
      headers: { "Cache-Control": "no-store" },
    },
  );

  const h = harness({ denial });

  const input = rawRequest("{invalid");

  const response = await h.POST(input);

  assert.equal(response, denial);
  assert.equal(input.bodyUsed, false);
  assert.deepEqual(h.calls, ["authorize"]);
});

test("4 - ordinary store denial prevents privileged reads", async () => {
  const denial = Response.json(
    { ok: false, error: "FORBIDDEN" },
    {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    },
  );

  const h = harness({ denial });

  const response = await h.POST(request());

  assert.equal(response.status, 403);
  assert.deepEqual(h.calls, ["authorize"]);
});

test("5 - malformed JSON and invalid root values", async () => {
  for (const body of [
    "{invalid",
    "null",
    "[]",
    "{}",
    '"text"',
  ]) {
    const h = harness();

    await assertError(
      await h.POST(rawRequest(body)),
      400,
      "INVALID_PRODUCT_USAGE_REQUEST",
    );

    assert.equal(rpcCalls(h).length, 0);
  }
});

test("6 - browser cannot override privileged parameters", async () => {
  for (const [key, value] of [
    ["asOf", clock.toISOString()],
    ["organizationId", organizationId],
    ["inventory", []],
    ["metricIds", ["sales_ai_messages"]],
    ["rpc", "another_function"],
    ["raw", fixture()],
  ]) {
    const h = harness();

    await assertError(
      await h.POST(request({
        ...globalInput,
        [key]: value,
      })),
      400,
      "INVALID_PRODUCT_USAGE_REQUEST",
    );

    assert.equal(rpcCalls(h).length, 0);
  }
});

test("7 - invalid scope and period are rejected", async () => {
  for (const input of [
    {
      ...globalInput,
      scope: { kind: "store", storeId: "invalid" },
    },
    {
      ...globalInput,
      scope: {
        kind: "global",
        organizationId,
      },
    },
    {
      ...globalInput,
      period: { preset: "invalid" },
    },
    {
      ...globalInput,
      period: {
        preset: "custom",
        startDate: "2026-11-20",
        endDate: "2026-11-19",
      },
    },
    {
      ...globalInput,
      period: {
        preset: "custom",
        startDate: "2026-12-01",
        endDate: "2026-12-02",
      },
    },
  ]) {
    const h = harness();

    await assertError(
      await h.POST(request(input)),
      400,
      "INVALID_PRODUCT_USAGE_REQUEST",
    );

    assert.equal(rpcCalls(h).length, 0);
  }
});

test("8 - invalid server clock fails safely", async () => {
  const h = harness({ invalidClock: true });

  await assertError(
    await h.POST(request()),
    503,
    "PRODUCT_USAGE_DATA_UNAVAILABLE",
  );

  assert.equal(rpcCalls(h).length, 0);
});

test("9 - RPC failure is sanitized without retry", async () => {
  const h = harness({ rpcError: true });

  await assertError(
    await h.POST(request()),
    503,
    "PRODUCT_USAGE_DATA_UNAVAILABLE",
  );

  assert.equal(rpcCalls(h).length, 1);
});

test("10 - malformed or substituted database result fails closed", async () => {
  const wrongTenant = fixture();

  wrongTenant.complementary[0].organizationId =
    storeId;

  const wrongScope = fixture();

  wrongScope.base.scope = individualInput.scope;

  for (const raw of [
    null,
    {},
    wrongTenant,
    wrongScope,
    {
      ...fixture(),
      complementary: [],
    },
  ]) {
    const h = harness({ raw });

    await assertError(
      await h.POST(request()),
      503,
      "PRODUCT_USAGE_DATA_UNAVAILABLE",
    );

    assert.equal(rpcCalls(h).length, 1);
  }
});

test("11 - oversized requests are rejected", async () => {
  const h = harness();

  const response = await h.POST(request({
    ...globalInput,
    extra: "x".repeat(70000),
  }));

  await assertError(
    response,
    400,
    "INVALID_PRODUCT_USAGE_REQUEST",
  );

  assert.equal(rpcCalls(h).length, 0);
});

test("12 - authorization failure never reaches the RPC", async () => {
  const h = harness({ authError: true });

  await assertError(
    await h.POST(request()),
    503,
    "PRODUCT_USAGE_DATA_UNAVAILABLE",
  );

  assert.deepEqual(h.calls, ["authorize"]);
});

test("13 - production route uses canonical auth and fixed RPC", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "route.ts"),
    "utf8",
  );

  assert.match(
    source,
    /requiredCapability:\s*"manage_accounts"/,
  );

  assert.match(
    source,
    /resolveZionAdminApiAccess\s*\(/,
  );

  assert.match(
    source,
    /createZionAdminApiDeniedResponse\(access\)/,
  );

  assert.match(
    source,
    /"read_zion_admin_product_usage_snapshot_by_system"/,
  );

  assert.equal(
    (source.match(/\.rpc\s*\(/g) ?? []).length,
    1,
  );

  assert.match(source, /persistSession:\s*false/);
  assert.match(source, /autoRefreshToken:\s*false/);
  assert.match(source, /detectSessionInUrl:\s*false/);
  assert.match(source, /AbortSignal\.timeout\(20000\)/);
  assert.match(source, /dynamic\s*=\s*"force-dynamic"/);
  assert.match(source, /runtime\s*=\s*"nodejs"/);
});
