import {
  createIntelligenceMetric,
  unavailableIntelligenceMetric,
  type IntelligenceMetric,
} from "./zion-admin-intelligence-engine";

import {
  calculateIntelligenceRatio,
} from "./zion-admin-intelligence-calculations";

import {
  PRODUCT_USAGE_FEATURE_IDS,
  type ProductUsageFeatureId,
  type ProductUsageActor,
} from "./zion-admin-intelligence-product-usage";

import type {
  adaptProductUsageSnapshot,
  ProductUsageComplementaryId,
} from "./zion-admin-intelligence-product-usage-snapshot";

type TrustedSnapshot =
  ReturnType<typeof adaptProductUsageSnapshot>;

type ComplementaryStore =
  TrustedSnapshot["complementary"][number];

type UsageState =
  | "observed"
  | "no_recorded_activity"
  | "insufficient_evidence"
  | "outside_observation_window";

type Signal = Readonly<{
  signalId: string;
  actor: ProductUsageActor;
  metric: IntelligenceMetric;
  sourceLimitation: string | null;
  activeDays: IntelligenceMetric;
  lastRecordedAt: string | null;
  duplicateSourceRows: number | null;
  timestampConflicts: number | null;
}>;

const complementaryByFeature: Readonly<
  Partial<Record<
    ProductUsageFeatureId,
    readonly ProductUsageComplementaryId[]
  >>
> = Object.freeze({
  follow_up: ["followup_events_recorded"],
  catalog: ["catalog_quote_items_recorded"],
  quotes: ["quote_pdf_versions_recorded"],
  contracts: ["contract_pdf_versions_recorded"],
  whatsapp: [
    "whatsapp_incoming_recorded",
    "whatsapp_accepted_recorded",
  ],
  commercial_finance: ["payment_events_recorded"],
});

const documentProductionIds = [
  "quote_pdf_versions_recorded",
  "contract_pdf_versions_recorded",
] as const;

function invalid(): never {
  throw new Error("INVALID_PRODUCT_USAGE_ANALYSIS_INPUT");
}

function available(value: number): IntelligenceMetric {
  return createIntelligenceMetric({
    value,
    availability: "available",
    reason: null,
  });
}

function partial(
  value: number | null,
  reason: string,
): IntelligenceMetric {
  return createIntelligenceMetric({
    value,
    availability: "partial",
    reason,
  });
}

function micros(value: string): bigint {
  const match =
    /\.(\d{1,6})(?:Z|[+-]\d{2}:\d{2})$/.exec(value);

  const ms = Date.parse(value);

  if (!Number.isFinite(ms)) {
    return invalid();
  }

  const fraction = (match?.[1] ?? "")
    .padEnd(6, "0");

  return BigInt(ms) * BigInt(1000) +
    BigInt(fraction.slice(3));
}

function sumSafe(values: readonly number[]): number {
  let total = BigInt(0);

  for (const value of values) {
    if (!Number.isSafeInteger(value) || value < 0) {
      return invalid();
    }

    total += BigInt(value);
  }

  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("PRODUCT_USAGE_AGGREGATION_OVERFLOW");
  }

  return Number(total);
}

function positive(metric: IntelligenceMetric): boolean {
  return metric.value !== null && metric.value > 0;
}

function latestKnown(
  signals: readonly Signal[],
): string | null {
  let latest: string | null = null;

  for (const signal of signals) {
    const date = signal.lastRecordedAt;

    if (
      date !== null &&
      (latest === null || micros(date) > micros(latest))
    ) {
      latest = date;
    }
  }

  return latest;
}

function complementarySignal(
  store: ComplementaryStore,
  id: ProductUsageComplementaryId,
): Signal {
  const evidence = store.signals[id];

  if (!evidence) return invalid();

  return Object.freeze({
    signalId: id,
    actor: "unspecified" as const,
    metric: evidence.metric,
    sourceLimitation: "RECORDED_DATA_ONLY",
    activeDays: evidence.activeDays,
    lastRecordedAt: evidence.lastRecordedAt,
    duplicateSourceRows: evidence.duplicateSourceRows,
    timestampConflicts: evidence.timestampConflicts,
  });
}

function classify(
  signals: readonly Signal[],
  hasWindow: boolean,
): UsageState {
  if (!hasWindow) {
    return "outside_observation_window";
  }

  if (signals.some(s => positive(s.metric))) {
    return "observed";
  }

  if (
    signals.length > 0 &&
    signals.every(s =>
      s.metric.availability === "available" &&
      s.metric.value === 0,
    )
  ) {
    return "no_recorded_activity";
  }

  return "insufficient_evidence";
}

function actorEvidence(signals: readonly Signal[]) {
  return Object.freeze({
    humanObserved: signals.some(s =>
      s.actor === "human" && positive(s.metric),
    ),

    aiObserved: signals.some(s =>
      s.actor === "ai" && positive(s.metric),
    ),

    unspecifiedObserved: signals.some(s =>
      s.actor === "unspecified" && positive(s.metric),
    ),
  });
}

