/**
 * Pure canonical evidence mapping.
 *
 * Receives trusted, already adapted analytical projections.
 * This module is not an authentication boundary.
 * Never accepts browser-provided evidence in production.
 * No reads, writes, scheduling or operational actions.
 */

import {
  getComparisonLocalDate,
} from "./zion-admin-comparison-engine";

import {
  getInsightRule,
  type InsightRuleId,
} from "./zion-admin-intelligence-insight-rules";

import type {
  InsightEvidenceInput,
  InsightEvidenceMetric,
  InsightEvidenceNumber,
} from "./zion-admin-intelligence-insight-evidence";

import type {
  InsightClassificationInput,
  InsightClassificationScope,
} from "./zion-admin-intelligence-insight-classifier";

import type {
  analyzeProductUsage,
} from "./zion-admin-intelligence-product-usage-analysis";

import type {
  analyzeAiPerformance,
} from "./zion-admin-intelligence-ai-performance-analysis";

import type {
  analyzeConversationQuality,
} from "./zion-admin-intelligence-conversation-quality-analysis";

import type {
  analyzeCommercialPerformance,
} from "./zion-admin-intelligence-commercial-performance-analysis";

import type {
  analyzeSecurity,
} from "./zion-admin-intelligence-security-analysis";

import type {
  analyzeContinuousImprovement,
} from "./zion-admin-intelligence-continuous-improvement-analysis";

import type {
  analyzeWhatsAppMetaSnapshot,
} from "./zion-admin-intelligence-whatsapp-meta-analysis";

type Product = ReturnType<typeof analyzeProductUsage>;
type AI = ReturnType<typeof analyzeAiPerformance>;
type Quality = ReturnType<typeof analyzeConversationQuality>;
type Commercial = ReturnType<typeof analyzeCommercialPerformance>;
type Security = ReturnType<typeof analyzeSecurity>;
type Improvement = ReturnType<typeof analyzeContinuousImprovement>;
type WhatsApp = ReturnType<typeof analyzeWhatsAppMetaSnapshot>;

export type CanonicalInsightAnalysis =
  | Product
  | AI
  | Quality
  | Commercial
  | Security
  | Improvement
  | WhatsApp;

type Scope = InsightClassificationScope;
type Metric = InsightEvidenceMetric;
type Evidence = InsightEvidenceNumber;

type Root = Readonly<{
  scope: Scope;
  asOf: string;
  period: Readonly<{
    startDate: string | null;
    endDateExclusive: string;
  }> | null;
}>;

type Window = Readonly<{
  storeId: string;
  organizationId: string;
  observedFrom: string;
  observedUntil: string;
}>;

export const SINGLE_WINDOW_INSIGHT_RULE_IDS =
  Object.freeze([
    "U01","U02",
    "IA01","IA02","IA03",
    "Q01","Q02","Q03",
    "C01","C02",
    "S01","S02","S03",
    "M01","M02",
    "W01","W02","W03",
  ] as const);

export const COMPARATIVE_INSIGHT_RULE_IDS =
  Object.freeze(["U03","C03","M03"] as const);

function invalid(label: string): never {
  throw new Error(
    `INVALID_CANONICAL_INSIGHT_MAPPING:${label}`,
  );
}

function missing(reason: string): Evidence {
  return Object.freeze({
    metric: Object.freeze({
      value: null,
      availability: "unavailable",
      reason,
    }),
    proof: "unverified",
  });
}

function numeric(
  value: number,
  reason: string | null = null,
): Metric {
  if (!Number.isFinite(value) || value < 0) {
    return invalid("NUMBER");
  }

  return Object.freeze({
    value,
    availability: reason === null
      ? "available"
      : "partial",
    reason,
  });
}

