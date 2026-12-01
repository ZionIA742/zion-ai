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
  SECURITY_LOGIN_FIELDS: LOGIN,
  SECURITY_ADMIN_AUDIT_FIELDS: ADMIN,
  SECURITY_MEMBERSHIP_FIELDS: MEMBERSHIP,
  SECURITY_DEFERRED_REASONS: DEFERRED,
  validateSecurityEvidence,
  adaptSecuritySnapshot,
} = require(
  "./zion-admin-intelligence-security-snapshot.ts"
);

const {
  analyzeSecurity,
} = require(
  "./zion-admin-intelligence-security-analysis.ts"
);

const STORE_A =
  "11111111-1111-4111-8111-111111111111";

const STORE_B =
  "22222222-2222-4222-8222-222222222222";

const ORG =
  "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const AS_OF =
  "2026-11-30T19:00:00.000Z";

const CURRENT =
  "2026-11-30T19:00:00.000001Z";

const FROM =
  "2026-11-30T03:00:00.000Z";

const scope = { kind: "global" };
const period = { preset: "today" };
const clock = new Date(AS_OF);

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

function add(keys, rows) {
  return Object.fromEntries(
    keys.map(key => [
      key,
      rows.reduce(
        (sum, row) => sum + row[key],
        0,
      ),
    ]),
  );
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

function store(storeId, loginCounts, adminCounts) {
  return {
    storeId,
    organizationId: ORG,
    observedFrom: FROM,
    observedUntil: AS_OF,
    hasObservationWindow: true,
    login: loginCounts,
    administrativeAudit: adminCounts,
  };
}

function rawFixture(individual = false) {
  const rows = [
    store(
      STORE_A,
      login({
        eventRecords: 12,
        requestOtpRecords: 1,
        otpSentRecords: 2,
        otpValidateFailedRecords: 4,
        otpValidateSucceededRecords: 2,
        sessionStartedRecords: 1,
        sessionEndedRecords: 2,
        recordsWithOtpReference: 10,
        distinctScopedOtpReferences: 4,
        repeatedFailedOtpReferenceGroups: 2,
      }),
      admin({
        eventRecords: 3,
        distinctOperationIds: 2,
        startedRecords: 1,
        successRecords: 1,
        failedRecords: 1,
        accountAccessBlockSuccessRecords: 1,
      }),
    ),
  ];

  if (!individual) {
    rows.push(
      store(
        STORE_B,
        login({
          eventRecords: 2,
          requestOtpRecords: 1,
          otpValidateSucceededRecords: 1,
          recordsWithOtpReference: 2,
          distinctScopedOtpReferences: 1,
        }),
        admin({
          eventRecords: 2,
          distinctOperationIds: 2,
          successRecords: 1,
          deniedRecords: 1,
          storeSuspendSuccessRecords: 1,
        }),
      ),
    );
  }

  const storeAudit = add(
    ADMIN,
    rows.map(row => row.administrativeAudit),
  );

  if (!individual) {
    storeAudit.distinctOperationIds = 3;
  }

  const organizationOnly = admin({
    eventRecords: 2,
    distinctOperationIds: 1,
    startedRecords: 1,
    successRecords: 1,
    accountAccessReactivateSuccessRecords: 1,
  });

  const unattributed = admin({
    eventRecords: 1,
    distinctOperationIds: 1,
    startedRecords: 1,
  });

  const invalidScope = admin({
    eventRecords: 1,
    distinctOperationIds: 1,
    failedRecords: 1,
  });

  const allIncluded = add(
    ADMIN,
    [
      storeAudit,
      organizationOnly,
      unattributed,
      invalidScope,
    ],
  );

  allIncluded.distinctOperationIds = 5;

  const m = membership({
    membershipRecords: 3,
    activeRecords: 2,
    inactiveRecords: 1,
    excludedTimestampRecords: 1,
  });

  return {
    schemaVersion: 1,
    nucleusId: "security",

    base: {
      schemaVersion: 1,
      timezone: "America/Sao_Paulo",
      asOf: AS_OF,

      scope: individual
        ? { kind: "store", storeId: STORE_A }
        : scope,

      period: {
        startDate: "2026-11-30",
        endDateExclusive: "2026-12-01",
      },

      inventory: {
        complete: true,

        stores: rows.map(row => ({
          storeId: row.storeId,
          organizationId: ORG,
          createdAt: "2026-11-01T12:00:00.000Z",
        })),
      },

      selectedStoreCount: rows.length,
      eligibleStoreCount: rows.length,

      batches: [
        {
          schemaVersion: 1,
          timezone: "America/Sao_Paulo",
          asOf: AS_OF,

          cells: rows.map(row => ({
            storeId: row.storeId,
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
          })),
        },
      ],
    },

    currentObservedAt: CURRENT,

    global: {
      hasObservationWindow: true,

      login: add(
        LOGIN,
        rows.map(row => row.login),
      ),

      administrativeAudit: storeAudit,
    },

    perStore: rows,

    globalOnlyAudit: individual
      ? null
      : {
          hasRequestedPeriodWindow: true,
          organizationOnly,
          unattributed,
          invalidScope,
          allIncludedAdministrativeAudit: allIncluded,
        },

    organizationMemberships: {
      eligibleOrganizationCount: 1,
      organizationsWithMembershipRecords: 1,
      totals: { ...m },

      perOrganization: [
        {
          organizationId: ORG,
          eligibleStoreCount: rows.length,
          counts: { ...m },
        },
      ],
    },

    deferredMetrics: deferred(),
  };
}

function snapshot(individual = false) {
  const raw = rawFixture(individual);

  return adaptSecuritySnapshot(
    raw.base.scope,
    period,
    clock,
    raw,
  );
}

function analyzed(individual = false) {
  return analyzeSecurity(
    snapshot(individual),
  );
}

/**
 * Synthetic complementary-evidence fixtures for
 * empty windows and empty populations.
 *
 * This helper is not a substitute for the full
 * central snapshot validation tests.
 */
function syntheticWithoutHistory(
  {
    individual = false,
    empty = false,
    requestedWindow = true,
  } = {},
) {
  const original = snapshot(individual);
  const raw = rawFixture(individual);

  const base = {
    ...original.base,

    perStore: original.base.perStore.map(row => ({
      ...row,
      observedFrom: AS_OF,
      observedUntil: FROM,
    })),
  };

  raw.perStore = raw.perStore.map(row => ({
    ...row,
    observedFrom: AS_OF,
    observedUntil: FROM,
    hasObservationWindow: false,
    login: login(),
    administrativeAudit: admin(),
  }));

  raw.global = {
    hasObservationWindow: false,
    login: login(),
    administrativeAudit: admin(),
  };

  if (raw.globalOnlyAudit !== null) {
    const g = raw.globalOnlyAudit;

    g.hasRequestedPeriodWindow = requestedWindow;

    if (!requestedWindow) {
      g.organizationOnly = admin();
      g.unattributed = admin();
      g.invalidScope = admin();
    }

    g.allIncludedAdministrativeAudit = add(
      ADMIN,
      [
        g.organizationOnly,
        g.unattributed,
        g.invalidScope,
      ],
    );
  }

  if (empty) {
    base.selectedStoreCount = 0;
    base.eligibleStoreCount = 0;
    base.perStore = [];
    raw.perStore = [];

    raw.organizationMemberships = {
      eligibleOrganizationCount: 0,
      organizationsWithMembershipRecords: 0,
      totals: membership(),
      perOrganization: [],
    };
  }

  const evidence = validateSecurityEvidence(
    base,
    requestedWindow,
    CURRENT,
    raw.global,
    raw.perStore,
    raw.globalOnlyAudit,
    raw.organizationMemberships,
    raw.deferredMetrics,
  );

  return {
    schemaVersion: 1,
    nucleusId: "security",
    base,
    ...evidence,
  };
}

function value(metric, expected) {
  assert.equal(metric.availability, "partial");

  assert.ok(
    Math.abs(metric.value - expected) < 1e-9,
  );
}

function unavailable(metric, reason) {
  assert.deepEqual(metric, {
    value: null,
    availability: "unavailable",
    reason,
  });
}

test("01 full canonical security integration", () => {
  const a = analyzed();

  assert.equal(a.schemaVersion, 1);
  assert.equal(a.nucleusId, "security");
  assert.equal(a.eligibleStoreCount, 2);
  assert.equal(a.observedPopulation, 2);
  assert.equal(a.currentObservedPopulation, 2);
  assert.equal(a.currentObservedAt, CURRENT);
  assert.equal(a.asOf, AS_OF);
});

test("02 all login counts preserved", () => {
  const s = snapshot();
  const a = analyzeSecurity(s);

  for (const key of LOGIN) {
    value(
      a.global.login.counts[key],
      s.global.login[key],
    );
  }
});

test("03 validation count uses only validation events", () => {
  const a = analyzed();

  value(
    a.global.login.recordedValidationEvents,
    7,
  );
});

test("04 failure ratio is pooled not mean of stores", () => {
  const a = analyzed();

  value(
    a.global.login.validationFailureRecordSharePercent,
    4 / 7 * 100,
  );

  value(
    a.perStore[0].login.validationFailureRecordSharePercent,
    4 / 6 * 100,
  );
});

test("05 successful validation record share", () => {
  value(
    analyzed().global.login
      .validationSuccessRecordSharePercent,
    3 / 7 * 100,
  );
});

test("06 OTP reference record coverage", () => {
  value(
    analyzed().global.login
      .otpReferenceRecordCoveragePercent,
    12 / 14 * 100,
  );
});

test("07 repeated OTP reference share", () => {
  const a = analyzed();

  value(
    a.global.login
      .repeatedFailureReferenceSharePercent,
    2 / 5 * 100,
  );

  assert.match(
    a.sourcePolicy.otpRecurrence,
    /NOT_CONFIRMED_ATTACKS/,
  );
});

test("08 login event distribution totals 100", () => {
  const metrics = Object.values(
    analyzed().global.login
      .eventTypeDistributionPercent,
  );

  assert.equal(metrics.length, 11);

  const total = metrics.reduce(
    (sum, metric) => sum + metric.value,
    0,
  );

  assert.ok(Math.abs(total - 100) < 1e-9);
});

test("09 all administrative counts preserved", () => {
  const s = snapshot();
  const a = analyzeSecurity(s);

  for (const key of ADMIN) {
    value(
      a.global.administrativeAudit.counts[key],
      s.global.administrativeAudit[key],
    );
  }
});

test("10 store operation union is not summed", () => {
  const a = analyzed();

  value(
    a.global.administrativeAudit
      .counts.distinctOperationIds,
    3,
  );

  assert.equal(
    a.perStore.reduce(
      (sum, row) =>
        sum +
        row.administrativeAudit
          .counts.distinctOperationIds.value,
      0,
    ),
    4,
  );
});

test("11 global audit union preserves SQL distinct count", () => {
  const a = analyzed();

  value(
    a.globalOnlyAudit
      .allIncludedAdministrativeAudit
      .counts.distinctOperationIds,
    5,
  );

  value(
    a.globalOnlyAudit
      .allIncludedAdministrativeAudit
      .counts.eventRecords,
    9,
  );
});

test("12 terminal record count excludes started records", () => {
  const a = analyzed();

  value(
    a.globalOnlyAudit
      .allIncludedAdministrativeAudit
      .recordedTerminalEvents,
    6,
  );
});

test("13 terminal success share is record based", () => {
  const metric = analyzed()
    .globalOnlyAudit
    .allIncludedAdministrativeAudit
    .terminalSuccessRecordSharePercent;

  value(metric, 50);

  assert.match(
    metric.reason,
    /NOT_OPERATIONS/,
  );
});

test("14 terminal failure record share", () => {
  value(
    analyzed()
      .globalOnlyAudit
      .allIncludedAdministrativeAudit
      .terminalFailureRecordSharePercent,
    2 / 6 * 100,
  );
});

test("15 terminal denial record share", () => {
  value(
    analyzed()
      .globalOnlyAudit
      .allIncludedAdministrativeAudit
      .terminalDenialRecordSharePercent,
    1 / 6 * 100,
  );
});

test("16 administrative attribution distribution", () => {
  const d = analyzed()
    .globalOnlyAudit
    .attributionDistributionPercent;

  value(d.storeAttributed, 5 / 9 * 100);
  value(d.organizationOnly, 2 / 9 * 100);
  value(d.unattributed, 1 / 9 * 100);
  value(d.invalidScope, 1 / 9 * 100);
});

test("17 successful actions partition", () => {
  const d = analyzed()
    .globalOnlyAudit
    .allIncludedAdministrativeAudit
    .successfulActionDistributionPercent;

  assert.equal(Object.keys(d).length, 9);

  value(
    d.accountAccessBlockSuccessRecords,
    100 / 3,
  );

  value(
    d.accountAccessReactivateSuccessRecords,
    100 / 3,
  );

  value(
    d.storeSuspendSuccessRecords,
    100 / 3,
  );
});

test("18 observed zero remains a partial zero", () => {
  const metric = analyzed()
    .global.login.counts.otpBlockedRecords;

  value(metric, 0);

  assert.equal(
    metric.reason,
    "RECORDED_STORE_LOGIN_EVENTS_ONLY",
  );
});

test("19 missing terminal denominator is unavailable", () => {
  const metric = analyzed()
    .globalOnlyAudit.unattributed
    .terminalSuccessRecordSharePercent;

  unavailable(
    metric,
    "NO_ELIGIBLE_DENOMINATOR",
  );
});

test("20 memberships not duplicated across stores", () => {
  const m = analyzed().organizationMemberships;

  assert.equal(m.eligibleOrganizationCount, 1);
  assert.equal(m.perOrganization.length, 1);
  assert.equal(m.perOrganization[0].eligibleStoreCount, 2);

  value(
    m.totals.counts.membershipRecords,
    3,
  );
});

test("21 membership shares use included records", () => {
  const m = analyzed()
    .organizationMemberships.totals
    .stateDistributionPercent;

  value(m.activeRecords, 2 / 3 * 100);
  value(m.inactiveRecords, 1 / 3 * 100);
  value(m.unknownStateRecords, 0);
});

test("22 excluded timestamps remain separate", () => {
  const m = analyzed()
    .organizationMemberships.totals.counts;

  value(m.excludedTimestampRecords, 1);
  value(m.membershipRecords, 3);
});

test("23 organizational record coverage", () => {
  value(
    analyzed()
      .organizationMemberships
      .organizationMembershipRecordCoveragePercent,
    100,
  );
});

test("24 individual has no global-only audit", () => {
  const a = analyzed(true);

  assert.equal(a.globalOnlyAudit, null);
  assert.equal(a.perStore.length, 1);
  assert.equal(a.perStore[0].storeId, STORE_A);

  assert.equal(
    Object.hasOwn(
      a.perStore[0],
      "organizationMemberships",
    ),
    false,
  );
});

test("25 history before creation is unavailable but membership current", () => {
  const a = analyzeSecurity(
    syntheticWithoutHistory({
      individual: true,
    }),
  );

  unavailable(
    a.global.login.counts.eventRecords,
    "NO_OBSERVATION_WINDOW",
  );

  unavailable(
    a.global.administrativeAudit.counts.eventRecords,
    "NO_OBSERVATION_WINDOW",
  );

  assert.equal(a.observedPopulation, 0);
  assert.equal(a.currentObservedPopulation, 1);

  value(
    a.organizationMemberships
      .totals.counts.membershipRecords,
    3,
  );
});

test("26 global evidence survives empty store population", () => {
  const a = analyzeSecurity(
    syntheticWithoutHistory({
      empty: true,
    }),
  );

  assert.equal(a.eligibleStoreCount, 0);

  unavailable(
    a.global.login.counts.eventRecords,
    "NO_OBSERVATION_WINDOW",
  );

  value(
    a.globalOnlyAudit
      .allIncludedAdministrativeAudit
      .counts.eventRecords,
    4,
  );

  unavailable(
    a.organizationMemberships
      .totals.counts.membershipRecords,
    "NO_ELIGIBLE_ORGANIZATIONS",
  );
});

test("27 empty requested global period is unavailable", () => {
  const a = analyzeSecurity(
    syntheticWithoutHistory({
      requestedWindow: false,
    }),
  );

  unavailable(
    a.globalOnlyAudit
      .allIncludedAdministrativeAudit
      .counts.eventRecords,
    "NO_REQUESTED_PERIOD_WINDOW",
  );
});

test("28 deferred metrics and diagnostic limitations preserved", () => {
  const a = analyzed();

  assert.deepEqual(
    a.deferredMetrics,
    deferred(),
  );

  assert.equal(
    Object.keys(a.deferredMetrics).length,
    8,
  );

  assert.equal(
    a.canonicalSourceLimitations
      .diagnostic_occurrences,
    "CAPTURED_INCIDENTS_ONLY",
  );

  assert.match(
    a.sourcePolicy.diagnostics,
    /NOT_SECURITY_INCIDENTS/,
  );
});

test("29 input preserved and analytical result frozen", () => {
  const s = snapshot();
  const before = JSON.stringify(s);
  const a = analyzeSecurity(s);

  assert.equal(JSON.stringify(s), before);
  assert.equal(Object.isFrozen(a), true);
  assert.equal(Object.isFrozen(a.perStore), true);

  assert.equal(
    Object.isFrozen(
      a.global.login.counts.eventRecords,
    ),
    true,
  );

  assert.equal(
    Object.isFrozen(
      a.organizationMemberships.perOrganization,
    ),
    true,
  );
});

test("30 population or scope mismatch fails closed", () => {
  const s = snapshot();

  assert.throws(
    () => analyzeSecurity({
      ...s,
      perStore: [],
    }),
    /SECURITY_ANALYSIS_POPULATION_MISMATCH/,
  );

  assert.throws(
    () => analyzeSecurity({
      ...s,
      globalOnlyAudit: null,
    }),
    /SECURITY_ANALYSIS_GLOBAL_SCOPE_MISMATCH/,
  );
});
