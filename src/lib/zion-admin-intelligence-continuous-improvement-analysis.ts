import {
  CI_HISTORICAL_FIELDS,
  CI_CURRENT_FIELDS,
  CI_HISTORY_FIELDS,
  CI_RECOVERY_FIELDS,
  CI_CAPTURE_CURRENT_FIELDS,
  CI_CAPTURE_HISTORY_FIELDS,
  type CIDiagnosticEvidence,
  type CIRecoveryEvidence,
  type CICaptureEvidence,
  type ContinuousImprovementSnapshot,
} from "./zion-admin-intelligence-continuous-improvement-snapshot";

export type ContinuousImprovementAnalyticalMetric =
  Readonly<{
    value: number | null;
    availability: "partial" | "unavailable";
    reason: string;
  }>;

type Metric = ContinuousImprovementAnalyticalMetric;

type Context = Readonly<{
  available: boolean;
  reason: string;
  unavailableReason: string;
}>;

const POLICY = Object.freeze({
  diagnosticCoverage:
    "CAPTURED_DIAGNOSTIC_RECORDS_ONLY",
  occurrenceTime:
    "RECORDED_OCCURRENCE_TIME_NOT_CAPTURE_TIME",
  historicalKnowledge:
    "HISTORICAL_EVENTS_FROM_CURRENTLY_AVAILABLE_RECORDS",
  recurrence:
    "REPEATED_OCCURRENCES_WITHIN_SAME_CANONICAL_INCIDENT",
  dimensions:
    "RECORDED_CLASSIFICATION_NOT_IDENTICAL_ROOT_CAUSE",
  sourceOverlap:
    "DISTINCT_INCIDENTS_MAY_OVERLAP_ACROSS_SOURCES",
  currentState:
    "CURRENT_INCIDENT_PROJECTION_NOT_HISTORICAL_STATE",
  currentAge:
    "AGE_SINCE_FIRST_SEEN_NOT_CONTINUOUS_OUTAGE_DURATION",
  history:
    "RECORDED_HISTORY_TRANSITIONS_NOT_INFERRED_TRANSITIONS",
  resolution:
    "RECORDED_RESOLUTION_NOT_DEFINITIVE_ROOT_CAUSE_CORRECTION",
  recovery:
    "RECORDED_FAILURE_COHORT_WITH_EXPLICIT_RECOVERY_EVIDENCE",
  recoveryCutoff:
    "RECOVERY_EVIDENCE_RECORDED_BEFORE_HISTORICAL_CUTOFF",
  recoveryCoverage:
    "DIRECT_OR_LATER_MATCHING_RECOVERY_EVIDENCE",
  recoveryAbsence:
    "NO_EVIDENCE_DOES_NOT_PROVE_CURRENT_FAILURE",
  capturePipeline:
    "RECORDED_CAPTURE_STATES_NOT_COMPLETE_CAPTURE_COVERAGE",
  captureCounters:
    "CURRENT_RECORDED_ATTEMPT_COUNTERS_NOT_LIFETIME_EXECUTIONS",
  scope:
    "STORE_ORGANIZATION_AND_SYSTEM_EVIDENCE_KEPT_SEPARATE",
  affectedStores:
    "DIRECT_STORE_ATTRIBUTION_NOT_INFERRED_SYSTEM_IMPACT",
  improvement:
    "NO_INFERRED_IMPROVEMENT_EFFECTIVENESS_OR_PRODUCT_SCORE",
  execution:
    "DETERMINISTIC_READ_ONLY_ANALYSIS",
} as const);

function invalid(label: string): never {
  throw new Error(
    "INVALID_CONTINUOUS_IMPROVEMENT_ANALYSIS:" + label,
  );
}

function checked(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    return invalid("UNSAFE_COUNT");
  }

  return value;
}

function safeSum(values: readonly number[]): number {
  let result = BigInt(0);

  for (const value of values) {
    result += BigInt(checked(value));
  }

  if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
    return invalid("SUM_OVERFLOW");
  }

  return Number(result);
}

function unavailable(reason: string): Metric {
  return Object.freeze({
    value: null,
    availability: "unavailable",
    reason,
  });
}

