import { resolveComparisonPeriod, getComparisonLocalDate, type ComparisonPeriodRequest } from "../../lib/zion-admin-comparison-engine";
import type { readInsightHistoryPage } from "../../lib/zion-admin-intelligence-insight-history-read";
import type { IntelligenceScope } from "../../lib/zion-admin-intelligence-scope";
type Result = Awaited<ReturnType<typeof readInsightHistoryPage>>;
export type HeadPage = Extract<Result,{kind:"heads"}>;
export type EventPage = Extract<Result,{kind:"events"}>;
export type Head = HeadPage["heads"][number];
export type HistoryEvent = EventPage["events"][number];
export type Presentation = Head["presentation"];
export type HistoryRange = {start:string|null;end:string};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const severities=["critical","attention","opportunity","positive"];
const nuclei=["product_usage","ai_performance","conversation_quality","commercial_performance","security","continuous_improvement","whatsapp_meta"];
function fail():never {throw new Error("INVALID_HISTORY_RESPONSE");}
function exact(v:unknown,keys:string[]):Record<string,unknown>{
 if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))fail();
 return v as Record<string,unknown>;
}
function text(v:unknown):string {if(typeof v!=="string"||!v||v.length>10000)fail();return v;}
function clock(v:unknown):string {const s=text(v);if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString()!==s.slice(0,23)+"Z")fail();return s;}
function severity(v:unknown){if(typeof v!=="string"||!severities.includes(v))fail();return v;}
function scopeId(scope:IntelligenceScope):string|null {if(scope.kind==="global")return null;if(scope.kind!=="store"||!uuid.test(scope.storeId))fail();return scope.storeId;}
function identity(v:unknown,scope:IntelligenceScope):string[] {const s=text(v);if(new TextEncoder().encode(s).length>2000)fail();let p:unknown;try{p=JSON.parse(s);}catch{fail();}if(!Array.isArray(p)||p.length!==4||p.some(x=>typeof x!=="string"||!x)||JSON.stringify(p)!==s||!nuclei.includes(p[0])||(p[2]!=="global"&&(!p[2].startsWith("store:")||!uuid.test(p[2].slice(6))))||(scope.kind==="store"&&p[2]!==`store:${scope.storeId}`))fail();return p as string[];}
function compare(a:string,b:string){const x=new TextEncoder().encode(a),y=new TextEncoder().encode(b);for(let i=0;i<Math.min(x.length,y.length);i++){if(x[i]!==y[i])return x[i]-y[i];}return x.length-y.length;}
function presentation(v:unknown,parts:string[]){const p=exact(v,["ruleId","nucleusId","state","severity","title","ruleTitle","stateLabel","severityLabel","nucleusLabel","entityLabel","temporalLabel","explanation","evidence","recommendation","limitations"]);if(p.nucleusId!==parts[0]||!/^((U|IA|Q|C|S|M|W)0[1-3])$/.test(text(p.ruleId)))fail();for(const k of ["title","ruleTitle","stateLabel","nucleusLabel","entityLabel","temporalLabel","explanation"])text(p[k]);if(p.state==="triggered"){severity(p.severity);text(p.severityLabel);text(p.recommendation);}else if(!["not_triggered","insufficient_evidence"].includes(String(p.state))||p.severity!==null||p.severityLabel!==null||p.recommendation!==null)fail();if(!Array.isArray(p.evidence)||p.evidence.length>50||!Array.isArray(p.limitations)||p.limitations.length>50)fail();for(const item of p.evidence){const e=exact(item,["label","value","unit"]);text(e.label);if(typeof e.value!=="number"||!Number.isFinite(e.value)||!["count","days","percent","milliseconds"].includes(String(e.unit)))fail();}p.limitations.forEach(text);return p;}
export function historyRange(period:ComparisonPeriodRequest,now:Date):HistoryRange {if(period.preset==="all_time")return {start:null,end:getComparisonLocalDate(now)};const r=resolveComparisonPeriod(period,now);return {start:r.startDate,end:r.endDate};}
export function filterHistoryEvents(page:EventPage,range:HistoryRange){const start=range.start;return {events:page.events.filter(e=>(start===null||e.observedDay>=start)&&e.observedDay<=range.end),next:start!==null&&page.events.some(e=>e.observedDay<start)?null:page.nextBefore};}
const historyHttpErrors: Readonly<Record<number,string>> = {401:"HISTORY_SESSION",403:"HISTORY_FORBIDDEN",400:"HISTORY_INVALID_QUERY",409:"HISTORY_CONFLICT"};
export function historyErrorMessage(error:unknown,signal?:AbortSignal):string {
 const cause=signal?.aborted?signal.reason:error;
 if(cause instanceof Error && cause.name==="TimeoutError") return "A consulta demorou mais que o esperado. Tente novamente.";
 if(cause instanceof Error && cause.name==="AbortError") return "";
 switch(cause instanceof Error?cause.message:"") {
  case "HISTORY_SESSION": return "Não foi possível confirmar sua sessão. Entre novamente para continuar.";
  case "HISTORY_FORBIDDEN": return "Sua conta não possui acesso a esta consulta.";
  case "HISTORY_INVALID_QUERY": return "A solicitação de histórico é inválida.";
  case "HISTORY_CONFLICT": return "O estado da consulta mudou. Tente novamente.";
  case "HISTORY_NETWORK": return "Não foi possível concluir a comunicação com o servidor.";
  case "INVALID_HISTORY_RESPONSE": return "Não foi possível validar os dados retornados.";
  default: return "O histórico está temporariamente indisponível.";
 }
}
async function request(params:URLSearchParams,signal:AbortSignal,fetcher:typeof fetch){
 signal.throwIfAborted();let r:Response;
 try {r=await fetcher(`/api/zion-admin/intelligence/history?${params}`,{method:"GET",credentials:"same-origin",cache:"no-store",signal});} catch {signal.throwIfAborted();throw Error("HISTORY_NETWORK");}
 signal.throwIfAborted();if(!r.ok)throw Error(historyHttpErrors[r.status]??"HISTORY_UNAVAILABLE");
 let v:unknown;try{v=await r.json();}catch{signal.throwIfAborted();fail();}signal.throwIfAborted();return v;
}
function paramsFor(kind:string,scope:IntelligenceScope){const p=new URLSearchParams({kind,limit:"50"});const id=scopeId(scope);if(id!==null)p.set("storeId",id);return p;}
export async function fetchHistoryHeads(scope:IntelligenceScope,after:string|null,signal:AbortSignal,fetcher:typeof fetch=fetch):Promise<HeadPage>{const p=paramsFor("heads",scope);if(after!==null){identity(after,scope);p.set("after",after);}const v=exact(await request(p,signal,fetcher),["ok","kind","schemaVersion","storeId","heads","nextAfterIdentity"]);if(v.ok!==true||v.kind!=="heads"||v.schemaVersion!==1||v.storeId!==scopeId(scope)||!Array.isArray(v.heads)||v.heads.length>50)fail();let last=after;for(const raw of v.heads){const h=exact(raw,["identity","scope","firstIdentifiedAt","latestObservedAt","latestObservedDay","lastTriggeredAt","lastTriggeredSeverity","lifecycle","presentation"]);const id=text(h.identity),parts=identity(id,scope);if(last!==null&&compare(last,id)>=0)fail();last=id;const s=exact(h.scope,parts[2]==="global"?["kind"]:["kind","storeId"]);if(parts[2]==="global"?s.kind!=="global":s.kind!=="store"||s.storeId!==parts[2].slice(6))fail();const first=clock(h.firstIdentifiedAt),latest=clock(h.latestObservedAt),triggered=clock(h.lastTriggeredAt);if(first>triggered||triggered>latest||h.latestObservedDay!==getComparisonLocalDate(new Date(latest)))fail();severity(h.lastTriggeredSeverity);const life=exact(h.lifecycle,["status","lastNormalizedAt","lastRecurredAt","recurrenceCount"]);if(!["active","normalized","not_applicable"].includes(String(life.status))||typeof life.recurrenceCount!=="number"||!Number.isSafeInteger(life.recurrenceCount)||life.recurrenceCount<0)fail();for(const k of ["lastNormalizedAt","lastRecurredAt"])if(life[k]!==null&&clock(life[k])>latest)fail();const pr=presentation(h.presentation,parts);if(pr.state==="triggered"&&(pr.severity!==h.lastTriggeredSeverity||triggered!==latest))fail();}if(v.nextAfterIdentity!==null&&(v.heads.length!==50||v.nextAfterIdentity!==last))fail();return v as unknown as HeadPage;}
export async function fetchHistoryEvents(scope:IntelligenceScope,id:string,before:string|null,signal:AbortSignal,fetcher:typeof fetch=fetch):Promise<EventPage>{const p=paramsFor("events",scope);const parts=identity(id,scope);p.set("identity",id);if(before!==null)p.set("before",clock(before));const v=exact(await request(p,signal,fetcher),["ok","kind","schemaVersion","storeId","identity","events","nextBefore"]);if(v.ok!==true||v.kind!=="events"||v.schemaVersion!==1||v.storeId!==scopeId(scope)||v.identity!==id||!Array.isArray(v.events)||v.events.length>50)fail();let last=before;for(const raw of v.events){const e=exact(raw,["eventKey","observedAt","observedDay","evolution","previousTriggeredSeverity","presentation"]);const at=clock(e.observedAt);if((last!==null&&at>=last)||e.eventKey!==JSON.stringify([id,at])||e.observedDay!==getComparisonLocalDate(new Date(at))||!["new","persistent","aggravated","improved","evidence_insufficient","condition_not_met","normalized","recurring"].includes(String(e.evolution)))fail();if(e.evolution==="new"){if(e.previousTriggeredSeverity!==null)fail();}else severity(e.previousTriggeredSeverity);presentation(e.presentation,parts);last=at;}if(v.nextBefore!==null&&(v.events.length!==50||v.nextBefore!==last))fail();return v as unknown as EventPage;}
