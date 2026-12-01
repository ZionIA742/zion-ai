const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

require.extensions[".ts"] = function (module, filename) {
  const compiled = ts.transpileModule(
    fs.readFileSync(filename, "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: filename,
    },
  );

  module._compile(compiled.outputText, filename);
};

const {
  createSecurityPostHandler,
} = require("./route-handler.ts");

const {
  SECURITY_LOGIN_FIELDS: LOGIN,
  SECURITY_ADMIN_AUDIT_FIELDS: ADMIN,
  SECURITY_MEMBERSHIP_FIELDS: MEMBERSHIP,
  SECURITY_DEFERRED_REASONS: DEFERRED,
  prepareSecuritySnapshot,
  adaptSecuritySnapshot,
} = require(
  "../../../../../lib/zion-admin-intelligence-security-snapshot.ts"
);

const {
  analyzeSecurity,
} = require(
  "../../../../../lib/zion-admin-intelligence-security-analysis.ts"
);

const STORE =
  "11111111-1111-4111-8111-111111111111";

const ORG =
  "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const AS_OF =
  "2026-11-30T19:00:00.000Z";

const CURRENT =
  "2026-11-30T19:00:00.000001Z";

const FROM =
  "2026-11-30T03:00:00.000Z";

const globalScope = { kind: "global" };

const individualScope = {
  kind: "store",
  storeId: STORE,
};

const today = { preset: "today" };

const ENDPOINT =
  "http://localhost/api/zion-admin/intelligence/security";

function counts(keys, overrides = {}) {
  return {
    ...Object.fromEntries(
      keys.map(key => [key, 0]),
    ),
    ...overrides,
  };
}

function audit(overrides = {}) {
  return counts(ADMIN, overrides);
}

function deferred() {
  return Object.fromEntries(
    Object.entries(DEFERRED).map(
      ([id, reason]) => [
        id,
        {
          value: null,
          availability: "unavailable",
          reason,
        },
      ],
    ),
  );
}

function fixture(individual = false) {
  const scope = individual
    ? individualScope
    : globalScope;

  const login = counts(LOGIN, {
    eventRecords: 4,
    otpValidateFailedRecords: 2,
    otpValidateSucceededRecords: 1,
    sessionStartedRecords: 1,
    recordsWithOtpReference: 4,
    distinctScopedOtpReferences: 2,
    repeatedFailedOtpReferenceGroups: 1,
  });

  const storeAudit = audit({
    eventRecords: 1,
    distinctOperationIds: 1,
    successRecords: 1,
    accountAccessBlockSuccessRecords: 1,
  });

  const unattributed = audit({
    eventRecords: 1,
    distinctOperationIds: 1,
    startedRecords: 1,
  });

  const allIncluded = audit({
    eventRecords: 2,
    distinctOperationIds: 1,
    startedRecords: 1,
    successRecords: 1,
    accountAccessBlockSuccessRecords: 1,
  });

  const membership = counts(MEMBERSHIP, {
    membershipRecords: 3,
    activeRecords: 2,
    inactiveRecords: 1,
  });

  return {
    schemaVersion: 1,
    nucleusId: "security",

    base: {
      schemaVersion: 1,
      timezone: "America/Sao_Paulo",
      asOf: AS_OF,
      scope,

      period: {
        startDate: "2026-11-30",
        endDateExclusive: "2026-12-01",
      },

      inventory: {
        complete: true,
        stores: [
          {
            storeId: STORE,
            organizationId: ORG,
            createdAt: "2026-11-01T12:00:00.000Z",
          },
        ],
      },

      selectedStoreCount: 1,
      eligibleStoreCount: 1,

      batches: [
        {
          schemaVersion: 1,
          timezone: "America/Sao_Paulo",
          asOf: AS_OF,

          cells: [
            {
              storeId: STORE,
              organizationId: ORG,
              startDate: "2026-11-30",
              endDateExclusive: "2026-12-01",
              observedFrom: FROM,
              observedUntil: AS_OF,

              metrics: {
                diagnostic_occurrences: {
                  value: 2,
                  availability: "available",
                  reason: "CAPTURED_INCIDENTS_ONLY",
                },
              },
            },
          ],
        },
      ],
    },

    currentObservedAt: CURRENT,

    global: {
      hasObservationWindow: true,
      login: { ...login },
      administrativeAudit: { ...storeAudit },
    },

    perStore: [
      {
        storeId: STORE,
        organizationId: ORG,
        observedFrom: FROM,
        observedUntil: AS_OF,
        hasObservationWindow: true,
        login: { ...login },
        administrativeAudit: { ...storeAudit },
      },
    ],

    globalOnlyAudit: individual
      ? null
      : {
          hasRequestedPeriodWindow: true,
          organizationOnly: audit(),
          unattributed,
          invalidScope: audit(),
          allIncludedAdministrativeAudit: allIncluded,
        },

    organizationMemberships: {
      eligibleOrganizationCount: 1,
      organizationsWithMembershipRecords: 1,
      totals: { ...membership },

      perOrganization: [
        {
          organizationId: ORG,
          eligibleStoreCount: 1,
          counts: { ...membership },
        },
      ],
    },

    deferredMetrics: deferred(),
  };
}

