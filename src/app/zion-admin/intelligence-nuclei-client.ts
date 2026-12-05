import { resolveComparisonPeriod, getComparisonLocalDate, type ComparisonPeriod, type ComparisonPeriodRequest } from "../../lib/zion-admin-comparison-engine";
import { parseIntelligenceScope, type IntelligenceScope } from "../../lib/zion-admin-intelligence-scope";
import { parseIntelligencePeriod } from "../../lib/zion-admin-intelligence-period";
import type { BrowserTransport } from "./intelligence-client";

export const NUCLEUS_ROUTES = Object.freeze({
  "product-usage": "product_usage",
  "ai-performance": "ai_performance",
  "conversation-quality": "conversation_quality",
  "commercial-performance": "commercial_performance",
  security: "security",
  "continuous-improvement": "continuous_improvement",
  "whatsapp-meta": "whatsapp_meta",
} as const);
export type NucleusTab = keyof typeof NUCLEUS_ROUTES;
export type NucleusRequest = Readonly<{scope: IntelligenceScope; period: ComparisonPeriodRequest}>;
// Nested analytical data remains unknown until the dedicated presentation adapter validates it.
export type NucleusEnvelope = Readonly<{tab:NucleusTab;scope:IntelligenceScope;asOf:string;period:ComparisonPeriod|null;selectedStoreCount:number;eligibleStoreCount:number;projection:Readonly<Record<string,unknown>>}>;
const common = ["ok","schemaVersion","nucleusId","scope","asOf","period"];
const population = ["selectedStoreCount","eligibleStoreCount","observedPopulation","excludedFutureStoreIds","outsideObservationStores"];
const analysis = ["canonicalMetrics","canonicalSourceLimitations","sourcePolicy","global","perStore"];
const current = ["currentObservedAt","currentObservedPopulation"];
const expected: Record<NucleusTab,readonly string[]> = {
  "product-usage":[...common,...population,"coveragePolicy","features","documentProduction"],
  "ai-performance":[...common,...population,...analysis],
  "conversation-quality":[...common,...population,...analysis,...current],
  "commercial-performance":[...common,...population,...analysis,...current,"deferredMetrics"],
  security:[...common,...population,...analysis,...current,"globalOnlyAudit","organizationMemberships","deferredMetrics"],
  "continuous-improvement":[...common,...population,...analysis,...current,"globalOnlyDiagnostics","capturePipeline","deferredMetrics"],
  "whatsapp-meta":[...common,"timezone","currentObservedAt","population","global","perStore","globalOnlyWebhooks","currentStoreBreadth","canonicalMetrics","canonicalSourceLimitations","comparisonMetricIds","comparisonSourceLimitations","deferredMetrics","policy"],
};
const features = ["crm","follow_up","quotes","contracts","documents","catalog","sales_ai","assistant_ai","agenda","whatsapp","commercial_finance"] as const;
function invalid():never {throw Error("INVALID_NUCLEUS_ENVELOPE");}
function record(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))return invalid();return value as Record<string,unknown>;}
function exact(value:Record<string,unknown>,keys:readonly string[]){if(Object.keys(value).length!==keys.length||!keys.every(k=>Object.prototype.hasOwnProperty.call(value,k)))invalid();}
function array(value:unknown):unknown[]{if(!Array.isArray(value))return invalid();return value;}
function count(value:unknown):number{if(typeof value!=="number"||!Number.isSafeInteger(value)||value<0)return invalid();return value;}
function clock(value:unknown):string{if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!Number.isFinite(Date.parse(value)))return invalid();return value;}
function storeId(value:unknown):string{const s=parseIntelligenceScope({kind:"store",storeId:value});if(s.kind!=="store")return invalid();return s.storeId;}
function scopeEqual(a:IntelligenceScope,b:IntelligenceScope){return a.kind===b.kind&&(a.kind!=="store"||(b.kind==="store"&&a.storeId===b.storeId));}
export function isNucleusTab(value:unknown):value is NucleusTab{return typeof value==="string"&&Object.prototype.hasOwnProperty.call(NUCLEUS_ROUTES,value);}
export function makeNucleusRequest(scope:unknown,period:unknown,now:Date=new Date()):NucleusRequest{
  const s=parseIntelligenceScope(scope),p=parseIntelligencePeriod(period);
  if(p.preset==="all_time")getComparisonLocalDate(now);else resolveComparisonPeriod(p,now);
  return Object.freeze({scope:s,period:Object.freeze(p)});
}
function checkedPeriod(value:unknown,request:NucleusRequest,asOf:string,eligible:number):ComparisonPeriod|null{
  if(value===null){if(request.period.preset!=="all_time"||eligible!==0)return invalid();return null;}
  if(request.period.preset==="all_time"&&eligible===0)return invalid();
  const raw=record(value);
  const start=raw.startDate;
  if(typeof start!=="string")return invalid();
  const canonical=resolveComparisonPeriod(request.period,new Date(asOf),request.period.preset==="all_time"?start:undefined);
  exact(raw,Object.keys(canonical));
  for(const key of Object.keys(canonical) as (keyof ComparisonPeriod)[])if(raw[key]!==canonical[key])invalid();
  return Object.freeze(canonical);
}
function validateRows(value:unknown,eligible:number,excluded:Set<string>,scope:IntelligenceScope):string[]{
  const rows=array(value),seen=new Set<string>();if(rows.length!==eligible)return invalid();
  for(const item of rows){const row=record(item),id=storeId(row.storeId);if(seen.has(id)||excluded.has(id)||(scope.kind==="store"&&id!==scope.storeId))return invalid();seen.add(id);}
  return [...seen].sort();
}
export function validateNucleusEnvelope(tab:NucleusTab,request:NucleusRequest,raw:unknown):NucleusEnvelope{
  if(!isNucleusTab(tab))return invalid();
  const r=record(raw);exact(r,expected[tab]);
  if(r.ok!==true||r.schemaVersion!==1||r.nucleusId!==NUCLEUS_ROUTES[tab])return invalid();
  const scope=parseIntelligenceScope(r.scope);if(!scopeEqual(scope,request.scope))return invalid();
  const asOf=clock(r.asOf);
  let selected:number,eligible:number,excludedValues:unknown;
  if(tab==="whatsapp-meta"){
    if(r.timezone!=="America/Sao_Paulo")return invalid();
    const p=record(r.population);exact(p,["selectedStores","eligibleStores","observedHistoricalStores","observedRecoveryStores","excludedFutureStoreIds"]);
    selected=count(p.selectedStores);eligible=count(p.eligibleStores);excludedValues=p.excludedFutureStoreIds;
    if(count(p.observedHistoricalStores)>eligible||count(p.observedRecoveryStores)>eligible)return invalid();
  }else{
    selected=count(r.selectedStoreCount);eligible=count(r.eligibleStoreCount);excludedValues=r.excludedFutureStoreIds;
    if(count(r.observedPopulation)+count(r.outsideObservationStores)!==eligible)return invalid();
    if(current.every(k=>Object.prototype.hasOwnProperty.call(r,k))&&count(r.currentObservedPopulation)!==eligible)return invalid();
  }
  if(eligible>selected||(scope.kind==="store"&&selected!==1))return invalid();
  const excluded=new Set<string>();for(const v of array(excludedValues)){const id=storeId(v);if(excluded.has(id)||(scope.kind==="store"&&id!==scope.storeId))return invalid();excluded.add(id);}
  if(excluded.size!==selected-eligible)return invalid();
  const period=checkedPeriod(r.period,request,asOf,eligible);
  if(Object.prototype.hasOwnProperty.call(r,"currentObservedAt"))clock(r.currentObservedAt);
  if(tab==="product-usage"){
    const rows=array(r.features),ids=new Set<string>();let previous:string[]|null=null;
    if(rows.length!==features.length||r.coveragePolicy!=="RECORDED_OPERATIONAL_EVIDENCE_ONLY")return invalid();
    for(const item of rows){const feature=record(item),id=feature.featureId;if(typeof id!=="string"||!features.some(x=>x===id)||ids.has(id))return invalid();ids.add(id);
      const stores=validateRows(feature.stores,eligible,excluded,scope);if(previous&&JSON.stringify(previous)!==JSON.stringify(stores))return invalid();previous=stores;}
    const docs=record(r.documentProduction);if(docs.evidenceKind!=="pdf_production_only"||docs.provesDocumentsInterfaceUsage!==false)return invalid();array(docs.signals);
  }else{
    record(r.global);record(r.canonicalMetrics);record(r.canonicalSourceLimitations);validateRows(r.perStore,eligible,excluded,scope);
  }
  return Object.freeze({tab,scope,asOf,period,selectedStoreCount:selected,eligibleStoreCount:eligible,projection:Object.freeze(r)});
}
export async function fetchNucleus(tab:NucleusTab,request:NucleusRequest,signal:AbortSignal,transport:BrowserTransport=(url,init)=>fetch(url,init)):Promise<NucleusEnvelope>{
  if(!isNucleusTab(tab))return invalid();
  const raw=record(request);exact(raw,["scope","period"]);
  const checked=makeNucleusRequest(request.scope,request.period);
  signal.throwIfAborted();
  const response=await transport("/api/zion-admin/intelligence/"+tab,{method:"POST",credentials:"same-origin",cache:"no-store",redirect:"error",signal,headers:{"Content-Type":"application/json"},body:JSON.stringify(checked)});
  signal.throwIfAborted();if(!response.ok)throw Error("INTELLIGENCE_HTTP_"+response.status);
  const body:unknown=await response.json();signal.throwIfAborted();return validateNucleusEnvelope(tab,checked,body);
}