function partial(value: number, reason: string): Metric {
  if (!Number.isFinite(value) || value < 0) {
    return invalid("INVALID_METRIC_VALUE");
  }

  return Object.freeze({
    value,
    availability: "partial",
    reason,
  });
}

function context(
  available: boolean,
  reason: string,
  unavailableReason: string,
): Context {
  return Object.freeze({
    available,
    reason,
    unavailableReason,
  });
}

function count(value: number, ctx: Context): Metric {
  checked(value);

  return ctx.available
    ? partial(value, ctx.reason)
    : unavailable(ctx.unavailableReason);
}

function countMap<K extends string>(
  fields: readonly K[],
  values: Readonly<Record<K, number>>,
  ctx: Context,
): Readonly<Record<K, Metric>> {
  return Object.freeze(
    Object.fromEntries(
      fields.map(field => [
        field,
        count(values[field], ctx),
      ]),
    ),
  ) as Readonly<Record<K, Metric>>;
}

function ratio(
  numerator: number,
  denominator: number,
  ctx: Context,
  reason: string,
  kind: "share" | "mean" = "share",
  zeroReason = "NO_ELIGIBLE_DENOMINATOR",
): Metric {
  checked(numerator);
  checked(denominator);

  if (!ctx.available) {
    return unavailable(ctx.unavailableReason);
  }

  if (kind === "share" && numerator > denominator) {
    return invalid("NUMERATOR_EXCEEDS_DENOMINATOR");
  }

  if (denominator === 0) {
    if (numerator !== 0) {
      return invalid("NONZERO_WITHOUT_DENOMINATOR");
    }

    return unavailable(zeroReason);
  }

  return partial(
    kind === "share"
      ? numerator / denominator * 100
      : numerator / denominator,
    reason,
  );
}

function distribution<K extends string>(
  keys: readonly K[],
  values: Readonly<Record<K, number>>,
  denominator: number,
  ctx: Context,
  reason: string,
): Readonly<Record<K, Metric>> {
  return Object.freeze(
    Object.fromEntries(
      keys.map(key => [
        key,
        ratio(values[key], denominator, ctx, reason),
      ]),
    ),
  ) as Readonly<Record<K, Metric>>;
}

function maximumMetric(
  value: number | null,
  samples: number,
  ctx: Context,
  reason: string,
): Metric {
  checked(samples);

  if (!ctx.available) {
    return unavailable(ctx.unavailableReason);
  }

  if (samples === 0) {
    return unavailable("NO_VALID_SAMPLES");
  }

  if (value === null) {
    return invalid("MISSING_MAXIMUM");
  }

  return partial(checked(value), reason);
}

const STATUS_FIELDS = Object.freeze([
  "openRecords",
  "investigatingRecords",
  "resolvedRecords",
] as const);

const SEVERITY_FIELDS = Object.freeze([
  "infoRecords",
  "warningRecords",
  "errorRecords",
  "criticalRecords",
] as const);

const CAUSE_FIELDS = Object.freeze([
  "confirmedCauseRecords",
  "hypothesisCauseRecords",
  "unknownCauseRecords",
] as const);

const TRANSITION_FIELDS = Object.freeze([
  "creationRecords",
  "resolutionTransitions",
  "reopeningTransitions",
  "investigationTransitions",
  "recoveryEvidenceHistoryRecords",
  "resolutionRefreshRecords",
  "otherHistoryRecords",
] as const);

const CAPTURE_STATE_FIELDS = Object.freeze([
  "pendingRecords",
  "retryableFailedRecords",
  "registeredRecords",
  "needsReviewRecords",
  "noLongerEligibleRecords",
] as const);

