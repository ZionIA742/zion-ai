/**
 * Pure integration of the approved insight authorities.
 *
 * This module neither loads nor persists evidence.
 * It must be called exclusively with trusted analytical
 * projections prepared by the server.
 *
 * This module does not authorize execution or recovery.
 */

import {
  INSIGHT_RULES,
  INSIGHT_RULE_CATALOG_VERSION,
} from "./zion-admin-intelligence-insight-rules";

import {
  classifyInsight,
} from "./zion-admin-intelligence-insight-classifier";

import type {
  InsightClassificationInput,
  InsightClassification,
  InsightClassificationScope,
} from "./zion-admin-intelligence-insight-classifier";

import {
  mapSingleWindowInsightEvidence,
} from "./zion-admin-intelligence-insight-mapping";

import {
  mapComparativeInsightEvidence,
} from "./zion-admin-intelligence-insight-comparative-mapping";

import type {
  ComparativeInsightAnalysis,
} from "./zion-admin-intelligence-insight-comparative-mapping";

type SingleAnalysis =
  Parameters<typeof mapSingleWindowInsightEvidence>[0];

type Scope = InsightClassificationScope;

const NUCLEI = Object.freeze([
  "product_usage",
  "ai_performance",
  "conversation_quality",
  "commercial_performance",
  "security",
  "continuous_improvement",
  "whatsapp_meta",
] as const);

const COMPARATIVE_NUCLEI = Object.freeze([
  "product_usage",
  "commercial_performance",
  "continuous_improvement",
] as const);

type Nucleus = (typeof NUCLEI)[number];

export const INSIGHT_ENGINE_POLICY = Object.freeze({
  deterministic: true,
  productionExecutionEnabled: false,
  persistenceEnabled: false,
  automaticOperationalActions: false,
  externalProviderCallsRequired: false,
  paidAiRequired: false,
  missingEvidenceIsZero: false,
  insufficientEvidenceResolvesInsight: false,
  missingEntityResolvesInsight: false,
  exactDuplicateRuleEvidenceCollapsed: true,
  conflictingDuplicateRuleEvidenceRejected: true,
  severityFamilySupersession: true,
  globalAndStoreIdentitiesSeparate: true,
  lifecycleTransitionsEnabled: false,
  currentComparativeProjectionReused: true,
  requiredNuclei: NUCLEI,
  comparativeNuclei: COMPARATIVE_NUCLEI,
} as const);

function invalid(reason: string): never {
  throw new Error(
    `INVALID_INSIGHT_ENGINE:${reason}`,
  );
}

function cmp(a: string,b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }

  if (value !== null && typeof value === "object") {
    const entries = Object.entries(
      value as Record<string,unknown>,
    ).sort(([a],[b])=>cmp(a,b));

    return Object.fromEntries(
      entries.map(([key,item])=>[
        key,canonical(item),
      ]),
    );
  }

  return value;
}

function fingerprint(value: unknown): string {
  return JSON.stringify(canonical(value));
}

function scopeKey(scope: Scope): string {
  if (scope.kind === "global") {
    return "global";
  }

  if (
    scope.kind !== "store" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      .test(scope.storeId)
  ) {
    return invalid("INVALID_SCOPE");
  }

  return `store:${scope.storeId}`;
}

function micros(value: string): bigint {
  const match =
    /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,6}))?(?:Z|[+-]\d{2}:\d{2})$/
      .exec(value);

  const time = Date.parse(value);

  if (!match || !Number.isFinite(time)) {
    return invalid("INVALID_REFERENCE_CLOCK");
  }

  const day = Date.parse(
    match[1] + "T00:00:00Z",
  );

  if (
    !Number.isFinite(day) ||
    new Date(day).toISOString().slice(0,10)
      !== match[1]
  ) {
    return invalid("INVALID_REFERENCE_DATE");
  }

  return BigInt(time) * BigInt(1000) +
    BigInt(
      (match[2] ?? "")
        .padEnd(6,"0")
        .slice(3),
    );
}

function severityRank(
  severity: InsightClassification["severity"],
): number {
  switch (severity) {
    case "critical": return 4;
    case "attention": return 3;
    case "opportunity": return 2;
    case "positive": return 1;
    default: return 0;
  }
}

type Entry = Readonly<{
  decision: InsightClassification;
  fingerprint: string;
}>;

export type InsightFamilyEvaluation = Readonly<{
  identity: string;
  selected: InsightClassification;
  evaluations: readonly InsightClassification[];
  suppressedTriggeredRuleIds:
    readonly InsightClassification["ruleId"][];
}>;

