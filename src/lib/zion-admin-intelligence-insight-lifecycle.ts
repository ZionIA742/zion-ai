/**
 * Pure lifecycle reduction for trusted, canonical history changes.
 *
 * This module does not classify evidence, write history, install
 * persistence, schedule execution or perform operational actions.
 */

import {
  INSIGHT_RULES,
} from "./zion-admin-intelligence-insight-rules";

import {
  canonicalInsightHistoryInstant,
  type InsightHistoryChange,
  type InsightHistoryHead,
} from "./zion-admin-intelligence-insight-history";

export const INSIGHT_LIFECYCLE_POLICY = Object.freeze({
  schemaVersion:1,
  deterministic:true,
  trustedHistoryInputOnly:true,
  normalizationEnabled:true,
  recurrenceEnabled:true,
  productionWiringEnabled:false,
  persistenceEnabled:false,
  paidAiRequired:false,
  automaticOperationalActions:false,
  missingEvidenceResolvesProblem:false,
  missingEntityResolvesProblem:false,
  wholeProblemFamilyMustBeClear:true,
  recurrenceRequiresPriorNormalization:true,
  sameDayGenuineTransitionsAllowed:true,
} as const);

export type InsightProblemStatus =
  | "active"
  | "normalized"
  | "not_applicable";

export type InsightLifecycleTransition =
  | "normalized"
  | "recurring";

export type InsightProblemLifecycle = Readonly<{
  schemaVersion:1;
  identity:string;
  status:InsightProblemStatus;
  latestObservedAt:string;
  lastNormalizedAt:string|null;
  lastRecurredAt:string|null;
  recurrenceCount:number;
}>;

export type InsightLifecycleResult = Readonly<{
  lifecycle:InsightProblemLifecycle;
  transition:InsightLifecycleTransition|null;
}>;

function fail(reason:string):never {
  throw new Error(`INSIGHT_LIFECYCLE:${reason}`);
}

function clock(value:string):string {
  if(
    typeof value!=="string" ||
    canonicalInsightHistoryInstant(value)!==value
  ) {
    return fail("INVALID_CLOCK");
  }

  return value;
}

function problemSeverity(value:unknown):boolean {
  return value==="attention" || value==="critical";
}

type LifecycleDraft = Omit<InsightHistoryChange,"next"> & {
  next:Omit<InsightHistoryHead,"lifecycle">;
};

function validatePrevious(
  previous:InsightProblemLifecycle,
  change:LifecycleDraft,
  problem:boolean,
):void {
  if(
    Object.keys(previous).length!==7 ||
    !["schemaVersion","identity","status","latestObservedAt",
      "lastNormalizedAt","lastRecurredAt","recurrenceCount"].every(
        key=>Object.hasOwn(previous,key)
      ) ||
    previous.schemaVersion!==1 ||
    previous.identity!==change.identity ||
    previous.latestObservedAt!==
      change.expectedLatestObservedAt
  ) {
    return fail("PREVIOUS_LIFECYCLE_VERSION_MISMATCH");
  }

  const latest=clock(previous.latestObservedAt);

  if(latest>change.next.latestObservedAt) {
    return fail("STALE_LIFECYCLE_CHANGE");
  }

  if(
    !Number.isSafeInteger(previous.recurrenceCount) ||
    previous.recurrenceCount<0 ||
    !["active","normalized","not_applicable"]
      .includes(previous.status)
  ) {
    return fail("INVALID_LIFECYCLE_STATE");
  }

  const normalized=previous.lastNormalizedAt;
  const recurred=previous.lastRecurredAt;

  for(const value of [normalized,recurred]) {
    if(
      value!==null &&
      (
        clock(value)>latest ||
        value<=change.next.firstIdentifiedAt
      )
    ) {
      return fail("INVALID_LIFECYCLE_TRANSITION_CLOCK");
    }
  }

  if(
    (previous.recurrenceCount===0)!==(recurred===null)
  ) {
    return fail("INVALID_RECURRENCE_COUNTER");
  }

  if(!problem) {
    if(
      previous.status!=="not_applicable" ||
      normalized!==null ||
      recurred!==null ||
      previous.recurrenceCount!==0
    ) {
      return fail("NONPROBLEM_LIFECYCLE_MISMATCH");
    }

    return;
  }

  if(previous.status==="not_applicable") {
    return fail("PROBLEM_LIFECYCLE_MISMATCH");
  }

  if(previous.status==="normalized") {
    if(
      normalized===null ||
      (recurred!==null && recurred>=normalized)
    ) {
      return fail("INVALID_NORMALIZED_STATE");
    }
  } else {
    if(
      (normalized===null)!==(recurred===null) ||
      (
        normalized!==null &&
        recurred!==null &&
        recurred<=normalized
      )
    ) {
      return fail("INVALID_ACTIVE_STATE");
    }
  }
}

/**
 * Called only for a change emitted by the approved history planner.
 * Exact replays and unobserved identities have no change to reduce.
 *
 * A missing previous lifecycle for an existing head is rejected.
 * No historical state is silently fabricated.
 */
