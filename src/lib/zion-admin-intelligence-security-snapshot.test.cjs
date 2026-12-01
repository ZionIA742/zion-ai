const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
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
  SECURITY_METRIC_IDS,
  SECURITY_LOGIN_FIELDS: LOGIN,
  SECURITY_ADMIN_AUDIT_FIELDS: ADMIN,
  SECURITY_MEMBERSHIP_FIELDS: MEMBERSHIP,
  SECURITY_DEFERRED_REASONS: DEFERRED,
  prepareSecuritySnapshot,
  adaptSecuritySnapshot,
  validateSecurityEvidence,
} = require(
  "./zion-admin-intelligence-security-snapshot.ts"
);

const STORE_A =
  "11111111-1111-4111-8111-111111111111";

const STORE_B =
  "22222222-2222-4222-8222-222222222222";

const ORG_A =
  "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const ORG_B =
  "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const AS_OF = "2026-11-30T19:00:00.000Z";
const CURRENT = "2026-11-30T19:00:00.000001Z";
const FROM = "2026-11-30T03:00:00.000Z";

const clock = new Date(AS_OF);

const globalScope = { kind: "global" };
const today = { preset: "today" };

function fields(keys, values = {}) {
  return {
    ...Object.fromEntries(
      keys.map(key => [key, 0]),
    ),
    ...values,
  };
}

function login(values = {}) {
  return fields(LOGIN, values);
}

function admin(values = {}) {
  return fields(ADMIN, values);
}

function membership(values = {}) {
  return fields(MEMBERSHIP, values);
}

function deferred() {
  return Object.fromEntries(
    Object.entries(DEFERRED).map(([id, reason]) => [
      id,
      {
        value: null,
        availability: "unavailable",
        reason,
      },
    ]),
  );
}

function addCounts(keys, rows) {
  return Object.fromEntries(
    keys.map(key => [
      key,
      rows.reduce(
        (total, row) => total + row[key],
        0,
      ),
    ]),
  );
}

function row(storeId, organizationId = ORG_A) {
  return {
    storeId,
    organizationId,
    observedFrom: FROM,
    observedUntil: AS_OF,
    hasObservationWindow: true,
    login: login(),
    administrativeAudit: admin(),
  };
}

function fixture(
  twoStores = false,
  individual = false,
) {
  const rows = [row(STORE_A)];

  if (twoStores) {
    rows.push(row(STORE_B));
  }

  rows[0].login = login({
    eventRecords: 4,
    otpValidateFailedRecords: 2,
    otpValidateSucceededRecords: 1,
    sessionStartedRecords: 1,
    recordsWithOtpReference: 4,
    distinctScopedOtpReferences: 2,
    repeatedFailedOtpReferenceGroups: 1,
  });

  rows[0].administrativeAudit = admin({
    eventRecords: 1,
    distinctOperationIds: 1,
    successRecords: 1,
    accountCreatedSuccessRecords: 1,
  });

  if (twoStores) {
    rows[1].administrativeAudit = admin({
      eventRecords: 1,
      distinctOperationIds: 1,
      successRecords: 1,
      storeReactivateSuccessRecords: 1,
    });
  }

  const storeAudit = addCounts(
    ADMIN,
    rows.map(r => r.administrativeAudit),
  );

  const unattributed = admin({
    eventRecords: 1,
    distinctOperationIds: 1,
    startedRecords: 1,
  });

  const allIncluded = addCounts(
    ADMIN,
    [storeAudit, unattributed],
  );

  // The unattributed start belongs to an operation
  // already counted in the store-attributed records.
  allIncluded.distinctOperationIds =
    storeAudit.distinctOperationIds;

  const m = membership({
    membershipRecords: 3,
    activeRecords: 2,
    inactiveRecords: 1,
  });

  return {
    base: {
      scope: individual
        ? { kind: "store", storeId: STORE_A }
        : globalScope,

      asOf: AS_OF,
      eligibleStoreCount: rows.length,

      perStore: rows.map(r => ({
        storeId: r.storeId,
        organizationId: r.organizationId,
        observedFrom: r.observedFrom,
        observedUntil: r.observedUntil,
      })),
    },

    expectedWindow: true,
    currentObservedAt: CURRENT,

    global: {
      hasObservationWindow: true,

      login: addCounts(
        LOGIN,
        rows.map(r => r.login),
      ),

      administrativeAudit: storeAudit,
    },

    perStore: rows,

    globalOnlyAudit: individual
      ? null
      : {
          hasRequestedPeriodWindow: true,
          organizationOnly: admin(),
          unattributed,
          invalidScope: admin(),
          allIncludedAdministrativeAudit: allIncluded,
        },

    organizationMemberships: {
      eligibleOrganizationCount: 1,
      organizationsWithMembershipRecords: 1,
      totals: { ...m },

      perOrganization: [
        {
          organizationId: ORG_A,
          eligibleStoreCount: rows.length,
          counts: { ...m },
        },
      ],
    },

    deferredMetrics: deferred(),
  };
}

