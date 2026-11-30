import {
  COMMERCIAL_HISTORICAL_FIELDS,
  COMMERCIAL_CURRENT_FIELDS,
  type CommercialPerformanceEvidenceScope,
  type adaptCommercialPerformanceSnapshot,
} from "./zion-admin-intelligence-commercial-performance-snapshot";

type Snapshot =
  ReturnType<typeof adaptCommercialPerformanceSnapshot>;

export type CommercialAnalyticalMetric = Readonly<{
  value: number | null;
  availability: "partial" | "unavailable";
  reason: string;
}>;

const SOURCE_POLICY = Object.freeze({
  historical: "RECORDED_EVENTS_ONLY",
  current: "CURRENT_PROJECTIONS_INDEPENDENT_OF_HISTORICAL_PERIOD",
  earlyTransitions: "EARLY_STAGE_TRANSITIONS_NOT_SALES_CONVERSION",
  quoteAcceptance: "LEAD_SEND_PROVIDER_ACCEPTANCE_NOT_CUSTOMER_RECEIPT",
  contracts: "DOCUMENT_RECORDS_NOT_RECOGNIZED_SALES",
  goals: "CURRENT_MONTHLY_GOAL_CONFIGURATION_NOT_REVENUE",
  commercialOutcome: "P9_COMMERCIAL_AUTHORITY_PENDING",
  population: "CANONICAL_ELIGIBLE_STORE_INVENTORY",
} as const);

export const COMMERCIAL_STAGE_FIELDS = Object.freeze([
  "newLeadStageRecords",
  "qualificationStageRecords",
  "quoteStageRecords",
  "technicalVisitStageRecords",
  "negotiationStageRecords",
  "paymentClosingStageRecords",
  "installationDeliveryStageRecords",
  "postSaleStageRecords",
  "lostStageRecords",
  "concludedStageRecords",
  "otherStageRecords",
] as const);

const TRANSITION_FIELDS = Object.freeze([
  "transitionsIntoNewLead",
  "transitionsIntoQualification",
  "transitionsIntoQuote",
  "transitionsIntoTechnicalVisit",
  "transitionsIntoNegotiation",
] as const);

function unavailable(
  reason: string,
): CommercialAnalyticalMetric {
  return Object.freeze({
    value: null,
    availability: "unavailable",
    reason,
  });
}

function partial(
  value: number,
  reason: string,
): CommercialAnalyticalMetric {
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    value > Number.MAX_SAFE_INTEGER
  ) {
    throw new Error("INVALID_COMMERCIAL_ANALYTICAL_VALUE");
  }

  return Object.freeze({
    value,
    availability: "partial",
    reason,
  });
}

function count(
  value: number,
  observed: boolean,
  reason: string,
  missingReason: string,
): CommercialAnalyticalMetric {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error("INVALID_COMMERCIAL_ANALYTICAL_COUNT");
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
): CommercialAnalyticalMetric {
  if (
    !Number.isSafeInteger(numerator) ||
    !Number.isSafeInteger(denominator) ||
    numerator < 0 ||
    denominator < 0 ||
    numerator > denominator
  ) {
    throw new Error("INVALID_COMMERCIAL_ANALYTICAL_RATIO");
  }

  if (!observed) {
    return unavailable(missingReason);
  }

  if (denominator === 0) {
    return unavailable("NO_ELIGIBLE_DENOMINATOR");
  }

  return partial(
    numerator / denominator * 100,
    reason,
  );
}

function mapFields<K extends string>(
  fields: readonly K[],
  mapper: (key: K) => CommercialAnalyticalMetric,
): Readonly<Record<K, CommercialAnalyticalMetric>> {
  const entries: Array<[K, CommercialAnalyticalMetric]> =
    fields.map(key => [key, mapper(key)]);

  return Object.freeze(
    Object.fromEntries(entries),
  ) as Readonly<
    Record<K, CommercialAnalyticalMetric>
  >;
}

