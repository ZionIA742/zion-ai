import {
  createIntelligenceMetric,
  unavailableIntelligenceMetric,
  type IntelligenceMetric,
} from "./zion-admin-intelligence-engine";

import {
  WHATSAPP_META_CURRENT_FIELDS,
  WHATSAPP_META_HISTORICAL_FIELDS,
  WHATSAPP_META_COMPARISON_METRIC_IDS,
  WHATSAPP_META_DEFERRED_REASONS,
  type WhatsAppMetaSnapshot,
  type WhatsAppMetaScopeEvidence,
  type WhatsAppMetaStoreEvidence,
} from "./zion-admin-intelligence-whatsapp-meta-snapshot";

type Metric = IntelligenceMetric;
type Reason = string | null;

type Measure = Readonly<{
  metric: Metric;
  numerator: number | null;
  denominator: number | null;
  unit: "percent" | "milliseconds" | "seconds";
}>;

const NO_CURRENT = "NO_ELIGIBLE_STORES";
const NO_HISTORY = "NO_OBSERVATION_WINDOW";
const PARTIAL_HISTORY = "INCOMPLETE_TEMPORAL_STORE_COVERAGE";
const NO_RECOVERY = "NO_RECOVERY_OBSERVATION_WINDOW";
const PARTIAL_RECOVERY = "INCOMPLETE_RECOVERY_OBSERVATION_COVERAGE";

export const WHATSAPP_META_ANALYSIS_POLICY = Object.freeze({
  deterministic: true,
  paidAiRequired: false,
  externalProviderCallsRequired: false,
  integrationState: "RECORDED_CONFIGURATION_NOT_LIVE_CONNECTIVITY",
  currentState: "CURRENT_OBSERVATION_NOT_HISTORICAL_STATE",
  inboxCompletion: "RECORDED_PROCESSING_EVIDENCE_NOT_CUSTOMER_RECEIPT",
  messageDelivery: "RECORDED_EVIDENCE_WITHIN_ACCEPTANCE_COHORT",
  notificationDelivery: "RECORDED_EVIDENCE_WITHIN_SENT_COHORT",
  missingDelivery: "NOT_PROOF_OF_FAILURE",
  responsibleMirror: "SEPARATE_MIRROR_NOT_ADDITIONAL_PHYSICAL_MESSAGE",
  recovery: "CANONICAL_OPERATIONAL_RECOVERY_EVIDENCE_ONLY",
  comparison: "EVENT_PERIOD_COUNTS_NOT_COHORT_RATES",
  webhooks: "NONSTORE_EVIDENCE_NOT_ATTRIBUTABLE_TO_CUSTOMERS",
  customerImpact: "NOT_ESTABLISHED_BY_OPERATIONAL_COUNTS",
} as const);

function ensure(condition: unknown, label: string): asserts condition {
  if (!condition) {
    throw new Error("INVALID_WHATSAPP_META_ANALYSIS:" + label);
  }
}

function integer(value: number): number {
  ensure(
    Number.isSafeInteger(value) && value >= 0,
    "INVALID_INTEGER",
  );
  return value;
}

function add(values: readonly number[]): number {
  const result = values.reduce(
    (total, value) => total + BigInt(integer(value)),
    BigInt(0),
  );
  ensure(result <= BigInt(Number.MAX_SAFE_INTEGER), "OVERFLOW");
  return Number(result);
}

function instant(value: string): bigint {
  const ms = Date.parse(value);
  ensure(Number.isSafeInteger(ms), "INVALID_TIMESTAMP");
  const fraction =
    /\.(\d{1,6})(?:Z|[+-]\d{2}:\d{2})$/.exec(value)?.[1] ?? "";
  return BigInt(ms) * BigInt(1000) +
    BigInt(fraction.padEnd(6, "0").slice(3));
}

function metric(value: number, reason: Reason = null): Metric {
  return createIntelligenceMetric({
    value,
    availability: reason === null ? "available" : "partial",
    reason,
  });
}