function validate(f) {
  return validateSecurityEvidence(
    f.base,
    f.expectedWindow,
    f.currentObservedAt,
    f.global,
    f.perStore,
    f.globalOnlyAudit,
    f.organizationMemberships,
    f.deferredMetrics,
  );
}

function makeNoHistory(f) {
  for (const r of f.perStore) {
    r.observedFrom = AS_OF;
    r.observedUntil = FROM;
    r.hasObservationWindow = false;
    r.login = login();
    r.administrativeAudit = admin();
  }

  for (const r of f.base.perStore) {
    r.observedFrom = AS_OF;
    r.observedUntil = FROM;
  }

  f.global.hasObservationWindow = false;
  f.global.login = login();
  f.global.administrativeAudit = admin();

  if (f.globalOnlyAudit) {
    f.globalOnlyAudit.allIncludedAdministrativeAudit =
      admin({
        eventRecords: 1,
        distinctOperationIds: 1,
        startedRecords: 1,
      });
  }

  return f;
}

test("fixed security metric and four RPC parameters", () => {
  const result = prepareSecuritySnapshot(
    globalScope,
    today,
    clock,
  );

  assert.deepEqual(
    [...SECURITY_METRIC_IDS],
    ["diagnostic_occurrences"],
  );

  assert.deepEqual(result.rpcArgs, {
    p_store_id: null,
    p_start_date: "2026-11-30",
    p_end_date_exclusive: "2026-12-01",
    p_as_of: AS_OF,
  });

  assert.equal(Object.isFrozen(result.rpcArgs), true);
});

test("individual all time uses canonical store scope", () => {
  const result = prepareSecuritySnapshot(
    { kind: "store", storeId: STORE_A },
    { preset: "all_time" },
    clock,
  );

  assert.equal(result.rpcArgs.p_store_id, STORE_A);
  assert.equal(result.rpcArgs.p_start_date, null);
});

test("invalid scope and invalid clock rejected", () => {
  assert.throws(() =>
    prepareSecuritySnapshot(
      { kind: "unknown" },
      today,
      clock,
    ),
  );

  assert.throws(() =>
    prepareSecuritySnapshot(
      globalScope,
      today,
      new Date("invalid"),
    ),
  );
});

test("valid recorded evidence is immutable", () => {
  const f = fixture();
  const before = JSON.stringify(f);
  const result = validate(f);

  assert.equal(result.global.login.eventRecords, 4);

  assert.equal(
    result.globalOnlyAudit
      .allIncludedAdministrativeAudit.eventRecords,
    2,
  );

  assert.equal(
    result.globalOnlyAudit
      .allIncludedAdministrativeAudit.distinctOperationIds,
    1,
  );

  assert.equal(JSON.stringify(f), before);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.global.login), true);

  assert.equal(
    Object.isFrozen(result.organizationMemberships.perOrganization),
    true,
  );

  assert.equal(
    Object.isFrozen(result.deferredMetrics.securityIncidents),
    true,
  );
});