function historicalReason(
  field: typeof COMMERCIAL_HISTORICAL_FIELDS[number],
): string {
  if (field.startsWith("humanLeadQuote")) {
    return "RECORDED_LEAD_SEND_PROVIDER_ACCEPTANCE_ONLY";
  }

  if (field === "contractRecordsCreated") {
    return "RECORDED_CONTRACT_CREATION_ONLY";
  }

  return "RECORDED_EARLY_STAGE_TRANSITIONS_ONLY";
}

function currentReason(
  field: typeof COMMERCIAL_CURRENT_FIELDS[number],
): string {
  if (field.startsWith("goal")) {
    return "CURRENT_GOAL_CONFIGURATION_ONLY";
  }

  return "CURRENT_RECORDED_STAGE_PROJECTION_ONLY";
}

function analyzeScope(
  evidence: CommercialPerformanceEvidenceScope,
  eligibleStores: number,
) {
  if (
    !Number.isSafeInteger(eligibleStores) ||
    eligibleStores < 0
  ) {
    throw new Error("INVALID_COMMERCIAL_ELIGIBLE_POPULATION");
  }

  const hasHistory = evidence.hasObservationWindow;
  const hasCurrent = eligibleStores > 0;

  const h = evidence.historical;
  const c = evidence.current;

  const historicalCounts = mapFields(
    COMMERCIAL_HISTORICAL_FIELDS,
    key => count(
      h[key],
      hasHistory,
      historicalReason(key),
      "NO_OBSERVATION_WINDOW",
    ),
  );

  const currentCounts = mapFields(
    COMMERCIAL_CURRENT_FIELDS,
    key => {
      // A sum of zero with no valid enabled goal is
      // not a confirmed zero-value sales target.
      if (
        key === "goalEnabledValidAmountCents" &&
        hasCurrent &&
        c.goalEnabledValidAmountRecords === 0
      ) {
        return unavailable("NO_VALID_ENABLED_GOAL");
      }

      return count(
        c[key],
        hasCurrent,
        currentReason(key),
        "NO_ELIGIBLE_STORES",
      );
    },
  );

  const stageDistributionPercent = mapFields(
    COMMERCIAL_STAGE_FIELDS,
    key => percentage(
      c[key],
      c.opportunityRecords,
      hasCurrent,
      "SHARE_OF_CURRENT_RECORDED_OPPORTUNITIES",
      "NO_ELIGIBLE_STORES",
    ),
  );

  const earlyTransitionDistributionPercent = mapFields(
    TRANSITION_FIELDS,
    key => percentage(
      h[key],
      h.earlyStageTransitionEvents,
      hasHistory,
      "SHARE_OF_RECORDED_EARLY_TRANSITION_EVENTS",
      "NO_OBSERVATION_WINDOW",
    ),
  );

  const goalConfigurationCoveragePercent = percentage(
    c.goalConfigurationRecords,
    eligibleStores,
    hasCurrent,
    "SHARE_OF_ELIGIBLE_STORES_WITH_GOAL_CONFIGURATION",
    "NO_ELIGIBLE_STORES",
  );

  const goalEnabledStoreSharePercent = percentage(
    c.goalEnabledRecords,
    eligibleStores,
    hasCurrent,
    "SHARE_OF_ELIGIBLE_STORES_WITH_ENABLED_GOAL",
    "NO_ELIGIBLE_STORES",
  );

  const validEnabledGoalCoveragePercent = percentage(
    c.goalEnabledValidAmountRecords,
    c.goalEnabledRecords,
    hasCurrent,
    "SHARE_OF_ENABLED_GOALS_WITH_VALID_AMOUNT",
    "NO_ELIGIBLE_STORES",
  );

  const averageConfiguredGoalCents =
    !hasCurrent
      ? unavailable("NO_ELIGIBLE_STORES")
      : c.goalEnabledValidAmountRecords === 0
        ? unavailable("NO_VALID_ENABLED_GOAL")
        : partial(
            c.goalEnabledValidAmountCents /
              c.goalEnabledValidAmountRecords,
            "MEAN_CURRENT_VALID_ENABLED_MONTHLY_GOAL",
          );

  return Object.freeze({
    hasObservationWindow: hasHistory,
    currentObserved: hasCurrent,
    eligibleStoreCount: eligibleStores,

    historical: Object.freeze({
      counts: historicalCounts,
      earlyTransitionDistributionPercent,
    }),

    current: Object.freeze({
      counts: currentCounts,
      stageDistributionPercent,

      goals: Object.freeze({
        goalConfigurationCoveragePercent,
        goalEnabledStoreSharePercent,
        validEnabledGoalCoveragePercent,
        averageConfiguredGoalCents,
      }),
    }),

    unavailableAssessments: Object.freeze({
      verifiedCustomerReceiptRatePercent: unavailable(
        "NO_CANONICAL_CUSTOMER_RECEIPT_AUTHORITY",
      ),

      historicalStageDistribution: unavailable(
        "CURRENT_PROJECTION_IS_NOT_HISTORICAL_STAGE_SNAPSHOT",
      ),

      historicalMonthlyGoal: unavailable(
        "NO_HISTORICAL_GOAL_CONFIGURATION_AUTHORITY",
      ),

      quoteAcceptanceSuccessRatePercent: unavailable(
        "NO_MATCHED_ELIGIBLE_SEND_ATTEMPT_DENOMINATOR",
      ),
    }),
  });
}