function measure(
  unit: Measure["unit"],
  numerator: number | null,
  denominator: number | null,
  partialReason: Reason,
  unavailableReason: string,
): Measure {
  if (numerator === null || denominator === null) {
    ensure(
      numerator === null && denominator === null,
      "INCOMPLETE_MEASURE",
    );

    return Object.freeze({
      metric: unavailableIntelligenceMetric(unavailableReason),
      numerator,
      denominator,
      unit,
    });
  }

  integer(numerator);
  integer(denominator);

  if (unit === "percent") {
    ensure(numerator <= denominator, "INVALID_COHORT");
  }

  ensure(
    denominator !== 0 || numerator === 0,
    "NONZERO_WITHOUT_DENOMINATOR",
  );

  const result = denominator === 0
    ? unavailableIntelligenceMetric(
        unit === "percent" ? "ZERO_DENOMINATOR" : "NO_DURATION_SAMPLES",
      )
    : metric(
        unit === "percent"
          ? (numerator / denominator) * 100
          : numerator / denominator,
        partialReason,
      );

  return Object.freeze({
    metric: result,
    numerator,
    denominator,
    unit,
  });
}

function countMap<K extends string>(
  keys: readonly K[],
  evidence: Readonly<Record<K, number>> | null,
  partialReason: Reason,
  unavailableReason: string,
): Readonly<Record<K, Metric>> {
  return Object.freeze(Object.fromEntries(
    keys.map(key => [
      key,
      evidence === null
        ? unavailableIntelligenceMetric(unavailableReason)
        : metric(integer(evidence[key]), partialReason),
    ]),
  )) as Readonly<Record<K, Metric>>;
}

const RECOVERY_FIELDS = [
  "failureRecords",
  "directRecoveryRecords",
  "indirectlyCoveredRecords",
  "coveredRecords",
  "withoutRecoveryEvidence",
] as const;