function analyzeDiagnostic(
  evidence: CIDiagnosticEvidence,
  observedStoreCount: number,
  currentStoreCount: number,
  storeAttributionApplicable: boolean,
  historicalUnavailableReason: string,
  currentUnavailableReason: string,
) {
  checked(observedStoreCount);
  checked(currentStoreCount);

  const h = evidence.historical;
  const c = evidence.current;
  const t = evidence.history;

  const historicalContext = context(
    evidence.hasObservationWindow,
    "CAPTURED_DIAGNOSTIC_OCCURRENCE_RECORDS_ONLY",
    historicalUnavailableReason,
  );

  const currentContext = context(
    evidence.hasCurrentScope,
    "CURRENT_RECORDED_INCIDENT_PROJECTION_ONLY",
    currentUnavailableReason,
  );

  const historyContext = context(
    evidence.hasObservationWindow,
    "RECORDED_DIAGNOSTIC_HISTORY_EVENTS_ONLY",
    historicalUnavailableReason,
  );

  const historicalBreadth = (
    affected: number,
  ): Metric => {
    if (!storeAttributionApplicable) {
      return unavailable(
        "NOT_APPLICABLE_TO_NONSTORE_SCOPE",
      );
    }

    return ratio(
      affected,
      observedStoreCount,
      historicalContext,
      "DIRECTLY_AFFECTED_OBSERVED_STORE_SHARE",
      "share",
      "NO_OBSERVED_STORES",
    );
  };

  const currentBreadth = (
    affected: number,
  ): Metric => {
    if (!storeAttributionApplicable) {
      return unavailable(
        "NOT_APPLICABLE_TO_NONSTORE_SCOPE",
      );
    }

    return ratio(
      affected,
      currentStoreCount,
      currentContext,
      "CURRENT_DIRECT_STORE_ATTRIBUTION_ONLY",
      "share",
      "NO_ELIGIBLE_STORES",
    );
  };

  function dimension(
    rows: typeof h.byCategory,
  ) {
    return Object.freeze(
      rows.map(row =>
        Object.freeze({
          code: row.code,

          occurrenceRecords: count(
            row.occurrenceRecords,
            historicalContext,
          ),

          distinctIncidents: count(
            row.distinctIncidents,
            historicalContext,
          ),

          directlyAffectedStores: count(
            row.directlyAffectedStores,
            historicalContext,
          ),

          occurrenceSharePercent: ratio(
            row.occurrenceRecords,
            h.occurrenceRecords,
            historicalContext,
            "SHARE_OF_CAPTURED_OCCURRENCES",
          ),

          affectedStoreSharePercent:
            historicalBreadth(
              row.directlyAffectedStores,
            ),
        }),
      ),
    );
  }

  const historicalCounts = Object.freeze({
    ...countMap(
      CI_HISTORICAL_FIELDS,
      h,
      historicalContext,
    ),

    maximumOccurrencesPerIncident: maximumMetric(
      h.distinctIncidents === 0
        ? null
        : h.maximumOccurrencesPerIncident,
      h.distinctIncidents,
      historicalContext,
      "MAXIMUM_RECORDED_OCCURRENCES_PER_INCIDENT",
    ),
  });

  const historical = Object.freeze({
    counts: historicalCounts,

    repeatedIncidentSharePercent: ratio(
      h.repeatedOccurrenceIncidents,
      h.distinctIncidents,
      historicalContext,
      "REPEATED_INCIDENT_SHARE_IN_SELECTED_PERIOD",
    ),

    singleOccurrenceIncidentSharePercent: ratio(
      h.singleOccurrenceIncidents,
      h.distinctIncidents,
      historicalContext,
      "SINGLE_OCCURRENCE_INCIDENT_SHARE",
    ),

    averageOccurrencesPerIncident: ratio(
      h.occurrenceRecords,
      h.distinctIncidents,
      historicalContext,
      "MEAN_CAPTURED_OCCURRENCES_PER_INCIDENT",
      "mean",
    ),

    additionalOccurrenceSharePercent: ratio(
      h.additionalOccurrences,
      h.occurrenceRecords,
      historicalContext,
      "ADDITIONAL_OCCURRENCES_IN_SELECTED_PERIOD",
    ),

    affectedStoreSharePercent:
      historicalBreadth(h.directlyAffectedStores),

    captureClockInversionSharePercent: ratio(
      h.captureClockInversions,
      h.occurrenceRecords,
      historicalContext,
      "RECORDED_CAPTURE_CLOCK_INVERSIONS",
    ),

    invalidCaptureTimestampSharePercent: ratio(
      h.invalidCaptureTimestamps,
      h.occurrenceRecords,
      historicalContext,
      "INVALID_CAPTURE_TIMESTAMP_RECORD_SHARE",
    ),

    captureTimestampAnomalySharePercent: ratio(
      safeSum([
        h.captureClockInversions,
        h.invalidCaptureTimestamps,
      ]),
      h.occurrenceRecords,
      historicalContext,
      "RECORDED_CAPTURE_TIMESTAMP_ANOMALIES",
    ),

    byCategory: dimension(h.byCategory),
    byComponent: dimension(h.byComponent),
    bySource: dimension(h.bySource),
  });

  const current = Object.freeze({
    counts: countMap(
      CI_CURRENT_FIELDS,
      c,
      currentContext,
    ),

    statusDistributionPercent: distribution(
      STATUS_FIELDS,
      c,
      c.includedRecords,
      currentContext,
      "CURRENT_VALID_INCIDENT_STATUS_SHARE",
    ),

    severityDistributionPercent: distribution(
      SEVERITY_FIELDS,
      c,
      c.includedRecords,
      currentContext,
      "CURRENT_RECORDED_SEVERITY_SHARE",
    ),

    causeConfidenceDistributionPercent: distribution(
      CAUSE_FIELDS,
      c,
      c.includedRecords,
      currentContext,
      "CURRENT_RECORDED_CAUSE_CONFIDENCE_SHARE",
    ),

    nonResolvedIncidentSharePercent: ratio(
      c.nonResolvedRecords,
      c.includedRecords,
      currentContext,
      "CURRENT_RECORDED_NONRESOLVED_INCIDENT_SHARE",
    ),

    criticalNonResolvedSharePercent: ratio(
      c.nonResolvedCriticalRecords,
      c.nonResolvedRecords,
      currentContext,
      "CRITICAL_SHARE_OF_CURRENT_NONRESOLVED_INCIDENTS",
    ),

    nonResolvedAtLeast30DaysSharePercent: ratio(
      c.nonResolvedAtLeast30Days,
      c.nonResolvedRecords,
      currentContext,
      "AGE_SINCE_FIRST_SEEN_AT_LEAST_30_DAYS",
    ),

    affectedStoreSharePercent:
      currentBreadth(
        c.storesWithNonResolvedRecords,
      ),

    averageNonResolvedAgeSinceFirstSeenSeconds: ratio(
      c.nonResolvedAgeSumSeconds,
      c.nonResolvedRecords,
      currentContext,
      "MEAN_AGE_SINCE_FIRST_SEEN_NOT_OUTAGE_DURATION",
      "mean",
      "NO_VALID_SAMPLES",
    ),

    maximumNonResolvedAgeSinceFirstSeenSeconds:
      maximumMetric(
        c.nonResolvedMaxAgeSeconds,
        c.nonResolvedRecords,
        currentContext,
        "MAXIMUM_AGE_SINCE_FIRST_SEEN_NOT_OUTAGE_DURATION",
      ),

    excludedInvalidDateSharePercent: ratio(
      c.excludedInvalidDateRecords,
      c.currentRecords,
      currentContext,
      "EXCLUDED_CURRENT_INCIDENT_DATE_RECORD_SHARE",
    ),

    resolvedValidTimestampSharePercent: ratio(
      c.resolvedValidTimestampRecords,
      c.resolvedRecords,
      currentContext,
      "RECORDED_RESOLUTION_TIMESTAMP_VALIDITY_SHARE",
    ),

    nonResolvedWithResolutionTimestampSharePercent:
      ratio(
        c.nonResolvedWithResolutionTimestamp,
        c.nonResolvedRecords,
        currentContext,
        "NONRESOLVED_RECORDS_WITH_RESOLUTION_TIMESTAMP",
      ),
  });

  const history = Object.freeze({
    counts: countMap(
      CI_HISTORY_FIELDS,
      t,
      historyContext,
    ),

    eventDistributionPercent: distribution(
      TRANSITION_FIELDS,
      t,
      t.historyRecords,
      historyContext,
      "SHARE_OF_RECORDED_HISTORY_EVENTS",
    ),

    resolutionTransitionIncidentSharePercent:
      ratio(
        t.distinctResolvedIncidents,
        t.incidentsWithHistory,
        historyContext,
        "INCIDENTS_WITH_RECORDED_RESOLUTION_TRANSITION",
      ),

    reopeningTransitionIncidentSharePercent:
      ratio(
        t.distinctReopenedIncidents,
        t.incidentsWithHistory,
        historyContext,
        "INCIDENTS_WITH_RECORDED_REOPENING_TRANSITION",
      ),

    averageHistoryRecordsPerIncident: ratio(
      t.historyRecords,
      t.incidentsWithHistory,
      historyContext,
      "MEAN_RECORDED_HISTORY_EVENTS_PER_INCIDENT",
      "mean",
    ),
  });

  return Object.freeze({
    hasObservationWindow: evidence.hasObservationWindow,
    hasCurrentScope: evidence.hasCurrentScope,
    historical,
    current,
    history,
  });
}

