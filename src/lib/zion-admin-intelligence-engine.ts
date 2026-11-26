import {
  COMPARISON_TIMEZONE,
  type MetricAvailability,
  type MetricValue,
} from "./zion-admin-comparison-engine";

export const INTELLIGENCE_SCHEMA_VERSION = 1 as const;

export const INTELLIGENCE_TIMEZONE = COMPARISON_TIMEZONE;

export const INTELLIGENCE_NUCLEUS_IDS = [
  "product_usage",
  "ai_performance",
  "conversation_quality",
  "commercial_performance",
  "security",
  "continuous_improvement",
  "whatsapp_meta",
] as const;

export type IntelligenceNucleusId =
  typeof INTELLIGENCE_NUCLEUS_IDS[number];

export type IntelligenceAvailability = MetricAvailability;

export type IntelligenceMetric = Readonly<
  MetricValue & {
    reason: string | null;
  }
>;

export type IntelligenceMetricMap = Readonly<
  Record<string, IntelligenceMetric>
>;

const allowedNuclei: ReadonlySet<string> =
  new Set(INTELLIGENCE_NUCLEUS_IDS);

const reasonPattern = /^[A-Z0-9_]{1,100}$/;

export function isIntelligenceNucleusId(
  value: unknown,
): value is IntelligenceNucleusId {
  return (
    typeof value === "string" &&
    allowedNuclei.has(value)
  );
}

function invalidMetric(): never {
  throw new Error("INVALID_INTELLIGENCE_METRIC");
}

export function createIntelligenceMetric(
  input: unknown,
): IntelligenceMetric {
  if (
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input)
  ) {
    return invalidMetric();
  }

  const row = input as Record<string, unknown>;
  const fields = Object.keys(row);

  if (
    fields.length !== 3 ||
    !["value", "availability", "reason"].every(
      key => Object.prototype.hasOwnProperty.call(row, key),
    )
  ) {
    return invalidMetric();
  }

  const { value, availability, reason } = row;

  if (
    availability !== "available" &&
    availability !== "partial" &&
    availability !== "unavailable"
  ) {
    return invalidMetric();
  }

  if (
    value !== null &&
    (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      Math.abs(value) > Number.MAX_SAFE_INTEGER
    )
  ) {
    return invalidMetric();
  }

  if (
    reason !== null &&
    (
      typeof reason !== "string" ||
      !reasonPattern.test(reason)
    )
  ) {
    return invalidMetric();
  }

  if (availability === "available") {
    if (value === null || reason !== null) {
      return invalidMetric();
    }
  }

  if (availability === "partial") {
    if (reason === null) {
      return invalidMetric();
    }
  }

  if (availability === "unavailable") {
    if (value !== null || reason === null) {
      return invalidMetric();
    }
  }

  return Object.freeze({
    value,
    availability,
    reason,
  });
}

export function unavailableIntelligenceMetric(
  reason: string,
): IntelligenceMetric {
  return createIntelligenceMetric({
    value: null,
    availability: "unavailable",
    reason,
  });
}

export function getConfirmedIntelligenceValue(
  metric: IntelligenceMetric,
): number | null {
  const validated = createIntelligenceMetric(metric);

  return validated.availability === "available"
    ? validated.value
    : null;
}
