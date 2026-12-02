/**
 * ZION-ADM Intelligence - deterministic rule classification.
 *
 * Accepts internally normalized evidence only.
 * No remote reads, writes, delivery, persistence or history transitions.
 * "not_triggered" is not an authorization to resolve an insight.
 */

import {
  getInsightRule,
  INSIGHT_RULE_CATALOG_VERSION,
  type InsightRuleId,
  type InsightNucleusId,
  type InsightSeverity,
} from "./zion-admin-intelligence-insight-rules";

import {
  assessInsightEvidence,
  type InsightEvidenceInput,
  type InsightEvidenceNumber,
  type InsightEvidenceReason,
} from "./zion-admin-intelligence-insight-evidence";

export type InsightClassificationScope =
  | Readonly<{ kind: "global" }>
  | Readonly<{ kind: "store"; storeId: string }>;

export type InsightClassificationState =
  | "triggered"
  | "not_triggered"
  | "insufficient_evidence";

export type InsightClassificationReason =
  | InsightEvidenceReason
  | "RULE_CONDITION_MET"
  | "RULE_CONDITION_NOT_MET"
  | "LOWER_BOUND_CANNOT_EXCLUDE_CONDITION"
  | "COMPARISON_SCOPE_OR_ENTITY_MISMATCH";

export type InsightClassificationInput = Readonly<{
  ruleId: InsightRuleId;
  scope: InsightClassificationScope;
  entityKey: string;
  evidence: InsightEvidenceInput;
}>;

export type InsightClassification = Readonly<{
  catalogVersion: 1;
  ruleId: InsightRuleId;
  ruleVersion: 1;
  nucleusId: InsightNucleusId;
  family: string;
  identity: string;
  scope: InsightClassificationScope;
  entityKey: string;
  state: InsightClassificationState;
  severity: InsightSeverity | null;
  reason: InsightClassificationReason;
  sourceReasons: readonly string[];
  evidenceValues: Readonly<Record<string, number>> | null;
}>;

function normalizeScope(
  scope: InsightClassificationScope,
): InsightClassificationScope {
  if (!scope || typeof scope !== "object") {
    throw new Error("INVALID_INSIGHT_SCOPE");
  }

  if (
    scope.kind === "global" &&
    Object.keys(scope).length === 1
  ) {
    return Object.freeze({ kind: "global" });
  }

  if (
    scope.kind === "store" &&
    Object.keys(scope).length === 2 &&
    typeof scope.storeId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
      scope.storeId,
    )
  ) {
    return Object.freeze({
      kind: "store",
      storeId: scope.storeId,
    });
  }

  throw new Error("INVALID_INSIGHT_SCOPE");
}

function canonicalScopeKey(
  scope: InsightClassificationScope,
): string {
  return scope.kind === "global"
    ? "global"
    : `store:${scope.storeId}`;
}

function validateEntityKey(value: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 200 ||
    value !== value.trim() ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new Error("INVALID_INSIGHT_ENTITY_KEY");
  }

  return value;
}

function value(e: InsightEvidenceNumber): number {
  const n = e.metric.value;

  if (
    typeof n !== "number" ||
    !Number.isFinite(n)
  ) {
    throw new Error("INVALID_CERTIFIED_EVIDENCE");
  }

  return n;
}

function atLeastPercent(
  numerator: number,
  denominator: number,
  percent: number,
): boolean {
  return BigInt(numerator) * BigInt(100) >=
    BigInt(denominator) * BigInt(percent);
}

function relativeChangeMeets(
  current: number,
  baseline: number,
  percent: number,
  direction: "increase" | "decrease",
): boolean {
  const c = BigInt(current);
  const b = BigInt(baseline);

  const change = direction === "increase"
    ? c - b
    : b - c;

  return change * BigInt(100) >=
    b * BigInt(percent);
}

