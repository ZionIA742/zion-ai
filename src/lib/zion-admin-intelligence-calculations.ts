import {
  calculateRate,
  calculateRelativeChange,
  calculatePercentagePointChange,
} from "./zion-admin-comparison-engine";

import {
  createIntelligenceMetric,
  unavailableIntelligenceMetric,
  type IntelligenceMetric,
} from "./zion-admin-intelligence-engine";

export type IntelligenceRatioKind =
  "rate" | "weighted_mean";

export type IntelligenceChangeKind =
  "absolute" | "relative_percent" | "percentage_points";

function available(value: number): IntelligenceMetric {
  return createIntelligenceMetric({
    value,
    availability: "available",
    reason: null,
  });
}

function partial(reason: string): IntelligenceMetric {
  return createIntelligenceMetric({
    value: null,
    availability: "partial",
    reason,
  });
}

function validateNonnegativeInteger(
  metric: IntelligenceMetric,
): void {
  if (
    metric.value !== null &&
    (
      !Number.isSafeInteger(metric.value) ||
      metric.value < 0
    )
  ) {
    throw new Error("INVALID_INTELLIGENCE_RATIO_VALUE");
  }
}

/**
 * Each pair must originate from the same cohort,
 * store, observation window and metric authority.
 *
 * Weighted means require exact observation totals
 * and sample counts, not previously rounded means.
 *
 * This module performs arithmetic only. It does not
 * establish source authority or cohort completeness.
 */
export function calculateIntelligenceRatio(
  kind: IntelligenceRatioKind,
  pairs: unknown,
): IntelligenceMetric {
  if (kind !== "rate" && kind !== "weighted_mean") {
    throw new Error("INVALID_INTELLIGENCE_RATIO_KIND");
  }

  if (!Array.isArray(pairs)) {
    throw new Error("INVALID_INTELLIGENCE_RATIO_PAIRS");
  }

  if (pairs.length === 0) {
    return unavailableIntelligenceMetric(
      "NO_ELIGIBLE_OBSERVATIONS",
    );
  }

  let numeratorTotal = BigInt(0);
  let denominatorTotal = BigInt(0);
  let incomplete = false;
  let anyEvidence = false;

  for (const pair of pairs) {
    if (
      typeof pair !== "object" ||
      pair === null ||
      Array.isArray(pair) ||
      Object.keys(pair).length !== 2 ||
      !Object.prototype.hasOwnProperty.call(
        pair, "numerator",
      ) ||
      !Object.prototype.hasOwnProperty.call(
        pair, "denominator",
      )
    ) {
      throw new Error("INVALID_INTELLIGENCE_RATIO_PAIR");
    }

    const numerator = createIntelligenceMetric(
      pair.numerator,
    );

    const denominator = createIntelligenceMetric(
      pair.denominator,
    );

    validateNonnegativeInteger(numerator);
    validateNonnegativeInteger(denominator);

    if (
      numerator.availability !== "unavailable" ||
      denominator.availability !== "unavailable"
    ) {
      anyEvidence = true;
    }

    if (
      numerator.availability !== "available" ||
      denominator.availability !== "available" ||
      numerator.value === null ||
      denominator.value === null
    ) {
      incomplete = true;
      continue;
    }

    if (
      (
        kind === "rate" &&
        numerator.value > denominator.value
      ) ||
      (
        denominator.value === 0 &&
        numerator.value !== 0
      )
    ) {
      throw new Error("INVALID_INTELLIGENCE_RATIO_PAIR");
    }

    numeratorTotal += BigInt(numerator.value);
    denominatorTotal += BigInt(denominator.value);
  }

  const max = BigInt(Number.MAX_SAFE_INTEGER);

  if (
    numeratorTotal > max ||
    denominatorTotal > max
  ) {
    throw new Error("INTELLIGENCE_CALCULATION_OVERFLOW");
  }

  if (!anyEvidence) {
    return unavailableIntelligenceMetric(
      "NO_AVAILABLE_RATIO_EVIDENCE",
    );
  }

  if (incomplete) {
    return partial("INCOMPLETE_RATIO_COVERAGE");
  }

  if (denominatorTotal === BigInt(0)) {
    return unavailableIntelligenceMetric(
      "ZERO_DENOMINATOR",
    );
  }

  const numerator = available(Number(numeratorTotal));
  const denominator = available(Number(denominatorTotal));

  const result = kind === "rate"
    ? calculateRate(numerator, denominator)
    : Number(numeratorTotal) / Number(denominatorTotal);

  if (result === null || !Number.isFinite(result)) {
    throw new Error("INVALID_INTELLIGENCE_RATIO_RESULT");
  }

  return available(result);
}

/**
 * Arithmetic change between already comparable values.
 * Callers must independently establish compatible units,
 * scope, temporal coverage and metric definitions.
 *
 * Positive change does not automatically mean improvement.
 */
export function compareIntelligenceValues(
  kind: IntelligenceChangeKind,
  currentInput: unknown,
  referenceInput: unknown,
): IntelligenceMetric {
  if (
    kind !== "absolute" &&
    kind !== "relative_percent" &&
    kind !== "percentage_points"
  ) {
    throw new Error("INVALID_INTELLIGENCE_CHANGE_KIND");
  }

  const current = createIntelligenceMetric(currentInput);
  const reference = createIntelligenceMetric(referenceInput);

  if (
    current.availability === "unavailable" ||
    reference.availability === "unavailable"
  ) {
    return unavailableIntelligenceMetric(
      "COMPARISON_SOURCE_UNAVAILABLE",
    );
  }

  if (
    current.availability !== "available" ||
    reference.availability !== "available" ||
    current.value === null ||
    reference.value === null
  ) {
    return partial("INCOMPLETE_COMPARISON_COVERAGE");
  }

  let result: number | null;

  switch (kind) {
    case "absolute":
      result = current.value - reference.value;
      break;

    case "relative_percent":
      if (reference.value <= 0) {
        return unavailableIntelligenceMetric(
          "INVALID_RELATIVE_REFERENCE",
        );
      }

      result = calculateRelativeChange(
        current,
        reference,
      );
      break;

    case "percentage_points":
      result = calculatePercentagePointChange(
        current,
        reference,
      );

      if (result === null) {
        return unavailableIntelligenceMetric(
          "INVALID_PERCENTAGE_POINT_VALUES",
        );
      }

      break;
  }

  if (
    result === null ||
    !Number.isFinite(result) ||
    Math.abs(result) > Number.MAX_SAFE_INTEGER
  ) {
    throw new Error("INTELLIGENCE_CALCULATION_OVERFLOW");
  }

  return available(result);
}
