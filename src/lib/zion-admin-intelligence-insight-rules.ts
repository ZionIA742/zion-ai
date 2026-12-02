/**
 * ZION-ADM Intelligence.
 * Stage 5.1: versioned, deterministic insight-rule catalog.
 *
 * This module defines rule contracts only.
 * It performs no evaluation, persistence, remote access,
 * scheduling, delivery or operational mutation.
 */

export const INSIGHT_RULE_CATALOG_VERSION = 1 as const;

export type InsightNucleusId =
  | "product_usage"
  | "ai_performance"
  | "conversation_quality"
  | "commercial_performance"
  | "security"
  | "continuous_improvement"
  | "whatsapp_meta";

export type InsightSeverity =
  | "critical"
  | "attention"
  | "opportunity"
  | "positive";

export type InsightScopeMode =
  | "global"
  | "store"
  | "both";

export type InsightEvaluationMode =
  | "presence"
  | "absence"
  | "recurrence"
  | "rate"
  | "percentile"
  | "relative_change"
  | "goal_gap";

export type InsightTemporalMode =
  | "current"
  | "recent_7_completed_days"
  | "recent_30_completed_days"
  | "comparable_30_completed_days"
  | "current_with_recent_30_completed_days";

export type InsightEvidenceGate =
  | "observed_positive_fact"
  | "verified_observed_absence"
  | "sufficient_observed_cohort"
  | "verified_comparable_cohorts"
  | "verified_current_configuration"
  | "verified_latency_sample_coverage";

export type InsightRuleThresholds = Readonly<{
  minimumCount?: number;
  minimumDays?: number;
  minimumSamples?: number;
  minimumBaseline?: number;
  minimumPercent?: number;
  maximumExclusivePercent?: number;
  decreasePercent?: number;
  increasePercent?: number;
  greaterThanMilliseconds?: number;
  minimumCoveragePercent?: number;
  ageHours?: number;
  ageDays?: number;
}>;

export type InsightRuleDefinition = Readonly<{
  id: string;
  version: 1;
  nucleusId: InsightNucleusId;
  severity: InsightSeverity;
  scope: InsightScopeMode;
  entity: string;
  family: string;
  evaluation: InsightEvaluationMode;
  temporal: InsightTemporalMode;
  evidenceGate: InsightEvidenceGate;
  thresholds: InsightRuleThresholds;
  sourcePaths: readonly string[];
  condition: string;
  limitations: readonly string[];
}>;

function deepFreeze<T>(value: T): T {
  if (
    value !== null &&
    typeof value === "object" &&
    !Object.isFrozen(value)
  ) {
    for (const item of Object.values(
      value as Record<string, unknown>,
    )) {
      deepFreeze(item);
    }

    Object.freeze(value);
  }

  return value;
}

type RuleInput = Omit<
  InsightRuleDefinition,
  "version"
>;

function rule<T extends RuleInput>(
  input: T,
): Readonly<T & { version: 1 }> {
  return deepFreeze({
    ...input,
    version: 1 as const,
  });
}

function both(...relativePaths: string[]): readonly string[] {
  return relativePaths.flatMap(field => [
    `global.${field}`,
    `perStore[].${field}`,
  ]);
}

function diagnosticPaths(
  ...relativePaths: string[]
): readonly string[] {
  return relativePaths.flatMap(field => [
    `globalOnlyDiagnostics.allIncludedDiagnostics.${field}`,
    `perStore[].${field}`,
  ]);
}

const productFeaturePaths = [
  "features[].featureId",
  "features[].sourceStatus",
  "features[].stores[].storeId",
  "features[].stores[].observedFrom",
  "features[].stores[].observedUntil",
  "features[].stores[].state",
  "features[].stores[].temporalEvidenceIncomplete",
  "features[].stores[].signals[].signalId",
  "features[].stores[].signals[].metric",
  "features[].stores[].signals[].sourceLimitation",
  "features[].stores[].signals[].activeDays",
] as const;

const aiExecutionPaths = both(
  "groups[].evidenceClass",
  "groups[].attribution",
  "groups[].hasObservationWindow",
  "groups[].executions.completed",
  "groups[].executions.completedSucceeded",
  "groups[].executions.completedFailed",
  "groups[].executions.failureRatePercent",
  "groups[].executions.successRatePercent",
);

