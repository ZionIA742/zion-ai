import {
  createIntelligenceMetric,
  type IntelligenceMetric,
} from "./zion-admin-intelligence-engine";

import type {
  adaptAiPerformanceSnapshot,
  AiPerformanceEvidenceClass,
  AiPerformanceEvidenceGroup,
  AiPerformanceEvidenceScope,
} from "./zion-admin-intelligence-ai-performance-snapshot";

type Snapshot =
  ReturnType<typeof adaptAiPerformanceSnapshot>;

type Attribution =
  | "all_registered_runs"
  | "sales_ai"
  | "assistant_ai"
  | "candidate_sales_ai"
  | "candidate_assistant_ai"
  | "conflicting_evidence"
  | "unclassified";

type ExactCostMetric = Readonly<{
  value: string | null;
  currency: "USD";
  availability: "partial" | "unavailable";
  reason: string;
}>;

const attributionByClass: Readonly<
  Record<AiPerformanceEvidenceClass, Attribution>
> = Object.freeze({
  all: "all_registered_runs",
  sales_explicit_type: "sales_ai",
  assistant_explicit: "assistant_ai",
  sales_other_marker: "candidate_sales_ai",
  sales_capture_only: "candidate_sales_ai",
  assistant_capture_only: "candidate_assistant_ai",
  conflicting_markers: "conflicting_evidence",
  unclassified: "unclassified",
});

export const AI_PERFORMANCE_SOURCE_POLICY = Object.freeze({
  registeredPopulation:
    "CREATED_AT_WITHIN_OBSERVATION_WINDOW",

  completedPopulation:
    "FINISHED_AT_WITHIN_OBSERVATION_WINDOW",

  recordedStatus:
    "CURRENT_RECORDED_STATE_NOT_HISTORICAL_RECONSTRUCTION",

  attribution:
    "EXPLICIT_MARKERS_ONLY_FOR_CONFIRMED_AI_GROUPS",

  costs:
    "RECORDED_RUN_COST_NOT_PROVIDER_INVOICE",

  tokens:
    "RECORDED_VALID_TOKEN_PAIRS_ONLY",

  latency:
    "EXECUTION_LATENCY_NOT_CUSTOMER_RESPONSE",

  positiveLatency:
    "POSITIVE_SAMPLES_ONLY_NOT_POPULATION_ESTIMATE",

  quality:
    "TECHNICAL_SUCCESS_NOT_COMMERCIAL_QUALITY",

  population:
    "REGISTERED_STORES_NOT_CONFIRMED_PAYING_CUSTOMERS",

  trends:
    "CROSS_PERIOD_EVOLUTION_NOT_CALCULATED",

  classification:
    "UNCLASSIFIED_RUNS_NOT_ASSIGNED_TO_EITHER_AI",
} as const);

function unavailable(reason: string): IntelligenceMetric {
  return createIntelligenceMetric({
    value: null,
    availability: "unavailable",
    reason,
  });
}

function available(value: number): IntelligenceMetric {
  return createIntelligenceMetric({
    value,
    availability: "available",
    reason: null,
  });
}

function partial(
  value: number,
  reason: string,
): IntelligenceMetric {
  return createIntelligenceMetric({
    value,
    availability: "partial",
    reason,
  });
}

function safeSum(values: readonly number[]): number {
  let result = BigInt(0);

  for (const value of values) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error("INVALID_AI_PERFORMANCE_COUNT");
    }

    result += BigInt(value);
  }

  if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("AI_PERFORMANCE_COUNT_OVERFLOW");
  }

  return Number(result);
}

function difference(total: number, part: number): number {
  if (
    !Number.isSafeInteger(total) ||
    !Number.isSafeInteger(part) ||
    part < 0 ||
    part > total
  ) {
    throw new Error("INVALID_AI_PERFORMANCE_PARTITION");
  }

  return total - part;
}

/**
 * Counts describe surviving recorded evidence only.
 * An empty observation window is never numeric zero.
 */
function recordedCount(
  hasWindow: boolean,
  value: number,
): IntelligenceMetric {
  return hasWindow
    ? partial(value, "RECORDED_DATA_ONLY")
    : unavailable("NO_OBSERVATION_WINDOW");
}

/**
 * Coverage percentages are factual proportions of
 * the observed records, not estimates of all activity.
 */