/**
 * Aggregate only ONE signal over different stores.
 *
 * Never sum different signals belonging to overlapping
 * business operations.
 */
function aggregateSignal(
  signalId: string,
  rows: readonly Signal[],
) {
  const eventValues = rows
    .map(row => row.metric.value)
    .filter((v): v is number => v !== null);

  const dayValues = rows
    .map(row => row.activeDays.value)
    .filter((v): v is number => v !== null);

  function aggregate(
    metrics: readonly IntelligenceMetric[],
    values: readonly number[],
  ): IntelligenceMetric {
    if (values.length === 0) {
      return unavailableIntelligenceMetric(
        "NO_NUMERIC_USAGE_EVIDENCE",
      );
    }

    const total = sumSafe(values);

    return metrics.every(m =>
      m.availability === "available",
    )
      ? available(total)
      : partial(total, "INCOMPLETE_USAGE_SOURCE_COVERAGE");
  }

  return Object.freeze({
    signalId,
    observedStores: rows.filter(
      row => positive(row.metric),
    ).length,

    recordedEvents: aggregate(
      rows.map(row => row.metric),
      eventValues,
    ),

    recordedStoreDays: aggregate(
      rows.map(row => row.activeDays),
      dayValues,
    ),

    latestKnownRecordedAt: latestKnown(rows),

    storesWithTimestampConflicts: rows.filter(
      row => (row.timestampConflicts ?? 0) > 0,
    ).length,

    storesWithEventCounts: eventValues.length,
    storesWithDayCounts: dayValues.length,
  });
}

/**
 * Analyze only trusted server-adapted snapshots.
 *
 * The observed percentage describes confirmed positive
 * evidence within the observed population.
 * It is NOT an estimate of complete product adoption.
 *
 * Missing timestamps, partial zeros and missing
 * instrumentation never prove non-use or abandonment.
 */