function analyzeRecovery(
  evidence: CIRecoveryEvidence,
) {
  const reason =
    evidence.activatedAt === null
      ? "NO_VERIFIED_OPERATIONAL_CAPTURE_ACTIVATION"
      : "NO_OPERATIONAL_RECOVERY_OBSERVATION_WINDOW";

  const ctx = context(
    evidence.hasObservationWindow,
    "RECORDED_ELIGIBLE_OPERATIONAL_FAILURE_COHORT_ONLY",
    reason,
  );

  function coverage(
    row: Pick<
      CIRecoveryEvidence,
      (typeof CI_RECOVERY_FIELDS)[number]
    >,
  ) {
    return Object.freeze({
      counts: countMap(
        CI_RECOVERY_FIELDS,
        row,
        ctx,
      ),

      directRecoveryEvidenceSharePercent: ratio(
        row.directRecoveryRecords,
        row.failureRecords,
        ctx,
        "DIRECT_RECOVERY_EVIDENCE_SHARE",
      ),

      indirectRecoveryEvidenceSharePercent: ratio(
        row.indirectlyCoveredRecords,
        row.failureRecords,
        ctx,
        "LATER_MATCHING_RECOVERY_EVIDENCE_SHARE",
      ),

      recoveryEvidenceCoveragePercent: ratio(
        row.coveredRecords,
        row.failureRecords,
        ctx,
        "DIRECT_OR_INDIRECT_RECOVERY_EVIDENCE_COVERAGE",
      ),

      withoutRecoveryEvidenceSharePercent: ratio(
        row.withoutRecoveryEvidence,
        row.failureRecords,
        ctx,
        "ABSENCE_OF_RECORDED_RECOVERY_EVIDENCE_ONLY",
      ),
    });
  }

  return Object.freeze({
    activatedAt: evidence.activatedAt,
    hasObservationWindow:
      evidence.hasObservationWindow,

    ...coverage(evidence),

    byFailureCode: Object.freeze(
      evidence.byFailureCode.map(row =>
        Object.freeze({
          source: row.source,
          failureCode: row.failureCode,
          ...coverage(row),
        }),
      ),
    ),
  });
}