function coveragePercent(
  hasWindow: boolean,
  numerator: number,
  denominator: number,
): IntelligenceMetric {
  if (!hasWindow) {
    return unavailable("NO_OBSERVATION_WINDOW");
  }

  difference(denominator, numerator);

  if (denominator === 0) {
    return unavailable("ZERO_DENOMINATOR");
  }

  return available((numerator / denominator) * 100);
}

function outcomePercent(
  hasWindow: boolean,
  numerator: number,
  denominator: number,
): IntelligenceMetric {
  const metric = coveragePercent(
    hasWindow,
    numerator,
    denominator,
  );

  if (metric.value === null) {
    return metric;
  }

  return partial(
    metric.value,
    "RECORDED_TERMINAL_OUTCOMES_ONLY",
  );
}

function recordedAmount(
  hasWindow: boolean,
  value: number | null,
  reason: string,
): IntelligenceMetric {
  if (!hasWindow) {
    return unavailable("NO_OBSERVATION_WINDOW");
  }

  if (value === null) {
    return unavailable("NO_VALID_USAGE");
  }

  return partial(value, reason);
}

function exactCost(
  hasWindow: boolean,
  group: AiPerformanceEvidenceGroup,
): ExactCostMetric {
  if (!hasWindow) {
    return Object.freeze({
      value: null,
      currency: "USD",
      availability: "unavailable",
      reason: "NO_OBSERVATION_WINDOW",
    });
  }

  if (group.costUsd === null) {
    return Object.freeze({
      value: null,
      currency: "USD",
      availability: "unavailable",
      reason: "NO_VALID_USAGE",
    });
  }

  return Object.freeze({
    value: group.costUsd,
    currency: "USD",
    availability: "partial",
    reason: group.costSamples < group.recordedRuns
      ? "INCOMPLETE_RECORDED_COST"
      : "RECORDED_COST_NOT_PROVIDER_INVOICE",
  });
}

function latencyMetric(
  hasWindow: boolean,
  value: number | null,
  positiveOnly: boolean,
  group: AiPerformanceEvidenceGroup,
): IntelligenceMetric {
  if (!hasWindow) {
    return unavailable("NO_OBSERVATION_WINDOW");
  }

  if (value === null) {
    return unavailable(
      positiveOnly
        ? "NO_POSITIVE_LATENCY_SAMPLES"
        : "NO_VALID_LATENCY_SAMPLES",
    );
  }

  const reason = positiveOnly
    ? "POSITIVE_LATENCY_SUBSET_ONLY"
    : group.zeroLatencySamples > 0
      ? "ZERO_LATENCY_SAMPLES_PRESENT"
      : group.latencySamples < group.completedSucceeded
        ? "INCOMPLETE_LATENCY_COVERAGE"
        : "RECORDED_EXECUTION_LATENCY_ONLY";

  return partial(value, reason);
}

/**
 * Consumes groups already validated by the trusted
 * AI performance snapshot adapter.
 *
 * No inference from raw prompts, messages or output.
 */