test("two stores in same organization count memberships once", () => {
  const result = validate(fixture(true));

  assert.equal(result.perStore.length, 2);

  assert.equal(
    result.organizationMemberships.eligibleOrganizationCount,
    1,
  );

  assert.equal(
    result.organizationMemberships.perOrganization[0]
      .eligibleStoreCount,
    2,
  );

  assert.equal(
    result.organizationMemberships.totals.membershipRecords,
    3,
  );
});

test("one operation spanning two stores may deduplicate", () => {
  const f = fixture(true);

  f.global.administrativeAudit.distinctOperationIds = 1;

  f.globalOnlyAudit
    .allIncludedAdministrativeAudit.distinctOperationIds = 1;

  const result = validate(f);

  assert.equal(
    result.global.administrativeAudit.distinctOperationIds,
    1,
  );
});

test("individual response exposes no global-only audit", () => {
  const result = validate(fixture(false, true));
  assert.equal(result.globalOnlyAudit, null);
});

test("precreation history is empty while current membership remains", () => {
  const result = validate(
    makeNoHistory(fixture(false, true)),
  );

  assert.equal(result.global.hasObservationWindow, false);
  assert.equal(result.global.login.eventRecords, 0);

  assert.equal(
    result.organizationMemberships.totals.membershipRecords,
    3,
  );
});

test("global-only audit can exist without store observation", () => {
  const result = validate(makeNoHistory(fixture()));

  assert.equal(result.global.hasObservationWindow, false);

  assert.equal(
    result.globalOnlyAudit.unattributed.eventRecords,
    1,
  );
});

test("empty eligible store population preserves global-only audit", () => {
  const f = fixture();

  f.base.eligibleStoreCount = 0;
  f.base.perStore = [];
  f.perStore = [];

  f.global = {
    hasObservationWindow: false,
    login: login(),
    administrativeAudit: admin(),
  };

  f.globalOnlyAudit.allIncludedAdministrativeAudit =
    { ...f.globalOnlyAudit.unattributed };

  f.organizationMemberships = {
    eligibleOrganizationCount: 0,
    organizationsWithMembershipRecords: 0,
    totals: membership(),
    perOrganization: [],
  };

  const result = validate(f);

  assert.equal(result.perStore.length, 0);

  assert.equal(
    result.globalOnlyAudit
      .allIncludedAdministrativeAudit.eventRecords,
    1,
  );
});

test("two distinct organizations aggregate independently", () => {
  const f = fixture(true);

  f.base.perStore[1].organizationId = ORG_B;
  f.perStore[1].organizationId = ORG_B;

  const orgs = f.organizationMemberships;

  orgs.eligibleOrganizationCount = 2;
  orgs.organizationsWithMembershipRecords = 2;
  orgs.perOrganization[0].eligibleStoreCount = 1;

  orgs.perOrganization.push({
    organizationId: ORG_B,
    eligibleStoreCount: 1,
    counts: membership({
      membershipRecords: 1,
      inactiveRecords: 1,
    }),
  });

  orgs.totals = membership({
    membershipRecords: 4,
    activeRecords: 2,
    inactiveRecords: 2,
  });

  const result = validate(f);

  assert.equal(
    result.organizationMemberships.totals.membershipRecords,
    4,
  );
});

