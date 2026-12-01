import {
  adaptIntelligenceSnapshot,
  prepareIntelligenceSnapshot,
} from "./zion-admin-intelligence-snapshot";

import {
  getComparisonLocalDate,
} from "./zion-admin-comparison-engine";

export const SECURITY_METRIC_IDS = Object.freeze([
  "diagnostic_occurrences",
] as const);

export const SECURITY_LOGIN_FIELDS = Object.freeze([
  "eventRecords",
  "requestOtpRecords",
  "otpSentRecords",
  "otpValidateFailedRecords",
  "otpValidateSucceededRecords",
  "otpExpiredRecords",
  "otpBlockedRecords",
  "resendBlockedRecords",
  "otpResentRecords",
  "sessionStartedRecords",
  "sessionEndedRecords",
  "otherEventRecords",
  "recordsWithOtpReference",
  "distinctScopedOtpReferences",
  "repeatedFailedOtpReferenceGroups",
] as const);

export const SECURITY_ADMIN_AUDIT_FIELDS = Object.freeze([
  "eventRecords",
  "distinctOperationIds",
  "startedRecords",
  "successRecords",
  "failedRecords",
  "deniedRecords",
  "otherOutcomeRecords",
  "accountCreatedSuccessRecords",
  "firstAccessResendSuccessRecords",
  "accountAccessBlockSuccessRecords",
  "accountAccessReactivateSuccessRecords",
  "storeSuspendSuccessRecords",
  "storeReactivateSuccessRecords",
  "whatsappPinListSuccessRecords",
  "whatsappPinRevealSuccessRecords",
  "otherActionSuccessRecords",
] as const);

export const SECURITY_MEMBERSHIP_FIELDS = Object.freeze([
  "membershipRecords",
  "activeRecords",
  "inactiveRecords",
  "unknownStateRecords",
  "excludedTimestampRecords",
] as const);

export const SECURITY_DEFERRED_REASONS = Object.freeze({
  securityIncidents:
    "NO_CANONICAL_SECURITY_CLASSIFICATION",

  securityIncidentSeverityDistribution:
    "NO_CANONICAL_SECURITY_CLASSIFICATION",

  confirmedCrossStoreViolations:
    "P19A_SECURITY_AUTHORITY_PENDING",

  unauthorizedAccessAttempts:
    "NO_COMPLETE_ACCESS_DENIAL_TELEMETRY",

  currentAuthenticationCoveragePercent:
    "NO_VERIFIED_AUTHENTICATION_COVERAGE",

  effectiveAccessViolations:
    "P19A_SECURITY_AUTHORITY_PENDING",

  rowLevelSecurityViolations:
    "P19A_SECURITY_AUTHORITY_PENDING",

  credentialExposureIncidents:
    "NO_CANONICAL_CREDENTIAL_EXPOSURE_EVIDENCE",
} as const);

export type SecurityDeferredMetricId =
  keyof typeof SECURITY_DEFERRED_REASONS;

type DeferredMetric = Readonly<{
  value: null;
  availability: "unavailable";
  reason: typeof SECURITY_DEFERRED_REASONS[
    SecurityDeferredMetricId
  ];
}>;

export type SecurityLoginEvidence = Readonly<
  Record<typeof SECURITY_LOGIN_FIELDS[number], number>
>;

export type SecurityAdminAuditEvidence = Readonly<
  Record<typeof SECURITY_ADMIN_AUDIT_FIELDS[number], number>
>;

export type SecurityMembershipEvidence = Readonly<
  Record<typeof SECURITY_MEMBERSHIP_FIELDS[number], number>
>;

type BaseSnapshot =
  ReturnType<typeof adaptIntelligenceSnapshot>;

type EvidenceBase = Pick<
  BaseSnapshot,
  "scope" | "asOf" | "eligibleStoreCount" | "perStore"
>;

function invalid(reason: string): never {
  throw new Error(
    "INVALID_SECURITY_SNAPSHOT:" + reason,
  );
}

function record(
  input: unknown,
  keys: readonly string[],
  label: string,
): Record<string, unknown> {
  if (
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input) ||
    Object.keys(input).length !== keys.length ||
    !keys.every(key =>
      Object.prototype.hasOwnProperty.call(input, key),
    )
  ) {
    return invalid(label + "_SHAPE");
  }

  return input as Record<string, unknown>;
}

