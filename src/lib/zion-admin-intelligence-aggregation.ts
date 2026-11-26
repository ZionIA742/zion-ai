import {
  createIntelligenceMetric,
  unavailableIntelligenceMetric,
  type IntelligenceMetric,
} from "./zion-admin-intelligence-engine";

import {
  validateComparisonResponse,
  type ComparisonMetricId,
} from "./zion-admin-comparison-request";

import type {
  IntelligencePeriodPlan,
} from "./zion-admin-intelligence-period";

/**
 * Only store-partitioned additive integer metrics.
 * Rates, averages, latencies, currency decimals and
 * cross-store distinct entities are not implicitly additive.
 */
export const INTELLIGENCE_ADDITIVE_METRIC_IDS = Object.freeze([
  "leads_created",
  "opportunities_created",
  "quotes_created",
  "quotes_sent_recorded",
  "human_quote_customer_sends",
  "contracts_completed",
  "sales_ai_messages",
  "assistant_messages",
  "assistant_incoming_messages",
  "operational_tasks_created",
  "appointments_created",
  "diagnostic_occurrences",
  "ai_runs_recorded",
  "ai_runs_succeeded",
  "ai_runs_failed",
  "ai_runs_with_cost",
  "ai_tokens_total",
  "payment_confirmed_cents",
  "payment_reversed_cents",
  "payment_net_cents",
] as const satisfies readonly ComparisonMetricId[]);

export type IntelligenceAdditiveMetricId =
  typeof INTELLIGENCE_ADDITIVE_METRIC_IDS[number];

export type IntelligenceAggregationCoverage = Readonly<{
  eligibleStores: number;
  availableStores: number;
  partialStores: number;
  unavailableStores: number;
  numericStores: number;
}>;

export type IntelligenceAggregatedMetric = Readonly<{
  metric: IntelligenceMetric;
  coverage: IntelligenceAggregationCoverage;
}>;

const allowedIds: ReadonlySet<string> =
  new Set(INTELLIGENCE_ADDITIVE_METRIC_IDS);

function parseMetricIds(
  input: unknown,
): IntelligenceAdditiveMetricId[] {
  if (
    !Array.isArray(input) ||
    input.length === 0 ||
    input.length > allowedIds.size
  ) {
    throw new Error("INVALID_ADDITIVE_METRIC_IDS");
  }

  const seen = new Set<string>();
  const result: IntelligenceAdditiveMetricId[] = [];

  for (const id of input) {
    if (
      typeof id !== "string" ||
      !allowedIds.has(id) ||
      seen.has(id)
    ) {
      throw new Error("INVALID_ADDITIVE_METRIC_IDS");
    }

    seen.add(id);
    result.push(id as IntelligenceAdditiveMetricId);
  }

  return result;
}

function aggregate(
  id: IntelligenceAdditiveMetricId,
  rows: readonly IntelligenceMetric[],
): IntelligenceAggregatedMetric {
  let availableStores = 0;
  let partialStores = 0;
  let unavailableStores = 0;
  let numericStores = 0;

  let total = BigInt(0);

  for (const input of rows) {
    const metric = createIntelligenceMetric(input);

    switch (metric.availability) {
      case "available":
        availableStores += 1;
        break;

      case "partial":
        partialStores += 1;
        break;

      case "unavailable":
        unavailableStores += 1;
        break;
    }

    if (metric.value === null) continue;

    if (
      !Number.isSafeInteger(metric.value) ||
      (id !== "payment_net_cents" && metric.value < 0)
    ) {
      throw new Error("INVALID_ADDITIVE_METRIC_VALUE");
    }

    numericStores += 1;
    total += BigInt(metric.value);
  }

  const max = BigInt(Number.MAX_SAFE_INTEGER);

  if (total > max || total < -max) {
    throw new Error("INTELLIGENCE_AGGREGATION_OVERFLOW");
  }

  const coverage = Object.freeze({
    eligibleStores: rows.length,
    availableStores,
    partialStores,
    unavailableStores,
    numericStores,
  });

  let metric: IntelligenceMetric;

  if (rows.length === 0) {
    metric = unavailableIntelligenceMetric(
      "NO_ELIGIBLE_STORES",
    );
  } else if (availableStores === rows.length) {
    metric = createIntelligenceMetric({
      value: Number(total),
      availability: "available",
      reason: null,
    });
  } else if (partialStores > 0 || numericStores > 0) {
    metric = createIntelligenceMetric({
      value: numericStores > 0 ? Number(total) : null,
      availability: "partial",
      reason: "INCOMPLETE_STORE_METRIC_COVERAGE",
    });
  } else {
    metric = unavailableIntelligenceMetric(
      "NO_AVAILABLE_STORE_METRIC",
    );
  }

  return Object.freeze({
    metric,
    coverage,
  });
}

