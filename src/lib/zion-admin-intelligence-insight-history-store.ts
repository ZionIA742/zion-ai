import "server-only";

import type {
  evaluateInsightRun,
} from "./zion-admin-intelligence-insight-engine";

import {
  canonicalInsightHistoryInstant,
  insightHistoryLocalDay,
  planInsightHistory,
  validateInsightHistoryHead,
  validateInsightHistoryObservation,
  type InsightHistoryHead,
  type InsightHistoryEvent,
  type InsightHistoryObservation,
} from "./zion-admin-intelligence-insight-history";

import {
  presentInsightEvaluation,
} from "./zion-admin-intelligence-insight-presentation";

import {
  getInsightRule,
} from "./zion-admin-intelligence-insight-rules";

type Run = ReturnType<typeof evaluateInsightRun>;
type Scope = Run["scope"];
type Plan = ReturnType<typeof planInsightHistory>;

export const INSIGHT_HISTORY_RPC = Object.freeze({
  heads:"read_zion_admin_insight_history_heads_by_system",
  events:"read_zion_admin_insight_history_events_by_system",
  apply:"apply_zion_admin_insight_history_by_system",
} as const);

type RpcName =
  typeof INSIGHT_HISTORY_RPC[keyof typeof INSIGHT_HISTORY_RPC];

export type InsightHistoryRpc = (
  name:RpcName,
  args:Readonly<Record<string,unknown>>,
)=>Promise<{
  data:unknown;
  error:unknown;
}>;

export const INSIGHT_HISTORY_STORE_POLICY = Object.freeze({
  schemaVersion:1,
  trustedServerInputOnly:true,
  productionWiringEnabled:false,
  directTableAccess:false,
  automaticWriteRetry:false,
  automaticOperationalActions:false,
  paidAiRequired:false,
  missingEvidenceResolvesInsight:false,
  normalizationEnabled:true,
  recurrenceEnabled:true,
  pageSize:250,
  maxPlanBytes:16777216,
} as const);

function fail(reason:string):never {
  throw new Error(`INSIGHT_HISTORY_STORE:${reason}`);
}

function record(value:unknown):Record<string,unknown> {
  if(
    value===null ||
    typeof value!=="object" ||
    Array.isArray(value)
  ) {
    return fail("INVALID_OBJECT");
  }

  return value as Record<string,unknown>;
}

function exact(
  value:unknown,
  keys:readonly string[],
):Record<string,unknown> {
  const result = record(value);

  if(
    Object.keys(result).length!==keys.length ||
    keys.some(key=>!Object.hasOwn(result,key))
  ) {
    return fail("UNEXPECTED_RESPONSE_FIELDS");
  }

  return result;
}

function canonical(value:unknown):unknown {
  if(Array.isArray(value)) return value.map(canonical);

  if(value!==null && typeof value==="object") {
    return Object.fromEntries(
      Object.entries(record(value))
        .sort(([a],[b])=>a<b?-1:a>b?1:0)
        .map(([key,item])=>[key,canonical(item)]),
    );
  }

  return value;
}

function equal(a:unknown,b:unknown):boolean {
  return JSON.stringify(canonical(a))===
    JSON.stringify(canonical(b));
}

function string(value:unknown):string {
  if(typeof value!=="string") {
    return fail("INVALID_STRING");
  }

  return value;
}

function instant(value:unknown):string {
  const text = string(value);

  if(canonicalInsightHistoryInstant(text)!==text) {
    return fail("NONCANONICAL_CLOCK");
  }

  return text;
}

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function storeId(scope:Scope):string|null {
  if(equal(scope,{kind:"global"})) return null;

  if(
    scope?.kind==="store" &&
    uuid.test(scope.storeId) &&
    equal(scope,{
      kind:"store",
      storeId:scope.storeId,
    })
  ) {
    return scope.storeId;
  }

  return fail("INVALID_SCOPE");
}

function ensureScope(value:Scope,root:Scope):void {
  const requested = storeId(root);
  const actual = storeId(value);

  if(requested!==null && actual!==requested) {
    fail("SCOPE_LEAK");
  }
}

function identityParts(value:string):string[] {
  if(
    Buffer.byteLength(value,"utf8")>2000 ||
    value.length===0
  ) {
    return fail("INVALID_IDENTITY");
  }

  let parsed:unknown;

  try {
    parsed=JSON.parse(value);
  } catch {
    return fail("INVALID_IDENTITY");
  }

  if(
    !Array.isArray(parsed) ||
    parsed.length!==4 ||
    parsed.some(item=>
      typeof item!=="string" || item.length===0,
    ) ||
    JSON.stringify(parsed)!==value
  ) {
    return fail("INVALID_IDENTITY");
  }

  const parts=parsed as string[];

  if(
    parts[2]!=="global" &&
    (
      !parts[2].startsWith("store:") ||
      !uuid.test(parts[2].slice(6))
    )
  ) {
    return fail("INVALID_IDENTITY_SCOPE");
  }

  return parts;
}