function request(body, malformed = false) {
  return new Request(ENDPOINT, {
    method: "POST",

    headers: {
      "Content-Type": "application/json",
    },

    body: malformed
      ? body
      : JSON.stringify(body),
  });
}

function validBody(individual = false) {
  return {
    scope: individual
      ? individualScope
      : globalScope,
    period: today,
  };
}

function noStore(response) {
  assert.match(
    response.headers.get("cache-control") || "",
    /\bno-store\b/i,
  );
}

function harness(options = {}) {
  const calls = [];

  const raw = Object.hasOwn(options, "raw")
    ? options.raw
    : fixture();

  const handler = createSecurityPostHandler({
    authorize: async () => {
      calls.push("authorize");

      if (options.authorizationError) {
        throw new Error("private-auth-details");
      }

      return options.denial ?? null;
    },

    now: () => {
      calls.push("clock");
      return new Date(AS_OF);
    },

    readSnapshot: async args => {
      calls.push("read");

      assert.equal(calls[0], "authorize");

      if (options.rpcError) {
        throw new Error("private-rpc-details");
      }

      if (options.expectedArgs) {
        assert.deepEqual(
          args,
          options.expectedArgs,
        );
      }

      return raw;
    },
  });

  return { handler, calls };
}

async function verifyInvalid(body, malformed = false) {
  const h = harness();

  const response = await h.handler(
    request(body, malformed),
  );

  assert.equal(response.status, 400);
  noStore(response);

  const result = await response.json();

  assert.equal(result.ok, false);
  assert.equal(result.error, "INVALID_SECURITY_REQUEST");

  assert.equal(
    h.calls.includes("read"),
    false,
  );

  assert.equal(h.calls[0], "authorize");
}

async function verifyUnavailable(options) {
  const h = harness(options);

  const response = await h.handler(
    request(validBody()),
  );

  assert.equal(response.status, 503);
  noStore(response);

  const body = await response.json();

  assert.equal(body.ok, false);
  assert.equal(
    body.error,
    "SECURITY_DATA_UNAVAILABLE",
  );

  for (const key of [
    "global",
    "perStore",
    "base",
    "raw",
    "inventory",
    "globalOnlyAudit",
    "organizationMemberships",
    "credentials",
    "serviceRoleKey",
  ]) {
    assert.equal(
      Object.hasOwn(body, key),
      false,
    );
  }

  assert.doesNotMatch(
    JSON.stringify(body),
    /private-auth-details|private-rpc-details|private-secret/,
  );

  return h.calls;
}

test("01 global API returns complete analytical parity", async () => {
  const raw = fixture();
  const original = JSON.stringify(raw);

  const prepared = prepareSecuritySnapshot(
    globalScope,
    today,
    new Date(AS_OF),
  );

  const expected = analyzeSecurity(
    adaptSecuritySnapshot(
      globalScope,
      today,
      new Date(AS_OF),
      raw,
    ),
  );

  const h = harness({
    raw,
    expectedArgs: prepared.rpcArgs,
  });

  const response = await h.handler(
    request(validBody()),
  );

  assert.equal(response.status, 200);
  noStore(response);

  assert.deepEqual(
    await response.json(),
    JSON.parse(JSON.stringify({
      ok: true,
      ...expected,
    })),
  );

  assert.deepEqual(
    h.calls,
    ["authorize", "clock", "read"],
  );

  assert.equal(JSON.stringify(raw), original);
});

