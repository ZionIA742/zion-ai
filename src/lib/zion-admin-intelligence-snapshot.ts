import {
  COMPARISON_TIMEZONE,
  getComparisonLocalDate,
  resolveComparisonPeriod,
} from "./zion-admin-comparison-engine";

import {
  validateComparisonResponse,
} from "./zion-admin-comparison-request";

import {
  parseIntelligenceScope,
} from "./zion-admin-intelligence-scope";

import {
  parseIntelligencePeriod,
  planIntelligencePeriod,
} from "./zion-admin-intelligence-period";

import {
  createIntelligenceMetric,
} from "./zion-admin-intelligence-engine";

import {
  aggregateIntelligenceBatches,
  INTELLIGENCE_ADDITIVE_METRIC_IDS,
  type IntelligenceAdditiveMetricId,
} from "./zion-admin-intelligence-aggregation";

const allowed = new Set<string>(
  INTELLIGENCE_ADDITIVE_METRIC_IDS,
);

/**
 * Explicit limitations verified against the existing
 * comparison authority. No generic reason stripping.
 */
const sourceLimitationsByMetric: Readonly<
  Partial<Record<IntelligenceAdditiveMetricId, string>>
> = Object.freeze({
  diagnostic_occurrences: "CAPTURED_INCIDENTS_ONLY",
  ai_runs_failed: "RECORDED_DATA_ONLY",
  ai_runs_succeeded: "RECORDED_DATA_ONLY",
  contracts_completed: "RECORDED_DATA_ONLY",
  quotes_sent_recorded: "RECORDED_DATA_ONLY",
});

function invalid(): never {
  throw new Error("INVALID_INTELLIGENCE_SNAPSHOT");
}

function record(
  value: unknown,
  expected: readonly string[],
): Record<string, unknown> {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== expected.length ||
    !expected.every(key =>
      Object.prototype.hasOwnProperty.call(value, key),
    )
  ) {
    return invalid();
  }

  return value as Record<string, unknown>;
}

function metricIds(
  value: unknown,
): IntelligenceAdditiveMetricId[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > allowed.size ||
    value.some(id =>
      typeof id !== "string" || !allowed.has(id),
    ) ||
    new Set(value).size !== value.length
  ) {
    throw new Error("INVALID_INTELLIGENCE_METRIC_IDS");
  }

  return [...value] as IntelligenceAdditiveMetricId[];
}

/**
 * Preserve PostgreSQL microsecond precision when
 * validating timestamps against the server clock.
 */
function micros(value: unknown): bigint {
  if (typeof value !== "string") {
    return invalid();
  }

  const match = /^([0-9]{4}-[0-9]{2}-[0-9]{2})T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.([0-9]{1,6}))?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])$/.exec(value);

  if (!match || match[1].startsWith("0000")) {
    return invalid();
  }

  const calendar = new Date(
    match[1] + "T00:00:00Z",
  );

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

  const fraction = (match[2] ?? "")
    .padEnd(6, "0");

  return BigInt(ms) * BigInt(1000) +
    BigInt(fraction.slice(3));
}

/**
 * Resolve the first instant of a Sao Paulo calendar
 * date without assuming a fixed UTC offset.
 *
 * Historical timezone differences that cannot be
 * reconciled with PostgreSQL fail closed.
 */
function dayBoundary(date: string): bigint {
  const center = Date.parse(date + "T00:00:00Z");

  if (!Number.isFinite(center)) {
    return invalid();
  }

  const day = 86400000;

  let lower = center - 2 * day;
  let upper = center + 2 * day;

  while (lower < upper) {
    const mid = Math.floor((lower + upper) / 2);

    if (getComparisonLocalDate(new Date(mid)) < date) {
      lower = mid + 1;
    } else {
      upper = mid;
    }
  }

  if (
    getComparisonLocalDate(new Date(lower)) !== date ||
    getComparisonLocalDate(new Date(lower - 1)) >= date
  ) {
    return invalid();
  }

  return BigInt(lower) * BigInt(1000);
}