function checkObservation(
  raw:unknown,
  identity:string,
  scope:Scope,
):InsightHistoryObservation {
  const obj=exact(raw,[
    "presentation",
    "evaluations",
    "suppressedTriggeredRuleIds",
  ]);

  if(
    !Array.isArray(obj.evaluations) ||
    !Array.isArray(obj.suppressedTriggeredRuleIds)
  ) {
    return fail("INVALID_OBSERVATION");
  }

  const value=raw as InsightHistoryObservation;

  const selected=value.presentation.classification;

  const selectedRule=getInsightRule(selected.ruleId);

  if(
    selected.identity!==identity ||
    !equal(selected.scope,scope) ||
    !equal(
      presentInsightEvaluation(selected),
      value.presentation,
    ) ||
    !value.evaluations.some(
      decision=>equal(decision,selected),
    )
  ) {
    return fail("OBSERVATION_PARITY_FAILURE");
  }

  const parts=identityParts(identity);

  const expectedScope=storeId(scope)===null
    ? "global"
    : `store:${storeId(scope)}`;

  if(
    parts[0]!==selected.nucleusId ||
    parts[1]!==selected.family ||
    parts[2]!==expectedScope ||
    parts[3]!==selected.entityKey ||
    selectedRule.family!==selected.family
  ) {
    return fail("IDENTITY_PARITY_FAILURE");
  }

  const seen=new Set<string>();

  for(const decision of value.evaluations) {
    if(
      decision.identity!==identity ||
      !equal(decision.scope,scope) ||
      decision.family!==selected.family ||
      decision.nucleusId!==selected.nucleusId ||
      seen.has(decision.ruleId)
    ) {
      return fail("EVALUATION_PARITY_FAILURE");
    }

    presentInsightEvaluation(decision);
    seen.add(decision.ruleId);
  }

  for(const id of value.suppressedTriggeredRuleIds) {
    if(
      id===selected.ruleId ||
      !value.evaluations.some(
        item=>item.ruleId===id &&
          item.state==="triggered",
      )
    ) {
      return fail("INVALID_SUPPRESSED_RULE");
    }
  }

  validateInsightHistoryObservation(value,identity,scope);
  return value;
}

function parseHead(
  raw:unknown,
  scope:Scope,
):InsightHistoryHead {
  exact(raw,[
    "schemaVersion",
    "identity",
    "scope",
    "firstIdentifiedAt",
    "latestObservedAt",
    "latestObservedDay",
    "lastTriggeredAt",
    "lastTriggeredSeverity",
    "latestObservation",
    "lifecycle",
  ]);

  const value=raw as InsightHistoryHead;

  if(value.schemaVersion!==1) {
    return fail("INVALID_HEAD_VERSION");
  }

  ensureScope(value.scope,scope);

  identityParts(string(value.identity));

  const first=instant(value.firstIdentifiedAt);
  const last=instant(value.lastTriggeredAt);
  const latest=instant(value.latestObservedAt);

  if(
    first>last ||
    last>latest ||
    insightHistoryLocalDay(latest)!==
      value.latestObservedDay
  ) {
    return fail("HEAD_CLOCK_MISMATCH");
  }

  if(![
    "critical","attention",
    "opportunity","positive",
  ].includes(value.lastTriggeredSeverity)) {
    return fail("INVALID_LAST_SEVERITY");
  }

  checkObservation(
    value.latestObservation,
    value.identity,
    value.scope,
  );

  validateInsightHistoryHead(value,scope);
  return value;
}

function compareIdentity(a:string,b:string):number {
  return Buffer.compare(
    Buffer.from(a,"utf8"),
    Buffer.from(b,"utf8"),
  );
}

async function invoke(
  rpc:InsightHistoryRpc,
  name:RpcName,
  args:Readonly<Record<string,unknown>>,
):Promise<unknown> {
  const writing=name===INSIGHT_HISTORY_RPC.apply;

  let response:Awaited<ReturnType<InsightHistoryRpc>>;

  try {
    response=await rpc(name,args);
  } catch {
    return fail(
      writing
        ? "WRITE_OUTCOME_UNCONFIRMED"
        : "READ_FAILED",
    );
  }

  if(
    !response ||
    response.error!==null ||
    response.data===null ||
    response.data===undefined
  ) {
    return fail(
      writing
        ? "WRITE_OUTCOME_UNCONFIRMED"
        : "READ_FAILED",
    );
  }

  return response.data;
}

