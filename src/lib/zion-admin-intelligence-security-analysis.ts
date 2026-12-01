import {
  SECURITY_LOGIN_FIELDS,
  SECURITY_ADMIN_AUDIT_FIELDS,
  SECURITY_MEMBERSHIP_FIELDS,
  type SecurityLoginEvidence,
  type SecurityAdminAuditEvidence,
  type SecurityMembershipEvidence,
  type SecurityEvidenceScope,
  type adaptSecuritySnapshot,
} from "./zion-admin-intelligence-security-snapshot";

type Snapshot =
  ReturnType<typeof adaptSecuritySnapshot>;

export type SecurityAnalyticalMetric = Readonly<{
  value: number | null;
  availability: "partial" | "unavailable";
  reason: string;
}>;

const SOURCE_POLICY = Object.freeze({
  authentication:
    "RECORDED_STORE_LOGIN_EVENTS_ONLY",

  authenticationCoverage:
    "CURRENT_CAPTURE_COVERAGE_NOT_VERIFIED",

  otpRecurrence:
    "REPEATED_FAILURE_RECORDS_PER_SCOPED_OTP_REFERENCE_NOT_CONFIRMED_ATTACKS",

  administrativeAudit:
    "RECORDED_SENSITIVE_ADMINISTRATIVE_ACTION_EVENTS_ONLY",

  administrativeOperations:
    "DISTINCT_RECORDED_OPERATION_IDS_NOT_INFERRED_COMPLETED_OPERATIONS",

  administrativeAttribution:
    "STORE_ORGANIZATION_UNATTRIBUTED_AND_INVALID_SCOPE_KEPT_SEPARATE",

  membership:
    "CURRENT_ORGANIZATIONAL_MEMBERSHIP_RECORDS_NOT_EFFECTIVE_ACCESS",

  membershipPopulation:
    "UNIQUE_ORGANIZATIONS_REPRESENTED_BY_ELIGIBLE_STORES",

  membershipTime:
    "CURRENT_PROJECTION_INDEPENDENT_OF_HISTORICAL_PERIOD",

  diagnostics:
    "CAPTURED_DIAGNOSTIC_OCCURRENCES_NOT_SECURITY_INCIDENTS",

  credentialActions:
    "RECORDED_PIN_ACTIONS_NOT_CONFIRMED_CREDENTIAL_EXPOSURE",

  securityOutcome:
    "NO_INFERRED_ATTACK_BREACH_OR_SECURITY_SCORE",

  population:
    "CANONICAL_ELIGIBLE_STORE_INVENTORY",
} as const);

const LOGIN_REASON =
  "RECORDED_STORE_LOGIN_EVENTS_ONLY";

const ADMIN_REASON =
  "RECORDED_ADMINISTRATIVE_AUDIT_EVENTS_ONLY";

const ADMIN_DISTINCT_REASON =
  "DISTINCT_RECORDED_ADMINISTRATIVE_OPERATION_IDS_ONLY";

const MEMBERSHIP_REASON =
  "CURRENT_ORGANIZATIONAL_MEMBERSHIP_RECORDS_ONLY";

const NO_HISTORY =
  "NO_OBSERVATION_WINDOW";

const NO_REQUEST_WINDOW =
  "NO_REQUESTED_PERIOD_WINDOW";

const NO_ORGANIZATIONS =
  "NO_ELIGIBLE_ORGANIZATIONS";

const LOGIN_EVENT_TYPES = Object.freeze([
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
] as const);

const ADMIN_OUTCOMES = Object.freeze([
  "startedRecords",
  "successRecords",
  "failedRecords",
  "deniedRecords",
  "otherOutcomeRecords",
] as const);