function count(input: unknown, label: string): number {
  if (
    typeof input !== "number" ||
    !Number.isSafeInteger(input) ||
    input < 0
  ) {
    return invalid(label + "_COUNT");
  }

  return input;
}

function booleanValue(
  input: unknown,
  label: string,
): boolean {
  if (typeof input !== "boolean") {
    return invalid(label + "_BOOLEAN");
  }

  return input;
}

function identity(
  input: unknown,
  label: string,
): string {
  if (
    typeof input !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      .test(input)
  ) {
    return invalid(label + "_IDENTITY");
  }

  return input;
}

function timestamp(
  input: unknown,
  label: string,
): string {
  if (typeof input !== "string") {
    return invalid(label + "_TIMESTAMP");
  }

  const match =
    /^([0-9]{4}-[0-9]{2}-[0-9]{2})T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.([0-9]{1,6}))?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])$/
      .exec(input);

  if (
    !match ||
    match[1].startsWith("0000") ||
    !Number.isFinite(Date.parse(input))
  ) {
    return invalid(label + "_TIMESTAMP");
  }

  const date = new Date(match[1] + "T00:00:00Z");

  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== match[1]
  ) {
    return invalid(label + "_CALENDAR");
  }

  return input;
}

function micros(
  input: unknown,
  label: string,
): bigint {
  const value = timestamp(input, label);

  const fraction =
    (/\.([0-9]{1,6})/.exec(value)?.[1] ?? "")
      .padEnd(6, "0");

  return BigInt(Date.parse(value)) * BigInt(1000) +
    BigInt(fraction.slice(3));
}

function dayBoundary(date: string): bigint {
  const center = Date.parse(date + "T00:00:00Z");

  if (!Number.isFinite(center)) {
    return invalid("PERIOD_DATE");
  }

  const day = 86400000;

  let lower = center - 2 * day;
  let upper = center + 2 * day;

  while (lower < upper) {
    const middle = Math.floor((lower + upper) / 2);

    if (
      getComparisonLocalDate(new Date(middle)) < date
    ) {
      lower = middle + 1;
    } else {
      upper = middle;
    }
  }

  if (
    getComparisonLocalDate(new Date(lower)) !== date ||
    getComparisonLocalDate(new Date(lower - 1)) >= date
  ) {
    return invalid("PERIOD_BOUNDARY");
  }

  return BigInt(lower) * BigInt(1000);
}

function sum(values: readonly number[]): bigint {
  return values.reduce(
    (total, value) => total + BigInt(value),
    BigInt(0),
  );
}

function equalSum(
  total: number,
  values: readonly number[],
  label: string,
): void {
  if (BigInt(total) !== sum(values)) {
    invalid(label + "_SUM");
  }
}

function counts<K extends string>(
  input: unknown,
  keys: readonly K[],
  label: string,
): Readonly<Record<K, number>> {
  const row = record(input, keys, label);

  // All keys and their integer values are checked
  // before constructing the typed count record.
  const entries = keys.map(
    key => [key, count(row[key], label + "_" + key)],
  );

  return Object.freeze(
    Object.fromEntries(entries) as Record<K, number>,
  );
}

function requireZero(
  values: Readonly<Record<string, number>>,
  label: string,
): void {
  if (Object.values(values).some(value => value !== 0)) {
    invalid(label + "_NONZERO_WITHOUT_WINDOW");
  }
}

function parseLogin(
  input: unknown,
): SecurityLoginEvidence {
  const c = counts(
    input,
    SECURITY_LOGIN_FIELDS,
    "LOGIN",
  );

  equalSum(
    c.eventRecords,
    [
      c.requestOtpRecords,
      c.otpSentRecords,
      c.otpValidateFailedRecords,
      c.otpValidateSucceededRecords,
      c.otpExpiredRecords,
      c.otpBlockedRecords,
      c.resendBlockedRecords,
      c.otpResentRecords,
      c.sessionStartedRecords,
      c.sessionEndedRecords,
      c.otherEventRecords,
    ],
    "LOGIN_PARTITION",
  );

  if (
    c.recordsWithOtpReference > c.eventRecords ||
    c.distinctScopedOtpReferences >
      c.recordsWithOtpReference ||
    c.repeatedFailedOtpReferenceGroups >
      c.distinctScopedOtpReferences ||
    BigInt(c.repeatedFailedOtpReferenceGroups) *
      BigInt(2) >
      BigInt(c.otpValidateFailedRecords) ||
    (
      c.recordsWithOtpReference > 0 &&
      c.distinctScopedOtpReferences === 0
    )
  ) {
    return invalid("LOGIN_REFERENCE_SUBSET");
  }

  return c;
}

