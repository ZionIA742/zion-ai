/**
 * ZION-ADM Intelligence - history planning.
 *
 * Accepts trusted server-produced engine runs and trusted
 * previously persisted history heads.
 *
 * No database access, operational actions, authorization,
 * operational mutations.
 */

import {
  INSIGHT_RULES,
  INSIGHT_RULE_CATALOG_VERSION,
  getInsightRule,
  type InsightSeverity,
} from "./zion-admin-intelligence-insight-rules";

import type {
  InsightClassification,
  InsightClassificationScope,
} from "./zion-admin-intelligence-insight-classifier";

import type {
  evaluateInsightRun,
  InsightFamilyEvaluation,
} from "./zion-admin-intelligence-insight-engine";

import {
  presentInsightBatch,
  presentInsightEvaluation,
  type InsightPresentation,
} from "./zion-admin-intelligence-insight-presentation";

import {
  advanceInsightLifecycle,
  validateInsightLifecycleHead,
  type InsightProblemLifecycle,
} from "./zion-admin-intelligence-insight-lifecycle";

type Run = ReturnType<typeof evaluateInsightRun>;

type Scope = InsightClassificationScope;

export const INSIGHT_HISTORY_VERSION = 1 as const;

export const INSIGHT_HISTORY_POLICY = Object.freeze({
  timezone:"America/Sao_Paulo",
  deterministic:true,
  persistenceEnabled:false,
  productionExecutionEnabled:false,
  paidAiRequired:false,
  automaticOperationalActions:false,
  classificationAuthority:false,
  identityIncludesSeverity:false,
  identityIncludesObservationDate:false,
  sameDayIdenticalEvidenceCreatesEvent:false,
  sameDayChangedEvidenceCreatesEvent:true,
  exactLatestReplayIdempotent:true,
  conflictingReplayRejected:true,
  staleObservationRejected:true,
  missingEntityResolvesInsight:false,
  insufficientEvidenceResolvesInsight:false,
  normalizationEnabled:true,
  recurrenceEnabled:true,
  databaseAtomicityRequired:true,
} as const);

export type InsightHistoryEvolution =
  | "new"
  | "persistent"
  | "aggravated"
  | "improved"
  | "evidence_insufficient"
  | "condition_not_met"
  | "normalized"
  | "recurring";

export type InsightHistoryObservation = Readonly<{
  presentation: InsightPresentation;
  evaluations: readonly InsightClassification[];
  suppressedTriggeredRuleIds:
    readonly InsightClassification["ruleId"][];
}>;

export type InsightHistoryHead = Readonly<{
  schemaVersion:1;
  identity:string;
  scope:Scope;
  firstIdentifiedAt:string;
  latestObservedAt:string;
  latestObservedDay:string;
  lastTriggeredAt:string;
  lastTriggeredSeverity:InsightSeverity;
  latestObservation:InsightHistoryObservation;
  lifecycle:InsightProblemLifecycle;
}>;

export type InsightHistoryEvent = Readonly<{
  schemaVersion:1;
  eventKey:string;
  identity:string;
  observedAt:string;
  observedDay:string;
  evolution:InsightHistoryEvolution;
  previousTriggeredSeverity:InsightSeverity|null;
  observation:InsightHistoryObservation;
}>;

export type InsightHistoryChange = Readonly<{
  identity:string;
  expectedLatestObservedAt:string|null;
  next:InsightHistoryHead;
  event:InsightHistoryEvent|null;
}>;

function invalid(reason:string):never {
  throw new Error(
    `INVALID_INSIGHT_HISTORY:${reason}`,
  );
}

function cmp(a:string,b:string):number {
  return a<b ? -1 : a>b ? 1 : 0;
}

function canonical(value:unknown):unknown {
  if(Array.isArray(value)) {
    return value.map(canonical);
  }

  if(value!==null && typeof value==="object") {
    return Object.fromEntries(
      Object.entries(
        value as Record<string,unknown>,
      ).sort(
        ([a],[b])=>cmp(a,b),
      ).map(
        ([key,item])=>[key,canonical(item)],
      ),
    );
  }

  return value;
}

function fingerprint(value:unknown):string {
  return JSON.stringify(canonical(value));
}