export function analyzeAiPerformanceGroup(
  group: AiPerformanceEvidenceGroup,
  hasWindow: boolean,
) {
  const completed = safeSum([
    group.completedSucceeded,
    group.completedFailed,
  ]);

  const currentTerminal = safeSum([
    group.recordedSucceeded,
    group.recordedFailed,
  ]);

  const tokens =
    group.inputTokens === null ||
    group.outputTokens === null
      ? null
      : safeSum([
          group.inputTokens,
          group.outputTokens,
        ]);

  const tokenReason =
    group.tokenSamples < group.recordedRuns
      ? "INCOMPLETE_RECORDED_TOKEN_USAGE"
      : "RECORDED_TOKEN_USAGE_ONLY";

  const avgLatency =
    group.latencySamples === 0 ||
    group.latencySumMs === null
      ? null
      : group.latencySumMs / group.latencySamples;

  const avgPositiveLatency =
    group.positiveLatencySamples === 0 ||
    group.positiveLatencySumMs === null
      ? null
      : group.positiveLatencySumMs /
        group.positiveLatencySamples;

  return Object.freeze({
    evidenceClass: group.evidenceClass,

    attribution:
      attributionByClass[group.evidenceClass],

    hasObservationWindow: hasWindow,

    executions: Object.freeze({
      recorded: recordedCount(
        hasWindow,
        group.recordedRuns,
      ),

      currentSucceeded: recordedCount(
        hasWindow,
        group.recordedSucceeded,
      ),

      currentFailed: recordedCount(
        hasWindow,
        group.recordedFailed,
      ),

      currentQueuedOrRunning: recordedCount(
        hasWindow,
        group.recordedQueuedOrRunning,
      ),

      currentOtherStatus: recordedCount(
        hasWindow,
        group.recordedOtherStatus,
      ),

      completed: recordedCount(
        hasWindow,
        completed,
      ),

      completedSucceeded: recordedCount(
        hasWindow,
        group.completedSucceeded,
      ),

      completedFailed: recordedCount(
        hasWindow,
        group.completedFailed,
      ),

      successRatePercent: outcomePercent(
        hasWindow,
        group.completedSucceeded,
        completed,
      ),

      failureRatePercent: outcomePercent(
        hasWindow,
        group.completedFailed,
        completed,
      ),

      terminalWithoutFinishedAt: recordedCount(
        hasWindow,
        group.terminalWithoutFinishedAt,
      ),

      terminalMissingFinishRatePercent: coveragePercent(
        hasWindow,
        group.terminalWithoutFinishedAt,
        currentTerminal,
      ),
    }),

    costs: Object.freeze({
      recordedUsd: exactCost(hasWindow, group),

      samples: recordedCount(
        hasWindow,
        group.costSamples,
      ),

      missingSamples: recordedCount(
        hasWindow,
        difference(
          group.recordedRuns,
          group.costSamples,
        ),
      ),

      coveragePercent: coveragePercent(
        hasWindow,
        group.costSamples,
        group.recordedRuns,
      ),
    }),

    tokens: Object.freeze({
      input: recordedAmount(
        hasWindow,
        group.inputTokens,
        tokenReason,
      ),

      output: recordedAmount(
        hasWindow,
        group.outputTokens,
        tokenReason,
      ),

      total: recordedAmount(
        hasWindow,
        tokens,
        tokenReason,
      ),

      samples: recordedCount(
        hasWindow,
        group.tokenSamples,
      ),

      missingSamples: recordedCount(
        hasWindow,
        difference(
          group.recordedRuns,
          group.tokenSamples,
        ),
      ),

      coveragePercent: coveragePercent(
        hasWindow,
        group.tokenSamples,
        group.recordedRuns,
      ),
    }),

    latency: Object.freeze({
      unit: "ms" as const,

      samples: recordedCount(
        hasWindow,
        group.latencySamples,
      ),

      missingSamples: recordedCount(
        hasWindow,
        difference(
          group.completedSucceeded,
          group.latencySamples,
        ),
      ),

      zeroSamples: recordedCount(
        hasWindow,
        group.zeroLatencySamples,
      ),

      positiveSamples: recordedCount(
        hasWindow,
        group.positiveLatencySamples,
      ),

      coveragePercent: coveragePercent(
        hasWindow,
        group.latencySamples,
        group.completedSucceeded,
      ),

      zeroSampleRatePercent: coveragePercent(
        hasWindow,
        group.zeroLatencySamples,
        group.latencySamples,
      ),

      positiveSampleRatePercent: coveragePercent(
        hasWindow,
        group.positiveLatencySamples,
        group.latencySamples,
      ),

      recordedAverageMs: latencyMetric(
        hasWindow,
        avgLatency,
        false,
        group,
      ),

      recordedP50Ms: latencyMetric(
        hasWindow,
        group.latencyP50Ms,
        false,
        group,
      ),

      recordedP95Ms: latencyMetric(
        hasWindow,
        group.latencyP95Ms,
        false,
        group,
      ),

      positiveAverageMs: latencyMetric(
        hasWindow,
        avgPositiveLatency,
        true,
        group,
      ),

      positiveP50Ms: latencyMetric(
        hasWindow,
        group.positiveLatencyP50Ms,
        true,
        group,
      ),

      positiveP95Ms: latencyMetric(
        hasWindow,
        group.positiveLatencyP95Ms,
        true,
        group,
      ),
    }),

    captureEvidence: Object.freeze({
      salesCaptureRecords: recordedCount(
        hasWindow,
        group.salesCaptureRecords,
      ),

      assistantCaptureRecords: recordedCount(
        hasWindow,
        group.assistantCaptureRecords,
      ),
    }),
  });
}