function isNumeric(
  m: Metric,
  integer = true,
): m is Metric & { value: number } {
  return !!m &&
    typeof m.value === "number" &&
    Number.isFinite(m.value) &&
    m.value >= 0 &&
    (!integer || Number.isSafeInteger(m.value)) &&
    (
      (m.availability === "available" &&
        m.reason === null) ||
      (m.availability === "partial" &&
        typeof m.reason === "string" &&
        m.reason.length > 0)
    );
}

function certify(
  m: Metric,
  complete: boolean,
  allowedPartialReasons: readonly string[] = [],
  integer = true,
): Evidence {
  if (!m) {
    return invalid("MISSING_REQUIRED_METRIC");
  }

  const valid = isNumeric(m,integer);

  const acceptedReason =
    m.availability === "available" ||
    (
      m.reason !== null &&
      allowedPartialReasons.includes(m.reason)
    );

  return Object.freeze({
    metric: Object.freeze({ ...m }),
    proof:
      valid && complete && acceptedReason
        ? "complete_defined_population"
        : "unverified",

    partialSourceOnly:
      valid &&
      complete &&
      m.availability === "partial" &&
      acceptedReason,
  });
}

function positiveFact(
  m: Metric,
  observed: boolean,
  complete = false,
  reasons: readonly string[] = [],
): Evidence {
  if (!observed) {
    return missing("MAPPING_SCOPE_OR_WINDOW_NOT_OBSERVED");
  }

  const checked = certify(m,complete,reasons);

  if (
    checked.proof === "complete_defined_population"
  ) {
    return checked;
  }

  if (isNumeric(m) && m.value > 0) {
    return Object.freeze({
      metric: Object.freeze({ ...m }),
      proof: "observed_lower_bound",
    });
  }

  return checked;
}

function shiftDate(date: string, days: number): string {
  const ms = Date.parse(date + "T00:00:00Z");

  if (!Number.isFinite(ms)) {
    return invalid("CALENDAR");
  }

  return new Date(
    ms + days * 86400000,
  ).toISOString().slice(0,10);
}

function micros(value: string): bigint {
  const match =
    /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,6}))?(?:Z|[+-]\d{2}:\d{2})$/
      .exec(value);

  const ms = Date.parse(value);

  if (
    !match ||
    !Number.isFinite(ms) ||
    shiftDate(match[1],0) !== match[1]
  ) {
    return invalid("TIMESTAMP");
  }

  return BigInt(ms) * BigInt(1000) +
    BigInt((match[2] ?? "").padEnd(6,"0").slice(3));
}

/**
 * Same Sao Paulo day-boundary semantics as the
 * approved WhatsApp snapshot adapter.
 */
function dayBoundary(date: string): bigint {
  const center = Date.parse(date + "T00:00:00Z");

  if (!Number.isFinite(center)) {
    return invalid("DAY_BOUNDARY");
  }

  let low = center - 172800000;
  let high = center + 172800000;

  while (low < high) {
    const mid = Math.floor((low + high) / 2);

    if (
      getComparisonLocalDate(new Date(mid)) < date
    ) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  if (
    getComparisonLocalDate(new Date(low)) !== date ||
    getComparisonLocalDate(new Date(low - 1)) >= date
  ) {
    return invalid("DAY_BOUNDARY");
  }

  return BigInt(low) * BigInt(1000);
}

export function completedInsightWindow(
  asOf: string,
  days: 7 | 30,
) {
  micros(asOf);

  const endDateExclusive =
    getComparisonLocalDate(new Date(asOf));

  return Object.freeze({
    startDate: shiftDate(endDateExclusive,-days),
    endDateExclusive,
  });
}

function requestedWindow(
  root: Root,
  days: 7 | 30,
): boolean {
  const expected = completedInsightWindow(
    root.asOf,days,
  );

  return root.period !== null &&
    root.period.startDate === expected.startDate &&
    root.period.endDateExclusive ===
      expected.endDateExclusive;
}

function fullWindow(
  root: Root,
  days: 7 | 30,
  rows: readonly Window[],
): boolean {
  if (
    !requestedWindow(root,days) ||
    rows.length === 0
  ) {
    return false;
  }

  const expected = completedInsightWindow(
    root.asOf,days,
  );

  const from = dayBoundary(expected.startDate);
  const until = dayBoundary(
    expected.endDateExclusive,
  );

  return rows.every(row =>
    micros(row.observedFrom) === from &&
    micros(row.observedUntil) === until
  );
}

function storeScope(storeId: string): Scope {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      .test(storeId)
  ) {
    return invalid("STORE_ID");
  }

  return Object.freeze({
    kind: "store",
    storeId,
  });
}