function immutableCopy<T>(value:T):T {
  const copy = structuredClone(value);

  function freeze(item:unknown):void {
    if(item!==null && typeof item==="object") {
      for(const child of Object.values(item)) {
        freeze(child);
      }
      Object.freeze(item);
    }
  }

  freeze(copy);

  return copy;
}

/**
 * Retains microsecond ordering and canonicalizes
 * equivalent timezone offsets to the same UTC instant.
 */
export function canonicalInsightHistoryInstant(
  value:string,
):string {
  const match =
    /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,6}))?(?:Z|[+-]\d{2}:\d{2})$/
      .exec(value);

  const time = Date.parse(value);

  if(!match || !Number.isFinite(time)) {
    return invalid("INVALID_OBSERVATION_CLOCK");
  }

  const day = Date.parse(
    match[1]+"T00:00:00Z",
  );

  if(
    !Number.isFinite(day) ||
    new Date(day).toISOString().slice(0,10)
      !==match[1]
  ) {
    return invalid("INVALID_OBSERVATION_DATE");
  }

  const utc = new Date(time).toISOString();

  if(!/^\d{4}-\d{2}-\d{2}T/.test(utc)) {
    return invalid("OBSERVATION_CLOCK_OUT_OF_RANGE");
  }

  return utc.slice(0,-1)+
    (match[2]??"").padEnd(6,"0").slice(3)+
    "Z";
}

const localDayFormatter = new Intl.DateTimeFormat(
  "en-CA",
  {
    timeZone:INSIGHT_HISTORY_POLICY.timezone,
    year:"numeric",
    month:"2-digit",
    day:"2-digit",
  },
);

export function insightHistoryLocalDay(
  value:string,
):string {
  const instant =
    canonicalInsightHistoryInstant(value);

  const parts =
    localDayFormatter.formatToParts(
      new Date(instant),
    );

  function part(type:string):string {
    const result = parts.find(
      item=>item.type===type,
    )?.value;

    if(!result) {
      return invalid("INVALID_LOCAL_DAY");
    }

    return result;
  }

  return part("year").padStart(4,"0")+
    "-"+part("month")+
    "-"+part("day");
}

function scopeKey(scope:Scope):string {
  if(
    scope &&
    scope.kind==="global" &&
    Object.keys(scope).length===1
  ) {
    return "global";
  }

  if(
    scope &&
    scope.kind==="store" &&
    Object.keys(scope).length===2 &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      .test(scope.storeId)
  ) {
    return `store:${scope.storeId}`;
  }

  return invalid("INVALID_SCOPE");
}

function assertInScope(
  decisionScope:Scope,
  runScope:Scope,
):void {
  const key = scopeKey(decisionScope);
  const root = scopeKey(runScope);

  if(root!=="global" && key!==root) {
    invalid("INDIVIDUAL_SCOPE_LEAK");
  }
}

function validateIdentity(
  decision:InsightClassification,
):void {
  const rule = getInsightRule(
    decision.ruleId,
  );

  const key = scopeKey(decision.scope);

  if(
    decision.catalogVersion!==
      INSIGHT_RULE_CATALOG_VERSION ||
    decision.ruleVersion!==rule.version ||
    decision.nucleusId!==rule.nucleusId ||
    decision.family!==rule.family ||
    typeof decision.entityKey!=="string" ||
    decision.entityKey.length===0 ||
    decision.entityKey.length>200 ||
    decision.entityKey.trim()!==decision.entityKey ||
    /[\u0000-\u001f\u007f]/.test(decision.entityKey) ||
    decision.identity!==JSON.stringify([
      rule.nucleusId,
      rule.family,
      key,
      decision.entityKey,
    ])
  ) {
    invalid("CANONICAL_IDENTITY_MISMATCH");
  }

  if(
    rule.scope!=="both" &&
    rule.scope!==decision.scope.kind
  ) {
    invalid("RULE_SCOPE_MISMATCH");
  }
}