const rules = [
  rule({
    id: "U01",
    nucleusId: "product_usage",
    severity: "opportunity",
    scope: "store",
    entity: "feature",
    family: "feature_recorded_activity_absence",
    evaluation: "absence",
    temporal: "recent_30_completed_days",
    evidenceGate: "verified_observed_absence",
    thresholds: { minimumDays: 30 },
    sourcePaths: productFeaturePaths,
    condition:
      "Mapped feature with verified absence of recorded activity across 30 fully observed completed days.",
    limitations: [
      "Recorded absence is not proof of actual non-use.",
      "Not-mapped, unknown or insufficient evidence cannot trigger.",
      "Do not infer human adoption from AI activity.",
      "PDF production does not prove Documents interface usage.",
    ],
  }),

  rule({
    id: "U02",
    nucleusId: "product_usage",
    severity: "positive",
    scope: "store",
    entity: "feature",
    family: "feature_recorded_recurring_activity",
    evaluation: "recurrence",
    temporal: "recent_30_completed_days",
    evidenceGate: "observed_positive_fact",
    thresholds: { minimumDays: 2 },
    sourcePaths: [
      ...productFeaturePaths,
      "features[].stores[].recurringActivityObserved",
    ],
    condition:
      "Canonical recurring activity observed across multiple distinct recorded days.",
    limitations: [
      "Use canonical recurrence evidence, not summed signal days.",
      "Do not imply commercial success or complete adoption.",
      "Do not combine human and AI adoption claims.",
    ],
  }),

  rule({
    id: "U03",
    nucleusId: "product_usage",
    severity: "attention",
    scope: "both",
    entity: "feature_signal",
    family: "feature_recorded_activity_decrease",
    evaluation: "relative_change",
    temporal: "comparable_30_completed_days",
    evidenceGate: "verified_comparable_cohorts",
    thresholds: {
      decreasePercent: 30,
      minimumBaseline: 20,
    },
    sourcePaths: [
      ...productFeaturePaths,
      "features[].signalSummaries[].signalId",
      "features[].signalSummaries[].recordedEvents",
      "features[].signalSummaries[].storesWithEventCounts",
    ],
    condition:
      "Same mapped signal records at least 30 percent fewer events than a comparable baseline containing at least 20 events.",
    limitations: [
      "Do not sum potentially overlapping signals.",
      "Require equivalent signal, scope, population and observation coverage.",
      "Recorded activity reduction is not proven abandonment.",
    ],
  }),

  rule({
    id: "IA01",
    nucleusId: "ai_performance",
    severity: "attention",
    scope: "both",
    entity: "ai_evidence_class",
    family: "ai_technical_failure_rate",
    evaluation: "rate",
    temporal: "recent_7_completed_days",
    evidenceGate: "sufficient_observed_cohort",
    thresholds: {
      minimumPercent: 10,
      maximumExclusivePercent: 30,
      minimumSamples: 20,
    },
    sourcePaths: aiExecutionPaths,
    condition:
      "Recorded completed-execution failure rate from 10 percent inclusive to 30 percent exclusive, with at least 20 completed executions.",
    limitations: [
      "Named AI requires confirmed explicit attribution.",
      "Unclassified runs cannot be assigned to a named AI.",
      "Technical failure is not commercial failure.",
    ],
  }),

  rule({
    id: "IA02",
    nucleusId: "ai_performance",
    severity: "critical",
    scope: "both",
    entity: "ai_evidence_class",
    family: "ai_technical_failure_rate",
    evaluation: "rate",
    temporal: "recent_7_completed_days",
    evidenceGate: "sufficient_observed_cohort",
    thresholds: {
      minimumPercent: 30,
      minimumSamples: 20,
    },
    sourcePaths: aiExecutionPaths,
    condition:
      "Recorded completed-execution failure rate at least 30 percent, with at least 20 completed executions.",
    limitations: [
      "Named AI requires confirmed explicit attribution.",
      "Critical classification supersedes IA01 for the same entity.",
      "Do not infer affected customers or service outage.",
    ],
  }),

  rule({
    id: "IA03",
    nucleusId: "ai_performance",
    severity: "positive",
    scope: "both",
    entity: "ai_evidence_class",
    family: "ai_technical_success_rate",
    evaluation: "rate",
    temporal: "recent_7_completed_days",
    evidenceGate: "sufficient_observed_cohort",
    thresholds: {
      minimumPercent: 98,
      minimumSamples: 50,
    },
    sourcePaths: aiExecutionPaths,
    condition:
      "Recorded completed-execution success rate at least 98 percent, with at least 50 completed executions.",
    limitations: [
      "Named AI requires confirmed explicit attribution.",
      "Technical success is not semantic or commercial quality.",
    ],
  }),

  rule({
    id: "Q01",
    nucleusId: "conversation_quality",
    severity: "attention",
    scope: "both",
    entity: "human_commitments",
    family: "overdue_active_commitments",
    evaluation: "presence",
    temporal: "current",
    evidenceGate: "observed_positive_fact",
    thresholds: { minimumCount: 1 },
    sourcePaths: both(
      "current.observed",
      "current.commitments.activeCommitments",
      "current.commitments.overdueActiveCommitments",
    ),
    condition:
      "At least one currently recorded active overdue human commitment.",
    limitations: [
      "Current state is not historical punctuality.",
      "No automatic message, cancellation or reassignment.",
    ],
  }),

  rule({
    id: "Q02",
    nucleusId: "conversation_quality",
    severity: "attention",
    scope: "both",
    entity: "human_control",
    family: "human_control_flag_lease_mismatch",
    evaluation: "presence",
    temporal: "current",
    evidenceGate: "observed_positive_fact",
    thresholds: { minimumCount: 1 },
    sourcePaths: both(
      "current.observed",
      "current.humanControl.flagLeaseMismatchCount",
      "current.humanControl.flagWithoutUnreleasedLease",
      "current.humanControl.unreleasedLeaseWithoutFlag",
    ),
    condition:
      "At least one recorded mismatch between human-control flags and unreleased leases.",
    limitations: [
      "Mismatch does not prove unauthorized AI takeover.",
      "Never release human control automatically.",
    ],
  }),

  rule({
    id: "Q03",
    nucleusId: "conversation_quality",
    severity: "attention",
    scope: "both",
    entity: "sales_ai_acceptance_latency",
    family: "sales_ai_high_recorded_acceptance_latency",
    evaluation: "percentile",
    temporal: "recent_7_completed_days",
    evidenceGate: "verified_latency_sample_coverage",
    thresholds: {
      greaterThanMilliseconds: 60000,
      minimumSamples: 30,
      minimumCoveragePercent: 100,
    },
    sourcePaths: both(
      "hasObservationWindow",
      "historical.salesAi.acceptanceLatency.samples",
      "historical.salesAi.acceptanceLatency.eligibleRecords",
      "historical.salesAi.acceptanceLatency.sampleCoveragePercent",
      "historical.salesAi.acceptanceLatency.p95Ms",
    ),
    condition:
      "Recorded anchor-to-provider-acceptance P95 exceeds 60000 ms, with at least 30 samples and complete coverage of the defined eligible sample cohort.",
    limitations: [
      "100 percent refers only to the defined eligible sample cohort.",
      "Do not call this customer receipt or first-response latency.",
      "Never average per-store percentiles.",
    ],
  }),

  rule({
    id: "C01",
    nucleusId: "commercial_performance",
    severity: "opportunity",
    scope: "store",
    entity: "monthly_goal_configuration",
    family: "commercial_activity_without_enabled_goal",
    evaluation: "goal_gap",
    temporal: "current_with_recent_30_completed_days",
    evidenceGate: "verified_current_configuration",
    thresholds: { minimumCount: 1 },
    sourcePaths: [
      "perStore[].historical.counts.earlyStageTransitionEvents",
      "perStore[].historical.counts.humanLeadQuoteAcceptedOperations",
      "perStore[].historical.counts.contractRecordsCreated",
      "perStore[].current.counts.goalConfigurationRecords",
      "perStore[].current.counts.goalEnabledRecords",
      "perStore[].current.counts.goalDisabledRecords",
    ],
    condition:
      "Store with observed commercial activity and verified missing or disabled current monthly-goal configuration.",
    limitations: [
      "Activity must be supported by at least one recorded commercial event.",
      "Missing evidence is not a missing configuration.",
      "Do not classify test activity as paying-customer activity.",
    ],
  }),

  rule({
    id: "C02",
    nucleusId: "commercial_performance",
    severity: "attention",
    scope: "both",
    entity: "monthly_goal_configuration",
    family: "enabled_goal_invalid_amount",
    evaluation: "presence",
    temporal: "current",
    evidenceGate: "observed_positive_fact",
    thresholds: { minimumCount: 1 },
    sourcePaths: both(
      "current.counts.goalEnabledInvalidAmountRecords",
      "current.counts.goalEnabledRecords",
    ),
    condition:
      "At least one current enabled monthly goal with a recorded invalid amount.",
    limitations: [
      "Configuration is not recognized revenue.",
      "No automatic goal modification.",
    ],
  }),

  rule({
    id: "C03",
    nucleusId: "commercial_performance",
    severity: "positive",
    scope: "both",
    entity: "human_lead_quote_acceptance",
    family: "human_lead_quote_acceptance_growth",
    evaluation: "relative_change",
    temporal: "comparable_30_completed_days",
    evidenceGate: "verified_comparable_cohorts",
    thresholds: {
      increasePercent: 20,
      minimumBaseline: 20,
    },
    sourcePaths: both(
      "historical.counts.humanLeadQuoteAcceptedOperations",
    ),
    condition:
      "Recorded human lead-linked quote-send provider-acceptance operations grow at least 20 percent against a comparable baseline of at least 20 operations.",
    limitations: [
      "Lead-linked accepted operations only.",
      "Not complete free-quote coverage.",
      "Provider acceptance is not customer receipt or sale.",
    ],
  }),

  rule({
    id: "S01",
    nucleusId: "security",
    severity: "attention",
    scope: "both",
    entity: "scoped_otp_recurrence",
    family: "repeated_otp_reference_failures",
    evaluation: "presence",
    temporal: "recent_7_completed_days",
    evidenceGate: "observed_positive_fact",
    thresholds: { minimumCount: 1 },
    sourcePaths: both(
      "login.counts.repeatedFailedOtpReferenceGroups",
      "login.counts.recordsWithOtpReference",
    ),
    condition:
      "At least one canonical scoped OTP reference group with repeated recorded validation failures.",
    limitations: [
      "Use aggregated group counts, not secret OTP material.",
      "Repeated failures do not establish an attack.",
    ],
  }),

  rule({
    id: "S02",
    nucleusId: "security",
    severity: "attention",
    scope: "global",
    entity: "invalid_admin_audit_scope",
    family: "invalid_administrative_audit_scope",
    evaluation: "presence",
    temporal: "recent_7_completed_days",
    evidenceGate: "observed_positive_fact",
    thresholds: { minimumCount: 1 },
    sourcePaths: [
      "globalOnlyAudit.hasRequestedPeriodWindow",
      "globalOnlyAudit.invalidScope.counts.eventRecords",
    ],
    condition:
      "At least one recorded administrative audit event with invalid scope.",
    limitations: [
      "Global-only evidence cannot be assigned to a store.",
      "Do not infer a security breach or unauthorized access.",
    ],
  }),

  rule({
    id: "S03",
    nucleusId: "security",
    severity: "attention",
    scope: "both",
    entity: "recorded_otp_validation_events",
    family: "high_recorded_otp_failure_share",
    evaluation: "rate",
    temporal: "recent_7_completed_days",
    evidenceGate: "sufficient_observed_cohort",
    thresholds: {
      minimumPercent: 30,
      minimumSamples: 20,
    },
    sourcePaths: both(
      "login.recordedValidationEvents",
      "login.counts.otpValidateFailedRecords",
      "login.counts.otpValidateSucceededRecords",
      "login.validationFailureRecordSharePercent",
    ),
    condition:
      "Recorded OTP validation failure share at least 30 percent, with at least 20 recorded validation events.",
    limitations: [
      "Recorded validation cohort only.",
      "Complete authentication capture coverage is not verified.",
      "Do not infer a security breach or total login failure rate.",
    ],
  }),

  rule({
    id: "M01",
    nucleusId: "continuous_improvement",
    severity: "critical",
    scope: "both",
    entity: "diagnostic_incident_population",
    family: "critical_nonresolved_incidents",
    evaluation: "presence",
    temporal: "current",
    evidenceGate: "observed_positive_fact",
    thresholds: { minimumCount: 1 },
    sourcePaths: diagnosticPaths(
      "current.counts.nonResolvedCriticalRecords",
    ),
    condition:
      "At least one recorded critical incident in the current non-resolved population.",
    limitations: [
      "Global uses all included diagnostics once.",
      "Never add overlapping diagnostic populations.",
      "Recorded severity does not establish customer impact.",
    ],
  }),

  rule({
    id: "M02",
    nucleusId: "continuous_improvement",
    severity: "attention",
    scope: "both",
    entity: "diagnostic_incident_population",
    family: "aged_nonresolved_incidents",
    evaluation: "presence",
    temporal: "current",
    evidenceGate: "observed_positive_fact",
    thresholds: {
      minimumCount: 1,
      ageDays: 30,
    },
    sourcePaths: diagnosticPaths(
      "current.counts.nonResolvedAtLeast30Days",
    ),
    condition:
      "At least one current non-resolved incident first seen at least 30 days earlier.",
    limitations: [
      "Age since first seen is not continuous outage duration.",
      "Use canonical age buckets rather than reconstructing incident age.",
    ],
  }),

  rule({
    id: "M03",
    nucleusId: "continuous_improvement",
    severity: "attention",
    scope: "both",
    entity: "diagnostic_occurrence_population",
    family: "diagnostic_occurrence_growth",
    evaluation: "relative_change",
    temporal: "comparable_30_completed_days",
    evidenceGate: "verified_comparable_cohorts",
    thresholds: {
      increasePercent: 30,
      minimumBaseline: 20,
    },
    sourcePaths: diagnosticPaths(
      "historical.counts.occurrenceRecords",
    ),
    condition:
      "Recorded diagnostic occurrences grow at least 30 percent against a comparable baseline of at least 20 occurrences.",
    limitations: [
      "Captured occurrences are not distinct incidents.",
      "Capture-policy changes invalidate comparison.",
      "Do not infer a common root cause.",
    ],
  }),

  rule({
    id: "W01",
    nucleusId: "whatsapp_meta",
    severity: "attention",
    scope: "both",
    entity: "whatsapp_inbox_claimable",
    family: "aged_claimable_whatsapp_inbox",
    evaluation: "presence",
    temporal: "current",
    evidenceGate: "observed_positive_fact",
    thresholds: {
      minimumCount: 1,
      ageHours: 24,
    },
    sourcePaths: both(
      "current.hasCurrentScope",
      "current.counts.inboxClaimableOver24HoursRecords",
      "current.inboxClaimableRecords",
    ),
    condition:
      "At least one currently claimable inbox record in the canonical over-24-hours bucket.",
    limitations: [
      "Recorded pending event is not proven customer impact.",
      "No automatic retry or queue modification.",
    ],
  }),

  rule({
    id: "W02",
    nucleusId: "whatsapp_meta",
    severity: "attention",
    scope: "both",
    entity: "commercial_whatsapp_outbound",
    family: "uncertain_commercial_whatsapp_delivery",
    evaluation: "presence",
    temporal: "current",
    evidenceGate: "observed_positive_fact",
    thresholds: { minimumCount: 1 },
    sourcePaths: both(
      "current.hasCurrentScope",
      "current.counts.commercialUncertainRecords",
    ),
    condition:
      "At least one recorded commercial outbound intent in uncertain state.",
    limitations: [
      "Uncertainty is not confirmed send failure.",
      "No automatic resend or provider request.",
    ],
  }),

  rule({
    id: "W03",
    nucleusId: "whatsapp_meta",
    severity: "attention",
    scope: "both",
    entity: "whatsapp_inbox_claim_integrity",
    family: "whatsapp_inbox_inconsistent_claim",
    evaluation: "presence",
    temporal: "current",
    evidenceGate: "observed_positive_fact",
    thresholds: { minimumCount: 1 },
    sourcePaths: both(
      "current.hasCurrentScope",
      "current.counts.inboxInconsistentClaimRecords",
    ),
    condition:
      "At least one recorded inconsistency in the canonical inbox claim population.",
    limitations: [
      "No automatic claim or lease repair.",
      "Does not establish live Meta connectivity or customer impact.",
    ],
  }),
] as const satisfies readonly InsightRuleDefinition[];

