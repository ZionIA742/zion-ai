import {
  prepareIntelligenceSnapshot,
  adaptIntelligenceSnapshot,
} from "./zion-admin-intelligence-snapshot";

import {
  getComparisonLocalDate,
} from "./zion-admin-comparison-engine";

export const CONTINUOUS_IMPROVEMENT_METRIC_IDS =
  Object.freeze(["diagnostic_occurrences"] as const);

export const CI_HISTORICAL_FIELDS = Object.freeze([
  "occurrenceRecords",
  "distinctIncidents",
  "singleOccurrenceIncidents",
  "repeatedOccurrenceIncidents",
  "additionalOccurrences",
  "maximumOccurrencesPerIncident",
  "directlyAffectedStores",
  "captureClockInversions",
  "invalidCaptureTimestamps",
] as const);

export const CI_CURRENT_FIELDS = Object.freeze([
  "currentRecords",
  "excludedInvalidDateRecords",
  "includedRecords",
  "openRecords",
  "investigatingRecords",
  "resolvedRecords",
  "nonResolvedRecords",
  "nonResolvedCriticalRecords",
  "nonResolvedAtLeast30Days",
  "infoRecords",
  "warningRecords",
  "errorRecords",
  "criticalRecords",
  "confirmedCauseRecords",
  "hypothesisCauseRecords",
  "unknownCauseRecords",
  "resolvedValidTimestampRecords",
  "resolvedInvalidTimestampRecords",
  "nonResolvedWithResolutionTimestamp",
  "storesWithNonResolvedRecords",
  "nonResolvedAgeSumSeconds",
] as const);

export const CI_HISTORY_FIELDS = Object.freeze([
  "historyRecords",
  "incidentsWithHistory",
  "creationRecords",
  "resolutionTransitions",
  "reopeningTransitions",
  "investigationTransitions",
  "recoveryEvidenceHistoryRecords",
  "resolutionRefreshRecords",
  "otherHistoryRecords",
  "distinctResolvedIncidents",
  "distinctReopenedIncidents",
] as const);

export const CI_RECOVERY_FIELDS = Object.freeze([
  "failureRecords",
  "directRecoveryRecords",
  "indirectlyCoveredRecords",
  "coveredRecords",
  "withoutRecoveryEvidence",
] as const);

export const CI_CAPTURE_CURRENT_FIELDS = Object.freeze([
  "attemptRecords",
  "pendingRecords",
  "retryableFailedRecords",
  "registeredRecords",
  "needsReviewRecords",
  "noLongerEligibleRecords",
  "dueRecords",
  "recordedAttemptCounterTotal",
  "excludedTimestampRecords",
] as const);

export const CI_CAPTURE_HISTORY_FIELDS = Object.freeze([
  "historyRecords",
  "registeredStateRecords",
  "retryableFailedStateRecords",
  "needsReviewStateRecords",
] as const);

const DIMENSIONS = Object.freeze({
  byCategory: Object.freeze([
    "ai_run_error",
    "client_browser_failure",
    "operational_queue_failure",
    "backend_failure",
    "backend_api_failure",
    "other",
  ]),
  byComponent: Object.freeze([
    "sales_ai",
    "assistant_ai",
    "ai_origin_unknown",
    "whatsapp_inbox",
    "sales_ai_queue",
    "sales_action_queue",
    "client_browser",
    "backend_api",
    "other",
  ]),
  bySource: Object.freeze([
    "ai_runs",
    "backend_api",
    "client_browser",
    "channel_whatsapp_inbox",
    "ai_run_queue",
    "ai_sales_action_queue",
    "other",
  ]),
});

const RECOVERY_SOURCES = Object.freeze([
  "channel_whatsapp_inbox",
  "ai_run_queue",
  "ai_sales_action_queue",
]);

const FAILURE_CODES = Object.freeze([
  "whatsapp_sales_ai_failed_final",
  "whatsapp_status_failed_final",
  "ai_run_queue_failed_final",
  "sales_action_processing_failed",
]);

export const CI_DEFERRED_REASONS = Object.freeze({
  storeSatisfaction:
    "NO_CANONICAL_SATISFACTION_EVIDENCE",
  featureRequests:
    "NO_VERIFIED_FEATURE_REQUEST_AUTHORITY",
  perceivedProductQuality:
    "NO_CANONICAL_USER_FEEDBACK",
  financialImpactOfFailures:
    "NO_CANONICAL_FINANCIAL_IMPACT_EVIDENCE",
  definitiveImprovementEffectiveness:
    "NO_VERIFIED_IMPROVEMENT_OUTCOME_AUTHORITY",
  completeDiagnosticCoveragePercent:
    "NO_VERIFIED_COMPLETE_CAPTURE_COVERAGE",
  crossStoreIdenticalRootCauseCount:
    "NO_CANONICAL_CROSS_STORE_ROOT_CAUSE_IDENTITY",
  perStoreCapturePipelineHealth:
    "NO_VERIFIED_COMPLETE_SCOPED_CAPTURE_AUTHORITY",
  currentOperationalImpact:
    "NO_CANONICAL_CURRENT_IMPACT_PROOF",
} as const);

type BaseSnapshot =
  ReturnType<typeof adaptIntelligenceSnapshot>;

type Counts<K extends string> =
  Readonly<Record<K, number>>;

type HistoricalCounts =
  Counts<(typeof CI_HISTORICAL_FIELDS)[number]>;

