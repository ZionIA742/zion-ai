import { resolveComparisonPeriod, getComparisonLocalDate, type ComparisonPeriod, type ComparisonPeriodRequest } from "../../lib/zion-admin-comparison-engine";
import { parseIntelligenceScope, type IntelligenceScope } from "../../lib/zion-admin-intelligence-scope";
import { parseIntelligencePeriod } from "../../lib/zion-admin-intelligence-period";
import { createIntelligenceMetric, type IntelligenceMetric } from "../../lib/zion-admin-intelligence-engine";
import { INTELLIGENCE_ADDITIVE_METRIC_IDS, type IntelligenceAdditiveMetricId } from "../../lib/zion-admin-intelligence-aggregation";

export const OVERVIEW_METRIC_IDS = INTELLIGENCE_ADDITIVE_METRIC_IDS;
export type OverviewRequest = Readonly<{scope: IntelligenceScope; period: ComparisonPeriodRequest; metricIds: readonly IntelligenceAdditiveMetricId[]}>;
type Coverage = Readonly<{eligibleStores:number;availableStores:number;partialStores:number;unavailableStores:number;numericStores:number}>;
export type OverviewResult = Readonly<{scope:IntelligenceScope;asOf:string;period:ComparisonPeriod|null;selectedStoreCount:number;eligibleStoreCount:number;metrics:Readonly<Record<IntelligenceAdditiveMetricId,Readonly<{metric:IntelligenceMetric;coverage:Coverage;sourceLimitation:string|null}>>>}>;
export type RefreshStatus = Readonly<{schemaVersion:1;manualEnabled:boolean;state:"running"|"expired"|"failed"|"ready"|"never_run";lastAttemptAt:string|null;lastSuccessAt:string|null;lastSuccessAsOf:string|null;lastSuccessOrigin:"manual"|"daily"|null;lastFailureAt:string|null;lastFailureCode:string|null;lastDailyAttemptDay:string|null}>;
export type ManualResult = Readonly<{status:"completed";asOf:string}|{status:"cooldown";retryAfterSeconds:number}|{status:"busy"|"disabled"|"denied"|"processing_failed"|"unconfirmed"}>;
export type StatusResult = Readonly<{status:"available";value:RefreshStatus}|{status:"disabled"|"denied"|"unavailable"}>;
export type BrowserTransport = (url:string,init:RequestInit)=>Promise<Response>;
const browserTransport:BrowserTransport=(url,init)=>fetch(url,init);
const rootPath="/api/zion-admin/intelligence";
function invalid():never {throw Error("INVALID_INTELLIGENCE_CLIENT_RESPONSE");}
function obj(v:unknown):Record<string,unknown>{if(!v||typeof v!=="object"||Array.isArray(v))return invalid();return v as Record<string,unknown>;}
function keys(v:Record<string,unknown>,expected:readonly string[]){if(Object.keys(v).length!==expected.length||!expected.every(k=>Object.prototype.hasOwnProperty.call(v,k)))invalid();}
function stamp(v:unknown):v is string {return typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v));}
function day(v:unknown):v is string {if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=new Date(v+"T00:00:00Z");return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;}
function count(v:unknown):number{if(typeof v!=="number"||!Number.isSafeInteger(v)||v<0)return invalid();return v;}
function equalScope(a:IntelligenceScope,b:IntelligenceScope){return a.kind===b.kind&&(a.kind!=="store"||(b.kind==="store"&&a.storeId===b.storeId));}
export function makeOverviewRequest(scope:unknown,period:unknown,now:Date=new Date()):OverviewRequest{
 const checkedScope=parseIntelligenceScope(scope),checkedPeriod=parseIntelligencePeriod(period);
 if(checkedPeriod.preset!=="all_time")resolveComparisonPeriod(checkedPeriod,now);else getComparisonLocalDate(now);
 return Object.freeze({scope:checkedScope,period:Object.freeze(checkedPeriod),metricIds:OVERVIEW_METRIC_IDS});
}
function validatePeriod(v:unknown,request:OverviewRequest,asOf:string,eligible:number):ComparisonPeriod|null{
 if(v===null){if(request.period.preset!=="all_time"||eligible!==0)return invalid();return null;}
 if(request.period.preset==="all_time"&&eligible===0)return invalid();
 const p=obj(v);const expected=resolveComparisonPeriod(request.period,new Date(asOf),request.period.preset==="all_time"&&day(p.startDate)?p.startDate:undefined);
 keys(p,Object.keys(expected));
 for(const k of Object.keys(expected) as (keyof ComparisonPeriod)[])if(p[k]!==expected[k])invalid();
 return Object.freeze(expected);
}
export function validateOverview(raw:unknown,request:OverviewRequest):OverviewResult{
 const r=obj(raw);keys(r,["ok","schemaVersion","timezone","scope","asOf","period","selectedStoreCount","eligibleStoreCount","excludedFutureStoreIds","receivedStores","metrics","perStore","sourceLimitations"]);
 if(r.ok!==true||r.schemaVersion!==1||r.timezone!=="America/Sao_Paulo"||!stamp(r.asOf))return invalid();
 const scope=parseIntelligenceScope(r.scope);if(!equalScope(scope,request.scope))return invalid();
 const selected=count(r.selectedStoreCount),eligible=count(r.eligibleStoreCount);
 if(eligible>selected||count(r.receivedStores)!==eligible||(scope.kind==="store"&&selected!==1))return invalid();
 if(!Array.isArray(r.perStore)||r.perStore.length!==eligible||!Array.isArray(r.excludedFutureStoreIds)||r.excludedFutureStoreIds.length!==selected-eligible)return invalid();
 const seen=new Set<string>();
 function storeId(v:unknown):string {const s=parseIntelligenceScope({kind:"store",storeId:v});if(s.kind!=="store"||seen.has(s.storeId)||(scope.kind==="store"&&scope.storeId!==s.storeId))return invalid();seen.add(s.storeId);return s.storeId;}
 for(const id of r.excludedFutureStoreIds)storeId(id);
 for(const item of r.perStore){const row=obj(item);storeId(row.storeId);}
 const period=validatePeriod(r.period,request,r.asOf,eligible);
 const values=obj(r.metrics),limitations=obj(r.sourceLimitations);keys(values,request.metricIds);
 for(const k of Object.keys(limitations))if(!request.metricIds.includes(k as IntelligenceAdditiveMetricId)||typeof limitations[k]!=="string"||!/^[A-Z0-9_]{1,100}$/.test(limitations[k] as string))invalid();
 const metrics=Object.fromEntries(request.metricIds.map(id=>{
  const item=obj(values[id]);keys(item,["metric","coverage"]);
  const metric=createIntelligenceMetric(item.metric);if(metric.value!==null&&(!Number.isSafeInteger(metric.value)||(id!=="payment_net_cents"&&metric.value<0)))invalid();
  const c=obj(item.coverage);keys(c,["eligibleStores","availableStores","partialStores","unavailableStores","numericStores"]);
  const coverage=Object.freeze({eligibleStores:count(c.eligibleStores),availableStores:count(c.availableStores),partialStores:count(c.partialStores),unavailableStores:count(c.unavailableStores),numericStores:count(c.numericStores)});
  if(coverage.eligibleStores!==eligible||coverage.availableStores+coverage.partialStores+coverage.unavailableStores!==eligible||coverage.numericStores<coverage.availableStores||coverage.numericStores>coverage.availableStores+coverage.partialStores||(metric.value===null)!==(coverage.numericStores===0)|| (metric.availability==="available")!==(eligible>0&&coverage.availableStores===eligible)||(metric.availability==="unavailable"&&coverage.partialStores>0)||(metric.availability==="partial"&&coverage.partialStores===0&&coverage.numericStores===0))invalid();
  return [id,Object.freeze({metric,coverage,sourceLimitation:(limitations[id]??null) as string|null})];
 })) as OverviewResult["metrics"];
 return Object.freeze({scope,asOf:r.asOf,period,selectedStoreCount:selected,eligibleStoreCount:eligible,metrics:Object.freeze(metrics)});
}
function options(method:"GET"|"POST",signal:AbortSignal,body?:unknown):RequestInit{return {method,credentials:"same-origin",cache:"no-store",redirect:"error",signal,...(method==="POST"?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})};}
export async function fetchOverview(request:OverviewRequest,signal:AbortSignal,transport:BrowserTransport=browserTransport):Promise<OverviewResult>{
 signal.throwIfAborted();const response=await transport(rootPath,options("POST",signal,request));if(!response.ok)throw Error("INTELLIGENCE_HTTP_"+response.status);const body=await response.json();signal.throwIfAborted();return validateOverview(body,request);
}
export function validateRefreshStatus(raw:unknown):RefreshStatus{
 const r=obj(raw);keys(r,["schemaVersion","manualEnabled","state","lastAttemptAt","lastSuccessAt","lastSuccessAsOf","lastSuccessOrigin","lastFailureAt","lastFailureCode","lastDailyAttemptDay"]);
 if(r.schemaVersion!==1||typeof r.manualEnabled!=="boolean"||!["running","expired","failed","ready","never_run"].some(s=>s===r.state))return invalid();
 for(const k of ["lastAttemptAt","lastSuccessAt","lastSuccessAsOf","lastFailureAt"])if(r[k]!==null&&!stamp(r[k]))invalid();
 if(r.lastSuccessOrigin!==null&&r.lastSuccessOrigin!=="daily"&&r.lastSuccessOrigin!=="manual")invalid();
 if(r.lastFailureCode!==null&&!["lease_expired","processing_failed","write_unconfirmed"].some(s=>s===r.lastFailureCode))invalid();
 if(r.lastDailyAttemptDay!==null&&!day(r.lastDailyAttemptDay))invalid();
 if((r.lastSuccessAt===null)!==(r.lastSuccessAsOf===null)||(r.lastSuccessAt===null)!==(r.lastSuccessOrigin===null)||(r.lastFailureAt===null)!==(r.lastFailureCode===null)||(r.state==="ready"&&r.lastSuccessAt===null)||(r.state==="failed"&&r.lastFailureAt===null))invalid();
 return Object.freeze({...r}) as RefreshStatus;
}
export async function fetchRefreshStatus(signal:AbortSignal,transport:BrowserTransport=browserTransport):Promise<StatusResult>{
 try{signal.throwIfAborted();const r=await transport(rootPath+"/refresh/status",options("GET",signal));signal.throwIfAborted();if(r.status===401||r.status===403)return {status:"denied"};const b=await r.json();signal.throwIfAborted();if(r.status===503&&b?.status==="disabled")return {status:"disabled"};if(r.status!==200)return {status:"unavailable"};return {status:"available",value:validateRefreshStatus(b)};}catch{return {status:"unavailable"};}
}
/** Call ONLY from an explicit user action. No retry, including on timeout or cancellation. */
export async function requestManualRefresh(signal:AbortSignal,transport:BrowserTransport=browserTransport):Promise<ManualResult>{
 try{signal.throwIfAborted();const r=await transport(rootPath+"/refresh",options("POST",signal,{}));signal.throwIfAborted();if(r.status===401||r.status===403)return {status:"denied"};const b=await r.json();signal.throwIfAborted();if(r.status===200&&b?.status==="completed"&&stamp(b.asOf))return {status:"completed",asOf:b.asOf};if(r.status===409&&b?.status==="busy")return {status:"busy"};if(r.status===429&&b?.status==="manual_cooldown"&&Number.isInteger(b.retryAfterSeconds)&&b.retryAfterSeconds>=1&&b.retryAfterSeconds<=900&&r.headers.get("Retry-After")===String(b.retryAfterSeconds))return {status:"cooldown",retryAfterSeconds:b.retryAfterSeconds};if(r.status===503&&b?.status==="disabled")return {status:"disabled"};if(r.status===503&&b?.status==="processing_failed")return {status:"processing_failed"};return {status:"unconfirmed"};}catch{return {status:"unconfirmed"};}
}