function parseAdmin(
  input: unknown,
): SecurityAdminAuditEvidence {
  const c = counts(
    input,
    SECURITY_ADMIN_AUDIT_FIELDS,
    "ADMIN",
  );

  equalSum(
    c.eventRecords,
    [
      c.startedRecords,
      c.successRecords,
      c.failedRecords,
      c.deniedRecords,
      c.otherOutcomeRecords,
    ],
    "ADMIN_OUTCOME_PARTITION",
  );

  equalSum(
    c.successRecords,
    [
      c.accountCreatedSuccessRecords,
      c.firstAccessResendSuccessRecords,
      c.accountAccessBlockSuccessRecords,
      c.accountAccessReactivateSuccessRecords,
      c.storeSuspendSuccessRecords,
      c.storeReactivateSuccessRecords,
      c.whatsappPinListSuccessRecords,
      c.whatsappPinRevealSuccessRecords,
      c.otherActionSuccessRecords,
    ],
    "ADMIN_SUCCESS_PARTITION",
  );

  if (
    c.distinctOperationIds > c.eventRecords ||
    (
      c.eventRecords > 0 &&
      c.distinctOperationIds === 0
    )
  ) {
    return invalid("ADMIN_OPERATION_SUBSET");
  }

  return c;
}

function parseMembership(
  input: unknown,
): SecurityMembershipEvidence {
  const c = counts(
    input,
    SECURITY_MEMBERSHIP_FIELDS,
    "MEMBERSHIP",
  );

  equalSum(
    c.membershipRecords,
    [
      c.activeRecords,
      c.inactiveRecords,
      c.unknownStateRecords,
    ],
    "MEMBERSHIP_STATE_PARTITION",
  );

  return c;
}

function parseScope(
  hasObservationWindow: boolean,
  loginInput: unknown,
  auditInput: unknown,
) {
  const login = parseLogin(loginInput);
  const administrativeAudit = parseAdmin(auditInput);

  if (!hasObservationWindow) {
    requireZero(login, "LOGIN");
    requireZero(administrativeAudit, "ADMIN");
  }

  return Object.freeze({
    hasObservationWindow,
    login,
    administrativeAudit,
  });
}

export type SecurityEvidenceScope =
  ReturnType<typeof parseScope>;

function verifyLoginAggregation(
  total: SecurityLoginEvidence,
  rows: readonly SecurityLoginEvidence[],
): void {
  for (const key of SECURITY_LOGIN_FIELDS) {
    equalSum(
      total[key],
      rows.map(row => row[key]),
      "GLOBAL_LOGIN_" + key,
    );
  }
}

function verifyAuditAggregation(
  total: SecurityAdminAuditEvidence,
  rows: readonly SecurityAdminAuditEvidence[],
): void {
  for (const key of SECURITY_ADMIN_AUDIT_FIELDS) {
    if (key === "distinctOperationIds") {
      // A single operation may have events
      // in more than one scope.
      //
      // Its union count must be at least the largest
      // subset and at most the sum of subset counts.
      const lower = rows.reduce(
        (max, row) =>
          Math.max(max, row.distinctOperationIds),
        0,
      );

      const upper = sum(
        rows.map(row => row.distinctOperationIds),
      );

      if (
        total.distinctOperationIds < lower ||
        BigInt(total.distinctOperationIds) > upper
      ) {
        invalid("ADMIN_DISTINCT_OPERATION_UNION");
      }

      continue;
    }

    equalSum(
      total[key],
      rows.map(row => row[key]),
      "GLOBAL_ADMIN_" + key,
    );
  }
}