const ADMIN_SUCCESS_ACTIONS = Object.freeze([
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

function unavailable(
  reason: string,
): SecurityAnalyticalMetric {
  return Object.freeze({
    value: null,
    availability: "unavailable",
    reason,
  });
}

function partial(
  value: number,
  reason: string,
): SecurityAnalyticalMetric {
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    value > Number.MAX_SAFE_INTEGER
  ) {
    throw new Error(
      "INVALID_SECURITY_ANALYTICAL_VALUE",
    );
  }

  return Object.freeze({
    value,
    availability: "partial",
    reason,
  });
}

function observedCount(
  value: number,
  observed: boolean,
  reason: string,
  missingReason: string,
): SecurityAnalyticalMetric {
  if (
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    throw new Error(
      "INVALID_SECURITY_ANALYTICAL_COUNT",
    );
  }

  return observed
    ? partial(value, reason)
    : unavailable(missingReason);
}

function percentage(
  numerator: number,
  denominator: number,
  observed: boolean,
  reason: string,
  missingReason: string,
): SecurityAnalyticalMetric {
  if (
    !Number.isSafeInteger(numerator) ||
    !Number.isSafeInteger(denominator) ||
    numerator < 0 ||
    denominator < numerator
  ) {
    throw new Error(
      "INVALID_SECURITY_ANALYTICAL_RATIO",
    );
  }

  if (!observed) {
    return unavailable(missingReason);
  }

  if (denominator === 0) {
    return unavailable(
      "NO_ELIGIBLE_DENOMINATOR",
    );
  }

  return partial(
    numerator / denominator * 100,
    reason,
  );
}

function safeSum(
  values: readonly number[],
): number {
  let result = BigInt(0);

  for (const value of values) {
    if (
      !Number.isSafeInteger(value) ||
      value < 0
    ) {
      throw new Error(
        "INVALID_SECURITY_ANALYTICAL_SUM",
      );
    }

    result += BigInt(value);
  }

  if (
    result > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    throw new Error(
      "SECURITY_ANALYTICAL_OVERFLOW",
    );
  }

  return Number(result);
}

/**
 * Keys come exclusively from the validated,
 * fixed snapshot contract.
 */
function mapMetrics<K extends string>(
  keys: readonly K[],
  project: (key: K) => SecurityAnalyticalMetric,
): Readonly<Record<K, SecurityAnalyticalMetric>> {
  const entries = keys.map(key => [
    key,
    project(key),
  ]);

  return Object.freeze(
    Object.fromEntries(entries) as Record<
      K,
      SecurityAnalyticalMetric
    >,
  );
}

function analyzeLogin(
  raw: SecurityLoginEvidence,
  observed: boolean,
) {
  const counts = mapMetrics(
    SECURITY_LOGIN_FIELDS,
    key => observedCount(
      raw[key],
      observed,

      key === "repeatedFailedOtpReferenceGroups"
        ? "REPEATED_RECORDED_FAILURES_PER_SCOPED_OTP_REFERENCE"
        : LOGIN_REASON,

      NO_HISTORY,
    ),
  );

  const recordedValidationEvents = safeSum([
    raw.otpValidateFailedRecords,
    raw.otpValidateSucceededRecords,
  ]);

  const eventTypeDistributionPercent = mapMetrics(
    LOGIN_EVENT_TYPES,
    key => percentage(
      raw[key],
      raw.eventRecords,
      observed,
      "SHARE_OF_RECORDED_LOGIN_EVENTS",
      NO_HISTORY,
    ),
  );

  return Object.freeze({
    counts,

    recordedValidationEvents: observedCount(
      recordedValidationEvents,
      observed,
      "RECORDED_OTP_VALIDATION_EVENTS_ONLY",
      NO_HISTORY,
    ),

    eventTypeDistributionPercent,

    validationFailureRecordSharePercent:
      percentage(
        raw.otpValidateFailedRecords,
        recordedValidationEvents,
        observed,
        "SHARE_OF_RECORDED_OTP_VALIDATION_EVENTS",
        NO_HISTORY,
      ),

    validationSuccessRecordSharePercent:
      percentage(
        raw.otpValidateSucceededRecords,
        recordedValidationEvents,
        observed,
        "SHARE_OF_RECORDED_OTP_VALIDATION_EVENTS",
        NO_HISTORY,
      ),

    otpReferenceRecordCoveragePercent:
      percentage(
        raw.recordsWithOtpReference,
        raw.eventRecords,
        observed,
        "SHARE_OF_RECORDED_LOGIN_EVENTS_WITH_OTP_REFERENCE",
        NO_HISTORY,
      ),

    repeatedFailureReferenceSharePercent:
      percentage(
        raw.repeatedFailedOtpReferenceGroups,
        raw.distinctScopedOtpReferences,
        observed,
        "SHARE_OF_ALL_RECORDED_SCOPED_OTP_REFERENCES_WITH_REPEATED_FAILURES",
        NO_HISTORY,
      ),
  });
}

function analyzeAdministrativeAudit(
  raw: SecurityAdminAuditEvidence,
  observed: boolean,
  missingReason: string,
) {
  const counts = mapMetrics(
    SECURITY_ADMIN_AUDIT_FIELDS,
    key => observedCount(
      raw[key],
      observed,

      key === "distinctOperationIds"
        ? ADMIN_DISTINCT_REASON
        : ADMIN_REASON,

      missingReason,
    ),
  );

  const terminalRecords = safeSum([
    raw.successRecords,
    raw.failedRecords,
    raw.deniedRecords,
  ]);

  const terminalReason =
    "SHARE_OF_RECORDED_TERMINAL_AUDIT_EVENTS_NOT_OPERATIONS";

  return Object.freeze({
    counts,

    recordedTerminalEvents: observedCount(
      terminalRecords,
      observed,
      "RECORDED_TERMINAL_ADMINISTRATIVE_AUDIT_EVENTS_ONLY",
      missingReason,
    ),

    outcomeDistributionPercent: mapMetrics(
      ADMIN_OUTCOMES,
      key => percentage(
        raw[key],
        raw.eventRecords,
        observed,
        "SHARE_OF_RECORDED_ADMINISTRATIVE_AUDIT_EVENTS",
        missingReason,
      ),
    ),

    successfulActionDistributionPercent:
      mapMetrics(
        ADMIN_SUCCESS_ACTIONS,
        key => percentage(
          raw[key],
          raw.successRecords,
          observed,
          "SHARE_OF_RECORDED_SUCCESSFUL_ADMINISTRATIVE_ACTION_EVENTS",
          missingReason,
        ),
      ),

    terminalSuccessRecordSharePercent:
      percentage(
        raw.successRecords,
        terminalRecords,
        observed,
        terminalReason,
        missingReason,
      ),

    terminalFailureRecordSharePercent:
      percentage(
        raw.failedRecords,
        terminalRecords,
        observed,
        terminalReason,
        missingReason,
      ),

    terminalDenialRecordSharePercent:
      percentage(
        raw.deniedRecords,
        terminalRecords,
        observed,
        terminalReason,
        missingReason,
      ),
  });
}

function analyzeScope(
  raw: SecurityEvidenceScope,
) {
  return Object.freeze({
    hasObservationWindow:
      raw.hasObservationWindow,

    login: analyzeLogin(
      raw.login,
      raw.hasObservationWindow,
    ),

    administrativeAudit:
      analyzeAdministrativeAudit(
        raw.administrativeAudit,
        raw.hasObservationWindow,
        NO_HISTORY,
      ),
  });
}

function analyzeGlobalOnlyAudit(
  snapshot: Snapshot,
) {
  const raw = snapshot.globalOnlyAudit;

  if (raw === null) {
    return null;
  }

  const observed =
    raw.hasRequestedPeriodWindow;

  const total =
    raw.allIncludedAdministrativeAudit
      .eventRecords;

  const attributionReason =
    "SHARE_OF_INCLUDED_ADMINISTRATIVE_AUDIT_EVENT_RECORDS";

  return Object.freeze({
    hasRequestedPeriodWindow: observed,

    organizationOnly:
      analyzeAdministrativeAudit(
        raw.organizationOnly,
        observed,
        NO_REQUEST_WINDOW,
      ),

    unattributed:
      analyzeAdministrativeAudit(
        raw.unattributed,
        observed,
        NO_REQUEST_WINDOW,
      ),

    invalidScope:
      analyzeAdministrativeAudit(
        raw.invalidScope,
        observed,
        NO_REQUEST_WINDOW,
      ),

    // The SQL authority supplies the exact
    // distinct operation union count.
    // Do not reconstruct it from bucket totals.
    allIncludedAdministrativeAudit:
      analyzeAdministrativeAudit(
        raw.allIncludedAdministrativeAudit,
        observed,
        NO_REQUEST_WINDOW,
      ),

    attributionDistributionPercent:
      Object.freeze({

        storeAttributed: percentage(
          snapshot.global.administrativeAudit
            .eventRecords,
          total,
          observed,
          attributionReason,
          NO_REQUEST_WINDOW,
        ),

        organizationOnly: percentage(
          raw.organizationOnly.eventRecords,
          total,
          observed,
          attributionReason,
          NO_REQUEST_WINDOW,
        ),

        unattributed: percentage(
          raw.unattributed.eventRecords,
          total,
          observed,
          attributionReason,
          NO_REQUEST_WINDOW,
        ),

        invalidScope: percentage(
          raw.invalidScope.eventRecords,
          total,
          observed,
          attributionReason,
          NO_REQUEST_WINDOW,
        ),
      }),
  });
}

function analyzeMembershipCounts(
  raw: SecurityMembershipEvidence,
  observed: boolean,
) {
  return Object.freeze({
    counts: mapMetrics(
      SECURITY_MEMBERSHIP_FIELDS,
      key => observedCount(
        raw[key],
        observed,

        key === "excludedTimestampRecords"
          ? "CURRENT_MEMBERSHIP_RECORDS_EXCLUDED_BY_TIMESTAMP_VALIDATION"
          : MEMBERSHIP_REASON,

        NO_ORGANIZATIONS,
      ),
    ),

    stateDistributionPercent: Object.freeze({

      activeRecords: percentage(
        raw.activeRecords,
        raw.membershipRecords,
        observed,
        "SHARE_OF_INCLUDED_CURRENT_ORGANIZATIONAL_MEMBERSHIP_RECORDS",
        NO_ORGANIZATIONS,
      ),

      inactiveRecords: percentage(
        raw.inactiveRecords,
        raw.membershipRecords,
        observed,
        "SHARE_OF_INCLUDED_CURRENT_ORGANIZATIONAL_MEMBERSHIP_RECORDS",
        NO_ORGANIZATIONS,
      ),

      unknownStateRecords: percentage(
        raw.unknownStateRecords,
        raw.membershipRecords,
        observed,
        "SHARE_OF_INCLUDED_CURRENT_ORGANIZATIONAL_MEMBERSHIP_RECORDS",
        NO_ORGANIZATIONS,
      ),
    }),
  });
}

function analyzeOrganizationMemberships(
  raw: Snapshot["organizationMemberships"],
) {
  const observed =
    raw.eligibleOrganizationCount > 0;

  return Object.freeze({
    currentObserved: observed,

    eligibleOrganizationCount:
      raw.eligibleOrganizationCount,

    organizationsWithMembershipRecords:
      observedCount(
        raw.organizationsWithMembershipRecords,
        observed,
        "ORGANIZATIONS_WITH_RECORDED_CURRENT_MEMBERSHIPS",
        NO_ORGANIZATIONS,
      ),

    organizationMembershipRecordCoveragePercent:
      percentage(
        raw.organizationsWithMembershipRecords,
        raw.eligibleOrganizationCount,
        observed,
        "SHARE_OF_ELIGIBLE_ORGANIZATIONS_WITH_INCLUDED_MEMBERSHIP_RECORDS",
        NO_ORGANIZATIONS,
      ),

    totals: analyzeMembershipCounts(
      raw.totals,
      observed,
    ),

    perOrganization: Object.freeze(
      raw.perOrganization.map(row =>
        Object.freeze({
          organizationId:
            row.organizationId,

          eligibleStoreCount:
            row.eligibleStoreCount,

          ...analyzeMembershipCounts(
            row.counts,
            true,
          ),
        }),
      ),
    ),
  });
}

/**
 * Analyze only a validated security snapshot.
 *
 * No network calls, security enforcement, writes,
 * credentials, historical membership reconstruction,
 * inferred attacks or artificial security score.
 */
export function analyzeSecurity(
  snapshot: Snapshot,
) {
  const base = snapshot.base;

  if (
    base.eligibleStoreCount !==
      snapshot.perStore.length
  ) {
    throw new Error(
      "SECURITY_ANALYSIS_POPULATION_MISMATCH",
    );
  }

  if (
    (base.scope.kind === "global") !==
      (snapshot.globalOnlyAudit !== null)
  ) {
    throw new Error(
      "SECURITY_ANALYSIS_GLOBAL_SCOPE_MISMATCH",
    );
  }

  const canonical = new Map(
    base.perStore.map(row => [
      row.storeId,
      row,
    ]),
  );

  if (
    canonical.size !== base.eligibleStoreCount
  ) {
    throw new Error(
      "SECURITY_ANALYSIS_CANONICAL_POPULATION_MISMATCH",
    );
  }

  const seen = new Set<string>();

  const perStore = snapshot.perStore.map(
    row => {
      const original = canonical.get(
        row.storeId,
      );

      if (
        original === undefined ||
        seen.has(row.storeId) ||
        original.organizationId !==
          row.organizationId
      ) {
        throw new Error(
          "SECURITY_ANALYSIS_STORE_SCOPE_MISMATCH",
        );
      }

      seen.add(row.storeId);

      return Object.freeze({
        storeId: row.storeId,
        organizationId: row.organizationId,

        observedFrom: row.observedFrom,
        observedUntil: row.observedUntil,

        canonicalMetrics: original.metrics,

        ...analyzeScope(row),

        // Organizational memberships deliberately
        // remain outside the per-store projection.
      });
    },
  );

  const observedPopulation =
    perStore.filter(
      row => row.hasObservationWindow,
    ).length;

  return Object.freeze({
    schemaVersion: 1 as const,
    nucleusId: "security" as const,

    scope: base.scope,
    period: base.period,
    asOf: base.asOf,

    currentObservedAt:
      snapshot.currentObservedAt,

    selectedStoreCount:
      base.selectedStoreCount,

    eligibleStoreCount:
      base.eligibleStoreCount,

    observedPopulation,

    currentObservedPopulation:
      base.eligibleStoreCount,

    outsideObservationStores:
      base.eligibleStoreCount -
      observedPopulation,

    excludedFutureStoreIds:
      base.excludedFutureStoreIds,

    canonicalMetrics:
      base.metrics,

    canonicalSourceLimitations:
      base.sourceLimitations,

    sourcePolicy: SOURCE_POLICY,

    global: analyzeScope(
      snapshot.global,
    ),

    perStore: Object.freeze(perStore),

    globalOnlyAudit:
      analyzeGlobalOnlyAudit(snapshot),

    organizationMemberships:
      analyzeOrganizationMemberships(
        snapshot.organizationMemberships,
      ),

    deferredMetrics:
      snapshot.deferredMetrics,
  });
}

export type SecurityAnalysis =
  ReturnType<typeof analyzeSecurity>;