function buildObservation(
  family:InsightFamilyEvaluation,
  runScope:Scope,
):InsightHistoryObservation {
  const selected = family.selected;

  validateIdentity(selected);
  assertInScope(selected.scope,runScope);

  if(family.identity!==selected.identity) {
    return invalid("FAMILY_IDENTITY_MISMATCH");
  }

  const evaluations = [
    ...family.evaluations,
  ].sort(
    (a,b)=>cmp(a.ruleId,b.ruleId),
  );

  const expected = INSIGHT_RULES.filter(
    rule=>
      rule.nucleusId===selected.nucleusId &&
      rule.family===selected.family &&
      (
        rule.scope==="both" ||
        rule.scope===selected.scope.kind
      ),
  ).map(
    rule=>rule.id,
  ).sort(cmp);

  if(
    fingerprint(evaluations.map(
      item=>item.ruleId,
    ))!==fingerprint(expected)
  ) {
    return invalid("INCOMPLETE_OR_DUPLICATED_FAMILY");
  }

  for(const decision of evaluations) {
    validateIdentity(decision);

    if(decision.identity!==family.identity) {
      return invalid("FAMILY_MEMBER_MISMATCH");
    }
  }

  const selectedMember = evaluations.find(
    item=>item.ruleId===selected.ruleId,
  );

  if(
    !selectedMember ||
    fingerprint(selectedMember)!==
      fingerprint(selected)
  ) {
    return invalid("SELECTED_MEMBER_MISMATCH");
  }

  const triggered = evaluations.filter(
    item=>item.state==="triggered",
  );

  const inconclusive = evaluations.some(
    item=>item.state==="insufficient_evidence",
  );

  if(
    triggered.length>0 &&
    selected.state!=="triggered"
  ) {
    return invalid("TRIGGERED_SELECTION_MISMATCH");
  }

  if(
    triggered.length===0 &&
    selected.state!==(
      inconclusive
        ? "insufficient_evidence"
        : "not_triggered"
    )
  ) {
    return invalid("FAMILY_STATE_MISMATCH");
  }

  const rank = {critical:4,attention:3,opportunity:2,positive:1};
  const ordered = [...triggered].sort((a,b)=>
    rank[b.severity!]-rank[a.severity!] || cmp(a.ruleId,b.ruleId)
  );
  const winner = ordered[0] ?? evaluations.find(
    item=>item.state==="insufficient_evidence"
  ) ?? evaluations[0];
  const suppressed=ordered.filter(item=>item.ruleId!==winner.ruleId)
    .map(item=>item.ruleId).sort(cmp);
  if(fingerprint(winner)!==fingerprint(selected) ||
     fingerprint(suppressed)!==fingerprint([...family.suppressedTriggeredRuleIds].sort(cmp)) ||
     (ordered.length>1 && ordered[0].severity===ordered[1].severity)) {
    return invalid("FAMILY_WINNER_OR_SUPPRESSION_MISMATCH");
  }
  for(const item of evaluations) presentInsightEvaluation(item);

  return immutableCopy({
    presentation:
      presentInsightEvaluation(selected),

    evaluations,

    suppressedTriggeredRuleIds:
      [...family.suppressedTriggeredRuleIds]
        .sort(cmp),
  });
}

export function validateInsightHistoryObservation(
  observation:InsightHistoryObservation,
  identity:string,
  scope:Scope,
):void {
  const rebuilt=buildObservation({
    identity,selected:observation.presentation.classification,
    evaluations:observation.evaluations,
    suppressedTriggeredRuleIds:observation.suppressedTriggeredRuleIds,
  },scope);
  if(fingerprint(rebuilt)!==fingerprint(observation)) {
    invalid("PREVIOUS_OBSERVATION_PARITY_FAILURE");
  }
}

export function validateInsightHistoryHead(
  previous:InsightHistoryHead,
  runScope:Scope,
):void {
  const decision =
    previous.latestObservation
      .presentation.classification;

  validateIdentity(decision);
  assertInScope(previous.scope,runScope);

  if(
    previous.schemaVersion!==1 ||
    previous.identity!==decision.identity ||
    scopeKey(previous.scope)!==
      scopeKey(decision.scope)
  ) {
    invalid("PREVIOUS_HEAD_IDENTITY_MISMATCH");
  }
  validateInsightHistoryObservation(previous.latestObservation,previous.identity,previous.scope);

  for(const value of [
    previous.firstIdentifiedAt,
    previous.latestObservedAt,
    previous.lastTriggeredAt,
  ]) {
    if(
      canonicalInsightHistoryInstant(value)
        !==value
    ) {
      invalid("NONCANONICAL_PREVIOUS_CLOCK");
    }
  }

  if(
    previous.firstIdentifiedAt>
      previous.lastTriggeredAt ||
    previous.lastTriggeredAt>
      previous.latestObservedAt ||
    insightHistoryLocalDay(
      previous.latestObservedAt,
    )!==previous.latestObservedDay
  ) {
    invalid("PREVIOUS_CLOCK_INCONSISTENCY");
  }

  if(
    !INSIGHT_RULES.some(
      rule=>
        rule.nucleusId===decision.nucleusId &&
        rule.family===decision.family &&
        rule.severity===
          previous.lastTriggeredSeverity,
    )
  ) {
    invalid("INVALID_PREVIOUS_SEVERITY");
  }

  if(
    decision.state==="triggered" &&
    (
      previous.lastTriggeredAt!==
        previous.latestObservedAt ||
      previous.lastTriggeredSeverity!==
        decision.severity
    )
  ) {
    invalid("PREVIOUS_TRIGGERED_STATE_MISMATCH");
  }
  validateInsightLifecycleHead(previous);
}