export function advanceInsightLifecycle(
  change:LifecycleDraft,
  previous:InsightProblemLifecycle|null,
):InsightLifecycleResult {
  const head=change.next;
  const observedAt=clock(head.latestObservedAt);

  if(
    head.identity!==change.identity ||
    clock(head.firstIdentifiedAt)>observedAt ||
    (change.expectedLatestObservedAt===null)!==
      (previous===null)
  ) {
    return fail("LIFECYCLE_INPUT_MISMATCH");
  }

  const observation=head.latestObservation;
  const selected=observation.presentation.classification;

  const rules=INSIGHT_RULES.filter(rule=>
    rule.nucleusId===selected.nucleusId &&
    rule.family===selected.family &&
    (
      rule.scope==="both" ||
      rule.scope===selected.scope.kind
    )
  );

  const expected=rules.map(rule=>rule.id).sort();

  const actual=observation.evaluations
    .map(item=>item.ruleId).sort();

  if(
    rules.length===0 ||
    selected.identity!==change.identity ||
    JSON.stringify(expected)!==JSON.stringify(actual) ||
    !observation.evaluations.some(
      item=>item.ruleId===selected.ruleId &&
        item.state===selected.state &&
        item.severity===selected.severity &&
        item.reason===selected.reason
    ) ||
    observation.evaluations.some(item=>
      item.identity!==change.identity ||
      item.family!==selected.family ||
      item.nucleusId!==selected.nucleusId ||
      ![
        "triggered",
        "not_triggered",
        "insufficient_evidence",
      ].includes(item.state)
    )
  ) {
    return fail("INCOMPLETE_OR_INVALID_PROBLEM_FAMILY");
  }

  const problem=rules.every(rule=>
    problemSeverity(rule.severity)
  );

  const nonproblem=rules.every(rule=>
    rule.severity==="opportunity" ||
    rule.severity==="positive"
  );

  if(!problem && !nonproblem) {
    return fail("MIXED_FAMILY_SEVERITY");
  }

  const triggered=observation.evaluations.some(
    item=>item.state==="triggered"
  );

  const uncertain=observation.evaluations.some(
    item=>item.state==="insufficient_evidence"
  );

  if(
    selected.state!==(
      triggered
        ? "triggered"
        : uncertain
          ? "insufficient_evidence"
          : "not_triggered"
    )
  ) {
    return fail("FAMILY_STATE_MISMATCH");
  }

  if(
    selected.state==="triggered" &&
    (
      selected.ruleId==="M03" ||
      !rules.some(rule=>
        rule.id===selected.ruleId &&
        rule.severity===selected.severity
      ) ||
      selected.reason!=="RULE_CONDITION_MET" ||
      selected.evidenceValues===null
    )
  ) {
    return fail("INVALID_TRIGGERED_FINDING");
  }

  const provenClear=observation.evaluations.every(
    item=>
      item.state==="not_triggered" &&
      item.reason==="RULE_CONDITION_NOT_MET" &&
      item.severity===null &&
      item.evidenceValues!==null &&
      typeof item.evidenceValues==="object" &&
      !Array.isArray(item.evidenceValues) &&
      Object.keys(item.evidenceValues).length>0
  );

  if(previous!==null) {
    validatePrevious(previous,change,problem);
    if(previous.latestObservedAt>=observedAt) {
      return fail("STALE_LIFECYCLE_CHANGE");
    }
  } else if(
    selected.state!=="triggered" ||
    change.event?.evolution!=="new" ||
    head.firstIdentifiedAt!==observedAt
  ) {
    return fail("INVALID_INITIAL_LIFECYCLE");
  }

  let status:InsightProblemStatus=
    previous?.status ??
      (problem ? "active" : "not_applicable");

  let lastNormalizedAt=previous?.lastNormalizedAt??null;
  let lastRecurredAt=previous?.lastRecurredAt??null;
  let recurrenceCount=previous?.recurrenceCount??0;

  let transition:InsightLifecycleTransition|null=null;

  if(problem && previous!==null) {
    if(status==="active" && provenClear) {
      status="normalized";
      lastNormalizedAt=observedAt;
      transition="normalized";
    } else if(status==="normalized" && triggered) {
      status="active";
      lastRecurredAt=observedAt;
      recurrenceCount++;
      transition="recurring";
    }
  }

  if(!Number.isSafeInteger(recurrenceCount)) {
    return fail("RECURRENCE_COUNTER_OVERFLOW");
  }

  // Genuine transitions must never be lost through suppression.
  if(
    transition!==null &&
    (
      change.event===null ||
      change.event.identity!==change.identity ||
      change.event.observedAt!==observedAt
    )
  ) {
    return fail("TRANSITION_WITHOUT_HISTORY_EVENT");
  }

  return Object.freeze({
    lifecycle:Object.freeze({
      schemaVersion:1 as const,
      identity:change.identity,
      status,
      latestObservedAt:observedAt,
      lastNormalizedAt,
      lastRecurredAt,
      recurrenceCount,
    }),
    transition,
  });
}

/** Validate persisted lifecycle even for unobserved and replayed identities. */
export function validateInsightLifecycleHead(head:InsightHistoryHead):void {
  const life=head.lifecycle;
  if(!life || typeof life!=="object") return fail("MISSING_LIFECYCLE");
  const problem=problemSeverity(head.lastTriggeredSeverity);
  validatePrevious(life,{
    identity:head.identity,
    expectedLatestObservedAt:head.latestObservedAt,
    next:head,event:null,
  },problem);
  const selected=head.latestObservation.presentation.classification;
  if(problem && (
    (life.status==="normalized" && (
      selected.state==="triggered" ||
      life.lastNormalizedAt!<=head.lastTriggeredAt
    )) ||
    (life.status==="active" && selected.state==="not_triggered") ||
    (life.lastRecurredAt!==null && life.lastRecurredAt>head.lastTriggeredAt)
  )) return fail("HEAD_LIFECYCLE_PARITY_FAILURE");
}