export type CommercialPerformanceScopeAnalysis =
  ReturnType<typeof analyzeScope>;

/**
 * Consume only a validated commercial snapshot.
 * No database access, AI call or state mutation.
 * No sales recognition or inferred commercial outcome.
 */
export function analyzeCommercialPerformance(
  snapshot: Snapshot,
) {
  const base = snapshot.base;

  if (
    base.eligibleStoreCount !== snapshot.perStore.length
  ) {
    throw new Error(
      "COMMERCIAL_ANALYSIS_POPULATION_MISMATCH",
    );
  }

  const canonicalStores = new Map(
    base.perStore.map(store => [
      store.storeId,
      store,
    ]),
  );

  const perStore = snapshot.perStore.map(store => {
    const canonical = canonicalStores.get(store.storeId);

    if (
      canonical === undefined ||
      canonical.organizationId !== store.organizationId
    ) {
      throw new Error(
        "COMMERCIAL_ANALYSIS_STORE_SCOPE_MISMATCH",
      );
    }

    return Object.freeze({
      storeId: store.storeId,
      organizationId: store.organizationId,
      observedFrom: store.observedFrom,
      observedUntil: store.observedUntil,

      canonicalMetrics: canonical.metrics,

      ...analyzeScope(store, 1),
    });
  });

  const observedPopulation = perStore.filter(
    store => store.hasObservationWindow,
  ).length;

  return Object.freeze({
    schemaVersion: 1 as const,
    nucleusId: "commercial_performance" as const,

    scope: base.scope,
    asOf: base.asOf,
    period: base.period,

    currentObservedAt: snapshot.currentObservedAt,

    selectedStoreCount: base.selectedStoreCount,
    eligibleStoreCount: base.eligibleStoreCount,

    observedPopulation,
    currentObservedPopulation: base.eligibleStoreCount,

    outsideObservationStores:
      base.eligibleStoreCount - observedPopulation,

    excludedFutureStoreIds: base.excludedFutureStoreIds,

    canonicalMetrics: base.metrics,
    canonicalSourceLimitations: base.sourceLimitations,

    sourcePolicy: SOURCE_POLICY,

    global: analyzeScope(
      snapshot.global,
      base.eligibleStoreCount,
    ),

    perStore: Object.freeze(perStore),

    deferredMetrics: snapshot.deferredMetrics,
  });
}