function parseDeferred(input: unknown) {
  const keys = Object.keys(
    SECURITY_DEFERRED_REASONS,
  ) as SecurityDeferredMetricId[];

  const row = record(input, keys, "DEFERRED");

  const entries = keys.map(id => {
    const metric = record(
      row[id],
      ["value", "availability", "reason"],
      "DEFERRED_" + id,
    );

    const reason = SECURITY_DEFERRED_REASONS[id];

    if (
      metric.value !== null ||
      metric.availability !== "unavailable" ||
      metric.reason !== reason
    ) {
      return invalid("DEFERRED_POLICY_" + id);
    }

    return [
      id,
      Object.freeze({
        value: null,
        availability: "unavailable" as const,
        reason,
      }),
    ];
  });

  return Object.freeze(
    Object.fromEntries(entries) as Record<
      SecurityDeferredMetricId,
      DeferredMetric
    >,
  );
}

function parseOrganizationMemberships(
  input: unknown,
  expected: ReadonlyMap<string, number>,
) {
  const root = record(
    input,
    [
      "eligibleOrganizationCount",
      "organizationsWithMembershipRecords",
      "totals",
      "perOrganization",
    ],
    "ORGANIZATIONS",
  );

  const eligibleOrganizationCount = count(
    root.eligibleOrganizationCount,
    "ELIGIBLE_ORGANIZATIONS",
  );

  const organizationsWithMembershipRecords = count(
    root.organizationsWithMembershipRecords,
    "ORGANIZATIONS_WITH_MEMBERSHIPS",
  );

  if (
    !Array.isArray(root.perOrganization) ||
    eligibleOrganizationCount !== expected.size ||
    root.perOrganization.length !== expected.size
  ) {
    return invalid("ORGANIZATION_POPULATION");
  }

  const seen = new Set<string>();

  const perOrganization = root.perOrganization.map(value => {
    const row = record(
      value,
      [
        "organizationId",
        "eligibleStoreCount",
        "counts",
      ],
      "ORGANIZATION_ROW",
    );

    const organizationId = identity(
      row.organizationId,
      "ORGANIZATION",
    );

    const eligibleStoreCount = count(
      row.eligibleStoreCount,
      "ORGANIZATION_STORES",
    );

    if (
      seen.has(organizationId) ||
      expected.get(organizationId) !== eligibleStoreCount
    ) {
      return invalid("ORGANIZATION_SCOPE_OR_DUPLICATE");
    }

    seen.add(organizationId);

    return Object.freeze({
      organizationId,
      eligibleStoreCount,
      counts: parseMembership(row.counts),
    });
  });

  const totals = parseMembership(root.totals);

  for (const key of SECURITY_MEMBERSHIP_FIELDS) {
    equalSum(
      totals[key],
      perOrganization.map(row => row.counts[key]),
      "ORGANIZATION_TOTAL_" + key,
    );
  }

  if (
    organizationsWithMembershipRecords !==
      perOrganization.filter(
        row => row.counts.membershipRecords > 0,
      ).length
  ) {
    return invalid("ORGANIZATION_MEMBERSHIP_COVERAGE");
  }

  return Object.freeze({
    eligibleOrganizationCount,
    organizationsWithMembershipRecords,
    totals,

    perOrganization: Object.freeze(
      perOrganization.sort(
        (a, b) =>
          a.organizationId.localeCompare(b.organizationId),
      ),
    ),
  });
}

function parseGlobalOnlyAudit(
  input: unknown,
  isGlobal: boolean,
  expectedWindow: boolean,
  storeAudit: SecurityAdminAuditEvidence,
) {
  if (!isGlobal) {
    if (input !== null) {
      return invalid("INDIVIDUAL_GLOBAL_AUDIT_EXPOSURE");
    }

    return null;
  }

  const root = record(
    input,
    [
      "hasRequestedPeriodWindow",
      "organizationOnly",
      "unattributed",
      "invalidScope",
      "allIncludedAdministrativeAudit",
    ],
    "GLOBAL_ONLY_AUDIT",
  );

  const hasRequestedPeriodWindow = booleanValue(
    root.hasRequestedPeriodWindow,
    "GLOBAL_REQUEST_WINDOW",
  );

  if (hasRequestedPeriodWindow !== expectedWindow) {
    return invalid("GLOBAL_REQUEST_WINDOW_MISMATCH");
  }

  const organizationOnly = parseAdmin(
    root.organizationOnly,
  );

  const unattributed = parseAdmin(
    root.unattributed,
  );

  const invalidScope = parseAdmin(
    root.invalidScope,
  );

  const allIncludedAdministrativeAudit = parseAdmin(
    root.allIncludedAdministrativeAudit,
  );

  if (!hasRequestedPeriodWindow) {
    requireZero(organizationOnly, "ORGANIZATION_AUDIT");
    requireZero(unattributed, "UNATTRIBUTED_AUDIT");
    requireZero(invalidScope, "INVALID_SCOPE_AUDIT");
    requireZero(
      allIncludedAdministrativeAudit,
      "ALL_INCLUDED_AUDIT",
    );
  }

  verifyAuditAggregation(
    allIncludedAdministrativeAudit,
    [
      storeAudit,
      organizationOnly,
      unattributed,
      invalidScope,
    ],
  );

  return Object.freeze({
    hasRequestedPeriodWindow,
    organizationOnly,
    unattributed,
    invalidScope,
    allIncludedAdministrativeAudit,
  });
}

