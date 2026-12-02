/**
 * Deterministic evidence sufficiency foundation.
 *
 * This module accepts internal normalized evidence.
 * It does not obtain evidence, classify an insight,
 * establish data authority, persist state or resolve incidents.
 */

import {
  getInsightRule,
  type InsightRuleId,
} from "./zion-admin-intelligence-insight-rules";

export type InsightEvidenceMetric = Readonly<{
  value: number | null;
  availability: "available" | "partial" | "unavailable";
  reason: string | null;
}>;

export type InsightEvidenceNumber = Readonly<{
  metric: InsightEvidenceMetric;

  /**
   * Must be established by the canonical source mapper.
   * Completeness refers to the rule's defined population,
   * including its required observation window.
   */
  proof:
    | "complete_defined_population"
    | "observed_lower_bound"
    | "unverified";

  /**
   * True only when a canonical mapper establishes that
   * partial availability is a source-semantic limitation,
   * not missing temporal or population coverage.
   */
  partialSourceOnly?: boolean;
}>;

export type InsightComparisonIdentity = Readonly<{
  scopeKey: string;
  entityKey: string;
  sourceKey: string;
  populationKey: string;
  semanticsKey: string;
}>;

export type InsightComparisonObservation = Readonly<{
  identity: InsightComparisonIdentity;
  startDate: string;
  endDateExclusive: string;
  count: InsightEvidenceNumber;
}>;

type EvidenceScope = Readonly<{
  scopeKind: "global" | "store";
}>;

export type InsightEvidenceInput = EvidenceScope & (
  | Readonly<{
      kind: "observed_positive_fact";
      fact: InsightEvidenceNumber;
    }>
  | Readonly<{
      kind: "verified_observed_absence";
      count: InsightEvidenceNumber;
      observedCompletedDays: number;
    }>
  | Readonly<{
      kind: "sufficient_observed_cohort";
      numerator: InsightEvidenceNumber;
      denominator: InsightEvidenceNumber;
    }>
  | Readonly<{
      kind: "verified_comparable_cohorts";
      current: InsightComparisonObservation;
      baseline: InsightComparisonObservation;
      completedThroughExclusive: string;
    }>
  | Readonly<{
      kind: "verified_current_configuration";
      activity: InsightEvidenceNumber;
      total: InsightEvidenceNumber;
      enabled: InsightEvidenceNumber;
      disabled: InsightEvidenceNumber;
    }>
  | Readonly<{
      kind: "verified_latency_sample_coverage";
      samples: InsightEvidenceNumber;
      eligible: InsightEvidenceNumber;
      percentileMs: InsightEvidenceNumber;
    }>
);

export type InsightEvidenceReason =
  | "SUFFICIENT_DEFINED_EVIDENCE"
  | "RULE_SCOPE_MISMATCH"
  | "RULE_EVIDENCE_KIND_MISMATCH"
  | "UNVERIFIED_OBSERVATION"
  | "INCOMPLETE_OBSERVATION_WINDOW"
  | "INSUFFICIENT_SAMPLE"
  | "INVALID_COHORT"
  | "INSUFFICIENT_BASELINE"
  | "INCOMPARABLE_IDENTITY"
  | "INCOMPARABLE_PERIOD"
  | "INCOMPLETE_CONFIGURATION"
  | "INSUFFICIENT_LATENCY_COVERAGE";

export type InsightEvidenceDecision = Readonly<{
  eligible: boolean;
  reason: InsightEvidenceReason;
  sourceReasons: readonly string[];
}>;

function readNumber(
  evidence: InsightEvidenceNumber | undefined,
  integer = true,
): number | null {
  const m = evidence?.metric;

  if (!m || m.availability === "unavailable") {
    return null;
  }

  if (
    typeof m.value !== "number" ||
    !Number.isFinite(m.value) ||
    m.value < 0 ||
    (integer && !Number.isSafeInteger(m.value))
  ) {
    return null;
  }

  if (m.availability === "available") {
    return m.reason === null ? m.value : null;
  }

  if (
    m.availability === "partial" &&
    typeof m.reason === "string" &&
    m.reason.trim().length > 0
  ) {
    return m.value;
  }

  return null;
}

function completeNumber(
  evidence: InsightEvidenceNumber | undefined,
  integer = true,
): number | null {
  if (
    evidence?.proof !== "complete_defined_population"
  ) {
    return null;
  }

  const n = readNumber(evidence, integer);

  if (n === null) return null;

  if (
    evidence.metric.availability === "partial" &&
    evidence.partialSourceOnly !== true
  ) {
    return null;
  }

  return n;
}

function observedFact(
  evidence: InsightEvidenceNumber | undefined,
): number | null {
  const complete = completeNumber(evidence);

  if (complete !== null) return complete;

  const n = readNumber(evidence);

  // A lower bound can establish a positive occurrence.
  // It cannot establish absence or normalization.
  return evidence?.proof === "observed_lower_bound" &&
    n !== null &&
    n > 0
    ? n
    : null;
}

function dayIndex(value: unknown): number | null {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return null;
  }

  const ms = Date.parse(value + "T00:00:00.000Z");

  if (!Number.isFinite(ms)) return null;

  if (new Date(ms).toISOString().slice(0, 10) !== value) {
    return null;
  }

  return ms / 86400000;
}

function comparableIdentity(
  a: InsightComparisonIdentity,
  b: InsightComparisonIdentity,
): boolean {
  const fields = [
    "scopeKey",
    "entityKey",
    "sourceKey",
    "populationKey",
    "semanticsKey",
  ] as const;

  return !!a && !!b && fields.every(key =>
    typeof a[key] === "string" &&
    a[key].trim().length > 0 &&
    a[key] === b[key]
  );
}