function scopeAnalysis(
  evidence: WhatsAppMetaScopeEvidence,
  historyPartial: Reason,
  recoveryPartial: Reason,
) {
  const c = evidence.current;
  const h = evidence.historical;
  const r = evidence.operationalRecovery;

  ensure((c !== null) === evidence.hasCurrentScope, "CURRENT_SCOPE");
  ensure((h !== null) === evidence.hasObservationWindow, "HISTORICAL_SCOPE");

  const currentRate = (n: number | null, d: number | null) =>
    measure("percent", n, d, null, NO_CURRENT);

  const historicalRate = (n: number | null, d: number | null) =>
    measure("percent", n, d, historyPartial, NO_HISTORY);

  const historicalMean = (n: number | null, d: number | null) =>
    measure("milliseconds", n, d, historyPartial, NO_HISTORY);

  const claimable = c === null ? null : add([
    c.inboxClaimableCleanRecords,
    c.inboxClaimableRetryableRecords,
  ]);

  const recoveryRate = (n: number) =>
    measure(
      "percent",
      r.hasObservationWindow ? n : null,
      r.hasObservationWindow ? r.failureRecords : null,
      recoveryPartial,
      NO_RECOVERY,
    );

  const current = Object.freeze({
    hasCurrentScope: evidence.hasCurrentScope,
    counts: countMap(WHATSAPP_META_CURRENT_FIELDS, c, null, NO_CURRENT),

    integrationCoveragePercent: currentRate(
      c?.storesWithIntegration ?? null,
      c?.stores ?? null,
    ),

    enabledActiveIntegrationRecordSharePercent: currentRate(
      c?.enabledActiveIntegrations ?? null,
      c?.integrationRecords ?? null,
    ),

    coexistenceIntegrationRecordSharePercent: currentRate(
      c?.coexistenceIntegrations ?? null,
      c?.integrationRecords ?? null,
    ),

    standardIntegrationRecordSharePercent: currentRate(
      c?.standardIntegrations ?? null,
      c?.integrationRecords ?? null,
    ),

    activeSubscriptionStoreSharePercent: currentRate(
      c?.storesWithActiveSubscription ?? null,
      c?.stores ?? null,
    ),

    inboxProcessedCleanRecordSharePercent: currentRate(
      c?.inboxProcessedCleanRecords ?? null,
      c?.inboxRecords ?? null,
    ),

    inboxTerminalErrorRecordSharePercent: currentRate(
      c?.inboxTerminalErrorRecords ?? null,
      c?.inboxRecords ?? null,
    ),

    inboxClaimableRecords: claimable === null
      ? unavailableIntelligenceMetric(NO_CURRENT)
      : metric(claimable),

    inboxClaimableRecordSharePercent: currentRate(
      claimable,
      c?.inboxRecords ?? null,
    ),

    inboxClaimableOver24HoursSharePercent: currentRate(
      c?.inboxClaimableOver24HoursRecords ?? null,
      claimable,
    ),

    inboxClaimableMeanAgeSeconds: measure(
      "seconds",
      c?.inboxClaimableAgeSumSeconds ?? null,
      claimable,
      null,
      NO_CURRENT,
    ),

    inboxMultipleAttemptRecordSharePercent: currentRate(
      c?.inboxMultipleAttemptRecords ?? null,
      c?.inboxRecords ?? null,
    ),

    commercialUncertainIntentSharePercent: currentRate(
      c?.commercialUncertainRecords ?? null,
      c?.commercialOutboundIntentRecords ?? null,
    ),

    commercialFailedStateRecordSharePercent: currentRate(
      c?.commercialFailedStateRecords ?? null,
      c?.commercialOutboundIntentRecords ?? null,
    ),

    responsibleSentWithResponseIdSharePercent: currentRate(
      c?.responsibleSentWithResponseIdRecords ?? null,
      c?.responsibleSentRecords ?? null,
    ),

    notificationTransportUncertainRecordSharePercent: currentRate(
      c?.notificationTransportUncertainRecords ?? null,
      c?.notificationRecords ?? null,
    ),

    notificationPanelSyncRecordSharePercent: currentRate(
      c?.notificationPanelSyncRecords ?? null,
      c?.notificationRecords ?? null,
    ),

    numberLinkOpenPastExpirySharePercent: currentRate(
      c?.numberLinkOpenPastExpiryRecords ?? null,
      c === null ? null : add([
        c.numberLinkIssuedStateRecords,
        c.numberLinkStartedStateRecords,
      ]),
    ),
  });

  const historical = Object.freeze({
    hasObservationWindow: evidence.hasObservationWindow,
    counts: countMap(
      WHATSAPP_META_HISTORICAL_FIELDS, h,
      historyPartial, NO_HISTORY,
    ),

    inboxCanonicalReceiptSharePercent: historicalRate(
      h?.inboxCanonicalReceivedRecords ?? null,
      h?.inboxReceivedRecords ?? null,
    ),

    inboxCompletionEvidenceSharePercent: historicalRate(
      h?.inboxCompletionEvidenceRecords ?? null,
      h?.inboxCanonicalReceivedRecords ?? null,
    ),

    messageDeliveryEvidenceSharePercent: historicalRate(
      h?.messageAcceptanceCohortDeliveryEvidenceRecords ?? null,
      h?.messageAcceptanceCohortRecords ?? null,
    ),

    messageReadEvidenceSharePercent: historicalRate(
      h?.messageAcceptanceCohortReadEvidenceRecords ?? null,
      h?.messageAcceptanceCohortRecords ?? null,
    ),

    messageWithoutDeliveryEvidenceSharePercent: historicalRate(
      h?.messageAcceptanceCohortWithoutDeliveryEvidenceRecords ?? null,
      h?.messageAcceptanceCohortRecords ?? null,
    ),

    messageDeliveryChronologyInversionSharePercent: historicalRate(
      h?.messageAcceptanceToDeliveryInversionRecords ?? null,
      h?.messageAcceptanceCohortDeliveryEvidenceRecords ?? null,
    ),

    notificationDeliveryEvidenceSharePercent: historicalRate(
      h?.notificationDeliveryEvidenceRecords ?? null,
      h?.notificationSentCohortRecords ?? null,
    ),

    notificationReadEvidenceSharePercent: historicalRate(
      h?.notificationReadEvidenceRecords ?? null,
      h?.notificationSentCohortRecords ?? null,
    ),

    notificationWithoutDeliveryEvidenceSharePercent: historicalRate(
      h?.notificationWithoutDeliveryEvidenceRecords ?? null,
      h?.notificationSentCohortRecords ?? null,
    ),

    inboxCompletionMeanDurationMs: historicalMean(
      h?.inboxCompletionDurationSumMs ?? null,
      h?.inboxCompletionDurationSamples ?? null,
    ),

    messagePreparationMeanDurationMs: historicalMean(
      h?.messagePreparationDurationSumMs ?? null,
      h?.messagePreparationDurationSamples ?? null,
    ),

    messageAcceptanceMeanDurationMs: historicalMean(
      h?.messageAcceptanceDurationSumMs ?? null,
      h?.messageAcceptanceDurationSamples ?? null,
    ),

    messageDeliveryMeanDurationMs: historicalMean(
      h?.messageDeliveryDurationSumMs ?? null,
      h?.messageDeliveryDurationSamples ?? null,
    ),

    messageDeliveryToReadMeanDurationMs: historicalMean(
      h?.messageDeliveryToReadDurationSumMs ?? null,
      h?.messageDeliveryToReadDurationSamples ?? null,
    ),

    responsibleSendMeanDurationMs: historicalMean(
      h?.responsibleSendDurationSumMs ?? null,
      h?.responsibleSendDurationSamples ?? null,
    ),

    notificationDeliveryMeanDurationMs: historicalMean(
      h?.notificationDeliveryDurationSumMs ?? null,
      h?.notificationDeliveryDurationSamples ?? null,
    ),

    notificationReadMeanDurationMs: historicalMean(
      h?.notificationReadDurationSumMs ?? null,
      h?.notificationReadDurationSamples ?? null,
    ),
  });

  const operationalRecovery = Object.freeze({
    activatedAt: r.activatedAt,
    hasObservationWindow: r.hasObservationWindow,

    counts: countMap(
      RECOVERY_FIELDS,
      r.hasObservationWindow ? r : null,
      recoveryPartial,
      NO_RECOVERY,
    ),

    coveragePercent: recoveryRate(r.coveredRecords),
    directCoveragePercent: recoveryRate(r.directRecoveryRecords),
    indirectCoveragePercent: recoveryRate(r.indirectlyCoveredRecords),
    withoutRecoveryEvidencePercent: recoveryRate(r.withoutRecoveryEvidence),

    byFailureCode: Object.freeze(r.byFailureCode.map(group =>
      Object.freeze({
        source: group.source,
        failureCode: group.failureCode,

        counts: countMap(
          RECOVERY_FIELDS, group, recoveryPartial, NO_RECOVERY,
        ),

        coveragePercent: measure(
          "percent",
          group.coveredRecords,
          group.failureRecords,
          recoveryPartial,
          NO_RECOVERY,
        ),
      }),
    )),
  });

  return Object.freeze({ current, historical, operationalRecovery });
}