async function readHeads(
  scope:Scope,
  rpc:InsightHistoryRpc,
):Promise<{
  heads:InsightHistoryHead[];
  pages:number;
}> {
  const requested=storeId(scope);

  const heads:InsightHistoryHead[]=[];

  let after:string|null=null;
  let pages=0;

  while(true) {
    const response=exact(
      await invoke(
        rpc,
        INSIGHT_HISTORY_RPC.heads,
        {
          p_store_id:requested,
          p_after_identity:after,
          p_limit:INSIGHT_HISTORY_STORE_POLICY.pageSize,
        },
      ),
      [
        "schemaVersion","storeId",
        "heads","nextAfterIdentity",
      ],
    );

    pages++;

    if(
      response.schemaVersion!==1 ||
      response.storeId!==requested ||
      !Array.isArray(response.heads) ||
      response.heads.length>
        INSIGHT_HISTORY_STORE_POLICY.pageSize
    ) {
      return fail("INVALID_HEAD_PAGE");
    }

    for(const item of response.heads) {
      const head=parseHead(item,scope);

      if(
        after!==null &&
        compareIdentity(head.identity,after)<=0
      ) {
        return fail("HEAD_CURSOR_NOT_ADVANCING");
      }

      heads.push(head);
      after=head.identity;
    }

    if(response.nextAfterIdentity===null) {
      return {heads,pages};
    }

    if(
      response.heads.length!==
        INSIGHT_HISTORY_STORE_POLICY.pageSize ||
      after===null ||
      response.nextAfterIdentity!==after
    ) {
      return fail("INVALID_HEAD_CURSOR");
    }
  }
}

const resultKeys=[
  "createdIdentities",
  "updatedHeads",
  "appendedEvents",
  "exactReplays",
  "sameDayEventsSuppressed",
] as const;

type ResultKey=typeof resultKeys[number];

type Receipt=Readonly<
  Record<ResultKey,number> & {
    schemaVersion:1;
    observedAt:string;
  }
>;

function receipt(
  raw:unknown,
  plan:Plan,
):Receipt {
  const value=exact(raw,[
    "schemaVersion","observedAt",
    ...resultKeys,
  ]);

  if(
    value.schemaVersion!==1 ||
    value.observedAt!==plan.observedAt
  ) {
    return fail("WRITE_RECEIPT_MISMATCH");
  }

  const counts={} as Record<ResultKey,number>;

  for(const key of resultKeys) {
    const n=value[key];

    if(
      typeof n!=="number" ||
      !Number.isSafeInteger(n) ||
      n<0
    ) {
      return fail("INVALID_WRITE_COUNTER");
    }

    counts[key]=n;
  }

  if(
    counts.createdIdentities>
      plan.counts.newIdentities ||
    counts.updatedHeads>
      plan.changes.length-plan.counts.newIdentities ||
    counts.appendedEvents>
      plan.counts.appendedEvents ||
    counts.sameDayEventsSuppressed>
      plan.counts.sameDayEventsSuppressed ||
    counts.createdIdentities+counts.updatedHeads+
      counts.exactReplays!==plan.changes.length ||
    counts.createdIdentities+counts.updatedHeads!==
      counts.appendedEvents+
      counts.sameDayEventsSuppressed
  ) {
    return fail("WRITE_COUNTER_PARITY_FAILURE");
  }

  return Object.freeze({
    schemaVersion:1,
    observedAt:plan.observedAt,
    ...counts,
  });
}

/**
 * Trusted server boundary.
 *
 * The caller owns authorization and the creation of the
 * validated analytical run. The injected RPC transport
 * must be privileged and must never come from a browser.
 *
 * A write failure is not proof of rollback: there may
 * have been a committed transaction with a lost response.
 */
export async function persistTrustedInsightHistory(
  run:Run,
  rpc:InsightHistoryRpc,
) {
  storeId(run.scope);

  // Reject malformed run metadata before privileged reads.
  planInsightHistory(run,[]);

  const loaded=await readHeads(run.scope,rpc);

  const plan=planInsightHistory(run,loaded.heads);

  if(plan.changes.length===0) {
    return Object.freeze({
      status:"no_changes" as const,
      readPages:loaded.pages,
      previousHeadCount:loaded.heads.length,
      plan,
      receipt:null,
    });
  }

  if(
    Buffer.byteLength(
      JSON.stringify(plan),"utf8",
    )>INSIGHT_HISTORY_STORE_POLICY.maxPlanBytes
  ) {
    return fail("PLAN_TOO_LARGE");
  }

  // A single SQL transaction receives the complete plan.
  // Do not split, retry or apply it per store.
  const raw=await invoke(
    rpc,
    INSIGHT_HISTORY_RPC.apply,
    {p_plan:plan},
  );

  let confirmed:Receipt;

  try {
    confirmed=receipt(raw,plan);
  } catch {
    return fail("WRITE_OUTCOME_UNCONFIRMED");
  }

  return Object.freeze({
    status:"confirmed" as const,
    readPages:loaded.pages,
    previousHeadCount:loaded.heads.length,
    plan,
    receipt:confirmed,
  });
}

