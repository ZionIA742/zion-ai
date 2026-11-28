import {
  createIntelligenceMetric,
  type IntelligenceMetric,
} from "./zion-admin-intelligence-engine";

import type {
  IntelligenceAdditiveMetricId,
} from "./zion-admin-intelligence-aggregation";

import type {
  adaptIntelligenceSnapshot,
} from "./zion-admin-intelligence-snapshot";

export type ProductUsageActor =
  | "human"
  | "ai"
  | "unspecified";

export type ProductUsageFeatureId =
  | "crm"
  | "follow_up"
  | "quotes"
  | "contracts"
  | "documents"
  | "catalog"
  | "sales_ai"
  | "assistant_ai"
  | "agenda"
  | "whatsapp"
  | "commercial_finance";

export type ProductUsageEvidenceState =
  | "observed"
  | "no_recorded_activity"
  | "insufficient_evidence";

type UsageSignal = Readonly<{
  id: IntelligenceAdditiveMetricId;
  actor: ProductUsageActor;
}>;

type FeatureDefinition = Readonly<{
  id: ProductUsageFeatureId;
  signals: readonly UsageSignal[];
}>;

const definitions: readonly FeatureDefinition[] = [
  {
    id: "crm",
    signals: [
      { id: "leads_created", actor: "unspecified" },
      { id: "opportunities_created", actor: "unspecified" },
    ],
  },
  {
    id: "follow_up",
    signals: [],
  },
  {
    id: "quotes",
    signals: [
      { id: "quotes_created", actor: "unspecified" },
      { id: "quotes_sent_recorded", actor: "unspecified" },
      { id: "human_quote_customer_sends", actor: "human" },
    ],
  },
  {
    id: "contracts",
    signals: [
      { id: "contracts_completed", actor: "unspecified" },
    ],
  },
  {
    id: "documents",
    signals: [],
  },
  {
    id: "catalog",
    signals: [],
  },
  {
    id: "sales_ai",
    signals: [
      { id: "sales_ai_messages", actor: "ai" },
    ],
  },
  {
    id: "assistant_ai",
    signals: [
      { id: "assistant_messages", actor: "ai" },
      { id: "assistant_incoming_messages", actor: "unspecified" },
    ],
  },
  {
    id: "agenda",
    signals: [
      { id: "appointments_created", actor: "unspecified" },
    ],
  },
  {
    id: "whatsapp",
    signals: [],
  },
  {
    id: "commercial_finance",
    signals: [],
  },
];

export const PRODUCT_USAGE_FEATURE_IDS =
  Object.freeze(definitions.map(feature => feature.id));

export const PRODUCT_USAGE_METRIC_IDS = Object.freeze(
  Array.from(
    new Set(
      definitions.flatMap(feature =>
        feature.signals.map(signal => signal.id),
      ),
    ),
  ),
);

type TrustedSnapshot = Pick<
  ReturnType<typeof adaptIntelligenceSnapshot>,
  | "scope"
  | "asOf"
  | "period"
  | "selectedStoreCount"
  | "eligibleStoreCount"
  | "receivedStores"
  | "metrics"
  | "perStore"
  | "sourceLimitations"
>;

function validateCount(input: unknown): IntelligenceMetric {
  const metric = createIntelligenceMetric(input);

  if (
    metric.value !== null &&
    (
      !Number.isSafeInteger(metric.value) ||
      metric.value < 0
    )
  ) {
    throw new Error("INVALID_PRODUCT_USAGE_COUNT");
  }

  return metric;
}

function classify(
  signals: readonly Readonly<{
    metric: IntelligenceMetric;
  }>[],
): ProductUsageEvidenceState {
  if (
    signals.some(signal =>
      signal.metric.value !== null &&
      signal.metric.value > 0,
    )
  ) {
    return "observed";
  }

  if (
    signals.length > 0 &&
    signals.every(signal =>
      signal.metric.availability === "available" &&
      signal.metric.value === 0,
    )
  ) {
    return "no_recorded_activity";
  }

  return "insufficient_evidence";
}

/**
 * Initial evidence projection from an already validated
 * and authorized server snapshot.
 *
 * Counts are independent signals, never summed across
 * overlapping operations. Positive partial counts prove
 * recorded activity, not exhaustive usage.
 *
 * Empty sources and incomplete zero counts cannot prove
 * non-adoption. No activity timestamp is inferred.
 *
 * This module is not an authorization boundary.
 */
export function projectProductUsageEvidence(
  snapshot: TrustedSnapshot,
) {
  if (
    snapshot.receivedStores !== snapshot.perStore.length ||
    snapshot.receivedStores !== snapshot.eligibleStoreCount
  ) {
    throw new Error("INCOMPLETE_PRODUCT_USAGE_INVENTORY");
  }

  for (const id of PRODUCT_USAGE_METRIC_IDS) {
    if (
      !Object.prototype.hasOwnProperty.call(
        snapshot.metrics, id,
      )
    ) {
      throw new Error("PRODUCT_USAGE_METRIC_NOT_REQUESTED");
    }
  }

  const seen = new Set<string>();

  for (const store of snapshot.perStore) {
    if (seen.has(store.storeId)) {
      throw new Error("DUPLICATE_PRODUCT_USAGE_STORE");
    }

    seen.add(store.storeId);

    for (const id of PRODUCT_USAGE_METRIC_IDS) {
      if (
        !Object.prototype.hasOwnProperty.call(
          store.metrics, id,
        )
      ) {
        throw new Error("MISSING_PRODUCT_USAGE_METRIC");
      }

      validateCount(store.metrics[id]);
    }
  }

  const features = definitions.map(feature => {
    const stores = snapshot.perStore.map(store => {
      const signals = Object.freeze(
        feature.signals.map(signal =>
          Object.freeze({
            metricId: signal.id,
            actor: signal.actor,
            metric: validateCount(
              store.metrics[signal.id],
            ),
            sourceLimitation:
              snapshot.sourceLimitations[signal.id] ?? null,
          }),
        ),
      );

      return Object.freeze({
        storeId: store.storeId,
        organizationId: store.organizationId,
        observedFrom: store.observedFrom,
        observedUntil: store.observedUntil,
        state: classify(signals),
        signals,
      });
    });

    return Object.freeze({
      featureId: feature.id,
      sourceStatus:
        feature.signals.length === 0
          ? "not_mapped" as const
          : "mapped_signals_only" as const,
      stores: Object.freeze(stores),
    });
  });

  return Object.freeze({
    schemaVersion: 1 as const,
    nucleusId: "product_usage" as const,
    scope: snapshot.scope,
    asOf: snapshot.asOf,
    period: snapshot.period,
    selectedStoreCount: snapshot.selectedStoreCount,
    eligibleStoreCount: snapshot.eligibleStoreCount,
    receivedStores: snapshot.receivedStores,
    features: Object.freeze(features),
  });
}
