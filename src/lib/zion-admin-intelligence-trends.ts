import {
  COMPARISON_TIMEZONE,
  getComparisonLocalDate,
} from "./zion-admin-comparison-engine";

import {
  createIntelligenceMetric,
  unavailableIntelligenceMetric,
  type IntelligenceMetric,
} from "./zion-admin-intelligence-engine";

import {
  compareIntelligenceValues,
  type IntelligenceChangeKind,
} from "./zion-admin-intelligence-calculations";

import type {
  IntelligencePeriodPlan,
} from "./zion-admin-intelligence-period";

export type IntelligenceTrendDirection =
  "increase" | "decrease" | "stable";

export type IntelligenceTrendCoverage = Readonly<{
  storeId: string;
  organizationId: string;
  observedFrom: string;
  observedUntil: string;
}>;

export type IntelligenceTrendObservation = Readonly<{
  metricId: string;
  definitionVersion: number;
  unit: string;
  plan: IntelligencePeriodPlan;
  metric: IntelligenceMetric;
  coverage: readonly IntelligenceTrendCoverage[];
}>;

export type IntelligenceTrendResult = Readonly<{
  change: IntelligenceMetric;
  direction: IntelligenceTrendDirection | null;
}>;

const localTimeFormatter = new Intl.DateTimeFormat(
  "en-GB",
  {
    timeZone: COMPARISON_TIMEZONE,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  },
);

const identifierPattern = /^[a-z][a-z0-9_]{0,99}$/;

function timestamp(value: string): number {
  if (
    typeof value !== "string" ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.[0-9]{1,6})?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])$/.test(value)
  ) {
    throw new Error("INVALID_TREND_TIMESTAMP");
  }

  const calendar = new Date(
    value.slice(0, 10) + "T00:00:00Z",
  );

  if (
    !Number.isFinite(calendar.getTime()) ||
    calendar.toISOString().slice(0, 10) !==
      value.slice(0, 10)
  ) {
    throw new Error("INVALID_TREND_TIMESTAMP");
  }

  const parsed = Date.parse(value);

  if (!Number.isFinite(parsed)) {
    throw new Error("INVALID_TREND_TIMESTAMP");
  }

  return parsed;
}

function localMidnight(
  value: string,
  expectedDate: string,
): boolean {
  const date = new Date(timestamp(value));
  const fraction = value.match(/\.(\d+)/)?.[1] ?? "";

  return (
    !/[1-9]/.test(fraction) &&
    getComparisonLocalDate(date) === expectedDate &&
    localTimeFormatter.format(date) === "00:00:00" &&
    date.getUTCMilliseconds() === 0
  );
}

function validateObservation(
  observation: IntelligenceTrendObservation,
): IntelligenceMetric {
  if (
    !observation ||
    typeof observation.metricId !== "string" ||
    !identifierPattern.test(observation.metricId) ||
    typeof observation.unit !== "string" ||
    !identifierPattern.test(observation.unit) ||
    !Number.isSafeInteger(observation.definitionVersion) ||
    observation.definitionVersion < 1 ||
    !observation.plan ||
    !Array.isArray(observation.coverage)
  ) {
    throw new Error("INVALID_TREND_OBSERVATION");
  }

  return createIntelligenceMetric(observation.metric);
}

function cohortKey(
  plan: IntelligencePeriodPlan,
): string {
  const identities = new Set<string>();

  const rows = plan.cells.map(cell => {
    if (identities.has(cell.storeId)) {
      throw new Error("DUPLICATE_TREND_STORE");
    }

    identities.add(cell.storeId);

    return [cell.storeId, cell.organizationId];
  });

  rows.sort((a, b) =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
  );

  return JSON.stringify([
    plan.scope.kind,
    plan.scope.kind === "store"
      ? plan.scope.storeId
      : null,
    plan.selectedStoreCount,
    [...plan.excludedFutureStoreIds].sort(),
    rows,
  ]);
}

function fullCoverage(
  observation: IntelligenceTrendObservation,
): Readonly<{ from: number; until: number }> | null {
  const { plan, coverage } = observation;

  if (!plan.period || plan.cells.length === 0) {
    return null;
  }

  if (coverage.length !== plan.cells.length) {
    throw new Error("INCOMPLETE_TREND_COVERAGE_ROWS");
  }

  const expected = new Map(
    plan.cells.map(cell => [cell.storeId, cell]),
  );

  const seen = new Set<string>();

  let complete = true;
  let commonFrom: number | undefined;
  let commonUntil: number | undefined;

  for (const row of coverage) {
    const cell = expected.get(row.storeId);

    if (
      !cell ||
      seen.has(row.storeId) ||
      row.organizationId !== cell.organizationId
    ) {
      throw new Error("INVALID_TREND_COVERAGE_IDENTITY");
    }

    seen.add(row.storeId);

    const from = timestamp(row.observedFrom);
    const until = timestamp(row.observedUntil);

    if (until > timestamp(plan.asOf)) {
      throw new Error("INVALID_TREND_COVERAGE_CLOCK");
    }

    if (
      cell.period.asOf !== plan.asOf ||
      cell.period.startDate !== plan.period.startDate ||
      cell.period.endDateExclusive !==
        plan.period.endDateExclusive
    ) {
      throw new Error("INVALID_TREND_PERIOD_PLAN");
    }

    if (
      !localMidnight(
        row.observedFrom,
        plan.period.startDate,
      ) ||
      !localMidnight(
        row.observedUntil,
        plan.period.endDateExclusive,
      ) ||
      timestamp(cell.storeCreatedAt) > from ||
      from >= until
    ) {
      complete = false;
    }

    if (commonFrom === undefined) {
      commonFrom = from;
      commonUntil = until;
    } else if (
      from !== commonFrom ||
      until !== commonUntil
    ) {
      complete = false;
    }
  }

  if (
    !complete ||
    commonFrom === undefined ||
    commonUntil === undefined
  ) {
    return null;
  }

  return Object.freeze({
    from: commonFrom,
    until: commonUntil,
  });
}