export function prepareIntelligenceSnapshot(
  scopeInput: unknown,
  periodInput: unknown,
  metricIdsInput: unknown,
  clock: Date,
) {
  if (
    !(clock instanceof Date) ||
    !Number.isFinite(clock.getTime())
  ) {
    throw new Error("INVALID_INTELLIGENCE_CLOCK");
  }

  const scope = parseIntelligenceScope(scopeInput);
  const period = parseIntelligencePeriod(periodInput);
  const ids = metricIds(metricIdsInput);

  const reference = new Date(clock.getTime());

  const resolved = resolveComparisonPeriod(
    period.preset === "all_time"
      ? { preset: "today" }
      : period,
    reference,
  );

  return Object.freeze({
    scope,
    period: Object.freeze(period),
    metricIds: Object.freeze(ids),
    rpcArgs: Object.freeze({
      p_store_id:
        scope.kind === "store" ? scope.storeId : null,
      p_start_date:
        period.preset === "all_time"
          ? null
          : resolved.startDate,
      p_end_date_exclusive:
        resolved.endDateExclusive,
      p_metric_ids: Object.freeze([...ids]),
      p_as_of: reference.toISOString(),
    }),
  });
}

/**
 * Adapt only the trusted response of the snapshot RPC.
 * Never call this with inventory supplied by a browser.
 *
 * Snapshot integrity is checked structurally here;
 * database provenance and authorization belong to
 * the server route and database homologation.
 */