export function analyzeProductUsage(
  snapshot: TrustedSnapshot,
) {
  const { base, initialEvidence, complementary } = snapshot;

  if (
    snapshot.nucleusId !== "product_usage" ||
    base.receivedStores !== base.perStore.length ||
    base.eligibleStoreCount !== base.perStore.length ||
    complementary.length !== base.perStore.length ||
    initialEvidence.features.length !==
      PRODUCT_USAGE_FEATURE_IDS.length
  ) {
    return invalid();
  }

  const storesById = new Map(
    base.perStore.map(store => [store.storeId, store]),
  );

  const complementaryById = new Map(
    complementary.map(store => [store.storeId, store]),
  );

  const initialByFeature = new Map(
    initialEvidence.features.map(
      feature => [feature.featureId, feature],
    ),
  );

  if (
    storesById.size !== base.perStore.length ||
    complementaryById.size !== complementary.length ||
    initialByFeature.size !== PRODUCT_USAGE_FEATURE_IDS.length
  ) {
    return invalid();
  }

  const observedPopulation = base.perStore.filter(
    store =>
      micros(store.observedFrom) <
      micros(store.observedUntil),
  ).length;

  const features = PRODUCT_USAGE_FEATURE_IDS.map(featureId => {
    const initial = initialByFeature.get(featureId);

    if (
      !initial ||
      initial.stores.length !== base.perStore.length
    ) {
      return invalid();
    }

    const initialByStore = new Map(
      initial.stores.map(store => [store.storeId, store]),
    );

    if (initialByStore.size !== initial.stores.length) {
      return invalid();
    }

    const rows = base.perStore.map(store => {
      const previous = initialByStore.get(store.storeId);
      const extra = complementaryById.get(store.storeId);

      if (
        !previous ||
        !extra ||
        previous.organizationId !== store.organizationId ||
        extra.organizationId !== store.organizationId ||
        micros(previous.observedFrom) !==
          micros(store.observedFrom) ||
        micros(previous.observedUntil) !==
          micros(store.observedUntil) ||
        micros(extra.observedFrom) !==
          micros(store.observedFrom) ||
        micros(extra.observedUntil) !==
          micros(store.observedUntil)
      ) {
        return invalid();
      }

      const hasWindow =
        micros(store.observedFrom) <
        micros(store.observedUntil);

      const originalSignals: Signal[] =
        previous.signals.map(signal =>
          Object.freeze({
            signalId: signal.metricId,
            actor: signal.actor,
            metric: signal.metric,
            sourceLimitation: signal.sourceLimitation,

            activeDays: unavailableIntelligenceMetric(
              "DAILY_USAGE_SOURCE_NOT_AVAILABLE",
            ),

            lastRecordedAt: null,
            duplicateSourceRows: null,
            timestampConflicts: null,
          }),
        );

      const additionalSignals = (
        complementaryByFeature[featureId] ?? []
      ).map(id => complementarySignal(extra, id));

      const signals = Object.freeze([
        ...originalSignals,
        ...additionalSignals,
      ]);

      if (
        new Set(signals.map(s => s.signalId)).size !==
          signals.length
      ) {
        return invalid();
      }

      if (
        !hasWindow &&
        signals.some(s => positive(s.metric))
      ) {
        return invalid();
      }

      return Object.freeze({
        storeId: store.storeId,
        organizationId: store.organizationId,
        observedFrom: store.observedFrom,
        observedUntil: store.observedUntil,

        state: classify(signals, hasWindow),

        actors: actorEvidence(signals),

        recurringActivityObserved:
          hasWindow &&
          signals.some(s =>
            s.activeDays.value !== null &&
            s.activeDays.value >= 2,
          ),

        latestKnownRecordedAt: latestKnown(signals),

        temporalEvidenceIncomplete:
          signals.length === 0 ||
          signals.some(s =>
            s.activeDays.availability !== "available",
          ),

        signals,
      });
    });

    const observedStores = rows.filter(
      row => row.state === "observed",
    ).length;

    const noRecordedActivityStores = rows.filter(
      row => row.state === "no_recorded_activity",
    ).length;

    const insufficientEvidenceStores = rows.filter(
      row => row.state === "insufficient_evidence",
    ).length;

    const outsideObservationStores = rows.filter(
      row => row.state === "outside_observation_window",
    ).length;

    if (
      observedStores +
      noRecordedActivityStores +
      insufficientEvidenceStores !== observedPopulation
    ) {
      return invalid();
    }

    const inWindow = rows.filter(
      row => row.state !== "outside_observation_window",
    );

    const signalIds = Array.from(new Set(
      rows.flatMap(row =>
        row.signals.map(signal => signal.signalId),
      ),
    ));

    const hasMappedSignals =
      featureId !== "documents" &&
      (
        signalIds.length > 0 ||
        initial.sourceStatus === "mapped_signals_only" ||
        (complementaryByFeature[featureId]?.length ?? 0) > 0
      );

    const observedStoreRate = !hasMappedSignals
      ? unavailableIntelligenceMetric(
          "FEATURE_USAGE_SOURCE_NOT_AVAILABLE",
        )
      : calculateIntelligenceRatio("rate", [{
          numerator: available(observedStores),
          denominator: available(observedPopulation),
        }]);

    // This rate is an exact description of observed
    // evidence, not of all real usage.
    const adoptionLowerBound =
      observedStoreRate.value === null
        ? observedStoreRate
        : partial(
            observedStoreRate.value,
            "OBSERVED_USAGE_LOWER_BOUND_ONLY",
          );

    return Object.freeze({
      featureId,

      sourceStatus: hasMappedSignals
        ? "mapped_signals_only" as const
        : "not_mapped" as const,

      observedPopulation,
      observedStores,
      noRecordedActivityStores,
      insufficientEvidenceStores,
      outsideObservationStores,

      observedStoreRate,
      adoptionLowerBound,

      recurringStoresObserved: inWindow.filter(
        row => row.recurringActivityObserved,
      ).length,

      humanActivityObservedStores: inWindow.filter(
        row => row.actors.humanObserved,
      ).length,

      aiActivityObservedStores: inWindow.filter(
        row => row.actors.aiObserved,
      ).length,

      unspecifiedActivityObservedStores: inWindow.filter(
        row => row.actors.unspecifiedObserved,
      ).length,

      latestKnownRecordedAt: latestKnown(
        inWindow.flatMap(row => [...row.signals]),
      ),

      signalSummaries: Object.freeze(
        signalIds.map(signalId => {
          const matching = inWindow.map(row => {
            const found = row.signals.find(
              signal => signal.signalId === signalId,
            );

            if (!found) return invalid();

            return found;
          });

          return aggregateSignal(signalId, matching);
        }),
      ),

      stores: Object.freeze(rows),
    });
  });

  // PDF generation is a separate operational fact.
  // It is never presented as use of the Documents UI.

  const documentProduction = Object.freeze({
    evidenceKind: "pdf_production_only" as const,
    provesDocumentsInterfaceUsage: false as const,

    signals: Object.freeze(
      documentProductionIds.map(id =>
        aggregateSignal(
          id,
          complementary
            .filter(store => {
              const original = storesById.get(store.storeId);

              if (!original) return invalid();

              return micros(original.observedFrom) <
                micros(original.observedUntil);
            })
            .map(store => complementarySignal(store, id)),
        ),
      ),
    ),
  });

  return Object.freeze({
    schemaVersion: 1 as const,
    nucleusId: "product_usage" as const,

    scope: base.scope,
    asOf: base.asOf,
    period: base.period,

    selectedStoreCount: base.selectedStoreCount,
    eligibleStoreCount: base.eligibleStoreCount,

    observedPopulation,

    excludedFutureStoreIds:
      Object.freeze([...base.excludedFutureStoreIds]),

    outsideObservationStores:
      base.eligibleStoreCount - observedPopulation,

    coveragePolicy:
      "RECORDED_OPERATIONAL_EVIDENCE_ONLY" as const,

    features: Object.freeze(features),
    documentProduction,
  });
}
