import {
  prepareIntelligenceSnapshot,
  adaptIntelligenceSnapshot,
} from "./zion-admin-intelligence-snapshot";

export const AI_PERFORMANCE_METRIC_IDS = Object.freeze([
  "ai_runs_recorded",
  "ai_runs_succeeded",
  "ai_runs_failed",
  "ai_runs_with_cost",
  "ai_tokens_total",
  "sales_ai_messages",
  "assistant_messages",
  "assistant_incoming_messages",
] as const);

export const AI_PERFORMANCE_EVIDENCE_CLASSES = Object.freeze([
  "all",
  "sales_explicit_type",
  "assistant_explicit",
  "sales_other_marker",
  "sales_capture_only",
  "assistant_capture_only",
  "conflicting_markers",
  "unclassified",
] as const);

export type AiPerformanceEvidenceClass =
  typeof AI_PERFORMANCE_EVIDENCE_CLASSES[number];

const countFields = [
  "recordedRuns",
  "recordedSucceeded",
  "recordedFailed",
  "recordedQueuedOrRunning",
  "recordedOtherStatus",
  "terminalWithoutFinishedAt",
  "salesCaptureRecords",
  "assistantCaptureRecords",
  "costSamples",
  "tokenSamples",
  "completedSucceeded",
  "completedFailed",
  "latencySamples",
  "zeroLatencySamples",
  "positiveLatencySamples",
] as const;

const nullableFields = [
  "inputTokens",
  "outputTokens",
  "latencySumMs",
  "latencyP50Ms",
  "latencyP95Ms",
  "positiveLatencySumMs",
  "positiveLatencyP50Ms",
  "positiveLatencyP95Ms",
] as const;

const nullableAdditiveFields = [
  "inputTokens",
  "outputTokens",
  "latencySumMs",
  "positiveLatencySumMs",
] as const;

type CountField = typeof countFields[number];
type NullableField = typeof nullableFields[number];

export type AiPerformanceEvidenceGroup = Readonly<
  {
    evidenceClass: AiPerformanceEvidenceClass;
    costUsd: string | null;
  } &
  Record<CountField, number> &
  Record<NullableField, number | null>
>;

export type AiPerformanceEvidenceScope = Readonly<{
  hasObservationWindow: boolean;
  groups: readonly AiPerformanceEvidenceGroup[];
}>;

type CanonicalSnapshot =
  ReturnType<typeof adaptIntelligenceSnapshot>;

function invalid(): never {
  throw new Error("INVALID_AI_PERFORMANCE_SNAPSHOT");
}

function record(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    !keys.every(key =>
      Object.prototype.hasOwnProperty.call(value, key),
    )
  ) {
    return invalid();
  }

  return value as Record<string, unknown>;
}

function count(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    return invalid();
  }

  return value;
}

function nullableCount(value: unknown): number | null {
  return value === null ? null : count(value);
}

function sum(values: readonly number[]): number {
  const total = values.reduce(
    (result, value) => result + BigInt(value),
    BigInt(0),
  );

  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    return invalid();
  }

  return Number(total);
}

function nullableSum(
  values: readonly (number | null)[],
): number | null {
  const known = values.filter(
    (value): value is number => value !== null,
  );

  return known.length ? sum(known) : null;
}

/**
 * Do not convert a database decimal amount to Number.
 * Preserve the exact original representation.
 */
function decimal(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length > 256 ||
    !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value)
  ) {
    return invalid();
  }

  return value;
}

function decimalUnits(value: string, scale: number): bigint {
  const [whole, fraction = ""] = value.split(".");

  return BigInt(
    whole + fraction.padEnd(scale, "0"),
  );
}

function equalDecimalTotal(
  total: string | null,
  parts: readonly (string | null)[],
): boolean {
  const known = parts.filter(
    (value): value is string => value !== null,
  );

  if (known.length === 0) {
    return total === null;
  }

  if (total === null) {
    return false;
  }

  const scale = Math.max(
    ...[total, ...known].map(
      value => value.split(".")[1]?.length ?? 0,
    ),
  );

  const expected = known.reduce(
    (result, value) =>
      result + decimalUnits(value, scale),
    BigInt(0),
  );

  return decimalUnits(total, scale) === expected;
}

/**
 * Canonical bounds have already undergone precise
 * validation by adaptIntelligenceSnapshot.
 * Preserve microseconds when detecting empty windows.
 */
function micros(value: string): bigint {
  const ms = Date.parse(value);

  const match =
    /(?:\.([0-9]{1,6}))?(?:Z|[+-][0-9]{2}:[0-9]{2})$/
      .exec(value);

  if (!match || !Number.isFinite(ms)) {
    return invalid();
  }

  return BigInt(ms) * BigInt(1000) +
    BigInt((match[1] ?? "").padEnd(6, "0").slice(3));
}