export function classifyInsight(
  input: InsightClassificationInput,
): InsightClassification {
  const rule = getInsightRule(input.ruleId);
  const scope = normalizeScope(input.scope);
  const entityKey = validateEntityKey(input.entityKey);
  const scopeKey = canonicalScopeKey(scope);

  const identity = JSON.stringify([
    rule.nucleusId,
    rule.family,
    scopeKey,
    entityKey,
  ]);

  const base = {
    catalogVersion: INSIGHT_RULE_CATALOG_VERSION,
    ruleId: input.ruleId,
    ruleVersion: rule.version,
    nucleusId: rule.nucleusId,
    family: rule.family,
    identity,
    scope,
    entityKey,
  } as const;

  const evidence = input.evidence;

  const gate = assessInsightEvidence(
    input.ruleId,
    evidence,
  );

  function result(
    state: InsightClassificationState,
    reason: InsightClassificationReason,
    values: Record<string, number> | null = null,
  ): InsightClassification {
    return Object.freeze({
      ...base,
      state,
      severity: state === "triggered"
        ? rule.severity
        : null,
      reason,
      sourceReasons: Object.freeze([
        ...gate.sourceReasons,
      ]),
      evidenceValues: values === null
        ? null
        : Object.freeze({ ...values }),
    });
  }

  if (
    !evidence ||
    evidence.scopeKind !== scope.kind
  ) {
    return result(
      "insufficient_evidence",
      "RULE_SCOPE_MISMATCH",
    );
  }

  if (!gate.eligible) {
    return result(
      "insufficient_evidence",
      gate.reason,
    );
  }

  const limits = rule.thresholds;

  let triggered = false;
  let lowerBound = false;
  let values: Record<string, number>;

  switch (evidence.kind) {
    case "observed_positive_fact": {
      const n = value(evidence.fact);

      const minimum =
        limits.minimumDays ??
        limits.minimumCount ??
        1;

      lowerBound =
        evidence.fact.proof === "observed_lower_bound";

      triggered = n >= minimum;

      values = {
        observedCount: n,
        minimumCount: minimum,
      };

      break;
    }

    case "verified_observed_absence": {
      const n = value(evidence.count);

      triggered = n === 0;

      values = {
        observedCount: n,
        observedCompletedDays:
          evidence.observedCompletedDays,
      };

      break;
    }

    case "sufficient_observed_cohort": {
      const n = value(evidence.numerator);
      const d = value(evidence.denominator);

      triggered = atLeastPercent(
        n,d,limits.minimumPercent ?? 0,
      );

      if (
        limits.maximumExclusivePercent !== undefined
      ) {
        triggered = triggered &&
          !atLeastPercent(
            n,d,limits.maximumExclusivePercent,
          );
      }

      values = {
        numerator: n,
        denominator: d,
        observedPercent: n / d * 100,
        minimumPercent: limits.minimumPercent ?? 0,
      };

      if (
        limits.maximumExclusivePercent !== undefined
      ) {
        values.maximumExclusivePercent =
          limits.maximumExclusivePercent;
      }

      break;
    }

    case "verified_comparable_cohorts": {
      const current = evidence.current;
      const baseline = evidence.baseline;

      if (
        current.identity.scopeKey !== scopeKey ||
        baseline.identity.scopeKey !== scopeKey ||
        current.identity.entityKey !== entityKey ||
        baseline.identity.entityKey !== entityKey
      ) {
        return result(
          "insufficient_evidence",
          "COMPARISON_SCOPE_OR_ENTITY_MISMATCH",
        );
      }

      const c = value(current.count);
      const b = value(baseline.count);

      if (limits.decreasePercent !== undefined) {
        triggered = relativeChangeMeets(
          c,b,limits.decreasePercent,"decrease",
        );
      } else if (limits.increasePercent !== undefined) {
        triggered = relativeChangeMeets(
          c,b,limits.increasePercent,"increase",
        );
      } else {
        throw new Error("INVALID_COMPARISON_RULE");
      }

      values = {
        currentCount: c,
        baselineCount: b,
        relativeChangePercent: (c - b) / b * 100,
      };

      break;
    }

    case "verified_current_configuration": {
      const activity = value(evidence.activity);
      const total = value(evidence.total);
      const enabled = value(evidence.enabled);
      const disabled = value(evidence.disabled);

      lowerBound =
        evidence.activity.proof === "observed_lower_bound";

      triggered =
        activity >= (limits.minimumCount ?? 1) &&
        enabled === 0 &&
        disabled === total;

      values = {
        activityCount: activity,
        configurationRecords: total,
        enabledRecords: enabled,
        disabledRecords: disabled,
      };

      break;
    }

    case "verified_latency_sample_coverage": {
      const p95 = value(evidence.percentileMs);
      const samples = value(evidence.samples);
      const eligible = value(evidence.eligible);

      triggered =
        p95 > (limits.greaterThanMilliseconds ?? 0);

      values = {
        percentileMs: p95,
        samples,
        eligibleRecords: eligible,
        sampleCoveragePercent:
          samples / eligible * 100,
      };

      break;
    }

    default:
      return result(
        "insufficient_evidence",
        "RULE_EVIDENCE_KIND_MISMATCH",
      );
  }

  if (!triggered && lowerBound) {
    return result(
      "insufficient_evidence",
      "LOWER_BOUND_CANNOT_EXCLUDE_CONDITION",
      values,
    );
  }

  return result(
    triggered ? "triggered" : "not_triggered",
    triggered
      ? "RULE_CONDITION_MET"
      : "RULE_CONDITION_NOT_MET",
    values,
  );
}