function analyzeCapture(
  evidence: CICaptureEvidence,
) {
  const c = evidence.current;
  const h = evidence.historical;

  const currentContext = context(
    true,
    "CURRENT_RECORDED_CAPTURE_ATTEMPT_STATE_ONLY",
    "NO_CURRENT_CAPTURE_CONTEXT",
  );

  const historicalContext = context(
    evidence.hasRequestedPeriodWindow,
    "RECORDED_CAPTURE_HISTORY_EVENTS_ONLY",
    "NO_REQUESTED_PERIOD_WINDOW",
  );

  const pending = safeSum([
    c.pendingRecords,
    c.retryableFailedRecords,
  ]);

  return Object.freeze({
    activatedAt: evidence.activatedAt,

    hasRecordedActivation:
      evidence.activatedAt !== null,

    hasRequestedPeriodWindow:
      evidence.hasRequestedPeriodWindow,

    current: Object.freeze({
      counts: countMap(
        CI_CAPTURE_CURRENT_FIELDS,
        c,
        currentContext,
      ),

      stateDistributionPercent: distribution(
        CAPTURE_STATE_FIELDS,
        c,
        c.attemptRecords,
        currentContext,
        "CURRENT_RECORDED_CAPTURE_STATE_SHARE",
      ),

      awaitingCaptureRecords: count(
        pending,
        currentContext,
      ),

      dueAwaitingCaptureSharePercent: ratio(
        c.dueRecords,
        pending,
        currentContext,
        "DUE_SHARE_OF_PENDING_OR_RETRYABLE_CAPTURE_RECORDS",
      ),

      needsReviewSharePercent: ratio(
        c.needsReviewRecords,
        c.attemptRecords,
        currentContext,
        "CURRENT_CAPTURE_NEEDS_REVIEW_SHARE",
      ),

      averageRecordedAttemptCounter: ratio(
        c.recordedAttemptCounterTotal,
        c.attemptRecords,
        currentContext,
        "MEAN_CURRENT_ATTEMPT_COUNTER_NOT_LIFETIME_ATTEMPTS",
        "mean",
      ),
    }),

    historical: Object.freeze({
      counts: countMap(
        CI_CAPTURE_HISTORY_FIELDS,
        h,
        historicalContext,
      ),

      registeredStateRecordSharePercent: ratio(
        h.registeredStateRecords,
        h.historyRecords,
        historicalContext,
        "SHARE_OF_HISTORY_RECORDS_WITH_REGISTERED_STATE",
      ),

      retryableFailedStateRecordSharePercent: ratio(
        h.retryableFailedStateRecords,
        h.historyRecords,
        historicalContext,
        "SHARE_OF_HISTORY_RECORDS_WITH_RETRYABLE_FAILED_STATE",
      ),

      needsReviewStateRecordSharePercent: ratio(
        h.needsReviewStateRecords,
        h.historyRecords,
        historicalContext,
        "SHARE_OF_HISTORY_RECORDS_WITH_NEEDS_REVIEW_STATE",
      ),
    }),
  });
}