function unavailable(
  reason: string,
): IntelligenceTrendResult {
  return Object.freeze({
    change: unavailableIntelligenceMetric(reason),
    direction: null,
  });
}

function partial(
  reason: string,
): IntelligenceTrendResult {
  return Object.freeze({
    change: createIntelligenceMetric({
      value: null,
      availability: "partial",
      reason,
    }),
    direction: null,
  });
}

/**
 * Conservative first-version trend comparison.
 *
 * Requires adjacent, closed, equally long observation
 * windows, identical cohorts and compatible definitions.
 *
 * All observations and coverage must originate from
 * authenticated, validated server authorities.
 *
 * This pure module does not prove source completeness
 * or transactional consistency across database reads.
 */
export function compareIntelligencePeriods(
  kind: IntelligenceChangeKind,
  current: IntelligenceTrendObservation,
  reference: IntelligenceTrendObservation,
): IntelligenceTrendResult {
  if (
    kind !== "absolute" &&
    kind !== "relative_percent" &&
    kind !== "percentage_points"
  ) {
    throw new Error("INVALID_INTELLIGENCE_CHANGE_KIND");
  }

  const currentMetric = validateObservation(current);
  const referenceMetric = validateObservation(reference);

  if (
    current.metricId !== reference.metricId ||
    current.definitionVersion !==
      reference.definitionVersion ||
    current.unit !== reference.unit
  ) {
    return unavailable("INCOMPATIBLE_METRIC_DEFINITIONS");
  }

  if (
    kind === "percentage_points" &&
    current.unit !== "percent"
  ) {
    return unavailable("INCOMPATIBLE_COMPARISON_UNIT");
  }

  const currentPlan = current.plan;
  const referencePlan = reference.plan;

  if (
    timestamp(currentPlan.asOf) !==
      timestamp(referencePlan.asOf)
  ) {
    return unavailable("INCOMPATIBLE_REFERENCE_CLOCK");
  }

  if (
    !currentPlan.period ||
    !referencePlan.period ||
    currentPlan.cells.length === 0 ||
    referencePlan.cells.length === 0
  ) {
    return unavailable("NO_COMPARABLE_OBSERVATIONS");
  }

  if (
    cohortKey(currentPlan) !==
      cohortKey(referencePlan)
  ) {
    return unavailable("INCOMPATIBLE_STORE_COHORT");
  }

  const currentPeriod = currentPlan.period;
  const referencePeriod = referencePlan.period;

  const today = getComparisonLocalDate(
    new Date(timestamp(currentPlan.asOf)),
  );

  if (
    currentPeriod.includesCurrentDay ||
    referencePeriod.includesCurrentDay ||
    currentPeriod.endDateExclusive > today ||
    referencePeriod.endDateExclusive > today
  ) {
    return partial("OPEN_OBSERVATION_PERIOD");
  }

  if (
    currentPeriod.days !== referencePeriod.days ||
    referencePeriod.endDateExclusive !==
      currentPeriod.startDate
  ) {
    return unavailable("INCOMPATIBLE_COMPARISON_PERIODS");
  }

  const currentCoverage = fullCoverage(current);
  const referenceCoverage = fullCoverage(reference);

  if (
    currentMetric.availability === "unavailable" ||
    referenceMetric.availability === "unavailable"
  ) {
    return unavailable("COMPARISON_SOURCE_UNAVAILABLE");
  }

  if (!currentCoverage || !referenceCoverage) {
    return partial("INCOMPLETE_OBSERVATION_COVERAGE");
  }

  if (
    referenceCoverage.until !== currentCoverage.from ||
    currentCoverage.until - currentCoverage.from !==
      referenceCoverage.until - referenceCoverage.from
  ) {
    return unavailable("INCOMPATIBLE_OBSERVATION_DURATION");
  }

  const change = compareIntelligenceValues(
    kind,
    currentMetric,
    referenceMetric,
  );

  let direction: IntelligenceTrendDirection | null = null;

  if (
    change.availability === "available" &&
    currentMetric.value !== null &&
    referenceMetric.value !== null
  ) {
    direction =
      currentMetric.value > referenceMetric.value
        ? "increase"
        : currentMetric.value < referenceMetric.value
          ? "decrease"
          : "stable";
  }

  return Object.freeze({
    change,
    direction,
  });
}