export async function readTrustedInsightHistoryEventPage(
  scope:Scope,
  identity:string,
  before:string|null,
  limit:number,
  rpc:InsightHistoryRpc,
) {
  const requested=storeId(scope);
  const parts=identityParts(identity);

  if(
    requested!==null &&
    parts[2]!==`store:${requested}`
  ) {
    return fail("SCOPE_LEAK");
  }

  if(
    !Number.isInteger(limit) ||
    limit<1 ||
    limit>250
  ) {
    return fail("INVALID_EVENT_PAGE_LIMIT");
  }

  if(before!==null) instant(before);

  const response=exact(
    await invoke(
      rpc,
      INSIGHT_HISTORY_RPC.events,
      {
        p_identity:identity,
        p_store_id:requested,
        p_before:before,
        p_limit:limit,
      },
    ),
    [
      "schemaVersion","identity","storeId",
      "events","nextBefore",
    ],
  );

  if(
    response.schemaVersion!==1 ||
    response.identity!==identity ||
    response.storeId!==requested ||
    !Array.isArray(response.events) ||
    response.events.length>limit
  ) {
    return fail("INVALID_EVENT_PAGE");
  }

  const events:InsightHistoryEvent[]=[];

  let cursor=before;

  for(const raw of response.events) {
    exact(raw,[
      "schemaVersion","eventKey","identity",
      "observedAt","observedDay","evolution",
      "previousTriggeredSeverity","observation",
    ]);

    const event=raw as InsightHistoryEvent;
    const clock=instant(event.observedAt);

    if(
      event.schemaVersion!==1 ||
      event.identity!==identity ||
      event.eventKey!==
        JSON.stringify([identity,clock]) ||
      event.observedDay!==
        insightHistoryLocalDay(clock) ||
      (cursor!==null && clock>=cursor) ||
      ![
        "new","persistent","aggravated","improved",
        "evidence_insufficient","condition_not_met",
        "normalized","recurring",
      ].includes(event.evolution)
    ) {
      return fail("EVENT_PARITY_FAILURE");
    }

    const actual=
      event.observation.presentation
        .classification.scope;

    ensureScope(actual,scope);

    checkObservation(
      event.observation,identity,actual,
    );

    const state=
      event.observation.presentation
        .classification.state;

    const severity=
      event.observation.presentation
        .classification.severity;

    const previous=event.previousTriggeredSeverity;

    if(
      event.evolution==="new"
        ? previous!==null
        : ![
            "critical","attention",
            "opportunity","positive",
          ].includes(previous??"")
    ) {
      return fail("EVENT_PREVIOUS_SEVERITY_MISMATCH");
    }

    if(
      (
        event.evolution==="evidence_insufficient"
        && state!=="insufficient_evidence"
      ) ||
      (
        ["condition_not_met","normalized"].includes(event.evolution)
        && state!=="not_triggered"
      ) ||
      (
        [
          "new","persistent",
          "aggravated","improved","recurring",
        ].includes(event.evolution)
        && state!=="triggered"
      ) ||
      (
        event.evolution==="aggravated"
        && (
          previous!=="attention" ||
          severity!=="critical"
        )
      ) ||
      (
        event.evolution==="improved"
        && (
          previous!=="critical" ||
          severity!=="attention"
        )
      ) ||
      (
        event.evolution==="persistent"
        && previous!==severity
      ) ||
      (
        ["normalized","recurring"].includes(event.evolution) &&
        (!(previous==="attention" || previous==="critical") ||
          (event.evolution==="recurring" && severity!=="attention" && severity!=="critical") ||
          (event.evolution==="normalized" && !event.observation.evaluations.every(item=>
            item.state==="not_triggered" && item.reason==="RULE_CONDITION_NOT_MET" &&
            item.evidenceValues!==null && Object.keys(item.evidenceValues).length>0
          )))
      )
    ) {
      return fail("EVENT_EVOLUTION_MISMATCH");
    }

    events.push(event);
    cursor=clock;
  }

  if(
    response.nextBefore!==null &&
    (
      events.length!==limit ||
      response.nextBefore!==cursor
    )
  ) {
    return fail("INVALID_EVENT_CURSOR");
  }

  return Object.freeze({
    schemaVersion:1 as const,
    identity,
    storeId:requested,
    events:Object.freeze(events),
    nextBefore:response.nextBefore as string|null,
  });
}