function evolution(
  selected:InsightClassification,
  previous:InsightHistoryHead|undefined,
):InsightHistoryEvolution {
  if(selected.state==="insufficient_evidence") {
    return "evidence_insufficient";
  }

  if(selected.state==="not_triggered") {
    return "condition_not_met";
  }

  if(!previous) return "new";

  if(
    previous.lastTriggeredSeverity==="attention" &&
    selected.severity==="critical"
  ) {
    return "aggravated";
  }

  if(
    previous.lastTriggeredSeverity==="critical" &&
    selected.severity==="attention"
  ) {
    return "improved";
  }

  if(
    previous.lastTriggeredSeverity!==
      selected.severity
  ) {
    return invalid("UNRECONCILED_SEVERITY_CHANGE");
  }

  return "persistent";
}

/**
 * Pure all-or-nothing planning.
 *
 * The caller must load authoritative heads and apply
 * changes atomically, with compare-and-swap checks.
 * A plan by itself never proves successful persistence.
 */
export function planInsightHistory(
  run:Run,
  previousHeads:readonly InsightHistoryHead[],
) {
  if(
    run.schemaVersion!==1 ||
    run.catalogVersion!==
      INSIGHT_RULE_CATALOG_VERSION ||
    !Array.isArray(previousHeads)
  ) {
    return invalid("INVALID_HISTORY_INPUT");
  }

  scopeKey(run.scope);

  const observedAt =
    canonicalInsightHistoryInstant(run.asOf);

  const observedDay =
    insightHistoryLocalDay(observedAt);

  // Reuse the approved presentation contract.
  presentInsightBatch(run);

  const previousIndex = new Map<
    string,InsightHistoryHead
  >();

  for(const head of previousHeads) {
    validateInsightHistoryHead(head,run.scope);

    if(previousIndex.has(head.identity)) {
      return invalid("DUPLICATE_PREVIOUS_HEAD");
    }

    previousIndex.set(head.identity,head);
  }

  const expectedRules = new Map(
    run.ruleEvaluations.map(
      decision=>[
        JSON.stringify([
          decision.identity,decision.ruleId,
        ]),
        decision,
      ],
    ),
  );

  const expectedInsights = new Map(
    run.insights.map(
      decision=>[decision.identity,decision],
    ),
  );

  const seenRules = new Set<string>();
  const seenFamilies = new Set<string>();
  const seenInsights = new Set<string>();

  const changes:InsightHistoryChange[] = [];

  let exactReplays = 0;
  let sameDayEventsSuppressed = 0;
  let untrackedNonFindings = 0;

  for(const family of [
    ...run.families,
  ].sort(
    (a,b)=>cmp(a.identity,b.identity),
  )) {
    if(seenFamilies.has(family.identity)) {
      return invalid("DUPLICATE_RUN_FAMILY");
    }

    seenFamilies.add(family.identity);

    const observation =
      buildObservation(family,run.scope);

    const selected =
      observation.presentation.classification;

    for(const decision of observation.evaluations) {
      const key = JSON.stringify([
        decision.identity,decision.ruleId,
      ]);

      if(
        seenRules.has(key) ||
        !expectedRules.has(key) ||
        fingerprint(expectedRules.get(key))!==
          fingerprint(decision)
      ) {
        return invalid("RUN_RULE_PARITY_FAILURE");
      }

      seenRules.add(key);
    }

    if(selected.state==="triggered") {
      const effective =
        expectedInsights.get(family.identity);

      if(
        !effective ||
        fingerprint(effective)!==
          fingerprint(selected)
      ) {
        return invalid("RUN_INSIGHT_PARITY_FAILURE");
      }

      seenInsights.add(family.identity);
    }

    const previous =
      previousIndex.get(family.identity);

    if(
      !previous &&
      selected.state!=="triggered"
    ) {
      untrackedNonFindings++;
      continue;
    }

    const samePayload = previous!==undefined &&
      fingerprint(previous.latestObservation)===
        fingerprint(observation);

    if(previous) {
      if(observedAt<previous.latestObservedAt) {
        return invalid("STALE_OBSERVATION");
      }

      if(observedAt===previous.latestObservedAt) {
        if(!samePayload) {
          return invalid("CONFLICTING_REPLAY");
        }

        exactReplays++;
        continue;
      }
    }

    const triggered =
      selected.state==="triggered";

    const lastTriggeredAt = triggered
      ? observedAt
      : previous!.lastTriggeredAt;

    const lastTriggeredSeverity = triggered
      ? selected.severity
      : previous!.lastTriggeredSeverity;

    if(lastTriggeredSeverity===null) {
      return invalid("MISSING_TRIGGERED_SEVERITY");
    }

    const baseNext:Omit<InsightHistoryHead,"lifecycle"> =
      immutableCopy({
        schemaVersion:1,
        identity:family.identity,
        scope:selected.scope,

        firstIdentifiedAt:
          previous?.firstIdentifiedAt ??
          observedAt,

        latestObservedAt:observedAt,
        latestObservedDay:observedDay,
        lastTriggeredAt,
        lastTriggeredSeverity,
        latestObservation:observation,
      });

    const suppress = previous!==undefined &&
      previous.latestObservedDay===observedDay &&
      samePayload;

    const baseEvent:InsightHistoryEvent|null =
      suppress
        ? null
        : immutableCopy({
            schemaVersion:1,
            eventKey:JSON.stringify([
              family.identity,observedAt,
            ]),
            identity:family.identity,
            observedAt,
            observedDay,
            evolution:evolution(
              selected,previous,
            ),
            previousTriggeredSeverity:
              previous?.lastTriggeredSeverity ??
              null,
            observation,
          });

    const reduced=advanceInsightLifecycle({
      identity:family.identity,
      expectedLatestObservedAt:previous?.latestObservedAt??null,
      next:baseNext,event:baseEvent,
    },previous?.lifecycle??null);
    const next:InsightHistoryHead=immutableCopy({
      ...baseNext,lifecycle:reduced.lifecycle,
    });
    const event:InsightHistoryEvent|null=baseEvent===null ? null :
      immutableCopy({...baseEvent,evolution:reduced.transition??baseEvent.evolution});

    if(suppress) sameDayEventsSuppressed++;

    changes.push(Object.freeze({
      identity:family.identity,
      expectedLatestObservedAt:
        previous?.latestObservedAt ?? null,
      next,
      event,
    }));
  }

  if(
    seenRules.size!==expectedRules.size ||
    seenInsights.size!==expectedInsights.size ||
    seenFamilies.size!==run.counts.distinctFamilies
  ) {
    return invalid("RUN_INVENTORY_PARITY_FAILURE");
  }

  const unobservedPreviousIdentities = [
    ...previousIndex.keys(),
  ].filter(
    identity=>!seenFamilies.has(identity),
  ).sort(cmp);

  return Object.freeze({
    schemaVersion:INSIGHT_HISTORY_VERSION,
    catalogVersion:run.catalogVersion,
    scope:immutableCopy(run.scope),
    observedAt,
    observedDay,

    changes:Object.freeze(changes),

    unobservedPreviousIdentities:
      Object.freeze(unobservedPreviousIdentities),

    counts:Object.freeze({
      evaluatedFamilies:seenFamilies.size,
      newIdentities:changes.filter(
        change=>
          change.expectedLatestObservedAt===null,
      ).length,
      headUpdates:changes.length,
      appendedEvents:changes.filter(
        change=>change.event!==null,
      ).length,
      exactReplays,
      sameDayEventsSuppressed,
      untrackedNonFindings,
      unobservedPreviousIdentities:
        unobservedPreviousIdentities.length,
    }),

    policy:INSIGHT_HISTORY_POLICY,
  });
}