type CurrentCounts =
  Counts<(typeof CI_CURRENT_FIELDS)[number]>;

type HistoryCounts =
  Counts<(typeof CI_HISTORY_FIELDS)[number]>;

type RecoveryCounts =
  Counts<(typeof CI_RECOVERY_FIELDS)[number]>;

type DimensionRow = Readonly<{
  code: string;
  occurrenceRecords: number;
  distinctIncidents: number;
  directlyAffectedStores: number;
}>;

type DimensionKey = keyof typeof DIMENSIONS;

type Dimensions = Readonly<
  Record<DimensionKey, readonly DimensionRow[]>
>;

export type CIHistoricalEvidence =
  HistoricalCounts & Dimensions;

export type CICurrentEvidence =
  CurrentCounts & Readonly<{
    nonResolvedMaxAgeSeconds: number | null;
  }>;

export type CIHistoryEvidence = HistoryCounts;

export type CIDiagnosticEvidence = Readonly<{
  hasObservationWindow: boolean;
  hasCurrentScope: boolean;
  historical: CIHistoricalEvidence;
  current: CICurrentEvidence;
  history: CIHistoryEvidence;
}>;

type RecoveryGroup =
  RecoveryCounts & Readonly<{
    source: string;
    failureCode: string;
  }>;

export type CIRecoveryEvidence =
  RecoveryCounts & Readonly<{
    activatedAt: string | null;
    hasObservationWindow: boolean;
    byFailureCode: readonly RecoveryGroup[];
  }>;

export type CIStoreEvidence =
  CIDiagnosticEvidence & Readonly<{
    storeId: string;
    organizationId: string;
    observedFrom: string;
    observedUntil: string;
    operationalRecovery: CIRecoveryEvidence;
  }>;

export type CICaptureEvidence = Readonly<{
  activatedAt: string | null;
  hasRequestedPeriodWindow: boolean;
  current: Counts<
    (typeof CI_CAPTURE_CURRENT_FIELDS)[number]
  >;
  historical: Counts<
    (typeof CI_CAPTURE_HISTORY_FIELDS)[number]
  >;
}>;

type DeferredId = keyof typeof CI_DEFERRED_REASONS;

function invalid(label: string): never {
  throw new Error(
    "INVALID_CONTINUOUS_IMPROVEMENT_SNAPSHOT:" + label,
  );
}

function ensure(
  condition: unknown,
  label: string,
): asserts condition {
  if (!condition) invalid(label);
}

function record(
  value: unknown,
  keys: readonly string[],
  label: string,
): Record<string, unknown> {
  ensure(
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value),
    label + "_OBJECT",
  );

  const row = value as Record<string, unknown>;

  ensure(
    Object.keys(row).length === keys.length &&
    keys.every(key =>
      Object.prototype.hasOwnProperty.call(row, key)
    ),
    label + "_KEYS",
  );

  return row;
}

function integer(value: unknown, label: string): number {
  ensure(
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0,
    label + "_INTEGER",
  );

  return value;
}

function counts<K extends string>(
  raw: Record<string, unknown>,
  fields: readonly K[],
  label: string,
): Counts<K> {
  return Object.freeze(
    Object.fromEntries(
      fields.map(key => [
        key,
        integer(raw[key], label + "_" + key),
      ]),
    ),
  ) as Counts<K>;
}

function sum(values: readonly number[]): number {
  let result = BigInt(0);

  for (const value of values) {
    result += BigInt(value);
  }

  ensure(
    result >= BigInt(0) &&
    result <= BigInt(Number.MAX_SAFE_INTEGER),
    "SUM_OVERFLOW",
  );

  return Number(result);
}

function maximum(values: readonly number[]): number {
  return values.reduce(
    (result, value) => Math.max(result, value),
    0,
  );
}

function bool(value: unknown, label: string): boolean {
  ensure(typeof value === "boolean", label);
  return value;
}

function text(value: unknown, label: string): string {
  ensure(typeof value === "string", label);
  return value;
}

function code(
  value: unknown,
  allowed: readonly string[],
  label: string,
): string {
  const result = text(value, label);

  ensure(
    allowed.includes(result),
    label + "_UNKNOWN_CODE",
  );

  return result;
}

function micros(value: unknown): bigint {
  ensure(typeof value === "string", "TIMESTAMP_TYPE");

  const match = value.match(
    /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/,
  );

  ensure(match, "TIMESTAMP_FORMAT");

  const fraction = (match[3] || "").padEnd(6, "0");

  const calendar = new Date(
    `${match[1]}T${match[2]}.000Z`,
  );

  ensure(
    Number.isFinite(calendar.getTime()) &&
    calendar.toISOString().slice(0, 19) ===
      `${match[1]}T${match[2]}`,
    "TIMESTAMP_CALENDAR",
  );

  const zone = match[4];

  if (zone !== "Z") {
    ensure(
      Number(zone.slice(1, 3)) <= 14 &&
      Number(zone.slice(4, 6)) < 60,
      "TIMESTAMP_OFFSET",
    );
  }

  const milliseconds = Date.parse(
    `${match[1]}T${match[2]}.${fraction.slice(0, 3)}${zone}`,
  );

  ensure(
    Number.isSafeInteger(milliseconds),
    "TIMESTAMP_VALUE",
  );

  return (
    BigInt(milliseconds) * BigInt(1000) +
    BigInt(fraction.slice(3))
  );
}

