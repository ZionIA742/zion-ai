import "server-only";
import { parseIntelligenceScope, type IntelligenceScope } from "./zion-admin-intelligence-scope";
import { canonicalInsightHistoryInstant, validateInsightHistoryHead, type InsightHistoryHead, type InsightHistoryObservation } from "./zion-admin-intelligence-insight-history";
import { INSIGHT_HISTORY_RPC, readTrustedInsightHistoryEventPage, type InsightHistoryRpc } from "./zion-admin-intelligence-insight-history-store";
import { INSIGHT_RULES } from "./zion-admin-intelligence-insight-rules";

type ReadName = typeof INSIGHT_HISTORY_RPC.heads | typeof INSIGHT_HISTORY_RPC.events;
export type HistoryReadRpc = (name: ReadName, args: Readonly<Record<string, unknown>>) => ReturnType<InsightHistoryRpc>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function reject(): never { throw new Error("INVALID_INSIGHT_HISTORY_READ"); }
function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== keys.length || keys.some(k => !Object.hasOwn(value,k))) reject();
  return value as Record<string, unknown>;
}
function scopeId(scope: IntelligenceScope) { return scope.kind === "global" ? null : scope.storeId; }
function identity(value: unknown, scope: IntelligenceScope): string {
  if (typeof value !== "string" || !value || Buffer.byteLength(value,"utf8") > 2000) reject();
  const parts: unknown = JSON.parse(value);
  if (!Array.isArray(parts) || parts.length !== 4 || parts.some(p=>typeof p!=="string" || !p) || JSON.stringify(parts)!==value) reject();
  const [nucleus,family,key,entity]=parts as string[];
  if (entity.length>200 || entity.trim()!==entity || /[\u0000-\u001f\u007f]/.test(entity)) reject();
  if (key!=="global" && (!key.startsWith("store:") || !uuid.test(key.slice(6)))) reject();
  if (scope.kind==="store" && key!==`store:${scope.storeId}`) reject();
  if (!INSIGHT_RULES.some(r=>r.nucleusId===nucleus && r.family===family && (r.scope==="both" || r.scope===(key==="global"?"global":"store")))) reject();
  return value;
}
function clock(value: unknown): string {
  if (typeof value!=="string" || canonicalInsightHistoryInstant(value)!==value) reject();
  return value;
}
function compare(a:string,b:string) { return Buffer.compare(Buffer.from(a),Buffer.from(b)); }
export type HistoryReadQuery = Readonly<{kind:"heads";scope:IntelligenceScope;after:string|null;limit:number} | {kind:"events";scope:IntelligenceScope;identity:string;before:string|null;limit:number}>;
export function parseHistoryReadQuery(url: string): HistoryReadQuery {
  if (url.length>16000) reject();
  const q=new URL(url).searchParams;
  const keys=[...q.keys()];
  if (new Set(keys).size!==keys.length) reject();
  const kind=q.get("kind");
  const scope=parseIntelligenceScope(q.has("storeId") ? {kind:"store",storeId:q.get("storeId")} : {kind:"global"});
  const rawLimit=q.get("limit") ?? "50";
  if (!/^[1-9][0-9]?$/.test(rawLimit) || Number(rawLimit)>50) reject();
  const limit=Number(rawLimit);
  const allowed=kind==="heads"?["kind","storeId","after","limit"]:kind==="events"?["kind","storeId","identity","before","limit"]:reject();
  if (keys.some(k=>!allowed.includes(k))) reject();
  if(kind==="heads") return {kind,scope,limit,after:q.has("after")?identity(q.get("after"),scope):null};
  return {kind:"events",scope,limit,identity:identity(q.get("identity"),scope),before:q.has("before")?clock(q.get("before")):null};
}
// Public projection: no raw evaluator objects, internal policy, source paths or credentials.
function present(o: InsightHistoryObservation) {
  const p=o.presentation;
  return {ruleId:p.classification.ruleId, nucleusId:p.classification.nucleusId, state:p.classification.state, severity:p.classification.severity,
    title:p.title,ruleTitle:p.ruleTitle,stateLabel:p.stateLabel,severityLabel:p.severityLabel,nucleusLabel:p.nucleusLabel,entityLabel:p.entityLabel,
    temporalLabel:p.temporalLabel,explanation:p.explanation,evidence:p.evidence.map(e=>({label:e.label,value:e.value,unit:e.unit})),
    recommendation:p.recommendation?.text??null,limitations:[...p.limitations]};
}
export async function readInsightHistoryPage(q: HistoryReadQuery, rpc: HistoryReadRpc) {
  const scope=parseIntelligenceScope(q.scope);
  if(!Number.isInteger(q.limit)||q.limit<1||q.limit>50) reject();
  const storeId=scopeId(scope);
  if(q.kind==="events") {
    const id=identity(q.identity,scope);
    if(q.before!==null) clock(q.before);
    const page=await readTrustedInsightHistoryEventPage(scope,id,q.before,q.limit,(name,args)=>{
      if(name!==INSIGHT_HISTORY_RPC.events) reject();
      return rpc(name,args);
    });
    return {kind:"events" as const,schemaVersion:1 as const,storeId,identity:id,events:page.events.map(e=>({eventKey:e.eventKey,observedAt:e.observedAt,observedDay:e.observedDay,evolution:e.evolution,previousTriggeredSeverity:e.previousTriggeredSeverity,presentation:present(e.observation)})),nextBefore:page.nextBefore};
  }
  if(q.kind!=="heads") reject();
  let last=q.after===null?null:identity(q.after,scope);
  const response=await rpc(INSIGHT_HISTORY_RPC.heads,{p_store_id:storeId,p_after_identity:last,p_limit:q.limit});
  if(!response || response.error!==null) reject();
  const data=record(response.data,["schemaVersion","storeId","heads","nextAfterIdentity"]);
  if(data.schemaVersion!==1 || data.storeId!==storeId || !Array.isArray(data.heads) || data.heads.length>q.limit) reject();
  const heads=data.heads.map(raw=>{
    record(raw,["schemaVersion","identity","scope","firstIdentifiedAt","latestObservedAt","latestObservedDay","lastTriggeredAt","lastTriggeredSeverity","latestObservation","lifecycle"]);
    const h=raw as InsightHistoryHead;
    identity(h.identity,scope);
    validateInsightHistoryHead(h,scope);
    if(last!==null && compare(h.identity,last)<=0) reject();
    last=h.identity;
    return {identity:h.identity,scope:h.scope,firstIdentifiedAt:h.firstIdentifiedAt,latestObservedAt:h.latestObservedAt,latestObservedDay:h.latestObservedDay,lastTriggeredAt:h.lastTriggeredAt,lastTriggeredSeverity:h.lastTriggeredSeverity,lifecycle:{status:h.lifecycle.status,lastNormalizedAt:h.lifecycle.lastNormalizedAt,lastRecurredAt:h.lifecycle.lastRecurredAt,recurrenceCount:h.lifecycle.recurrenceCount},presentation:present(h.latestObservation)};
  });
  if(data.nextAfterIdentity!==null && (heads.length!==q.limit || last===null || data.nextAfterIdentity!==last)) reject();
  return {kind:"heads" as const,schemaVersion:1 as const,storeId,heads,nextAfterIdentity:data.nextAfterIdentity as string|null};
}