export function analyzeAiPerformanceScope(
  scope: AiPerformanceEvidenceScope,
) {
  const get = (id: AiPerformanceEvidenceClass) => {
    const result = scope.groups.find(
      group => group.evidenceClass === id,
    );

    if (!result) {
      throw new Error("MISSING_AI_PERFORMANCE_GROUP");
    }

    return result;
  };

  const all = get("all");

  const explicitSales = get("sales_explicit_type");
  const explicitAssistant = get("assistant_explicit");

  const candidates = [
    get("sales_other_marker"),
    get("sales_capture_only"),
    get("assistant_capture_only"),
  ];

  const conflicts = get("conflicting_markers");
  const unclassified = get("unclassified");

  const explicitRecorded = safeSum([
    explicitSales.recordedRuns,
    explicitAssistant.recordedRuns,
  ]);

  const candidateRecorded = safeSum(
    candidates.map(group => group.recordedRuns),
  );

  const explicitCompleted = safeSum([
    explicitSales.completedSucceeded,
    explicitSales.completedFailed,
    explicitAssistant.completedSucceeded,
    explicitAssistant.completedFailed,
  ]);

  const allCompleted = safeSum([
    all.completedSucceeded,
    all.completedFailed,
  ]);

  const unresolvedRecorded = difference(
    all.recordedRuns,
    explicitRecorded,
  );

  if (
    unresolvedRecorded !== safeSum([
      candidateRecorded,
      conflicts.recordedRuns,
      unclassified.recordedRuns,
    ])
  ) {
    throw new Error(
      "AI_PERFORMANCE_ATTRIBUTION_PARTITION_MISMATCH",
    );
  }

  const hasWindow = scope.hasObservationWindow;

  return Object.freeze({
    hasObservationWindow: hasWindow,

    identification: Object.freeze({
      explicitRecorded: recordedCount(
        hasWindow,
        explicitRecorded,
      ),

      candidateRecorded: recordedCount(
        hasWindow,
        candidateRecorded,
      ),

      conflictingRecorded: recordedCount(
        hasWindow,
        conflicts.recordedRuns,
      ),

      unclassifiedRecorded: recordedCount(
        hasWindow,
        unclassified.recordedRuns,
      ),

      unresolvedRecorded: recordedCount(
        hasWindow,
        unresolvedRecorded,
      ),

      explicitRecordedCoveragePercent: coveragePercent(
        hasWindow,
        explicitRecorded,
        all.recordedRuns,
      ),

      explicitCompletedCoveragePercent: coveragePercent(
        hasWindow,
        explicitCompleted,
        allCompleted,
      ),

      unclassifiedCompletedFailures: recordedCount(
        hasWindow,
        unclassified.completedFailed,
      ),

      unresolvedCompletedFailures: recordedCount(
        hasWindow,
        difference(
          all.completedFailed,
          safeSum([
            explicitSales.completedFailed,
            explicitAssistant.completedFailed,
          ]),
        ),
      ),
    }),

    groups: Object.freeze(
      scope.groups.map(group =>
        analyzeAiPerformanceGroup(group, hasWindow),
      ),
    ),
  });
}

/**
 * The SQL authority already pooled the original
 * observations for global percentiles.
 *
 * Never aggregate or average per-store percentiles.
 */
export function analyzeAiPerformance(
  snapshot: Snapshot,
) {
  const base = snapshot.base;

  return Object.freeze({
    schemaVersion: 1 as const,
    nucleusId: "ai_performance" as const,

    scope: base.scope,
    asOf: base.asOf,
    period: base.period,

    selectedStoreCount: base.selectedStoreCount,
    eligibleStoreCount: base.eligibleStoreCount,

    observedPopulation: snapshot.perStore.filter(
      store => store.hasObservationWindow,
    ).length,

    excludedFutureStoreIds:
      base.excludedFutureStoreIds,

    outsideObservationStores:
      snapshot.perStore.filter(
        store => !store.hasObservationWindow,
      ).length,

    sourcePolicy: AI_PERFORMANCE_SOURCE_POLICY,

    canonicalMetrics: base.metrics,

    canonicalSourceLimitations:
      base.sourceLimitations,

    global: analyzeAiPerformanceScope(
      snapshot.global,
    ),

    perStore: Object.freeze(
      snapshot.perStore.map(store =>
        Object.freeze({
          storeId: store.storeId,
          organizationId: store.organizationId,
          observedFrom: store.observedFrom,
          observedUntil: store.observedUntil,
          ...analyzeAiPerformanceScope(store),
        }),
      ),
    ),
  });
}