/**
 * Accepts a trusted server-generated plan and raw RPC
 * responses in exactly the same batch order.
 *
 * No missing transport batch is accepted as partial data.
 * Each batch must pass the existing comparison validator.
 *
 * This is a pure aggregator, not an authorization boundary
 * or proof of a transactionally consistent database snapshot.
 */
export function aggregateIntelligenceBatches(
  plan: IntelligencePeriodPlan,
  metricIdsInput: unknown,
  rawResponses: unknown,
) {
  const metricIds = parseMetricIds(metricIdsInput);

  if (
    !Array.isArray(rawResponses) ||
    rawResponses.length !== plan.batches.length
  ) {
    throw new Error("INCOMPLETE_INTELLIGENCE_BATCHES");
  }

  const flattened = plan.batches.flat();

  if (
    flattened.length !== plan.cells.length ||
    flattened.some(
      (cell, index) => cell !== plan.cells[index],
    )
  ) {
    throw new Error("INVALID_INTELLIGENCE_BATCH_PLAN");
  }

  const identities = new Set<string>();

  for (const cell of plan.cells) {
    if (identities.has(cell.storeId)) {
      throw new Error("DUPLICATE_INTELLIGENCE_RESULT_STORE");
    }

    identities.add(cell.storeId);

    if (
      !plan.period ||
      cell.period.asOf !== plan.asOf ||
      cell.period.startDate !== plan.period.startDate ||
      cell.period.endDateExclusive !==
        plan.period.endDateExclusive
    ) {
      throw new Error("INVALID_INTELLIGENCE_BATCH_PLAN");
    }
  }

  const metricRows = new Map<
    IntelligenceAdditiveMetricId,
    IntelligenceMetric[]
  >(
    metricIds.map(id => [id, []]),
  );

  const perStore = [];
  let receivedStores = 0;

  for (
    let index = 0;
    index < plan.batches.length;
    index += 1
  ) {
    const expected = plan.batches[index].map(cell => ({
      storeId: cell.storeId,
      organizationId: cell.organizationId,
      period: cell.period,
    }));

    const response = validateComparisonResponse(
      rawResponses[index],
      expected,
      metricIds,
      plan.asOf,
    );

    for (const cell of response.cells) {
      receivedStores += 1;

      const metrics = Object.freeze(
        Object.fromEntries(
          metricIds.map(id => {
            const metric = createIntelligenceMetric(
              cell.metrics[id],
            );

            metricRows.get(id)!.push(metric);

            return [id, metric];
          }),
        ),
      );

      perStore.push(Object.freeze({
        storeId: cell.storeId,
        organizationId: cell.organizationId,
        observedFrom: cell.observedFrom,
        observedUntil: cell.observedUntil,
        metrics,
      }));
    }
  }

  if (receivedStores !== plan.cells.length) {
    throw new Error("INCOMPLETE_INTELLIGENCE_BATCHES");
  }

  const metrics = Object.freeze(
    Object.fromEntries(
      metricIds.map(id => [
        id,
        aggregate(id, metricRows.get(id)!),
      ]),
    ),
  );

  return Object.freeze({
    scope: plan.scope,
    asOf: plan.asOf,
    period: plan.period,
    selectedStoreCount: plan.selectedStoreCount,
    eligibleStoreCount: plan.cells.length,
    excludedFutureStoreIds: Object.freeze([
      ...plan.excludedFutureStoreIds,
    ]),
    receivedStores,
    metrics,
    perStore: Object.freeze(perStore),
  });
}