export function analyzeContinuousImprovement(
  snapshot: ContinuousImprovementSnapshot,
) {
  if (
    snapshot.schemaVersion !== 1 ||
    snapshot.nucleusId !== "continuous_improvement"
  ) {
    return invalid("NUCLEUS_IDENTITY");
  }

  const base = snapshot.base;
  const rows = snapshot.perStore;

  if (
    rows.length !== base.eligibleStoreCount ||
    rows.length !== base.perStore.length
  ) {
    return invalid("STORE_POPULATION");
  }

  const canonicalRows = new Map(
    base.perStore.map(row => [
      row.storeId,
      row,
    ]),
  );

  if (canonicalRows.size !== rows.length) {
    return invalid("CANONICAL_STORE_POPULATION");
  }

  const seen = new Set<string>();

  const observedPopulation = rows.filter(
    row => row.hasObservationWindow,
  ).length;

  const currentObservedPopulation = rows.length;

  const outsideObservationStores =
    rows.length - observedPopulation;

  if (
    snapshot.global.hasObservationWindow !==
      (observedPopulation > 0) ||
    snapshot.global.hasCurrentScope !==
      (currentObservedPopulation > 0)
  ) {
    return invalid("GLOBAL_POPULATION_FLAGS");
  }

  const global = Object.freeze({
    ...analyzeDiagnostic(
      snapshot.global,
      observedPopulation,
      currentObservedPopulation,
      true,
      "NO_OBSERVATION_WINDOW",
      "NO_ELIGIBLE_STORES",
    ),

    operationalRecovery:
      analyzeRecovery(snapshot.global.operationalRecovery),
  });

  const perStore = Object.freeze(
    rows.map(row => {
      const canonical = canonicalRows.get(row.storeId);

      if (
        canonical === undefined ||
        canonical.organizationId !== row.organizationId ||
        seen.has(row.storeId) ||
        !row.hasCurrentScope ||
        (
          base.scope.kind === "store" &&
          base.scope.storeId !== row.storeId
        )
      ) {
        return invalid("STORE_IDENTITY");
      }

      seen.add(row.storeId);

      return Object.freeze({
        storeId: row.storeId,
        organizationId: row.organizationId,
        observedFrom: row.observedFrom,
        observedUntil: row.observedUntil,
        canonicalMetrics: canonical.metrics,

        ...analyzeDiagnostic(
          row,
          row.hasObservationWindow ? 1 : 0,
          1,
          true,
          "NO_OBSERVATION_WINDOW",
          "NO_ELIGIBLE_STORES",
        ),

        operationalRecovery:
          analyzeRecovery(row.operationalRecovery),
      });
    }),
  );

  const only = snapshot.globalOnlyDiagnostics;
  const pipelines = snapshot.capturePipeline;

  if (base.scope.kind === "store") {
    if (only !== null || pipelines !== null) {
      return invalid("INDIVIDUAL_GLOBAL_ONLY_LEAK");
    }
  } else if (only === null || pipelines === null) {
    return invalid("MISSING_GLOBAL_ONLY_EVIDENCE");
  }

  const globalOnlyDiagnostics =
    only === null
      ? null
      : Object.freeze({
          hasRequestedPeriodWindow:
            only.hasRequestedPeriodWindow,

          organizationOnly: analyzeDiagnostic(
            only.organizationOnly,
            0,
            0,
            false,
            "NO_REQUESTED_PERIOD_WINDOW",
            "NO_CURRENT_SCOPE",
          ),

          systemOnly: analyzeDiagnostic(
            only.systemOnly,
            0,
            0,
            false,
            "NO_REQUESTED_PERIOD_WINDOW",
            "NO_CURRENT_SCOPE",
          ),

          allIncludedDiagnostics: analyzeDiagnostic(
            only.allIncludedDiagnostics,
            observedPopulation,
            currentObservedPopulation,
            true,
            "NO_REQUESTED_PERIOD_WINDOW",
            "NO_CURRENT_SCOPE",
          ),

          occurrenceAttributionPercent: Object.freeze({
            storeAttributed: ratio(
              snapshot.global.historical.occurrenceRecords,

              only.allIncludedDiagnostics.historical
                .occurrenceRecords,

              context(
                only.hasRequestedPeriodWindow,
                "CAPTURED_DIAGNOSTIC_ATTRIBUTION",
                "NO_REQUESTED_PERIOD_WINDOW",
              ),

              "STORE_ATTRIBUTED_CAPTURED_OCCURRENCE_SHARE",
            ),

            organizationOnly: ratio(
              only.organizationOnly.historical
                .occurrenceRecords,

              only.allIncludedDiagnostics.historical
                .occurrenceRecords,

              context(
                only.hasRequestedPeriodWindow,
                "CAPTURED_DIAGNOSTIC_ATTRIBUTION",
                "NO_REQUESTED_PERIOD_WINDOW",
              ),

              "ORGANIZATION_ONLY_CAPTURED_OCCURRENCE_SHARE",
            ),

            systemOnly: ratio(
              only.systemOnly.historical
                .occurrenceRecords,

              only.allIncludedDiagnostics.historical
                .occurrenceRecords,

              context(
                only.hasRequestedPeriodWindow,
                "CAPTURED_DIAGNOSTIC_ATTRIBUTION",
                "NO_REQUESTED_PERIOD_WINDOW",
              ),

              "SYSTEM_ONLY_CAPTURED_OCCURRENCE_SHARE",
            ),
          }),
        });

  const capturePipeline =
    pipelines === null
      ? null
      : Object.freeze({
          ai_run: analyzeCapture(pipelines.ai_run),
          operational:
            analyzeCapture(pipelines.operational),
        });

  return Object.freeze({
    schemaVersion: 1 as const,
    nucleusId: "continuous_improvement" as const,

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
    currentObservedPopulation,
    outsideObservationStores,

    excludedFutureStoreIds:
      base.excludedFutureStoreIds,

    canonicalMetrics:
      base.metrics,

    canonicalSourceLimitations:
      base.sourceLimitations,

    sourcePolicy: POLICY,

    global,
    perStore,
    globalOnlyDiagnostics,
    capturePipeline,

    deferredMetrics:
      snapshot.deferredMetrics,
  });
}

export type ContinuousImprovementAnalysis =
  ReturnType<typeof analyzeContinuousImprovement>;