/**
 * Consolidates one evaluation batch in memory.
 * Replaying identical evidence does not duplicate results.
 * Contradictory evidence for the same rule and identity
 * is rejected rather than silently merged.
 */
export function evaluateInsightEvidenceBatch(
  inputs: readonly InsightClassificationInput[],
) {
  if (!Array.isArray(inputs)) {
    return invalid("INVALID_EVIDENCE_BATCH");
  }

  const entries = new Map<string,Entry>();

  let duplicateCount = 0;

  for (const input of inputs) {
    const decision = classifyInsight(input);

    if (
      typeof decision.identity !== "string" ||
      decision.identity.length === 0
    ) {
      return invalid("INVALID_CLASSIFIER_IDENTITY");
    }

    const key = JSON.stringify([
      decision.identity,
      decision.ruleId,
    ]);

    const hash = fingerprint(input);
    const previous = entries.get(key);

    if (previous) {
      if (
        previous.fingerprint !== hash ||
        fingerprint(previous.decision) !==
          fingerprint(decision)
      ) {
        return invalid(
          "CONFLICTING_DUPLICATE_RULE_EVIDENCE",
        );
      }

      duplicateCount++;
      continue;
    }

    entries.set(
      key,
      Object.freeze({
        decision,
        fingerprint:hash,
      }),
    );
  }

  const ruleEvaluations = [
    ...entries.values(),
  ].map(entry=>entry.decision).sort(
    (a,b)=>
      cmp(a.identity,b.identity) ||
      cmp(a.ruleId,b.ruleId),
  );

  const groups = new Map<
    string,InsightClassification[]
  >();

  for (const decision of ruleEvaluations) {
    const group =
      groups.get(decision.identity) ?? [];

    group.push(decision);

    groups.set(decision.identity,group);
  }

  const families: InsightFamilyEvaluation[] = [];

  for (const [identity,group] of groups) {
    const triggered = group.filter(
      item=>item.state === "triggered",
    ).sort(
      (a,b)=>
        severityRank(b.severity) -
        severityRank(a.severity) ||
        cmp(a.ruleId,b.ruleId),
    );

    const inconclusive = group.filter(
      item=>
        item.state !== "triggered" &&
        item.state !== "not_triggered",
    );

    const selected =
      triggered[0] ??
      inconclusive[0] ??
      group[0];

    if (!selected) {
      return invalid("EMPTY_FAMILY");
    }

    if (
      triggered.length > 1 &&
      severityRank(triggered[0].severity) ===
        severityRank(triggered[1].severity)
    ) {
      return invalid("AMBIGUOUS_FAMILY_SEVERITY");
    }

    families.push(Object.freeze({
      identity,
      selected,
      evaluations:Object.freeze([...group]),
      suppressedTriggeredRuleIds:Object.freeze(
        triggered.slice(1).map(
          item=>item.ruleId,
        ),
      ),
    }));
  }

  families.sort(
    (a,b)=>cmp(a.identity,b.identity),
  );

  const insights = families
    .filter(item=>item.selected.state==="triggered")
    .map(item=>item.selected)
    .sort(
      (a,b)=>
        severityRank(b.severity) -
        severityRank(a.severity) ||
        cmp(a.identity,b.identity),
    );

  const represented = new Set(
    ruleEvaluations.map(item=>item.ruleId),
  );

  const unrepresentedRuleIds = INSIGHT_RULES
    .filter(rule=>!represented.has(rule.id))
    .map(rule=>rule.id)
    .sort(cmp);

  const insufficient = families.filter(
    item=>
      item.selected.state !== "triggered" &&
      item.selected.state !== "not_triggered",
  );

  const notTriggered = families.filter(
    item=>item.selected.state==="not_triggered",
  );

  return Object.freeze({
    schemaVersion:1 as const,
    catalogVersion:INSIGHT_RULE_CATALOG_VERSION,
    ruleEvaluations:Object.freeze(ruleEvaluations),
    families:Object.freeze(families),
    insights:Object.freeze(insights),
    unrepresentedRuleIds:Object.freeze(
      unrepresentedRuleIds,
    ),
    counts:Object.freeze({
      suppliedInputs:inputs.length,
      distinctRuleEvaluations:
        ruleEvaluations.length,
      exactDuplicatesRemoved:duplicateCount,
      distinctFamilies:families.length,
      triggeredFamilies:insights.length,
      insufficientFamilies:insufficient.length,
      notTriggeredFamilies:notTriggered.length,
      representedRules:represented.size,
      unrepresentedRules:
        unrepresentedRuleIds.length,
      critical:insights.filter(
        i=>i.severity==="critical",
      ).length,
      attention:insights.filter(
        i=>i.severity==="attention",
      ).length,
      opportunity:insights.filter(
        i=>i.severity==="opportunity",
      ).length,
      positive:insights.filter(
        i=>i.severity==="positive",
      ).length,
    }),
    policy:INSIGHT_ENGINE_POLICY,
  });
}