test("02 individual API preserves scope isolation", async () => {
  const raw = fixture(true);

  const prepared = prepareSecuritySnapshot(
    individualScope,
    today,
    new Date(AS_OF),
  );

  const h = harness({
    raw,
    expectedArgs: prepared.rpcArgs,
  });

  const response = await h.handler(
    request(validBody(true)),
  );

  assert.equal(response.status, 200);
  noStore(response);

  const body = await response.json();

  assert.equal(body.ok, true);
  assert.equal(body.nucleusId, "security");
  assert.equal(body.globalOnlyAudit, null);
  assert.equal(body.perStore.length, 1);
  assert.equal(body.perStore[0].storeId, STORE);

  assert.equal(
    body.organizationMemberships
      .totals.counts.membershipRecords.value,
    3,
  );

  assert.equal(
    Object.hasOwn(
      body.perStore[0],
      "organizationMemberships",
    ),
    false,
  );
});

test("03 observed zero is not a verified security outcome", async () => {
  const raw = fixture();

  raw.global.login = counts(LOGIN);
  raw.perStore[0].login = counts(LOGIN);

  const h = harness({ raw });

  const response = await h.handler(
    request(validBody()),
  );

  assert.equal(response.status, 200);

  const body = await response.json();

  assert.equal(
    body.global.login.counts.eventRecords.value,
    0,
  );

  assert.equal(
    body.global.login.counts.eventRecords.availability,
    "partial",
  );

  assert.equal(
    body.global.login
      .validationFailureRecordSharePercent.value,
    null,
  );

  assert.equal(
    body.deferredMetrics
      .currentAuthenticationCoveragePercent.value,
    null,
  );
});

test("04 distinct operations and eight deferred metrics survive API", async () => {
  const h = harness();

  const response = await h.handler(
    request(validBody()),
  );

  assert.equal(response.status, 200);

  const body = await response.json();

  const audit = body.globalOnlyAudit
    .allIncludedAdministrativeAudit;

  assert.equal(
    audit.counts.eventRecords.value,
    2,
  );

  assert.equal(
    audit.counts.distinctOperationIds.value,
    1,
  );

  assert.deepEqual(
    body.deferredMetrics,
    deferred(),
  );

  assert.equal(
    body.canonicalSourceLimitations
      .diagnostic_occurrences,
    "CAPTURED_INCIDENTS_ONLY",
  );

  for (const key of [
    "base",
    "raw",
    "batches",
    "inventory",
    "sessionUserId",
    "serviceRoleKey",
  ]) {
    assert.equal(
      Object.hasOwn(body, key),
      false,
    );
  }
});

for (const status of [401, 403]) {
  test(
    "authorization denial " + status + " precedes body",
    async () => {
      const denial = Response.json(
        {
          ok: false,
          error: status === 401
            ? "UNAUTHORIZED"
            : "ZION_ADMIN_API_FORBIDDEN",
        },
        {
          status,
          headers: {
            "Cache-Control":
              "private, no-store, max-age=0",
          },
        },
      );

      const h = harness({ denial });

      const response = await h.handler(
        request("{malformed", true),
      );

      assert.equal(response.status, status);
      noStore(response);

      assert.deepEqual(
        h.calls,
        ["authorize"],
      );
    },
  );
}

test("authorization exception fails closed", async () => {
  const calls = await verifyUnavailable({
    authorizationError: true,
  });

  assert.deepEqual(
    calls,
    ["authorize"],
  );
});