function comparablePeriod(
  current: InsightComparisonObservation,
  baseline: InsightComparisonObservation,
  completedThroughExclusive: string,
): boolean {
  const cs = dayIndex(current?.startDate);
  const ce = dayIndex(current?.endDateExclusive);
  const bs = dayIndex(baseline?.startDate);
  const be = dayIndex(baseline?.endDateExclusive);
  const through = dayIndex(completedThroughExclusive);

  return cs !== null &&
    ce !== null &&
    bs !== null &&
    be !== null &&
    through !== null &&
    ce - cs === 30 &&
    be - bs === 30 &&
    be === cs &&
    ce === through;
}

export function assessInsightEvidence(
  id: InsightRuleId,
  input: InsightEvidenceInput,
): InsightEvidenceDecision {
  const rule = getInsightRule(id);
  const limits = rule.thresholds;
  const reasons = new Set<string>();

  function remember(evidence?: InsightEvidenceNumber) {
    const m = evidence?.metric;

    if (
      m &&
      m.availability !== "available" &&
      typeof m.reason === "string" &&
      m.reason.trim().length > 0
    ) {
      reasons.add(m.reason);
    }
  }

  function decision(
    reason: InsightEvidenceReason,
  ): InsightEvidenceDecision {
    return Object.freeze({
      eligible: reason === "SUFFICIENT_DEFINED_EVIDENCE",
      reason,
      sourceReasons: Object.freeze([...reasons].sort()),
    });
  }

  function complete(
    e?: InsightEvidenceNumber,
    integer = true,
  ): number | null {
    remember(e);
    return completeNumber(e, integer);
  }

  function fact(e?: InsightEvidenceNumber): number | null {
    remember(e);
    return observedFact(e);
  }

  const sufficient = () =>
    decision("SUFFICIENT_DEFINED_EVIDENCE");

  const unverified = () =>
    decision("UNVERIFIED_OBSERVATION");

  if (
    !input ||
    (input.scopeKind !== "global" &&
      input.scopeKind !== "store") ||
    (rule.scope !== "both" &&
      rule.scope !== input.scopeKind)
  ) {
    return decision("RULE_SCOPE_MISMATCH");
  }

  if (rule.evidenceGate !== input.kind) {
    return decision("RULE_EVIDENCE_KIND_MISMATCH");
  }

  switch (input.kind) {
    case "observed_positive_fact": {
      return fact(input.fact) === null
        ? unverified()
        : sufficient();
    }

    case "verified_observed_absence": {
      const count = complete(input.count);

      if (count === null) return unverified();

      if (
        !Number.isSafeInteger(input.observedCompletedDays) ||
        input.observedCompletedDays !== limits.minimumDays
      ) {
        return decision("INCOMPLETE_OBSERVATION_WINDOW");
      }

      return sufficient();
    }

    case "sufficient_observed_cohort": {
      const n = complete(input.numerator);
      const d = complete(input.denominator);

      if (n === null || d === null) {
        return unverified();
      }

      if (n > d) {
        return decision("INVALID_COHORT");
      }

      if (
        d === 0 ||
        d < (limits.minimumSamples ?? 1)
      ) {
        return decision("INSUFFICIENT_SAMPLE");
      }

      return sufficient();
    }

    case "verified_comparable_cohorts": {
      const c = complete(input.current?.count);
      const b = complete(input.baseline?.count);

      if (c === null || b === null) {
        return unverified();
      }

      if (
        !comparableIdentity(
          input.current.identity,
          input.baseline.identity,
        )
      ) {
        return decision("INCOMPARABLE_IDENTITY");
      }

      if (
        !comparablePeriod(
          input.current,
          input.baseline,
          input.completedThroughExclusive,
        )
      ) {
        return decision("INCOMPARABLE_PERIOD");
      }

      if (
        b === 0 ||
        b < (limits.minimumBaseline ?? 1)
      ) {
        return decision("INSUFFICIENT_BASELINE");
      }

      return sufficient();
    }

    case "verified_current_configuration": {
      const activity = fact(input.activity);
      const total = complete(input.total);
      const enabled = complete(input.enabled);
      const disabled = complete(input.disabled);

      if (
        activity === null ||
        total === null ||
        enabled === null ||
        disabled === null
      ) {
        return unverified();
      }

      if (
        enabled > total ||
        disabled > total - enabled
      ) {
        return decision("INCOMPLETE_CONFIGURATION");
      }

      // Enabled configuration is decisive.
      // Otherwise, unknown configuration states cannot
      // be described as disabled or absent.
      if (
        enabled === 0 &&
        disabled !== total
      ) {
        return decision("INCOMPLETE_CONFIGURATION");
      }

      return sufficient();
    }

    case "verified_latency_sample_coverage": {
      const samples = complete(input.samples);
      const eligible = complete(input.eligible);
      const p95 = complete(input.percentileMs, false);

      if (
        samples === null ||
        eligible === null ||
        p95 === null
      ) {
        return unverified();
      }

      if (samples > eligible) {
        return decision("INVALID_COHORT");
      }

      if (
        samples < (limits.minimumSamples ?? 1)
      ) {
        return decision("INSUFFICIENT_SAMPLE");
      }

      if (
        eligible === 0 ||
        samples * 100 / eligible <
          (limits.minimumCoveragePercent ?? 100)
      ) {
        return decision("INSUFFICIENT_LATENCY_COVERAGE");
      }

      return sufficient();
    }

    default:
      return decision("RULE_EVIDENCE_KIND_MISMATCH");
  }
}
