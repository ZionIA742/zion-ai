import {
  createIntelligenceMetric,
  type IntelligenceMetric,
} from "./zion-admin-intelligence-engine";

import {
  adaptIntelligenceSnapshot,
  prepareIntelligenceSnapshot,
} from "./zion-admin-intelligence-snapshot";

import {
  PRODUCT_USAGE_METRIC_IDS,
  projectProductUsageEvidence,
} from "./zion-admin-intelligence-product-usage";

export const PRODUCT_USAGE_COMPLEMENTARY_IDS = Object.freeze([
  "followup_events_recorded",
  "catalog_quote_items_recorded",
  "whatsapp_incoming_recorded",
  "whatsapp_accepted_recorded",
  "payment_events_recorded",
  "quote_pdf_versions_recorded",
  "contract_pdf_versions_recorded",
] as const);

export type ProductUsageComplementaryId =
  typeof PRODUCT_USAGE_COMPLEMENTARY_IDS[number];

export type ProductUsageComplementaryEvidence = Readonly<{
  metric: IntelligenceMetric;
  activeDays: IntelligenceMetric;
  lastRecordedAt: string | null;
  duplicateSourceRows: number | null;
  timestampConflicts: number | null;
}>;

type BaseSnapshot =
  ReturnType<typeof adaptIntelligenceSnapshot>;

function invalid(): never {
  throw new Error("INVALID_PRODUCT_USAGE_SNAPSHOT");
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

/**
 * Compare PostgreSQL timestamps without losing
 * sub-millisecond precision.
 */
function micros(value: unknown): bigint {
  if (typeof value !== "string") {
    return invalid();
  }

  const match =
    /^([0-9]{4}-[0-9]{2}-[0-9]{2})T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.([0-9]{1,6}))?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])$/.exec(value);

  if (!match || match[1].startsWith("0000")) {
    return invalid();
  }

  const calendar = new Date(match[1] + "T00:00:00Z");

  if (
    !Number.isFinite(calendar.getTime()) ||
    calendar.toISOString().slice(0, 10) !== match[1]
  ) {
    return invalid();
  }

  const ms = Date.parse(value);

  if (!Number.isFinite(ms)) {
    return invalid();
  }

  const fraction = (match[2] ?? "").padEnd(6, "0");

  return BigInt(ms) * BigInt(1000) +
    BigInt(fraction.slice(3));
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

function countMetric(value: unknown): IntelligenceMetric {
  const metric = createIntelligenceMetric(value);

  if (metric.value !== null) {
    count(metric.value);
  }

  return metric;
}

function exactMetric(
  metric: IntelligenceMetric,
  availability: IntelligenceMetric["availability"],
  reason: string,
  value: number | null,
): void {
  if (
    metric.availability !== availability ||
    metric.reason !== reason ||
    metric.value !== value
  ) {
    return invalid();
  }
}

function validateEvidence(
  input: unknown,
  from: bigint,
  until: bigint,
  maximumDays: number,
): ProductUsageComplementaryEvidence {
  const row = record(input, [
    "metric",
    "activeDays",
    "lastRecordedAt",
    "duplicateSourceRows",
    "timestampConflicts",
  ]);

  const metric = countMetric(row.metric);
  const activeDays = countMetric(row.activeDays);

  if (from >= until) {
    exactMetric(
      metric,
      "unavailable",
      "NO_OBSERVATION_WINDOW",
      null,
    );

    exactMetric(
      activeDays,
      "unavailable",
      "NO_OBSERVATION_WINDOW",
      null,
    );

    if (
      row.lastRecordedAt !== null ||
      row.duplicateSourceRows !== null ||
      row.timestampConflicts !== null
    ) {
      return invalid();
    }

    return Object.freeze({
      metric,
      activeDays,
      lastRecordedAt: null,
      duplicateSourceRows: null,
      timestampConflicts: null,
    });
  }

  if (
    metric.availability !== "partial" ||
    metric.reason !== "RECORDED_DATA_ONLY"
  ) {
    return invalid();
  }

  const eventCount = count(metric.value);
  const duplicates = count(row.duplicateSourceRows);
  const conflicts = count(row.timestampConflicts);

  if (
    conflicts > duplicates ||
    conflicts > eventCount ||
    (eventCount === 0 && duplicates !== 0)
  ) {
    return invalid();
  }

  let lastRecordedAt: string | null = null;

  if (conflicts > 0) {
    exactMetric(
      activeDays,
      "partial",
      "CONFLICTING_EVENT_TIMESTAMPS",
      null,
    );

    if (row.lastRecordedAt !== null) {
      return invalid();
    }
  } else {
    if (
      activeDays.availability !== "partial" ||
      activeDays.reason !== "RECORDED_DATA_ONLY"
    ) {
      return invalid();
    }

    const days = count(activeDays.value);

    if (
      days > eventCount ||
      days > maximumDays ||
      (eventCount > 0 && days === 0)
    ) {
      return invalid();
    }

    if (eventCount === 0) {
      if (
        days !== 0 ||
        row.lastRecordedAt !== null
      ) {
        return invalid();
      }
    } else {
      if (typeof row.lastRecordedAt !== "string") {
        return invalid();
      }

      const last = micros(row.lastRecordedAt);

      if (last < from || last >= until) {
        return invalid();
      }

      lastRecordedAt = row.lastRecordedAt;
    }
  }

  return Object.freeze({
    metric,
    activeDays,
    lastRecordedAt,
    duplicateSourceRows: duplicates,
    timestampConflicts: conflicts,
  });
}