function historyReason(
  rows: readonly WhatsAppMetaStoreEvidence[],
): Reason {
  return rows.some(row =>
    !row.hasObservationWindow ||
    row.comparisonMetrics.whatsapp_events_received.availability !== "available"
  ) ? PARTIAL_HISTORY : null;
}

function recoveryReason(
  rows: readonly WhatsAppMetaStoreEvidence[],
): Reason {
  return rows.some(row => {
    const r = row.operationalRecovery;

    return !r.hasObservationWindow ||
      r.activatedAt === null ||
      instant(r.activatedAt) > instant(row.observedFrom);
  }) || historyReason(rows) !== null
    ? PARTIAL_RECOVERY
    : null;
}

function verifyPopulation(snapshot: WhatsAppMetaSnapshot): void {
  const rows = snapshot.perStore;
  const base = snapshot.base;

  ensure(
    snapshot.nucleusId === "whatsapp_meta" &&
    snapshot.schemaVersion === 1 &&
    rows.length === base.eligibleStoreCount &&
    rows.length === base.perStore.length &&
    base.receivedStores === rows.length,
    "POPULATION",
  );

  const expected = new Map(
    base.perStore.map(row => [row.storeId, row]),
  );

  const seen = new Set<string>();

  for (const row of rows) {
    const canonical = expected.get(row.storeId);

    ensure(
      canonical &&
      !seen.has(row.storeId) &&
      canonical.organizationId === row.organizationId &&
      instant(canonical.observedFrom) === instant(row.observedFrom) &&
      instant(canonical.observedUntil) === instant(row.observedUntil),
      "STORE_SCOPE",
    );

    seen.add(row.storeId);

    ensure(
      row.hasCurrentScope &&
      row.current !== null &&
      row.current.stores === 1 &&
      row.hasObservationWindow === (
        instant(row.observedFrom) < instant(row.observedUntil)
      ),
      "STORE_OBSERVATION",
    );
  }

  if (base.scope.kind === "store") {
    const id = base.scope.storeId;

    ensure(
      snapshot.globalOnlyWebhooks === null &&
      rows.every(row => row.storeId === id),
      "INDIVIDUAL_ISOLATION",
    );
  } else {
    ensure(snapshot.globalOnlyWebhooks !== null, "GLOBAL_WEBHOOKS");
  }

  const observed = rows.filter(row => row.hasObservationWindow);
  const g = snapshot.global;

  ensure(
    g.hasCurrentScope === (rows.length > 0) &&
    g.hasObservationWindow === (observed.length > 0) &&
    (g.current !== null) === g.hasCurrentScope &&
    (g.historical !== null) === g.hasObservationWindow,
    "GLOBAL_SCOPE",
  );

  if (g.current !== null) {
    for (const key of WHATSAPP_META_CURRENT_FIELDS) {
      ensure(
        g.current[key] === add(rows.map(row => row.current![key])),
        "GLOBAL_CURRENT_TOTAL",
      );
    }
  }

  if (g.historical !== null) {
    for (const key of WHATSAPP_META_HISTORICAL_FIELDS) {
      ensure(
        g.historical[key] === add(
          observed.map(row => row.historical![key]),
        ),
        "GLOBAL_HISTORICAL_TOTAL",
      );
    }
  }

  for (const key of RECOVERY_FIELDS) {
    ensure(
      g.operationalRecovery[key] === add(
        rows.map(row => row.operationalRecovery[key]),
      ),
      "GLOBAL_RECOVERY_TOTAL",
    );
  }

  ensure(
    g.operationalRecovery.hasObservationWindow === rows.some(
      row => row.operationalRecovery.hasObservationWindow,
    ),
    "GLOBAL_RECOVERY_WINDOW",
  );

  const deferred = Object.entries(WHATSAPP_META_DEFERRED_REASONS);

  ensure(
    Object.keys(snapshot.deferredMetrics).length === deferred.length,
    "DEFERRED_POPULATION",
  );

  for (const [key, reason] of deferred) {
    const value = snapshot.deferredMetrics[key];

    ensure(
      value &&
      value.value === null &&
      value.availability === "unavailable" &&
      value.reason === reason,
      "DEFERRED_AUTHORITY",
    );
  }
}