/**
 * Validate only the complementary evidence.
 *
 * The base argument must already be validated by
 * the existing central snapshot authority.
 *
 * The evidence records contain no individual user,
 * operation, OTP or credential identifiers.
 */
export function validateSecurityEvidence(
  base: EvidenceBase,
  expectedGlobalWindow: boolean,
  currentObservedAtInput: unknown,
  globalInput: unknown,
  perStoreInput: unknown,
  globalOnlyAuditInput: unknown,
  organizationMembershipsInput: unknown,
  deferredInput: unknown,
) {
  const currentObservedAt = timestamp(
    currentObservedAtInput,
    "CURRENT_OBSERVATION",
  );

  const asOf = micros(base.asOf, "BASE_AS_OF");

  if (
    micros(currentObservedAt, "CURRENT_OBSERVATION") <
      asOf
  ) {
    return invalid("CURRENT_CLOCK_BEFORE_AS_OF");
  }

  if (
    base.eligibleStoreCount !== base.perStore.length ||
    !Array.isArray(perStoreInput) ||
    perStoreInput.length !== base.eligibleStoreCount
  ) {
    return invalid("STORE_POPULATION");
  }

  const canonical = new Map(
    base.perStore.map(store => [
      store.storeId,
      store,
    ]),
  );

  if (canonical.size !== base.perStore.length) {
    return invalid("BASE_DUPLICATE_STORE");
  }

  const seen = new Set<string>();
  const organizations = new Map<string, number>();

  const perStore = perStoreInput.map(value => {
    const row = record(
      value,
      [
        "storeId",
        "organizationId",
        "observedFrom",
        "observedUntil",
        "hasObservationWindow",
        "login",
        "administrativeAudit",
      ],
      "STORE",
    );

    const storeId = identity(
      row.storeId,
      "STORE",
    );

    const organizationId = identity(
      row.organizationId,
      "STORE_ORGANIZATION",
    );

    const original = canonical.get(storeId);

    if (
      original === undefined ||
      seen.has(storeId) ||
      original.organizationId !== organizationId
    ) {
      return invalid("STORE_SCOPE_OR_DUPLICATE");
    }

    const observedFrom = timestamp(
      row.observedFrom,
      "OBSERVED_FROM",
    );

    const observedUntil = timestamp(
      row.observedUntil,
      "OBSERVED_UNTIL",
    );

    const lower = micros(observedFrom, "LOWER");
    const upper = micros(observedUntil, "UPPER");

    if (
      lower !== micros(
        original.observedFrom,
        "CANONICAL_LOWER",
      ) ||
      upper !== micros(
        original.observedUntil,
        "CANONICAL_UPPER",
      ) ||
      upper > asOf
    ) {
      return invalid("STORE_BOUNDARY_MISMATCH");
    }

    const hasObservationWindow = booleanValue(
      row.hasObservationWindow,
      "STORE_WINDOW",
    );

    if (hasObservationWindow !== (lower < upper)) {
      return invalid("STORE_WINDOW_MISMATCH");
    }

    seen.add(storeId);

    organizations.set(
      organizationId,
      (organizations.get(organizationId) ?? 0) + 1,
    );

    return Object.freeze({
      storeId,
      organizationId,
      observedFrom,
      observedUntil,

      ...parseScope(
        hasObservationWindow,
        row.login,
        row.administrativeAudit,
      ),
    });
  });

  if (seen.size !== canonical.size) {
    return invalid("INCOMPLETE_STORE_COVERAGE");
  }

  const rawGlobal = record(
    globalInput,
    [
      "hasObservationWindow",
      "login",
      "administrativeAudit",
    ],
    "GLOBAL",
  );

  const globalWindow = booleanValue(
    rawGlobal.hasObservationWindow,
    "GLOBAL_WINDOW",
  );

  if (
    globalWindow !== perStore.some(
      row => row.hasObservationWindow,
    )
  ) {
    return invalid("GLOBAL_WINDOW_MISMATCH");
  }

  const global = parseScope(
    globalWindow,
    rawGlobal.login,
    rawGlobal.administrativeAudit,
  );

  verifyLoginAggregation(
    global.login,
    perStore.map(row => row.login),
  );

  verifyAuditAggregation(
    global.administrativeAudit,
    perStore.map(row => row.administrativeAudit),
  );

  const globalOnlyAudit = parseGlobalOnlyAudit(
    globalOnlyAuditInput,
    base.scope.kind === "global",
    expectedGlobalWindow,
    global.administrativeAudit,
  );

  const organizationMemberships =
    parseOrganizationMemberships(
      organizationMembershipsInput,
      organizations,
    );

  return Object.freeze({
    currentObservedAt,
    global,

    perStore: Object.freeze(
      perStore.sort(
        (a, b) => a.storeId.localeCompare(b.storeId),
      ),
    ),

    globalOnlyAudit,
    organizationMemberships,

    deferredMetrics: parseDeferred(deferredInput),
  });
}