export function adaptIntelligenceSnapshot(
  scopeInput: unknown,
  periodInput: unknown,
  metricIdsInput: unknown,
  clock: Date,
  raw: unknown,
) {
  const request = prepareIntelligenceSnapshot(
    scopeInput,
    periodInput,
    metricIdsInput,
    clock,
  );

  const root = record(raw, [
    "schemaVersion",
    "timezone",
    "asOf",
    "scope",
    "period",
    "inventory",
    "selectedStoreCount",
    "eligibleStoreCount",
    "batches",
  ]);

  const asOf = micros(request.rpcArgs.p_as_of);

  if (
    root.schemaVersion !== 1 ||
    root.timezone !== COMPARISON_TIMEZONE ||
    micros(root.asOf) !== asOf ||
    !Array.isArray(root.batches)
  ) {
    return invalid();
  }

  const returnedScope = parseIntelligenceScope(
    root.scope,
  );

  if (
    returnedScope.kind !== request.scope.kind ||
    (
      request.scope.kind === "store" &&
      (
        returnedScope.kind !== "store" ||
        returnedScope.storeId !== request.scope.storeId
      )
    )
  ) {
    return invalid();
  }

  const inventory = record(root.inventory, [
    "complete",
    "stores",
  ]);

  if (
    inventory.complete !== true ||
    !Array.isArray(inventory.stores) ||
    (
      request.scope.kind === "store" &&
      inventory.stores.length !== 1
    )
  ) {
    return invalid();
  }

  const plan = planIntelligencePeriod(
    request.scope,
    request.period,
    inventory,
    new Date(request.rpcArgs.p_as_of),
  );

  // The planner uses JavaScript Date precision.
  // Detect any sub-millisecond disagreement rather
  // than silently changing the selected population.
  for (const value of inventory.stores) {
    const row = record(value, [
      "storeId",
      "organizationId",
      "createdAt",
    ]);

    if (typeof row.storeId !== "string") {
      return invalid();
    }

    const id = row.storeId.toLowerCase();

    const excluded =
      plan.excludedFutureStoreIds.includes(id);

    if (excluded !== (micros(row.createdAt) > asOf)) {
      throw new Error(
        "INTELLIGENCE_TIMESTAMP_PRECISION_MISMATCH",
      );
    }
  }

  const returnedPeriod = record(root.period, [
    "startDate",
    "endDateExclusive",
  ]);

  if (
    returnedPeriod.startDate !==
      (plan.period?.startDate ?? null) ||
    returnedPeriod.endDateExclusive !==
      request.rpcArgs.p_end_date_exclusive ||
    root.selectedStoreCount !== plan.selectedStoreCount ||
    root.eligibleStoreCount !== plan.cells.length ||
    root.batches.length !== plan.batches.length
  ) {
    return invalid();
  }

  const ids = [...request.metricIds];

  const normalizedBatches = [];

  for (
    let index = 0;
    index < plan.batches.length;
    index += 1
  ) {
    const expected = plan.batches[index];

    const batch = record(root.batches[index], [
      "schemaVersion",
      "timezone",
      "asOf",
      "cells",
    ]);

    if (
      micros(batch.asOf) !== asOf ||
      !Array.isArray(batch.cells)
    ) {
      return invalid();
    }

    for (const row of batch.cells) {
      record(row, [
        "storeId",
        "organizationId",
        "startDate",
        "endDateExclusive",
        "observedFrom",
        "observedUntil",
        "metrics",
      ]);
    }

    const checked = validateComparisonResponse(
      batch,
      expected.map(cell => ({
        storeId: cell.storeId,
        organizationId: cell.organizationId,
        period: cell.period,
      })),
      ids,
      plan.asOf,
    );

    const cells = checked.cells.map((row, cellIndex) => {
      const cell = expected[cellIndex];

      const start = dayBoundary(
        cell.period.startDate,
      );

      const end = dayBoundary(
        cell.period.endDateExclusive,
      );

      const created = micros(cell.storeCreatedAt);

      const expectedFrom =
        created > start ? created : start;

      const expectedUntil =
        asOf < end ? asOf : end;

      const from = micros(row.observedFrom);
      const until = micros(row.observedUntil);

      if (
        from !== expectedFrom ||
        until !== expectedUntil
      ) {
        throw new Error(
          "INVALID_INTELLIGENCE_OBSERVATION_BOUNDARY",
        );
      }

      const metrics = Object.fromEntries(
        ids.map(id => {
          const input = row.metrics[id];

          const sourceReason =
            sourceLimitationsByMetric[id];

          // Only explicitly recognized combinations
          // may be adapted. Unknown combinations still
          // fail the strict metric contract.
          const metric =
            input.availability === "available" &&
            sourceReason !== undefined &&
            input.reason === sourceReason
              ? createIntelligenceMetric({
                  value: input.value,
                  availability: "partial",
                  reason: sourceReason,
                })
              : createIntelligenceMetric(input);

          // An empty observation window cannot contain
          // confirmed or partial numeric activity.
          if (
            from >= until &&
            (
              metric.value !== null ||
              metric.availability !== "unavailable"
            )
          ) {
            throw new Error(
              "INVALID_INTELLIGENCE_OBSERVATION_METRIC",
            );
          }

          // The comparison RPC marks pre-creation
          // calendar DAYS as partial. Intelligence also
          // checks the precise creation timestamp.
          //
          // An available metric on the creation day can
          // therefore be valid source evidence, while
          // still having incomplete temporal coverage.
          if (
            created > start &&
            input.availability === "available"
          ) {
            const creationDate =
              getComparisonLocalDate(
                new Date(cell.storeCreatedAt),
              );

            // If earlier calendar days are included,
            // the existing RPC should already have
            // marked this source metric as partial.
            if (
              creationDate !== cell.period.startDate
            ) {
              throw new Error(
                "INVALID_INTELLIGENCE_OBSERVATION_METRIC",
              );
            }

            return [
              id,
              createIntelligenceMetric({
                value: metric.value,
                availability: "partial",
                reason: "PERIOD_BEFORE_STORE_CREATION",
              }),
            ];
          }

          return [id, metric];
        }),
      );

      return {
        storeId: row.storeId,
        organizationId: row.organizationId,
        startDate: cell.period.startDate,
        endDateExclusive:
          cell.period.endDateExclusive,
        observedFrom: row.observedFrom,
        observedUntil: row.observedUntil,
        metrics,
      };
    });

    normalizedBatches.push({
      schemaVersion: 1,
      timezone: COMPARISON_TIMEZONE,
      asOf: plan.asOf,
      cells,
    });
  }

  const aggregated = aggregateIntelligenceBatches(
    plan,
    ids,
    normalizedBatches,
  );

  // Preserve the metric's source limitation even when
  // its per-store reason describes temporal coverage.
  const sourceLimitations = Object.freeze(
    Object.fromEntries(
      ids
        .filter(id =>
          sourceLimitationsByMetric[id] !== undefined,
        )
        .map(id => [
          id,
          sourceLimitationsByMetric[id],
        ]),
    ),
  );

  return Object.freeze({
    ...aggregated,
    schemaVersion: 1 as const,
    timezone: COMPARISON_TIMEZONE,
    sourceLimitations,
  });
}