function validateLatency(
  samples: number,
  total: number | null,
  p50: number | null,
  p95: number | null,
  positive: boolean,
): void {
  if (samples === 0) {
    if (total !== null || p50 !== null || p95 !== null) {
      invalid();
    }
    return;
  }

  if (
    total === null ||
    p50 === null ||
    p95 === null ||
    p50 > p95 ||
    p95 > total ||
    (positive && (p50 === 0 || total < samples))
  ) {
    invalid();
  }

  if (
    samples === 1 &&
    (total !== p50 || total !== p95)
  ) {
    invalid();
  }
}

function validateGroup(
  raw: unknown,
  expected: AiPerformanceEvidenceClass,
  hasWindow: boolean,
): AiPerformanceEvidenceGroup {
  const row = record(raw, [
    "evidenceClass",
    "costUsd",
    ...countFields,
    ...nullableFields,
  ]);

  if (row.evidenceClass !== expected) {
    return invalid();
  }

  const counts = Object.fromEntries(
    countFields.map(key => [key, count(row[key])]),
  ) as Record<CountField, number>;

  const amounts = Object.fromEntries(
    nullableFields.map(key => [
      key,
      nullableCount(row[key]),
    ]),
  ) as Record<NullableField, number | null>;

  const group = Object.freeze({
    evidenceClass: expected,
    ...counts,
    ...amounts,
    costUsd: row.costUsd === null
      ? null
      : decimal(row.costUsd),
  });

  if (
    group.recordedRuns !== sum([
      group.recordedSucceeded,
      group.recordedFailed,
      group.recordedQueuedOrRunning,
      group.recordedOtherStatus,
    ]) ||

    group.terminalWithoutFinishedAt > sum([
      group.recordedSucceeded,
      group.recordedFailed,
    ]) ||

    group.costSamples > group.recordedRuns ||
    group.tokenSamples > group.recordedRuns ||
    group.salesCaptureRecords > group.recordedRuns ||
    group.assistantCaptureRecords > group.recordedRuns ||

    group.latencySamples > group.completedSucceeded ||

    group.latencySamples !== sum([
      group.zeroLatencySamples,
      group.positiveLatencySamples,
    ])
  ) {
    return invalid();
  }

  if (
    (group.costSamples === 0) !==
      (group.costUsd === null) ||

    (group.tokenSamples === 0) !==
      (group.inputTokens === null) ||

    (group.tokenSamples === 0) !==
      (group.outputTokens === null)
  ) {
    return invalid();
  }

  validateLatency(
    group.latencySamples,
    group.latencySumMs,
    group.latencyP50Ms,
    group.latencyP95Ms,
    false,
  );

  validateLatency(
    group.positiveLatencySamples,
    group.positiveLatencySumMs,
    group.positiveLatencyP50Ms,
    group.positiveLatencyP95Ms,
    true,
  );

  // Removing zeros cannot change the sum.
  if (
    group.latencySumMs !== (
      group.latencySamples === 0
        ? null
        : group.positiveLatencySumMs ?? 0
    )
  ) {
    return invalid();
  }

  if (group.latencySamples > 0) {
    // PostgreSQL percentile_disc uses the ceiling rank.
    const n = BigInt(group.latencySamples);
    const zeros = BigInt(group.zeroLatencySamples);

    const rank50 = (n * BigInt(50) + BigInt(99)) / BigInt(100);
    const rank95 = (n * BigInt(95) + BigInt(99)) / BigInt(100);

    if (
      (group.latencyP50Ms === 0) !==
        (zeros >= rank50) ||

      (group.latencyP95Ms === 0) !==
        (zeros >= rank95)
    ) {
      return invalid();
    }
  }

  if (
    !hasWindow &&
    countFields.some(key => group[key] !== 0)
  ) {
    return invalid();
  }

  return group;
}

/**
 * Compare only additive fields.
 * Percentiles cannot be reconstructed by summing or
 * averaging percentiles from independent populations.
 */
function assertAdditiveParity(
  total: AiPerformanceEvidenceGroup,
  parts: readonly AiPerformanceEvidenceGroup[],
): void {
  for (const key of countFields) {
    if (total[key] !== sum(parts.map(part => part[key]))) {
      invalid();
    }
  }

  for (const key of nullableAdditiveFields) {
    if (
      total[key] !==
      nullableSum(parts.map(part => part[key]))
    ) {
      invalid();
    }
  }

  if (
    !equalDecimalTotal(
      total.costUsd,
      parts.map(part => part.costUsd),
    )
  ) {
    invalid();
  }
}

function validateGroups(
  raw: unknown,
  hasWindow: boolean,
): readonly AiPerformanceEvidenceGroup[] {
  if (
    !Array.isArray(raw) ||
    raw.length !== AI_PERFORMANCE_EVIDENCE_CLASSES.length
  ) {
    return invalid();
  }

  const groups = AI_PERFORMANCE_EVIDENCE_CLASSES.map(
    (expected, index) =>
      validateGroup(raw[index], expected, hasWindow),
  );

  assertAdditiveParity(groups[0], groups.slice(1));

  return Object.freeze(groups);
}