function validateRows(
  root: Root,
  rows: readonly Window[],
): void {
  const seen = new Set<string>();

  if (
    root.scope.kind !== "global" &&
    root.scope.kind !== "store"
  ) {
    invalid("ROOT_SCOPE");
  }

  for (const row of rows) {
    storeScope(row.storeId);

    if (
      seen.has(row.storeId) ||
      typeof row.organizationId !== "string" ||
      row.organizationId.length === 0 ||
      (
        root.scope.kind === "store" &&
        root.scope.storeId !== row.storeId
      )
    ) {
      invalid("SCOPE_OR_DUPLICATE_STORE");
    }

    micros(row.observedFrom);
    micros(row.observedUntil);

    seen.add(row.storeId);
  }

  if (
    root.scope.kind === "store" &&
    rows.length > 1
  ) {
    invalid("INDIVIDUAL_CARDINALITY");
  }
}

function eachScope<T>(
  root: Root & Readonly<{
    global: T;
    perStore: readonly (T & Window)[];
  }>,
  visit: (
    row: T,
    scope: Scope,
    windows: readonly Window[],
  ) => void,
): void {
  validateRows(root,root.perStore);

  if (root.scope.kind === "global") {
    visit(
      root.global,
      Object.freeze({ kind: "global" }),
      root.perStore,
    );
  }

  for (const row of root.perStore) {
    visit(row,storeScope(row.storeId),[row]);
  }
}

function countPartition(
  a: Metric,
  b: Metric,
  total: Metric,
): boolean {
  return isNumeric(a) &&
    isNumeric(b) &&
    isNumeric(total) &&
    BigInt(a.value) + BigInt(b.value) ===
      BigInt(total.value);
}

function isZero(m: Metric): boolean {
  return isNumeric(m) && m.value === 0;
}

const DATA_ONLY = ["RECORDED_DATA_ONLY"] as const;

const CURRENT_GOAL = [
  "CURRENT_GOAL_CONFIGURATION_ONLY",
] as const;

const CURRENT_DIAGNOSTIC = [
  "CURRENT_RECORDED_INCIDENT_PROJECTION_ONLY",
] as const;