export const INSIGHT_RULES = deepFreeze(rules);

export type InsightRuleId =
  (typeof INSIGHT_RULES)[number]["id"];

export const INSIGHT_RULE_POLICY = deepFreeze({
  deterministic: true,
  paidAiRequired: false,
  remoteAccessRequiredByCatalog: false,
  automaticOperationalActions: false,
  missingEvidenceIsZero: false,
  insufficientEvidenceResolvesInsight: false,
  partialEvidenceMustPreserveReason: true,
  comparisonRequiresEquivalentPopulation: true,
  comparisonRequiresEquivalentObservation: true,
  comparisonRequiresEquivalentSourceSemantics: true,
  currentProjectionIsHistoricalState: false,
  payingCustomerStatusInferred: false,
  severityFamilySupersession: true,
  stableIdentity:
    "FAMILY_SCOPE_ENTITY_WITHOUT_PERIOD_OR_SEVERITY",
  historicalEvaluationUsesCompletedDays: true,
  timezone: "America/Sao_Paulo",
} as const);

export function getInsightRule(
  id: InsightRuleId,
): InsightRuleDefinition {
  const found = INSIGHT_RULES.find(item => item.id === id);

  if (!found) {
    throw new Error("UNKNOWN_INSIGHT_RULE");
  }

  return found;
}