export function prepareAiPerformanceSnapshot(
  scopeInput: unknown,
  periodInput: unknown,
  clock: Date,
) {
  const prepared = prepareIntelligenceSnapshot(
    scopeInput,
    periodInput,
    AI_PERFORMANCE_METRIC_IDS,
    clock,
  );

  const args = prepared.rpcArgs;

  return Object.freeze({
    scope: prepared.scope,
    period: prepared.period,

    rpcArgs: Object.freeze({
      p_store_id: args.p_store_id,
      p_start_date: args.p_start_date,
      p_end_date_exclusive: args.p_end_date_exclusive,
      p_as_of: args.p_as_of,
    }),
  });
}

export function validateAiPerformanceEvidence(
  base: CanonicalSnapshot,
  globalInput: unknown,
  perStoreInput: unknown,
) {
  if (
    !Array.isArray(perStoreInput) ||
    perStoreInput.length !== base.perStore.length ||
    perStoreInput.length !== base.eligibleStoreCount
  ) {
    return invalid();
  }

  const expected = new Map(
    base.perStore.map(row => [row.storeId, row]),
  );

  const seen = new Set<string>();

  const perStore = perStoreInput.map(input => {
    const row = record(input, [
      "storeId",
      "organizationId",
      "observedFrom",
      "observedUntil",
      "hasObservationWindow",
      "groups",
    ]);

    if (
      typeof row.storeId !== "string" ||
      seen.has(row.storeId)
    ) {
      return invalid();
    }

    const canonical = expected.get(row.storeId);

    if (
      !canonical ||
      row.organizationId !== canonical.organizationId ||
      row.observedFrom !== canonical.observedFrom ||
      row.observedUntil !== canonical.observedUntil
    ) {
      return invalid();
    }

    seen.add(row.storeId);

    const hasWindow =
      micros(canonical.observedFrom) <
      micros(canonical.observedUntil);

    if (row.hasObservationWindow !== hasWindow) {
      return invalid();
    }

    const groups = validateGroups(row.groups, hasWindow);

    if (hasWindow) {
      const total = groups[0];

      const totalTokens =
        total.inputTokens === null ||
        total.outputTokens === null
          ? null
          : sum([
              total.inputTokens,
              total.outputTokens,
            ]);

      const checks = [
        ["ai_runs_recorded", total.recordedRuns],
        ["ai_runs_succeeded", total.completedSucceeded],
        ["ai_runs_failed", total.completedFailed],
        ["ai_runs_with_cost", total.costSamples],
        ["ai_tokens_total", totalTokens],
      ] as const;

      for (const [key, value] of checks) {
        if (canonical.metrics[key]?.value !== value) {
          return invalid();
        }
      }
    }

    return Object.freeze({
      storeId: canonical.storeId,
      organizationId: canonical.organizationId,
      observedFrom: canonical.observedFrom,
      observedUntil: canonical.observedUntil,
      hasObservationWindow: hasWindow,
      groups,
    });
  });

  if (seen.size !== expected.size) {
    return invalid();
  }

  perStore.sort(
    (a, b) => a.storeId.localeCompare(b.storeId),
  );

  const global = record(globalInput, [
    "hasObservationWindow",
    "groups",
  ]);

  const hasWindow = perStore.some(
    row => row.hasObservationWindow,
  );

  if (global.hasObservationWindow !== hasWindow) {
    return invalid();
  }

  const groups = validateGroups(global.groups, hasWindow);

  groups.forEach((group, index) => {
    assertAdditiveParity(
      group,
      perStore.map(row => row.groups[index]),
    );
  });

  return Object.freeze({
    global: Object.freeze({
      hasObservationWindow: hasWindow,
      groups,
    }),

    perStore: Object.freeze(perStore),
  });
}

export function adaptAiPerformanceSnapshot(
  scopeInput: unknown,
  periodInput: unknown,
  clock: Date,
  raw: unknown,
) {
  const root = record(raw, [
    "schemaVersion",
    "nucleusId",
    "base",
    "global",
    "perStore",
  ]);

  if (
    root.schemaVersion !== 1 ||
    root.nucleusId !== "ai_performance"
  ) {
    return invalid();
  }

  const base = adaptIntelligenceSnapshot(
    scopeInput,
    periodInput,
    AI_PERFORMANCE_METRIC_IDS,
    clock,
    root.base,
  );

  const evidence = validateAiPerformanceEvidence(
    base,
    root.global,
    root.perStore,
  );

  return Object.freeze({
    schemaVersion: 1 as const,
    nucleusId: "ai_performance" as const,
    base,
    ...evidence,
  });
}