/**
 * The base snapshot must already have passed the
 * canonical server-side snapshot adapter.
 *
 * No client inventory or untrusted scope is accepted
 * as proof of authorization.
 */
export function validateProductUsageComplementary(
  base: BaseSnapshot,
  input: unknown,
) {
  if (
    !Array.isArray(input) ||
    input.length !== base.eligibleStoreCount ||
    input.length !== base.receivedStores ||
    input.length !== base.perStore.length
  ) {
    return invalid();
  }

  const expected = new Map(
    base.perStore.map(store => [
      store.storeId,
      store,
    ]),
  );

  if (expected.size !== base.perStore.length) {
    return invalid();
  }

  const seen = new Set<string>();

  const maximumDays = base.period?.days ?? 0;

  if (
    !Number.isSafeInteger(maximumDays) ||
    maximumDays < 0 ||
    (base.perStore.length > 0 && maximumDays === 0)
  ) {
    return invalid();
  }

  const rows = input.map(value => {
    const row = record(value, [
      "storeId",
      "organizationId",
      "observedFrom",
      "observedUntil",
      "signals",
    ]);

    if (
      typeof row.storeId !== "string" ||
      typeof row.organizationId !== "string" ||
      seen.has(row.storeId)
    ) {
      return invalid();
    }

    const store = expected.get(row.storeId);

    if (
      !store ||
      row.organizationId !== store.organizationId
    ) {
      return invalid();
    }

    const from = micros(row.observedFrom);
    const until = micros(row.observedUntil);

    if (
      from !== micros(store.observedFrom) ||
      until !== micros(store.observedUntil)
    ) {
      return invalid();
    }

    seen.add(row.storeId);

    const signals = record(
      row.signals,
      PRODUCT_USAGE_COMPLEMENTARY_IDS,
    );

    const validated = Object.freeze(
      Object.fromEntries(
        PRODUCT_USAGE_COMPLEMENTARY_IDS.map(id => [
          id,
          validateEvidence(
            signals[id],
            from,
            until,
            maximumDays,
          ),
        ]),
      ),
    ) as Readonly<
      Record<
        ProductUsageComplementaryId,
        ProductUsageComplementaryEvidence
      >
    >;

    return Object.freeze({
      storeId: store.storeId,
      organizationId: store.organizationId,
      observedFrom: store.observedFrom,
      observedUntil: store.observedUntil,
      signals: validated,
    });
  });

  if (seen.size !== expected.size) {
    return invalid();
  }

  rows.sort((a, b) =>
    a.storeId < b.storeId ? -1 :
    a.storeId > b.storeId ? 1 : 0,
  );

  return Object.freeze(rows);
}

export function prepareProductUsageSnapshot(
  scope: unknown,
  period: unknown,
  clock: Date,
) {
  const prepared = prepareIntelligenceSnapshot(
    scope,
    period,
    PRODUCT_USAGE_METRIC_IDS,
    clock,
  );

  return Object.freeze({
    scope: prepared.scope,
    period: prepared.period,
    metricIds: prepared.metricIds,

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
 * Pure adapter for the installed product-usage RPC.
 * Must only receive a trusted server RPC response.
 *
 * PDF production is not Central Documents usage.
 * This adapter preserves evidence, without making
 * behavioral or abandonment classifications.
 */
export function adaptProductUsageSnapshot(
  scope: unknown,
  period: unknown,
  clock: Date,
  raw: unknown,
) {
  const request = prepareProductUsageSnapshot(
    scope,
    period,
    clock,
  );

  const root = record(raw, [
    "schemaVersion",
    "nucleusId",
    "base",
    "complementary",
  ]);

  if (
    root.schemaVersion !== 1 ||
    root.nucleusId !== "product_usage"
  ) {
    return invalid();
  }

  const base = adaptIntelligenceSnapshot(
    request.scope,
    request.period,
    request.metricIds,
    new Date(request.rpcArgs.p_as_of),
    root.base,
  );

  const complementary =
    validateProductUsageComplementary(
      base,
      root.complementary,
    );

  return Object.freeze({
    schemaVersion: 1 as const,
    nucleusId: "product_usage" as const,
    base,
    initialEvidence: projectProductUsageEvidence(base),
    complementary,
  });
}