const invalidBodies = [
  ["null root", null],
  ["array root", []],
  ["empty root", {}],

  [
    "missing scope",
    { period: today },
  ],

  [
    "missing period",
    { scope: globalScope },
  ],

  [
    "unknown scope",
    {
      scope: { kind: "organization" },
      period: today,
    },
  ],

  [
    "invalid store identity",
    {
      scope: {
        kind: "store",
        storeId: "invalid",
      },
      period: today,
    },
  ],

  [
    "unknown period",
    {
      scope: globalScope,
      period: { preset: "invalid" },
    },
  ],

  [
    "caller metric override",
    {
      ...validBody(),
      metricIds: ["diagnostic_occurrences"],
    },
  ],

  [
    "caller clock override",
    {
      ...validBody(),
      asOf: AS_OF,
    },
  ],

  [
    "caller RPC override",
    {
      ...validBody(),
      rpc: "unauthorized_rpc",
    },
  ],

  [
    "caller snapshot override",
    {
      ...validBody(),
      snapshot: fixture(),
    },
  ],

  [
    "caller inventory override",
    {
      ...validBody(),
      inventory: [],
    },
  ],
];

for (const [label, body] of invalidBodies) {
  test(
    "rejects " + label + " without privileged read",
    async () => {
      await verifyInvalid(body);
    },
  );
}

test("malformed JSON is rejected without read", async () => {
  await verifyInvalid("{invalid-json", true);
});

test("RPC failure returns sanitized unavailable response", async () => {
  const calls = await verifyUnavailable({
    rpcError: true,
  });

  assert.equal(
    calls.filter(call => call === "read").length,
    1,
  );
});

test("missing RPC snapshot returns unavailable", async () => {
  await verifyUnavailable({ raw: null });
});

const corruptions = [
  [
    "wrong nucleus",
    raw => {
      raw.nucleusId = "commercial_performance";
    },
  ],

  [
    "incomplete canonical inventory",
    raw => {
      raw.base.inventory.complete = false;
    },
  ],

  [
    "inconsistent login count",
    raw => {
      raw.global.login.eventRecords++;
    },
  ],

  [
    "inconsistent audit operation union",
    raw => {
      raw.globalOnlyAudit
        .allIncludedAdministrativeAudit
        .distinctOperationIds = 0;
    },
  ],

  [
    "duplicate organization",
    raw => {
      raw.organizationMemberships
        .perOrganization.push(
          structuredClone(
            raw.organizationMemberships
              .perOrganization[0],
          ),
        );
    },
  ],

  [
    "unsupported security outcome marked available",
    raw => {
      raw.deferredMetrics
        .securityIncidents.value = 0;
    },
  ],

  [
    "unexpected credential material",
    raw => {
      raw.credentialMaterial = "private-secret";
    },
  ],

  [
    "invalid microsecond observation clock",
    raw => {
      raw.currentObservedAt =
        "2026-11-30T18:59:59.999999Z";
    },
  ],
];

for (const [label, mutate] of corruptions) {
  test(
    "fails closed for " + label,
    async () => {
      const raw = fixture();
      mutate(raw);

      await verifyUnavailable({ raw });
    },
  );
}

test("individual snapshot containing global audit fails closed", async () => {
  const raw = fixture(true);

  raw.globalOnlyAudit =
    fixture().globalOnlyAudit;

  const h = harness({ raw });

  const response = await h.handler(
    request(validBody(true)),
  );

  assert.equal(response.status, 503);
  noStore(response);

  const body = await response.json();

  assert.equal(
    body.error,
    "SECURITY_DATA_UNAVAILABLE",
  );

  assert.equal(
    Object.hasOwn(body, "globalOnlyAudit"),
    false,
  );
});

test("route uses only canonical security RPC and shared authorization", () => {
  const route = fs.readFileSync(
    path.join(__dirname, "route.ts"),
    "utf8",
  );

  assert.match(
    route,
    /requiredCapability:\s*"manage_accounts"/,
  );

  assert.match(
    route,
    /createZionAdminApiDeniedResponse/,
  );

  assert.match(
    route,
    /read_zion_admin_security_snapshot_by_system/,
  );

  assert.match(
    route,
    /AbortSignal\.timeout\(20000\)/,
  );

  assert.match(
    route,
    /dynamic\s*=\s*"force-dynamic"/,
  );

  assert.equal(
    (route.match(/\.rpc\s*\(/g) || []).length,
    1,
  );

  assert.doesNotMatch(
    route,
    /commercial_performance|\.insert\s*\(|\.update\s*\(|\.delete\s*\(/,
  );
});