export type InsightEngineInput = Readonly<{
  scope: Scope;
  asOf: string;

  singleWindows: readonly SingleAnalysis[];

  comparativeBaselines:
    readonly ComparativeInsightAnalysis[];
}>;

/**
 * Integrates exactly seven single-window analyses and
 * three comparative baselines.
 *
 * The current comparative projection is reused from
 * the corresponding single-window analysis.
 *
 * The existing mappers own temporal evidence gates.
 * No missing rule or entity is synthesized as normal.
 */
export function evaluateInsightRun(
  input: InsightEngineInput,
) {
  if (
    !input ||
    !Array.isArray(input.singleWindows) ||
    !Array.isArray(input.comparativeBaselines)
  ) {
    return invalid("INVALID_RUN_INPUT");
  }

  const expectedScope = scopeKey(input.scope);
  const expectedClock = micros(input.asOf);

  function verifyRoot(
    analysis: SingleAnalysis |
      ComparativeInsightAnalysis,
  ) {
    if (
      !analysis ||
      analysis.schemaVersion !== 1 ||
      scopeKey(analysis.scope) !== expectedScope
    ) {
      invalid("ANALYTICAL_SCOPE_MISMATCH");
    }

    if (micros(analysis.asOf) !== expectedClock) {
      invalid("ANALYTICAL_CLOCK_MISMATCH");
    }
  }

  const singles = new Map<
    Nucleus,SingleAnalysis
  >();

  for (const analysis of input.singleWindows) {
    verifyRoot(analysis);

    if (!NUCLEI.includes(analysis.nucleusId)) {
      return invalid("UNKNOWN_SINGLE_NUCLEUS");
    }

    if (singles.has(analysis.nucleusId)) {
      return invalid("DUPLICATE_SINGLE_NUCLEUS");
    }

    singles.set(analysis.nucleusId,analysis);
  }

  if (singles.size !== NUCLEI.length) {
    return invalid("INCOMPLETE_SINGLE_NUCLEI");
  }

  const baselines = new Map<
    string,ComparativeInsightAnalysis
  >();

  for (const baseline of input.comparativeBaselines) {
    verifyRoot(baseline);

    if (
      !COMPARATIVE_NUCLEI.includes(
        baseline.nucleusId,
      )
    ) {
      return invalid("UNKNOWN_COMPARATIVE_NUCLEUS");
    }

    if (baselines.has(baseline.nucleusId)) {
      return invalid("DUPLICATE_COMPARATIVE_NUCLEUS");
    }

    baselines.set(baseline.nucleusId,baseline);
  }

  if (
    baselines.size !== COMPARATIVE_NUCLEI.length
  ) {
    return invalid("INCOMPLETE_COMPARATIVE_NUCLEI");
  }

  const evidence: InsightClassificationInput[] = [];

  for (const id of NUCLEI) {
    const current = singles.get(id);

    if (!current) {
      return invalid("MISSING_SINGLE_NUCLEUS");
    }

    evidence.push(
      ...mapSingleWindowInsightEvidence(current),
    );

    if (
      current.nucleusId==="product_usage" ||
      current.nucleusId==="commercial_performance" ||
      current.nucleusId==="continuous_improvement"
    ) {
      const baseline =
        baselines.get(current.nucleusId);

      if (!baseline) {
        return invalid("MISSING_COMPARATIVE_BASELINE");
      }

      evidence.push(
        ...mapComparativeInsightEvidence(
          current,baseline,
        ),
      );
    }
  }

  for (const item of evidence) {
    if (
      input.scope.kind==="store" &&
      scopeKey(item.scope)!==expectedScope
    ) {
      return invalid("INDIVIDUAL_SCOPE_LEAK");
    }
  }

  const batch =
    evaluateInsightEvidenceBatch(evidence);

  return Object.freeze({
    ...batch,
    scope:Object.freeze({...input.scope}),
    asOf:input.asOf,
    evaluatedNuclei:NUCLEI,
    comparedNuclei:COMPARATIVE_NUCLEI,
  });
}