function breadth(
  rows: readonly WhatsAppMetaStoreEvidence[],
  predicate: (row: WhatsAppMetaStoreEvidence) => boolean,
) {
  const denominator = rows.length;

  const numerator = denominator === 0
    ? null
    : rows.filter(predicate).length;

  return Object.freeze({
    stores: numerator === null
      ? unavailableIntelligenceMetric(NO_CURRENT)
      : metric(numerator),
    sharePercent: measure(
      "percent",
      numerator,
      denominator === 0 ? null : denominator,
      null,
      NO_CURRENT,
    ),
  });
}

export function analyzeWhatsAppMetaSnapshot(snapshot: WhatsAppMetaSnapshot) {
  verifyPopulation(snapshot);

  const rows = snapshot.perStore;
  const base = snapshot.base;

  const global = scopeAnalysis(
    snapshot.global,
    historyReason(rows),
    recoveryReason(rows),
  );

  const perStore = Object.freeze(rows.map(row =>
    Object.freeze({
      storeId: row.storeId,
      organizationId: row.organizationId,
      observedFrom: row.observedFrom,
      observedUntil: row.observedUntil,
      ...scopeAnalysis(
        row,
        historyReason([row]),
        recoveryReason([row]),
      ),
      comparisonMetrics: row.comparisonMetrics,
    }),
  ));

  const w = snapshot.globalOnlyWebhooks;
  const webhookKeys = [
    "unattributedWebhookRecords",
    "organizationOnlyWebhookRecords",
    "invalidStoreScopeWebhookRecords",
  ] as const;

  const globalOnlyWebhooks = w === null
    ? null
    : Object.freeze({
        hasRequestedPeriodWindow: w.hasRequestedPeriodWindow,
        counts: Object.freeze(Object.fromEntries(
          webhookKeys.map(key => {
            const value = w[key];

            ensure(
              w.hasRequestedPeriodWindow
                ? value !== null
                : value === null,
              "GLOBAL_WEBHOOK_COVERAGE",
            );

            return [
              key,
              value === null
                ? unavailableIntelligenceMetric(NO_HISTORY)
                : metric(integer(value)),
            ];
          }),
        )),
      });

  return Object.freeze({
    schemaVersion: 1 as const,
    nucleusId: "whatsapp_meta" as const,
    timezone: base.timezone,
    scope: base.scope,
    period: base.period,
    asOf: base.asOf,
    currentObservedAt: snapshot.currentObservedAt,

    population: Object.freeze({
      selectedStores: base.selectedStoreCount,
      eligibleStores: base.eligibleStoreCount,
      observedHistoricalStores: rows.filter(
        row => row.hasObservationWindow,
      ).length,
      observedRecoveryStores: rows.filter(
        row => row.operationalRecovery.hasObservationWindow,
      ).length,
      excludedFutureStoreIds: base.excludedFutureStoreIds,
    }),

    global: Object.freeze({
      ...global,
      comparisonMetrics: snapshot.global.comparisonMetrics,
    }),

    perStore,
    globalOnlyWebhooks,

    currentStoreBreadth: Object.freeze({
      withRecordedIntegration: breadth(
        rows, row => row.current!.storesWithIntegration > 0,
      ),

      withEnabledActiveIntegration: breadth(
        rows, row => row.current!.enabledActiveIntegrations > 0,
      ),

      withClaimableInboxRecords: breadth(
        rows, row =>
          row.current!.inboxClaimableCleanRecords > 0 ||
          row.current!.inboxClaimableRetryableRecords > 0,
      ),

      withClaimableRecordsOver24Hours: breadth(
        rows, row => row.current!.inboxClaimableOver24HoursRecords > 0,
      ),

      withTerminalInboxErrors: breadth(
        rows, row => row.current!.inboxTerminalErrorRecords > 0,
      ),

      withUncertainCommercialIntents: breadth(
        rows, row => row.current!.commercialUncertainRecords > 0,
      ),

      withUncertainNotificationTransport: breadth(
        rows, row => row.current!.notificationTransportUncertainRecords > 0,
      ),
    }),

    canonicalMetrics: base.metrics,
    canonicalSourceLimitations: base.sourceLimitations,
    comparisonMetricIds: WHATSAPP_META_COMPARISON_METRIC_IDS,
    comparisonSourceLimitations: snapshot.comparisonSourceLimitations,
    deferredMetrics: snapshot.deferredMetrics,
    policy: WHATSAPP_META_ANALYSIS_POLICY,
  });
}

export type WhatsAppMetaAnalysis =
  ReturnType<typeof analyzeWhatsAppMetaSnapshot>;