export function mapSingleWindowInsightEvidence(
  analysis: CanonicalInsightAnalysis,
): readonly InsightClassificationInput[] {
  if (
    !analysis ||
    analysis.schemaVersion !== 1
  ) {
    return invalid("SCHEMA");
  }

  const output: InsightClassificationInput[] = [];
  const keys = new Set<string>();

  function emit(
    id: InsightRuleId,
    scope: Scope,
    entityKey: string,
    evidence: InsightEvidenceInput,
  ) {
    const rule = getInsightRule(id);

    if (
      rule.nucleusId !== analysis.nucleusId ||
      (
        rule.scope !== "both" &&
        rule.scope !== scope.kind
      ) ||
      evidence.scopeKind !== scope.kind ||
      evidence.kind !== rule.evidenceGate
    ) {
      invalid("RULE_CONTRACT");
    }

    const key = JSON.stringify([
      id,scope,entityKey,
    ]);

    if (keys.has(key)) {
      invalid("DUPLICATE_RULE_ENTITY");
    }

    keys.add(key);

    output.push(Object.freeze({
      ruleId: id,
      scope,
      entityKey,
      evidence: Object.freeze(evidence),
    }));
  }

  function fact(
    id: InsightRuleId,
    scope: Scope,
    evidence: Evidence,
    entityKey = getInsightRule(id).entity,
  ) {
    emit(id,scope,entityKey,{
      kind: "observed_positive_fact",
      scopeKind: scope.kind,
      fact: evidence,
    });
  }

  function cohort(
    id: InsightRuleId,
    scope: Scope,
    entityKey: string,
    n: Evidence,
    d: Evidence,
  ) {
    emit(id,scope,entityKey,{
      kind: "sufficient_observed_cohort",
      scopeKind: scope.kind,
      numerator: n,
      denominator: d,
    });
  }

  switch (analysis.nucleusId) {
    case "product_usage": {
      for (const feature of analysis.features) {
        validateRows(analysis,feature.stores);

        for (const row of feature.stores) {
          const scope = storeScope(row.storeId);

          const mapped =
            feature.sourceStatus ===
              "mapped_signals_only" &&
            row.signals.length > 0;

          const completeWindow =
            fullWindow(analysis,30,[row]);

          const validCounts =
            row.signals.every(s =>
              isNumeric(s.metric) &&
              s.metric.availability === "available"
            );

          // Max is sufficient for zero/nonzero.
          // Never add overlapping usage signals.
          const maxCount = validCounts &&
            row.signals.length > 0
              ? Math.max(
                  ...row.signals.map(
                    s => s.metric.value!,
                  ),
                )
              : null;

          const absence =
            mapped &&
            completeWindow &&
            maxCount !== null
              ? certify(numeric(maxCount),true)
              : missing(
                  "FEATURE_ABSENCE_NOT_FULLY_OBSERVED",
                );

          emit("U01",scope,feature.featureId,{
            kind: "verified_observed_absence",
            scopeKind: "store",
            count: absence,
            observedCompletedDays:
              completeWindow ? 30 : 0,
          });

          const daySignals = row.signals
            .map(s => s.activeDays)
            .filter(m => isNumeric(m));

          const dayMaximum = daySignals.length
            ? Math.max(
                ...daySignals.map(m => m.value!),
              )
            : null;

          let recurrence =
            missing("FEATURE_RECURRENCE_NOT_OBSERVED");

          if (
            mapped &&
            completeWindow &&
            row.recurringActivityObserved &&
            dayMaximum !== null &&
            dayMaximum >= 2
          ) {
            const proofMetric = daySignals.find(
              m => m.value === dayMaximum,
            )!;

            recurrence = positiveFact(
              proofMetric,
              true,
            );
          } else if (
            mapped &&
            completeWindow &&
            !row.recurringActivityObserved &&
            !row.temporalEvidenceIncomplete &&
            dayMaximum !== null &&
            dayMaximum < 2
          ) {
            recurrence = certify(
              numeric(dayMaximum),
              true,
            );
          }

          fact(
            "U02",scope,recurrence,
            feature.featureId,
          );
        }
      }

      break;
    }

    case "ai_performance": {
      eachScope(analysis,(row,scope,windows) => {
        const full = fullWindow(
          analysis,7,windows,
        );

        for (const group of row.groups) {
          const e = group.executions;

          const partition = countPartition(
            e.completedSucceeded,
            e.completedFailed,
            e.completed,
          );

          const eligible =
            full &&
            group.hasObservationWindow &&
            partition;

          const denominator = certify(
            e.completed,
            eligible,
            DATA_ONLY,
          );

          const failures = certify(
            e.completedFailed,
            eligible,
            DATA_ONLY,
          );

          const successes = certify(
            e.completedSucceeded,
            eligible,
            DATA_ONLY,
          );

          // Stable evidence class; never promote
          // candidate classes to confirmed named AI.
          const entityKey = group.evidenceClass;

          cohort(
            "IA01",scope,entityKey,
            failures,denominator,
          );

          cohort(
            "IA02",scope,entityKey,
            failures,denominator,
          );

          cohort(
            "IA03",scope,entityKey,
            successes,denominator,
          );
        }
      });

      break;
    }

    case "conversation_quality": {
      eachScope(analysis,(row,scope,windows) => {
        const current = row.current;
        const c = current.commitments;
        const h = current.humanControl;

        fact(
          "Q01",scope,
          positiveFact(
            c.overdueActiveCommitments,
            current.observed,
            isZero(c.invalidEvidenceRecords),
            [
              "CURRENT_RECORDED_COMMITMENT_STATE_ONLY",
            ],
          ),
        );

        fact(
          "Q02",scope,
          positiveFact(
            h.flagLeaseMismatchCount,
            current.observed,
            isZero(h.invalidLeaseChronology) &&
              countPartition(
                h.flagWithoutUnreleasedLease,
                h.unreleasedLeaseWithoutFlag,
                h.flagLeaseMismatchCount,
              ),
            [
              "CURRENT_DISJOINT_FLAG_LEASE_MISMATCHES",
            ],
          ),
        );

        const l =
          row.historical.salesAi.acceptanceLatency;

        const complete =
          row.hasObservationWindow &&
          fullWindow(analysis,7,windows);

        emit("Q03",scope,"sales_ai_acceptance_latency",{
          scopeKind: scope.kind,
          kind: "verified_latency_sample_coverage",

          samples: certify(
            l.samples,
            complete,
            DATA_ONLY,
          ),

          eligible: certify(
            l.eligibleRecords,
            complete,
            DATA_ONLY,
          ),

          percentileMs: certify(
            l.p95Ms,
            complete,
            [
              "RECORDED_ANCHOR_TO_PROVIDER_ACCEPTANCE_ONLY",
            ],
            false,
          ),
        });
      });

      break;
    }

    case "commercial_performance": {
      eachScope(analysis,(row,scope,windows) => {
        const c = row.current.counts;

        fact(
          "C02",scope,
          positiveFact(
            c.goalEnabledInvalidAmountRecords,
            row.currentObserved,
            true,
            CURRENT_GOAL,
          ),
        );

        if (scope.kind === "global") return;

        const h = row.historical.counts;

        const historicalSignals = [
          h.earlyStageTransitionEvents,
          h.humanLeadQuoteAcceptedOperations,
          h.contractRecordsCreated,
        ];

        const observed =
          row.hasObservationWindow &&
          requestedWindow(analysis,30);

        const positives = historicalSignals
          .filter(m => isNumeric(m) && m.value > 0)
          .sort(
            (a,b) => b.value! - a.value!,
          );

        let activity =
          missing("COMMERCIAL_ACTIVITY_NOT_OBSERVED");

        if (observed && positives.length > 0) {
          // Select one confirmed signal.
          // Do not sum different business populations.
          activity = positiveFact(
            positives[0],true,
          );
        } else if (
          fullWindow(analysis,30,windows) &&
          historicalSignals.every(isZero)
        ) {
          activity = certify(
            numeric(
              0,
              "RECORDED_COMMERCIAL_SIGNALS_ONLY",
            ),
            true,
            ["RECORDED_COMMERCIAL_SIGNALS_ONLY"],
          );
        }

        emit("C01",scope,"monthly_goal_configuration",{
          scopeKind: "store",
          kind: "verified_current_configuration",
          activity,

          total: certify(
            c.goalConfigurationRecords,
            row.currentObserved,
            CURRENT_GOAL,
          ),

          enabled: certify(
            c.goalEnabledRecords,
            row.currentObserved,
            CURRENT_GOAL,
          ),

          disabled: certify(
            c.goalDisabledRecords,
            row.currentObserved,
            CURRENT_GOAL,
          ),
        });
      });

      break;
    }

    case "security": {
      eachScope(analysis,(row,scope,windows) => {
        const login = row.login;

        const observed =
          row.hasObservationWindow &&
          requestedWindow(analysis,7);

        fact(
          "S01",scope,
          positiveFact(
            login.counts.repeatedFailedOtpReferenceGroups,
            observed,
          ),
        );

        const complete =
          observed &&
          fullWindow(analysis,7,windows) &&
          countPartition(
            login.counts.otpValidateSucceededRecords,
            login.counts.otpValidateFailedRecords,
            login.recordedValidationEvents,
          );

        cohort(
          "S03",
          scope,
          "recorded_otp_validation_events",

          certify(
            login.counts.otpValidateFailedRecords,
            complete,
            ["RECORDED_STORE_LOGIN_EVENTS_ONLY"],
          ),

          certify(
            login.recordedValidationEvents,
            complete,
            ["RECORDED_OTP_VALIDATION_EVENTS_ONLY"],
          ),
        );
      });

      if (analysis.scope.kind === "global") {
        const audit = analysis.globalOnlyAudit;

        if (!audit) {
          return invalid("MISSING_GLOBAL_AUDIT");
        }

        const observed =
          requestedWindow(analysis,7) &&
          audit.hasRequestedPeriodWindow;

        fact(
          "S02",
          Object.freeze({kind:"global"}),
          positiveFact(
            audit.invalidScope.counts.eventRecords,
            observed,
          ),
        );
      } else if (analysis.globalOnlyAudit !== null) {
        return invalid("GLOBAL_AUDIT_LEAK");
      }

      break;
    }

    case "continuous_improvement": {
      function diagnostics(
        row: Improvement["global"] |
          NonNullable<
            Improvement["globalOnlyDiagnostics"]
          >["allIncludedDiagnostics"],
        scope: Scope,
      ) {
        const c = row.current.counts;

        const complete =
          isZero(c.excludedInvalidDateRecords);

        fact(
          "M01",scope,
          positiveFact(
            c.nonResolvedCriticalRecords,
            row.hasCurrentScope,
            complete,
            CURRENT_DIAGNOSTIC,
          ),
        );

        fact(
          "M02",scope,
          positiveFact(
            c.nonResolvedAtLeast30Days,
            row.hasCurrentScope,
            complete,
            CURRENT_DIAGNOSTIC,
          ),
        );
      }

      validateRows(
        analysis,analysis.perStore,
      );

      if (analysis.scope.kind === "global") {
        const globalOnly =
          analysis.globalOnlyDiagnostics;

        if (!globalOnly) {
          return invalid(
            "MISSING_ALL_INCLUDED_DIAGNOSTICS",
          );
        }

        diagnostics(
          globalOnly.allIncludedDiagnostics,
          Object.freeze({kind:"global"}),
        );
      } else if (
        analysis.globalOnlyDiagnostics !== null
      ) {
        return invalid("GLOBAL_DIAGNOSTIC_LEAK");
      }

      for (const row of analysis.perStore) {
        diagnostics(
          row,storeScope(row.storeId),
        );
      }

      break;
    }

    case "whatsapp_meta": {
      eachScope<Pick<WhatsApp["global"], "current">>(analysis,(row,scope) => {
        const c = row.current;

        fact(
          "W01",scope,
          positiveFact(
            c.counts.inboxClaimableOver24HoursRecords,
            c.hasCurrentScope,
            true,
          ),
        );

        fact(
          "W02",scope,
          positiveFact(
            c.counts.commercialUncertainRecords,
            c.hasCurrentScope,
            true,
          ),
        );

        fact(
          "W03",scope,
          positiveFact(
            c.counts.inboxInconsistentClaimRecords,
            c.hasCurrentScope,
            true,
          ),
        );
      });

      break;
    }

    default:
      return invalid("UNKNOWN_NUCLEUS");
  }

  return Object.freeze(output);
}