function dayBoundary(date: string): bigint {
  const center = Date.parse(date + "T00:00:00Z");

  ensure(Number.isFinite(center), "PERIOD_DATE");

  let low = center - 172800000;
  let high = center + 172800000;

  while (low < high) {
    const middle = Math.floor((low + high) / 2);

    if (getComparisonLocalDate(new Date(middle)) < date) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  ensure(
    getComparisonLocalDate(new Date(low)) === date,
    "PERIOD_BOUNDARY",
  );

  return BigInt(low) * BigInt(1000);
}

function timestampOrNull(
  value: unknown,
  upper: bigint,
): string | null {
  if (value === null) return null;

  const result = text(value, "ACTIVATION_TIMESTAMP");

  ensure(
    micros(result) <= upper,
    "ACTIVATION_IN_FUTURE",
  );

  return result;
}

function sameActivation(
  a: string | null,
  b: string | null,
): boolean {
  return a === null || b === null
    ? a === b
    : micros(a) === micros(b);
}

function emptyCounts(
  raw: Readonly<Record<string, number>>,
  label: string,
): void {
  ensure(
    Object.values(raw).every(value => value === 0),
    label + "_NONZERO_WITHOUT_OBSERVATION",
  );
}

function dimensionRows(
  raw: unknown,
  key: DimensionKey,
  h: HistoricalCounts,
  storeLimit: number,
): readonly DimensionRow[] {
  ensure(Array.isArray(raw), "DIMENSION_ARRAY");

  const seen = new Set<string>();

  const rows = raw.map(value => {
    const row = record(
      value,
      [
        "code",
        "occurrenceRecords",
        "distinctIncidents",
        "directlyAffectedStores",
      ],
      "DIMENSION",
    );

    const name = code(row.code, DIMENSIONS[key], key);

    ensure(!seen.has(name), "DUPLICATE_DIMENSION_CODE");
    seen.add(name);

    const occurrenceRecords = integer(
      row.occurrenceRecords,
      "DIMENSION_OCCURRENCES",
    );

    const distinctIncidents = integer(
      row.distinctIncidents,
      "DIMENSION_INCIDENTS",
    );

    const directlyAffectedStores = integer(
      row.directlyAffectedStores,
      "DIMENSION_STORES",
    );

    ensure(
      occurrenceRecords > 0 &&
      distinctIncidents > 0 &&
      distinctIncidents <= occurrenceRecords &&
      distinctIncidents <= h.distinctIncidents &&
      directlyAffectedStores <= distinctIncidents &&
      directlyAffectedStores <= storeLimit &&
      directlyAffectedStores <= h.directlyAffectedStores,
      "DIMENSION_SUBSETS",
    );

    return Object.freeze({
      code: name,
      occurrenceRecords,
      distinctIncidents,
      directlyAffectedStores,
    });
  });

  ensure(
    sum(rows.map(r => r.occurrenceRecords)) ===
      h.occurrenceRecords,
    "DIMENSION_OCCURRENCE_PARTITION",
  );

  const totalIncidents =
    sum(rows.map(r => r.distinctIncidents));

  ensure(
    key === "bySource"
      ? totalIncidents >= h.distinctIncidents
      : totalIncidents === h.distinctIncidents,
    "DIMENSION_INCIDENT_PARTITION",
  );

  ensure(
    sum(rows.map(r => r.directlyAffectedStores)) >=
      h.directlyAffectedStores,
    "DIMENSION_STORE_COVERAGE",
  );

  return Object.freeze(
    rows.sort((a, b) => a.code.localeCompare(b.code)),
  );
}

function historical(
  raw: unknown,
  hasWindow: boolean,
  storeLimit: number,
): CIHistoricalEvidence {
  const row = record(
    raw,
    [
      ...CI_HISTORICAL_FIELDS,
      "byCategory",
      "byComponent",
      "bySource",
    ],
    "HISTORICAL",
  );

  const h = counts(row, CI_HISTORICAL_FIELDS, "HISTORICAL");

  ensure(
    sum([
      h.singleOccurrenceIncidents,
      h.repeatedOccurrenceIncidents,
    ]) === h.distinctIncidents &&

    sum([
      h.distinctIncidents,
      h.additionalOccurrences,
    ]) === h.occurrenceRecords &&

    h.additionalOccurrences >=
      h.repeatedOccurrenceIncidents &&

    h.directlyAffectedStores <= h.distinctIncidents &&
    h.directlyAffectedStores <= storeLimit &&

    sum([
      h.captureClockInversions,
      h.invalidCaptureTimestamps,
    ]) <= h.occurrenceRecords,

    "HISTORICAL_PARTITIONS",
  );

  if (h.distinctIncidents === 0) {
    ensure(
      h.maximumOccurrencesPerIncident === 0,
      "EMPTY_MAXIMUM_OCCURRENCES",
    );
  } else {
    ensure(
      h.maximumOccurrencesPerIncident >= 1 &&
      h.maximumOccurrencesPerIncident <=
        h.additionalOccurrences + 1 &&
      BigInt(h.maximumOccurrencesPerIncident) *
        BigInt(h.distinctIncidents) >=
        BigInt(h.occurrenceRecords),
      "MAXIMUM_OCCURRENCES_BOUNDS",
    );

    if (h.repeatedOccurrenceIncidents === 0) {
      ensure(
        h.additionalOccurrences === 0 &&
        h.maximumOccurrencesPerIncident === 1,
        "RECURRENCE_WITHOUT_REPEATED_INCIDENT",
      );
    } else {
      ensure(
        h.maximumOccurrencesPerIncident >= 2 &&
        h.maximumOccurrencesPerIncident <=
          h.additionalOccurrences -
          h.repeatedOccurrenceIncidents + 2 &&
        BigInt(h.maximumOccurrencesPerIncident - 1) *
          BigInt(h.repeatedOccurrenceIncidents) >=
          BigInt(h.additionalOccurrences),
        "RECURRENCE_MAXIMUM_CONSISTENCY",
      );
    }
  }

  if (!hasWindow) {
    emptyCounts(h, "HISTORICAL");
  }

  return Object.freeze({
    ...h,
    byCategory: dimensionRows(
      row.byCategory, "byCategory", h, storeLimit,
    ),
    byComponent: dimensionRows(
      row.byComponent, "byComponent", h, storeLimit,
    ),
    bySource: dimensionRows(
      row.bySource, "bySource", h, storeLimit,
    ),
  });
}

function current(
  raw: unknown,
  hasCurrentScope: boolean,
  storeLimit: number,
): CICurrentEvidence {
  const row = record(
    raw,
    [...CI_CURRENT_FIELDS, "nonResolvedMaxAgeSeconds"],
    "CURRENT",
  );

  const c = counts(row, CI_CURRENT_FIELDS, "CURRENT");

  const maxAge =
    row.nonResolvedMaxAgeSeconds === null
      ? null
      : integer(row.nonResolvedMaxAgeSeconds, "MAX_AGE");

  ensure(
    sum([
      c.includedRecords,
      c.excludedInvalidDateRecords,
    ]) === c.currentRecords &&

    sum([
      c.openRecords,
      c.investigatingRecords,
      c.resolvedRecords,
    ]) === c.includedRecords &&

    sum([
      c.openRecords,
      c.investigatingRecords,
    ]) === c.nonResolvedRecords &&

    sum([
      c.infoRecords,
      c.warningRecords,
      c.errorRecords,
      c.criticalRecords,
    ]) === c.includedRecords &&

    sum([
      c.confirmedCauseRecords,
      c.hypothesisCauseRecords,
      c.unknownCauseRecords,
    ]) === c.includedRecords &&

    sum([
      c.resolvedValidTimestampRecords,
      c.resolvedInvalidTimestampRecords,
    ]) === c.resolvedRecords &&

    c.nonResolvedCriticalRecords <=
      Math.min(c.nonResolvedRecords, c.criticalRecords) &&

    c.nonResolvedAtLeast30Days <= c.nonResolvedRecords &&

    c.nonResolvedWithResolutionTimestamp <=
      c.nonResolvedRecords &&

    c.storesWithNonResolvedRecords <=
      Math.min(storeLimit, c.nonResolvedRecords),

    "CURRENT_PARTITIONS",
  );

  if (c.nonResolvedRecords === 0) {
    ensure(
      maxAge === null &&
      c.nonResolvedAgeSumSeconds === 0,
      "AGE_WITHOUT_SAMPLES",
    );
  } else {
    ensure(
      maxAge !== null &&
      maxAge <= c.nonResolvedAgeSumSeconds &&
      BigInt(maxAge) *
        BigInt(c.nonResolvedRecords) >=
        BigInt(c.nonResolvedAgeSumSeconds),
      "AGE_AGGREGATION",
    );

    ensure(
      BigInt(c.nonResolvedAtLeast30Days) *
        BigInt(2592000) <=
        BigInt(c.nonResolvedAgeSumSeconds) &&
      (
        c.nonResolvedAtLeast30Days === 0
          ? maxAge < 2592000
          : maxAge >= 2592000
      ),
      "AGE_THRESHOLD_CONSISTENCY",
    );
  }

  if (!hasCurrentScope) {
    emptyCounts(c, "CURRENT");

    ensure(
      maxAge === null,
      "AGE_WITHOUT_CURRENT_SCOPE",
    );
  }

  return Object.freeze({
    ...c,
    nonResolvedMaxAgeSeconds: maxAge,
  });
}

function history(
  raw: unknown,
  hasWindow: boolean,
): CIHistoryEvidence {
  const row = record(raw, CI_HISTORY_FIELDS, "HISTORY");
  const h = counts(row, CI_HISTORY_FIELDS, "HISTORY");

  ensure(
    sum([
      h.creationRecords,
      h.resolutionTransitions,
      h.reopeningTransitions,
      h.investigationTransitions,
      h.recoveryEvidenceHistoryRecords,
      h.resolutionRefreshRecords,
      h.otherHistoryRecords,
    ]) === h.historyRecords &&

    h.incidentsWithHistory <= h.historyRecords &&

    h.distinctResolvedIncidents <=
      Math.min(
        h.incidentsWithHistory,
        h.resolutionTransitions,
      ) &&

    h.distinctReopenedIncidents <=
      Math.min(
        h.incidentsWithHistory,
        h.reopeningTransitions,
      ) &&

    (h.historyRecords === 0) ===
      (h.incidentsWithHistory === 0) &&

    (h.resolutionTransitions === 0) ===
      (h.distinctResolvedIncidents === 0) &&

    (h.reopeningTransitions === 0) ===
      (h.distinctReopenedIncidents === 0),

    "HISTORY_PARTITIONS",
  );

  if (!hasWindow) {
    emptyCounts(h, "HISTORY");
  }

  return h;
}

const DIAGNOSTIC_KEYS = [
  "hasObservationWindow",
  "hasCurrentScope",
  "historical",
  "current",
  "history",
] as const;

function diagnostic(
  row: Record<string, unknown>,
  expectedWindow: boolean,
  expectedCurrent: boolean,
  historicalStoreLimit: number,
  currentStoreLimit: number,
): CIDiagnosticEvidence {
  const hasObservationWindow = bool(
    row.hasObservationWindow, "OBSERVATION_WINDOW",
  );

  const hasCurrentScope = bool(
    row.hasCurrentScope, "CURRENT_SCOPE",
  );

  ensure(
    hasObservationWindow === expectedWindow &&
    hasCurrentScope === expectedCurrent,
    "SCOPE_WINDOW_MISMATCH",
  );

  const h = historical(
    row.historical,
    hasObservationWindow,
    historicalStoreLimit,
  );

  const c = current(
    row.current,
    hasCurrentScope,
    currentStoreLimit,
  );

  return Object.freeze({
    hasObservationWindow,
    hasCurrentScope,
    historical: h,
    current: c,
    history: history(row.history, hasObservationWindow),
  });
}

function checkRecoveryCounts(r: RecoveryCounts): void {
  ensure(
    sum([
      r.directRecoveryRecords,
      r.indirectlyCoveredRecords,
    ]) === r.coveredRecords &&

    sum([
      r.coveredRecords,
      r.withoutRecoveryEvidence,
    ]) === r.failureRecords,

    "RECOVERY_PARTITIONS",
  );
}

function recovery(
  raw: unknown,
  expectedWindow: (activation: string | null) => boolean,
  currentAt: bigint,
): CIRecoveryEvidence {
  const row = record(
    raw,
    [
      "activatedAt",
      "hasObservationWindow",
      ...CI_RECOVERY_FIELDS,
      "byFailureCode",
    ],
    "RECOVERY",
  );

  const activatedAt = timestampOrNull(
    row.activatedAt, currentAt,
  );

  const hasObservationWindow = bool(
    row.hasObservationWindow, "RECOVERY_WINDOW",
  );

  ensure(
    hasObservationWindow === expectedWindow(activatedAt),
    "RECOVERY_OBSERVATION_WINDOW",
  );

  const r = counts(row, CI_RECOVERY_FIELDS, "RECOVERY");
  checkRecoveryCounts(r);

  if (!hasObservationWindow) {
    emptyCounts(r, "RECOVERY");
  }

  ensure(Array.isArray(row.byFailureCode), "RECOVERY_GROUP_ARRAY");

  const seen = new Set<string>();

  const groups = row.byFailureCode.map(value => {
    const item = record(
      value,
      ["source", "failureCode", ...CI_RECOVERY_FIELDS],
      "RECOVERY_GROUP",
    );

    const source = code(
      item.source, RECOVERY_SOURCES, "RECOVERY_SOURCE",
    );

    const failureCode = code(
      item.failureCode, FAILURE_CODES, "RECOVERY_FAILURE_CODE",
    );

    const key = source + ":" + failureCode;

    ensure(
      !seen.has(key),
      "DUPLICATE_RECOVERY_GROUP",
    );

    seen.add(key);

    const group = counts(
      item, CI_RECOVERY_FIELDS, "RECOVERY_GROUP",
    );

    checkRecoveryCounts(group);

    ensure(
      group.failureRecords > 0,
      "EMPTY_RECOVERY_GROUP",
    );

    return Object.freeze({
      source,
      failureCode,
      ...group,
    });
  });

  for (const key of CI_RECOVERY_FIELDS) {
    ensure(
      sum(groups.map(g => g[key])) === r[key],
      "RECOVERY_GROUP_PARTITION_" + key,
    );
  }

  return Object.freeze({
    activatedAt,
    hasObservationWindow,
    ...r,
    byFailureCode: Object.freeze(
      groups.sort((a, b) =>
        (a.source + ":" + a.failureCode).localeCompare(
          b.source + ":" + b.failureCode,
        )
      ),
    ),
  });
}

function aggregateDiagnostics(
  total: CIDiagnosticEvidence,
  rows: readonly CIDiagnosticEvidence[],
): void {
  for (const key of CI_HISTORICAL_FIELDS) {
    const values = rows.map(row => row.historical[key]);

    const expected =
      key === "maximumOccurrencesPerIncident"
        ? maximum(values)
        : sum(values);

    ensure(
      total.historical[key] === expected,
      "HISTORICAL_AGGREGATION_" + key,
    );
  }

  for (const key of CI_CURRENT_FIELDS) {
    ensure(
      total.current[key] ===
        sum(rows.map(row => row.current[key])),
      "CURRENT_AGGREGATION_" + key,
    );
  }

  const ageSamples = rows
    .map(row => row.current.nonResolvedMaxAgeSeconds)
    .filter((value): value is number => value !== null);

  ensure(
    total.current.nonResolvedMaxAgeSeconds ===
      (
        ageSamples.length === 0
          ? null
          : maximum(ageSamples)
      ),
    "MAX_AGE_AGGREGATION",
  );

  for (const key of CI_HISTORY_FIELDS) {
    ensure(
      total.history[key] ===
        sum(rows.map(row => row.history[key])),
      "HISTORY_AGGREGATION_" + key,
    );
  }

  for (const key of Object.keys(DIMENSIONS) as DimensionKey[]) {
    const expected = new Map<string, DimensionRow[]>();

    for (const row of rows) {
      for (const item of row.historical[key]) {
        const list = expected.get(item.code) || [];
        list.push(item);
        expected.set(item.code, list);
      }
    }

    const actual = total.historical[key];

    ensure(
      actual.length === expected.size,
      "DIMENSION_AGGREGATE_POPULATION",
    );

    for (const item of actual) {
      const children = expected.get(item.code);

      ensure(
        children !== undefined,
        "DIMENSION_AGGREGATE_CODE",
      );

      for (const field of [
        "occurrenceRecords",
        "distinctIncidents",
        "directlyAffectedStores",
      ] as const) {
        ensure(
          item[field] ===
            sum(children.map(child => child[field])),
          "DIMENSION_AGGREGATE_" + field,
        );
      }
    }
  }
}

function aggregateRecovery(
  total: CIRecoveryEvidence,
  rows: readonly CIRecoveryEvidence[],
): void {
  ensure(
    rows.every(row =>
      sameActivation(row.activatedAt, total.activatedAt)
    ),
    "RECOVERY_ACTIVATION_AGGREGATION",
  );

  for (const key of CI_RECOVERY_FIELDS) {
    ensure(
      total[key] === sum(rows.map(row => row[key])),
      "RECOVERY_AGGREGATION_" + key,
    );
  }

  const expected = new Map<string, RecoveryGroup[]>();

  for (const row of rows) {
    for (const item of row.byFailureCode) {
      const key = item.source + ":" + item.failureCode;
      const list = expected.get(key) || [];

      list.push(item);
      expected.set(key, list);
    }
  }

  ensure(
    total.byFailureCode.length === expected.size,
    "RECOVERY_AGGREGATE_POPULATION",
  );

  for (const group of total.byFailureCode) {
    const children = expected.get(
      group.source + ":" + group.failureCode,
    );

    ensure(
      children !== undefined,
      "RECOVERY_AGGREGATE_CODE",
    );

    for (const key of CI_RECOVERY_FIELDS) {
      ensure(
        group[key] ===
          sum(children.map(child => child[key])),
        "RECOVERY_GROUP_AGGREGATION_" + key,
      );
    }
  }
}

function capture(
  raw: unknown,
  expectedWindow: boolean,
  currentAt: bigint,
): CICaptureEvidence {
  const row = record(
    raw,
    [
      "activatedAt",
      "hasRequestedPeriodWindow",
      "current",
      "historical",
    ],
    "CAPTURE_PIPELINE",
  );

  const activatedAt = timestampOrNull(
    row.activatedAt, currentAt,
  );

  const hasRequestedPeriodWindow = bool(
    row.hasRequestedPeriodWindow,
    "CAPTURE_PERIOD_WINDOW",
  );

  ensure(
    hasRequestedPeriodWindow === expectedWindow,
    "CAPTURE_WINDOW_MISMATCH",
  );

  const c = counts(
    record(
      row.current,
      CI_CAPTURE_CURRENT_FIELDS,
      "CAPTURE_CURRENT",
    ),
    CI_CAPTURE_CURRENT_FIELDS,
    "CAPTURE_CURRENT",
  );

  ensure(
    sum([
      c.pendingRecords,
      c.retryableFailedRecords,
      c.registeredRecords,
      c.needsReviewRecords,
      c.noLongerEligibleRecords,
    ]) === c.attemptRecords &&

    c.dueRecords <= sum([
      c.pendingRecords,
      c.retryableFailedRecords,
    ]) &&

    c.recordedAttemptCounterTotal >= sum([
      c.registeredRecords,
      c.needsReviewRecords,
    ]) &&

    BigInt(c.recordedAttemptCounterTotal) <=
      BigInt(c.attemptRecords) * BigInt(10),

    "CAPTURE_CURRENT_PARTITIONS",
  );

  const h = counts(
    record(
      row.historical,
      CI_CAPTURE_HISTORY_FIELDS,
      "CAPTURE_HISTORY",
    ),
    CI_CAPTURE_HISTORY_FIELDS,
    "CAPTURE_HISTORY",
  );

  ensure(
    sum([
      h.registeredStateRecords,
      h.retryableFailedStateRecords,
      h.needsReviewStateRecords,
    ]) <= h.historyRecords,
    "CAPTURE_HISTORY_SUBSETS",
  );

  if (!hasRequestedPeriodWindow) {
    emptyCounts(h, "CAPTURE_HISTORY");
  }

  return Object.freeze({
    activatedAt,
    hasRequestedPeriodWindow,
    current: c,
    historical: h,
  });
}

function deferred(raw: unknown) {
  const keys = Object.keys(
    CI_DEFERRED_REASONS,
  ) as DeferredId[];

  const row = record(raw, keys, "DEFERRED_METRICS");

  const entries = keys.map(key => {
    const item = record(
      row[key],
      ["value", "availability", "reason"],
      "DEFERRED_METRIC",
    );

    ensure(
      item.value === null &&
      item.availability === "unavailable" &&
      item.reason === CI_DEFERRED_REASONS[key],
      "DEFERRED_POLICY_" + key,
    );

    return [
      key,
      Object.freeze({
        value: null,
        availability: "unavailable" as const,
        reason: CI_DEFERRED_REASONS[key],
      }),
    ] as const;
  });

  return Object.freeze(
    Object.fromEntries(entries),
  ) as Readonly<Record<
    DeferredId,
    Readonly<{
      value: null;
      availability: "unavailable";
      reason: string;
    }>
  >>;
}

export function prepareContinuousImprovementSnapshot(
  scopeInput: unknown,
  periodInput: unknown,
  clock: Date,
) {
  const prepared = prepareIntelligenceSnapshot(
    scopeInput,
    periodInput,
    [...CONTINUOUS_IMPROVEMENT_METRIC_IDS],
    clock,
  );

  const {
    p_store_id,
    p_start_date,
    p_end_date_exclusive,
    p_as_of,
  } = prepared.rpcArgs;

  return Object.freeze({
    scope: prepared.scope,
    period: prepared.period,

    rpcArgs: Object.freeze({
      p_store_id,
      p_start_date,
      p_end_date_exclusive,
      p_as_of,
    }),
  });
}

export function validateContinuousImprovementEvidence(
  base: Pick<
    BaseSnapshot,
    "scope" | "asOf" | "eligibleStoreCount" | "perStore"
  >,
  requestedPeriodWindow: boolean,
  currentObservedAtInput: unknown,
  globalInput: unknown,
  perStoreInput: unknown,
  globalOnlyInput: unknown,
  captureInput: unknown,
  deferredInput: unknown,
) {
  const currentObservedAt = text(
    currentObservedAtInput,
    "CURRENT_OBSERVED_AT",
  );

  const currentAt = micros(currentObservedAt);

  ensure(
    currentAt >= micros(base.asOf),
    "CURRENT_CLOCK_BEFORE_HISTORICAL_CLOCK",
  );

  ensure(
    Array.isArray(perStoreInput) &&
    perStoreInput.length === base.eligibleStoreCount &&
    base.perStore.length === base.eligibleStoreCount,
    "STORE_POPULATION",
  );

  const expected = new Map(
    base.perStore.map(row => [row.storeId, row]),
  );

  ensure(
    expected.size === base.eligibleStoreCount,
    "BASE_STORE_DUPLICATION",
  );

  const seen = new Set<string>();

  const perStore: CIStoreEvidence[] =
    perStoreInput.map(value => {
      const row = record(
        value,
        [
          "storeId",
          "organizationId",
          "observedFrom",
          "observedUntil",
          ...DIAGNOSTIC_KEYS,
          "operationalRecovery",
        ],
        "STORE_EVIDENCE",
      );

      const storeId = text(row.storeId, "STORE_ID");

      const organizationId = text(
        row.organizationId, "ORGANIZATION_ID",
      );

      const canonical = expected.get(storeId);

      ensure(
        canonical !== undefined &&
        !seen.has(storeId) &&
        organizationId === canonical.organizationId &&
        (
          base.scope.kind === "global" ||
          storeId === base.scope.storeId
        ),
        "STORE_IDENTITY",
      );

      seen.add(storeId);

      const observedFrom = text(
        row.observedFrom, "OBSERVED_FROM",
      );

      const observedUntil = text(
        row.observedUntil, "OBSERVED_UNTIL",
      );

      const from = micros(observedFrom);
      const until = micros(observedUntil);

      ensure(
        from === micros(canonical.observedFrom) &&
        until === micros(canonical.observedUntil),
        "STORE_BOUNDARIES",
      );

      const hasWindow = from < until;

      const evidence = diagnostic(
        row,
        hasWindow,
        true,
        hasWindow ? 1 : 0,
        1,
      );

      ensure(
        evidence.historical.directlyAffectedStores ===
          (
            evidence.historical.occurrenceRecords > 0
              ? 1 : 0
          ) &&

        evidence.current.storesWithNonResolvedRecords ===
          (
            evidence.current.nonResolvedRecords > 0
              ? 1 : 0
          ),

        "STORE_BREADTH_PARITY",
      );

      for (const key of Object.keys(
        DIMENSIONS,
      ) as DimensionKey[]) {
        ensure(
          evidence.historical[key].every(item =>
            item.directlyAffectedStores === 1
          ),
          "STORE_DIMENSION_BREADTH",
        );
      }

      const canonicalMetric =
        canonical.metrics.diagnostic_occurrences;

      if (hasWindow) {
        ensure(
          canonicalMetric !== undefined &&
          canonicalMetric.value ===
            evidence.historical.occurrenceRecords,
          "CANONICAL_OCCURRENCE_PARITY",
        );
      } else {
        ensure(
          canonicalMetric !== undefined &&
          canonicalMetric.value === null &&
          canonicalMetric.availability === "unavailable",
          "CANONICAL_EMPTY_WINDOW",
        );
      }

      const operationalRecovery = recovery(
        row.operationalRecovery,
        activation =>
          hasWindow &&
          activation !== null &&
          until > micros(activation),
        currentAt,
      );

      return Object.freeze({
        storeId,
        organizationId,
        observedFrom,
        observedUntil,
        ...evidence,
        operationalRecovery,
      });
    });

  perStore.sort((a, b) =>
    a.storeId.localeCompare(b.storeId)
  );

  const observedStores = perStore.filter(
    row => row.hasObservationWindow,
  ).length;

  const globalRow = record(
    globalInput,
    [...DIAGNOSTIC_KEYS, "operationalRecovery"],
    "GLOBAL_STORE_EVIDENCE",
  );

  const globalDiagnostic = diagnostic(
    globalRow,
    observedStores > 0,
    perStore.length > 0,
    observedStores,
    perStore.length,
  );

  aggregateDiagnostics(globalDiagnostic, perStore);

  const globalRecovery = recovery(
    globalRow.operationalRecovery,
    activation =>
      activation !== null &&
      perStore.some(row =>
        row.hasObservationWindow &&
        micros(row.observedUntil) > micros(activation)
      ),
    currentAt,
  );

  aggregateRecovery(
    globalRecovery,
    perStore.map(row => row.operationalRecovery),
  );

  const global = Object.freeze({
    ...globalDiagnostic,
    operationalRecovery: globalRecovery,
  });

  let globalOnlyDiagnostics: Readonly<{
    hasRequestedPeriodWindow: boolean;
    organizationOnly: CIDiagnosticEvidence;
    systemOnly: CIDiagnosticEvidence;
    allIncludedDiagnostics: CIDiagnosticEvidence;
  }> | null = null;

  let capturePipeline: Readonly<{
    ai_run: CICaptureEvidence;
    operational: CICaptureEvidence;
  }> | null = null;

  if (base.scope.kind === "store") {
    ensure(
      globalOnlyInput === null &&
      captureInput === null,
      "INDIVIDUAL_GLOBAL_ONLY_LEAK",
    );
  } else {
    const only = record(
      globalOnlyInput,
      [
        "hasRequestedPeriodWindow",
        "organizationOnly",
        "systemOnly",
        "allIncludedDiagnostics",
      ],
      "GLOBAL_ONLY",
    );

    ensure(
      bool(
        only.hasRequestedPeriodWindow,
        "GLOBAL_REQUESTED_WINDOW",
      ) === requestedPeriodWindow,
      "GLOBAL_REQUESTED_WINDOW_MISMATCH",
    );

    const organizationOnly = diagnostic(
      record(
        only.organizationOnly,
        DIAGNOSTIC_KEYS,
        "ORGANIZATION_ONLY",
      ),
      requestedPeriodWindow,
      true,
      0,
      0,
    );

    const systemOnly = diagnostic(
      record(
        only.systemOnly,
        DIAGNOSTIC_KEYS,
        "SYSTEM_ONLY",
      ),
      requestedPeriodWindow,
      true,
      0,
      0,
    );

    const allIncludedDiagnostics = diagnostic(
      record(
        only.allIncludedDiagnostics,
        DIAGNOSTIC_KEYS,
        "ALL_INCLUDED",
      ),
      requestedPeriodWindow,
      true,
      observedStores,
      perStore.length,
    );

    aggregateDiagnostics(
      allIncludedDiagnostics,
      [
        globalDiagnostic,
        organizationOnly,
        systemOnly,
      ],
    );

    globalOnlyDiagnostics = Object.freeze({
      hasRequestedPeriodWindow: requestedPeriodWindow,
      organizationOnly,
      systemOnly,
      allIncludedDiagnostics,
    });

    const pipelines = record(
      captureInput,
      ["ai_run", "operational"],
      "CAPTURE_PIPELINES",
    );

    const aiRun = capture(
      pipelines.ai_run,
      requestedPeriodWindow,
      currentAt,
    );

    const operational = capture(
      pipelines.operational,
      requestedPeriodWindow,
      currentAt,
    );

    ensure(
      sameActivation(
        operational.activatedAt,
        globalRecovery.activatedAt,
      ),
      "OPERATIONAL_ACTIVATION_PARITY",
    );

    capturePipeline = Object.freeze({
      ai_run: aiRun,
      operational,
    });
  }

  return Object.freeze({
    currentObservedAt,
    global,
    perStore: Object.freeze(perStore),
    globalOnlyDiagnostics,
    capturePipeline,
    deferredMetrics: deferred(deferredInput),
  });
}

export function adaptContinuousImprovementSnapshot(
  scopeInput: unknown,
  periodInput: unknown,
  clock: Date,
  raw: unknown,
) {
  const prepared = prepareContinuousImprovementSnapshot(
    scopeInput, periodInput, clock,
  );

  const root = record(
    raw,
    [
      "schemaVersion",
      "nucleusId",
      "base",
      "currentObservedAt",
      "global",
      "perStore",
      "globalOnlyDiagnostics",
      "capturePipeline",
      "deferredMetrics",
    ],
    "ROOT",
  );

  ensure(
    root.schemaVersion === 1 &&
    root.nucleusId === "continuous_improvement",
    "NUCLEUS_IDENTITY",
  );

  const base = adaptIntelligenceSnapshot(
    prepared.scope,
    prepared.period,
    [...CONTINUOUS_IMPROVEMENT_METRIC_IDS],
    clock,
    root.base,
  );

  const asOf = micros(prepared.rpcArgs.p_as_of);

  const end = dayBoundary(
    prepared.rpcArgs.p_end_date_exclusive,
  );

  const upper = asOf < end ? asOf : end;

  const start =
    prepared.rpcArgs.p_start_date === null
      ? null
      : dayBoundary(prepared.rpcArgs.p_start_date);

  const requestedPeriodWindow =
    start === null || start < upper;

  const evidence =
    validateContinuousImprovementEvidence(
      base,
      requestedPeriodWindow,
      root.currentObservedAt,
      root.global,
      root.perStore,
      root.globalOnlyDiagnostics,
      root.capturePipeline,
      root.deferredMetrics,
    );

  return Object.freeze({
    schemaVersion: 1 as const,
    nucleusId: "continuous_improvement" as const,
    base,
    ...evidence,
  });
}

export type ContinuousImprovementSnapshot =
  ReturnType<typeof adaptContinuousImprovementSnapshot>;
