const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const ts = require("typescript");

const previousLoader = require.extensions[".ts"];

let createHandler;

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

  createHandler = require(
    "./route-handler.ts",
  ).createIntelligencePostHandler;
} finally {
  if (previousLoader) {
    require.extensions[".ts"] = previousLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const clock = "2026-11-26T22:00:00.000Z";

const storeId =
  "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const organizationId =
  "11111111-1111-4111-8111-111111111111";

const body = () => ({
  scope: { kind: "global" },
  period: { preset: "today" },
  metricIds: ["quotes_created"],
});

function request(
  input = body(),
  contentType = "application/json",
  raw = false,
) {
  return new Request(
    "http://localhost/api/zion-admin/intelligence",
    {
      method: "POST",
      headers: {
        "Content-Type": contentType,
      },
      body: raw ? input : JSON.stringify(input),
    },
  );
}

function snapshot(args) {
  return {
    schemaVersion: 1,
    timezone: "America/Sao_Paulo",
    asOf: args.p_as_of,
    scope: args.p_store_id === null
      ? { kind: "global" }
      : {
          kind: "store",
          storeId: args.p_store_id,
        },
    period: {
      startDate: args.p_start_date,
      endDateExclusive:
        args.p_end_date_exclusive,
    },
    inventory: {
      complete: true,
      stores: [{
        storeId,
        organizationId,
        createdAt: "2026-01-01T12:00:00Z",
      }],
    },
    selectedStoreCount: 1,
    eligibleStoreCount: 1,
    batches: [{
      schemaVersion: 1,
      timezone: "America/Sao_Paulo",
      asOf: args.p_as_of,
      cells: [{
        storeId,
        organizationId,
        startDate: args.p_start_date,
        endDateExclusive:
          args.p_end_date_exclusive,
        observedFrom:
          args.p_start_date + "T03:00:00Z",
        observedUntil: args.p_as_of,
        metrics: Object.fromEntries(
          args.p_metric_ids.map(id => [
            id,
            {
              value: 5,
              availability: "available",
              reason: null,
            },
          ]),
        ),
      }],
    }],
  };
}

function fixture(options = {}) {
  const calls = [];
  const rpcArgs = [];

  const handler = createHandler({
    authorize: async () => {
      calls.push("authorize");

      return options.authorize
        ? await options.authorize()
        : null;
    },

    now: () => {
      calls.push("clock");

      return options.now
        ? options.now()
        : new Date(clock);
    },

    readSnapshot: async args => {
      calls.push("rpc");
      rpcArgs.push(args);

      return options.read
        ? await options.read(args)
        : snapshot(args);
    },
  });

  return {
    handler,
    calls,
    rpcArgs,
  };
}

async function assertSafeFailure(response) {
  assert.equal(response.status, 503);

  assert.deepEqual(
    await response.json(),
    {
      ok: false,
      error: "INTELLIGENCE_DATA_UNAVAILABLE",
    },
  );

  assert.match(
    response.headers.get("cache-control"),
    /no-store/,
  );
}

test("01 - authorized global snapshot", async () => {
  const f = fixture();

  const response = await f.handler(request());

  assert.equal(response.status, 200);

  const result = await response.json();

  assert.equal(result.ok, true);
  assert.equal(result.receivedStores, 1);
  assert.equal(
    result.metrics.quotes_created.metric.value,
    5,
  );

  assert.deepEqual(
    f.calls,
    ["authorize", "clock", "rpc"],
  );

  assert.equal(f.rpcArgs.length, 1);
  assert.equal(f.rpcArgs[0].p_store_id, null);

  assert.match(
    response.headers.get("cache-control"),
    /private.*no-store/,
  );
});

test("02 - authorized individual snapshot", async () => {
  const f = fixture();
  const input = body();

  input.scope = { kind: "store", storeId };

  const response = await f.handler(
    request(input),
  );

  assert.equal(response.status, 200);
  assert.equal(f.rpcArgs.length, 1);

  assert.equal(
    f.rpcArgs[0].p_store_id,
    storeId,
  );

  const result = await response.json();

  assert.equal(result.perStore.length, 1);

  assert.equal(
    result.perStore[0].organizationId,
    organizationId,
  );
});

test("03 - denied users never access privileged reads", async () => {
  for (const status of [401, 403, 409, 503]) {
    const f = fixture({
      authorize: async () => Response.json(
        { ok: false, error: "DENIED" },
        {
          status,
          headers: {
            "Cache-Control": "no-store",
          },
        },
      ),
    });

    const response = await f.handler(request());

    assert.equal(response.status, status);
    assert.deepEqual(f.calls, ["authorize"]);
    assert.equal(f.rpcArgs.length, 0);
  }
});

test("04 - authorization precedes body processing", async () => {
  const f = fixture({
    authorize: async () => new Response(
      null,
      { status: 403 },
    ),
  });

  const input = request(
    "{invalid",
    "application/json",
    true,
  );

  const result = await f.handler(input);

  assert.equal(result.status, 403);
  assert.equal(input.bodyUsed, false);
  assert.deepEqual(f.calls, ["authorize"]);
});

test("05 - authorization failure fails closed", async () => {
  const f = fixture({
    authorize: async () => {
      throw new Error("PRIVATE_AUTH_FAILURE");
    },
  });

  await assertSafeFailure(
    await f.handler(request()),
  );

  assert.deepEqual(f.calls, ["authorize"]);
});

test("06 - invalid authorization result is rejected", async () => {
  const f = fixture({
    authorize: async () => undefined,
  });

  await assertSafeFailure(
    await f.handler(request()),
  );

  assert.deepEqual(f.calls, ["authorize"]);
});

test("07 - request rejects browser-supplied authority", async () => {
  for (const injected of [
    { asOf: clock },
    { organizationId },
    { inventory: {} },
    { rawSnapshot: {} },
    { rpcName: "untrusted" },
  ]) {
    const f = fixture();

    const response = await f.handler(
      request({ ...body(), ...injected }),
    );

    assert.equal(response.status, 400);
    assert.equal(f.rpcArgs.length, 0);
  }
});

test("08 - invalid scopes never reach RPC", async () => {
  for (const scope of [
    null,
    { kind: "unknown" },
    { kind: "store", storeId: "invalid" },
    { kind: "global", organizationId },
    { kind: "store", storeId, organizationId },
  ]) {
    const f = fixture();

    const response = await f.handler(
      request({ ...body(), scope }),
    );

    assert.equal(response.status, 400);
    assert.equal(f.rpcArgs.length, 0);
  }
});

test("09 - invalid periods never reach RPC", async () => {
  for (const period of [
    { preset: "unknown" },
    { preset: "custom" },
    {
      preset: "custom",
      startDate: "2026-11-01",
      endDate: "2026-12-01",
    },
  ]) {
    const f = fixture();

    const response = await f.handler(
      request({ ...body(), period }),
    );

    assert.equal(response.status, 400);
    assert.equal(f.rpcArgs.length, 0);
  }
});

test("10 - unsupported and duplicate indicators are rejected", async () => {
  for (const metricIds of [
    [],
    ["unknown"],
    ["quotes_created", "quotes_created"],
    ["average_ticket_cents"],
    ["__proto__"],
  ]) {
    const f = fixture();

    const response = await f.handler(
      request({ ...body(), metricIds }),
    );

    assert.equal(response.status, 400);
    assert.equal(f.rpcArgs.length, 0);
  }
});

test("11 - rejects malformed JSON and wrong content type", async () => {
  for (const input of [
    request("{invalid", "application/json", true),
    request(body(), "text/plain"),
  ]) {
    const f = fixture();

    const response = await f.handler(input);

    assert.equal(response.status, 400);
    assert.equal(f.rpcArgs.length, 0);
  }
});

test("12 - oversized requests are rejected", async () => {
  const f = fixture();

  const response = await f.handler(
    request("x".repeat(70000), "application/json", true),
  );

  assert.equal(response.status, 400);
  assert.equal(f.rpcArgs.length, 0);
});

test("13 - clock belongs to the server", async () => {
  const f = fixture();

  const response = await f.handler(request());

  assert.equal(response.status, 200);

  assert.equal(
    f.rpcArgs[0].p_as_of,
    clock,
  );

  assert.equal(
    f.calls.filter(item => item === "clock").length,
    1,
  );
});

test("14 - invalid server clock fails safely", async () => {
  const f = fixture({
    now: () => new Date("invalid"),
  });

  await assertSafeFailure(
    await f.handler(request()),
  );

  assert.equal(f.rpcArgs.length, 0);
});

test("15 - database failure never exposes internal details", async () => {
  const f = fixture({
    read: async () => {
      throw new Error(
        "PRIVATE_DATABASE_FAILURE",
      );
    },
  });

  await assertSafeFailure(
    await f.handler(request()),
  );

  assert.equal(f.rpcArgs.length, 1);
});

test("16 - aborted read does not trigger retry", async () => {
  const f = fixture({
    read: async () => {
      throw new DOMException(
        "Timeout",
        "AbortError",
      );
    },
  });

  await assertSafeFailure(
    await f.handler(request()),
  );

  assert.equal(f.rpcArgs.length, 1);
});

test("17 - invalid database response fails closed", async () => {
  for (const mutation of [
    raw => { raw.batches = []; },
    raw => { raw.inventory.complete = false; },
    raw => {
      raw.batches[0].cells[0].organizationId =
        "22222222-2222-4222-8222-222222222222";
    },
    raw => {
      raw.batches[0].cells[0].observedUntil =
        "2026-11-26T22:00:00.000001Z";
    },
  ]) {
    const f = fixture({
      read: async args => {
        const raw = snapshot(args);
        mutation(raw);
        return raw;
      },
    });

    await assertSafeFailure(
      await f.handler(request()),
    );

    assert.equal(f.rpcArgs.length, 1);
  }
});

test("18 - empty inventory is not fabricated zero", async () => {
  const f = fixture({
    read: async args => ({
      ...snapshot(args),
      inventory: {
        complete: true,
        stores: [],
      },
      selectedStoreCount: 0,
      eligibleStoreCount: 0,
      batches: [],
    }),
  });

  const response = await f.handler(request());

  assert.equal(response.status, 200);

  const result = await response.json();

  assert.equal(result.receivedStores, 0);

  assert.equal(
    result.metrics.quotes_created.metric.value,
    null,
  );

  assert.equal(
    result.metrics.quotes_created.metric.availability,
    "unavailable",
  );
});