test("full adapter delegates to central snapshot validation", () => {
  const f = fixture();

  const raw = {
    schemaVersion: 1,
    nucleusId: "security",

    base: {
      schemaVersion: 1,
      timezone: "America/Sao_Paulo",
      asOf: AS_OF,
      scope: globalScope,

      period: {
        startDate: "2026-11-30",
        endDateExclusive: "2026-12-01",
      },

      inventory: {
        complete: true,
        stores: [
          {
            storeId: STORE_A,
            organizationId: ORG_A,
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
              storeId: STORE_A,
              organizationId: ORG_A,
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

    currentObservedAt: f.currentObservedAt,
    global: f.global,
    perStore: f.perStore,
    globalOnlyAudit: f.globalOnlyAudit,
    organizationMemberships: f.organizationMemberships,
    deferredMetrics: f.deferredMetrics,
  };

  const result = adaptSecuritySnapshot(
    globalScope,
    today,
    clock,
    raw,
  );

  assert.equal(result.nucleusId, "security");
  assert.equal(result.base.eligibleStoreCount, 1);

  assert.equal(
    result.base.sourceLimitations.diagnostic_occurrences,
    "CAPTURED_INCIDENTS_ONLY",
  );

  assert.equal(
    result.global.login.eventRecords,
    4,
  );

  assert.throws(() =>
    adaptSecuritySnapshot(
      globalScope,
      today,
      clock,
      { ...raw, rawCredentials: "forbidden" },
    ),
    /INVALID_SECURITY_SNAPSHOT/,
  );

  const invalidBase = structuredClone(raw);
  invalidBase.base.inventory.complete = false;

  assert.throws(() =>
    adaptSecuritySnapshot(
      globalScope,
      today,
      clock,
      invalidBase,
    ),
  );
});

const negativeCases = [
  [
    "negative login count",
    f => { f.perStore[0].login.eventRecords = -1; },
  ],
  [
    "fractional login count",
    f => { f.perStore[0].login.eventRecords = 1.5; },
  ],
  [
    "unsafe integer",
    f => {
      f.perStore[0].login.eventRecords =
        Number.MAX_SAFE_INTEGER + 1;
    },
  ],
  [
    "numeric string",
    f => { f.perStore[0].login.eventRecords = "4"; },
  ],
  [
    "null count",
    f => { f.perStore[0].login.eventRecords = null; },
  ],
  [
    "unexpected login field",
    f => { f.perStore[0].login.otpHash = "forbidden"; },
  ],
  [
    "missing login field",
    f => { delete f.perStore[0].login.otpExpiredRecords; },
  ],
  [
    "login partition mismatch",
    f => { f.perStore[0].login.otpSentRecords++; },
  ],
  [
    "OTP reference exceeds records",
    f => { f.perStore[0].login.recordsWithOtpReference = 5; },
  ],
  [
    "distinct OTP references exceed referenced records",
    f => {
      f.perStore[0].login.distinctScopedOtpReferences = 5;
    },
  ],
  [
    "recurrence exceeds number of failed events",
    f => {
      f.perStore[0].login.repeatedFailedOtpReferenceGroups = 2;
    },
  ],
  [
    "referenced records without distinct references",
    f => {
      f.perStore[0].login.distinctScopedOtpReferences = 0;
      f.perStore[0].login.repeatedFailedOtpReferenceGroups = 0;
    },
  ],
  [
    "administrative outcome partition",
    f => { f.perStore[0].administrativeAudit.failedRecords++; },
  ],
  [
    "administrative successful action partition",
    f => {
      f.perStore[0].administrativeAudit
        .whatsappPinRevealSuccessRecords++;
    },
  ],
  [
    "operation count exceeds event count",
    f => {
      f.perStore[0].administrativeAudit.distinctOperationIds = 2;
    },
  ],
  [
    "nonempty audit without operation ID count",
    f => {
      f.perStore[0].administrativeAudit.distinctOperationIds = 0;
    },
  ],
  [
    "unknown store",
    f => { f.perStore[0].storeId = STORE_B; },
  ],
  [
    "organization mismatch",
    f => { f.perStore[0].organizationId = ORG_B; },
  ],
  [
    "missing store",
    f => { f.perStore = []; },
  ],
  [
    "duplicate store",
    f => { f.perStore[1] = structuredClone(f.perStore[0]); },
    true,
  ],
  [
    "microsecond boundary mismatch",
    f => {
      f.perStore[0].observedFrom =
        "2026-11-30T03:00:00.000001Z";
    },
  ],
  [
    "current clock precedes reference",
    f => {
      f.currentObservedAt = "2026-11-30T18:59:59.999999Z";
    },
  ],
  [
    "invalid calendar date",
    f => { f.currentObservedAt = "2026-11-31T19:00:00Z"; },
  ],
  [
    "incorrect store observation flag",
    f => { f.perStore[0].hasObservationWindow = false; },
  ],
  [
    "incorrect global observation flag",
    f => { f.global.hasObservationWindow = false; },
  ],
  [
    "global login aggregation mismatch",
    f => {
      f.global.login.eventRecords++;
      f.global.login.otpSentRecords++;
    },
  ],
  [
    "global audit aggregation mismatch",
    f => {
      f.global.administrativeAudit.eventRecords++;
      f.global.administrativeAudit.startedRecords++;
    },
  ],
  [
    "distinct union exceeds sum of store subsets",
    f => {
      f.global.administrativeAudit.distinctOperationIds = 2;
      f.global.administrativeAudit.eventRecords = 2;
      f.global.administrativeAudit.startedRecords = 1;
    },
  ],
  [
    "incorrect requested global window",
    f => {
      f.globalOnlyAudit.hasRequestedPeriodWindow = false;
    },
  ],
  [
    "missing global-only audit",
    f => { f.globalOnlyAudit = null; },
  ],
  [
    "global audit leaked to individual",
    f => {
      f.base.scope = {
        kind: "store",
        storeId: STORE_A,
      };
    },
  ],
  [
    "invalid global union event count",
    f => {
      const a =
        f.globalOnlyAudit.allIncludedAdministrativeAudit;

      a.eventRecords++;
      a.startedRecords++;
    },
  ],
  [
    "global union distinct count below subset",
    f => {
      f.globalOnlyAudit
        .allIncludedAdministrativeAudit.distinctOperationIds = 1;

      f.global.administrativeAudit.distinctOperationIds = 2;
    },
    true,
  ],
  [
    "organization count multiplied by stores",
    f => {
      f.organizationMemberships.eligibleOrganizationCount = 2;
    },
    true,
  ],
  [
    "duplicate organization row",
    f => {
      f.organizationMemberships.perOrganization.push(
        structuredClone(
          f.organizationMemberships.perOrganization[0],
        ),
      );
    },
    true,
  ],
  [
    "incorrect organization store cardinality",
    f => {
      f.organizationMemberships.perOrganization[0]
        .eligibleStoreCount = 2;
    },
  ],
  [
    "membership state partition mismatch",
    f => {
      f.organizationMemberships.perOrganization[0]
        .counts.activeRecords++;
    },
  ],
  [
    "membership global total mismatch",
    f => {
      f.organizationMemberships.totals.membershipRecords++;
      f.organizationMemberships.totals.inactiveRecords++;
    },
  ],
  [
    "incorrect organization coverage",
    f => {
      f.organizationMemberships
        .organizationsWithMembershipRecords = 0;
    },
  ],
  [
    "deferred metric converted to zero",
    f => { f.deferredMetrics.securityIncidents.value = 0; },
  ],
  [
    "deferred metric marked available",
    f => {
      f.deferredMetrics.securityIncidents.availability =
        "available";
    },
  ],
  [
    "incorrect deferred reason",
    f => {
      f.deferredMetrics.confirmedCrossStoreViolations.reason =
        "NO_DATA";
    },
  ],
  [
    "missing deferred indicator",
    f => { delete f.deferredMetrics.rowLevelSecurityViolations; },
  ],
  [
    "unexpected deferred indicator",
    f => { f.deferredMetrics.extra = {}; },
  ],
  [
    "forbidden user identifier on store evidence",
    f => { f.perStore[0].userId = "forbidden"; },
  ],
];

for (const [label, mutate, twoStores] of negativeCases) {
  test("rejects " + label, () => {
    const f = fixture(twoStores === true);

    mutate(f);

    assert.throws(
      () => validate(f),
      /INVALID_SECURITY_SNAPSHOT/,
    );
  });
}

test("rejects historical evidence before store creation", () => {
  const f = makeNoHistory(fixture(false, true));

  f.perStore[0].login = login({
    eventRecords: 1,
    requestOtpRecords: 1,
  });

  assert.throws(
    () => validate(f),
    /NONZERO_WITHOUT_WINDOW/,
  );
});

test("rejects global-only events in an empty requested window", () => {
  const f = makeNoHistory(fixture());

  f.expectedWindow = false;
  f.globalOnlyAudit.hasRequestedPeriodWindow = false;

  assert.throws(
    () => validate(f),
    /NONZERO_WITHOUT_WINDOW/,
  );
});