/**
 * Fixed metric selection, canonical scope and clock.
 * No caller-selected RPC or metric IDs.
 */
export function prepareSecuritySnapshot(
  scopeInput: unknown,
  periodInput: unknown,
  clock: Date,
) {
  const prepared = prepareIntelligenceSnapshot(
    scopeInput,
    periodInput,
    SECURITY_METRIC_IDS,
    clock,
  );

  return Object.freeze({
    scope: prepared.scope,
    period: prepared.period,

    rpcArgs: Object.freeze({
      p_store_id: prepared.rpcArgs.p_store_id,
      p_start_date: prepared.rpcArgs.p_start_date,

      p_end_date_exclusive:
        prepared.rpcArgs.p_end_date_exclusive,

      p_as_of: prepared.rpcArgs.p_as_of,
    }),
  });
}

/**
 * Adapt a trusted server-side RPC response.
 * No database access, secret material or security writer.
 */
export function adaptSecuritySnapshot(
  scopeInput: unknown,
  periodInput: unknown,
  clock: Date,
  input: unknown,
) {
  const prepared = prepareSecuritySnapshot(
    scopeInput,
    periodInput,
    clock,
  );

  const root = record(
    input,
    [
      "schemaVersion",
      "nucleusId",
      "base",
      "currentObservedAt",
      "global",
      "perStore",
      "globalOnlyAudit",
      "organizationMemberships",
      "deferredMetrics",
    ],
    "ROOT",
  );

  if (
    root.schemaVersion !== 1 ||
    root.nucleusId !== "security"
  ) {
    return invalid("ROOT_IDENTITY");
  }

  const base = adaptIntelligenceSnapshot(
    prepared.scope,
    prepared.period,
    SECURITY_METRIC_IDS,
    clock,
    root.base,
  );

  const lower = prepared.rpcArgs.p_start_date;

  const clockMicros = micros(
    prepared.rpcArgs.p_as_of,
    "REQUEST_CLOCK",
  );

  const endBoundary = dayBoundary(
    prepared.rpcArgs.p_end_date_exclusive,
  );

  const upper = clockMicros < endBoundary
    ? clockMicros
    : endBoundary;

  const expectedGlobalWindow =
    lower === null ||
    dayBoundary(lower) < upper;

  const evidence = validateSecurityEvidence(
    base,
    expectedGlobalWindow,
    root.currentObservedAt,
    root.global,
    root.perStore,
    root.globalOnlyAudit,
    root.organizationMemberships,
    root.deferredMetrics,
  );

  return Object.freeze({
    schemaVersion: 1 as const,
    nucleusId: "security" as const,
    base,
    ...evidence,
  });
}
