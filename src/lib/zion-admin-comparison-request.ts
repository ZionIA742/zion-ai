import type {
 ComparisonPeriod,
 ComparisonPeriodRequest,
 ComparisonPreset,
} from "./zion-admin-comparison-engine";

export const COMPARISON_BATCH_SIZE = 50;
export const COMPARISON_MAX_BODY_BYTES = 65536;

export const COMPARISON_METRIC_IDS = [
  "leads_created",
  "opportunities_created",
  "quotes_created",
  "negotiation_opportunities",
  "human_quote_customer_sends",
  "payment_confirmed_cents",
  "payment_reversed_cents",
  "payment_net_cents",
  "sales_ai_messages",
  "sales_ai_conversations",
  "customer_audio_messages",
  "whatsapp_provider_accepted",
  "whatsapp_delivered",
  "whatsapp_read",
  "ai_quotes_prepared",
  "assistant_messages",
  "assistant_incoming_messages",
  "assistant_reports_generated",
  "assistant_external_notifications_sent",
  "operational_tasks_created",
  "operational_tasks_resolved",
  "whatsapp_events_received",
  "appointments_created",
  "technical_visit_records_created",
  "installation_records_created",
  "appointments_completion_recorded",
  "diagnostic_occurrences",
  "diagnostic_incidents",
  "backend_occurrences",
  "browser_occurrences",
  "ai_diagnostic_occurrences",
  "ai_runs_recorded",
  "ai_runs_with_cost",
  "ai_cost_usd",
  "ai_tokens_total",
  "quotes_sent_recorded",
  "contracts_completed",
  "settlement_satisfied_opportunities",
  "settlement_reopened_opportunities",
  "human_takeover_events",
  "human_takeover_conversations",
  "whatsapp_customer_messages_received",
  "ai_runs_succeeded",
  "ai_runs_failed",
  "ai_execution_latency_ms",
  "ai_execution_latency_samples",
  "appointments_held",
  "technical_visits_held",
  "installations_held",
  "appointments_held_with_followup",
  "technical_visits_fully_completed",
  "installations_fully_completed",
  "assistant_external_notification_failures",
  "whatsapp_diagnostic_occurrences",
  "operational_diagnostic_occurrences",
  "sales_completed",
  "sales_revenue_cents",
  "average_ticket_cents",
  "commercial_conversion_rate",
  "sales_ai_response_time_ms",
  "sales_ai_execution_latency_ms",
  "whatsapp_send_failures",
  "historical_pending_tasks",
  "ai_cost_per_service_usd"
] as const;

export type ComparisonMetricId =
 typeof COMPARISON_METRIC_IDS[number];

export type ComparisonSelection = {
 storeId: string;
 period: ComparisonPeriodRequest;
};

export type ComparisonRequest = {
 cells: ComparisonSelection[];
 metricIds: ComparisonMetricId[];
 asOf: string;
};

export type ResolvedComparisonCell = {
 storeId: string;
 organizationId: string;
 period: ComparisonPeriod;
};

const allowedMetrics = new Set<string>(
 COMPARISON_METRIC_IDS
);

const uuidPattern =
 /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const datePattern =
 /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

const isoPattern =
 /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/;

function fail(): never {
 throw new Error("INVALID_COMPARISON_REQUEST");
}

function invalidResponse(): never {
 throw new Error("INVALID_COMPARISON_RESPONSE");
}

function object(
 value: unknown
): value is Record<string,unknown> {
 return (
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value)
 );
}

function keys(
 value: Record<string,unknown>,
 allowed: string[],
 required: string[]
): boolean {
 return (
  Object.keys(value).every(k=>allowed.includes(k)) &&
  required.every(k=>
   Object.prototype.hasOwnProperty.call(value,k)
  )
 );
}

function validDate(value: unknown): value is string {
 if(typeof value !== "string" || !datePattern.test(value)){
  return false;
 }

 const parsed = new Date(value+"T00:00:00Z");

 return (
  !value.startsWith("0000") &&
  Number.isFinite(parsed.getTime()) &&
  parsed.toISOString().slice(0,10) === value
 );
}

export function parseComparisonRequest(
 input: unknown,
 presets: readonly ComparisonPreset[],
 now: Date
): ComparisonRequest {

 if(
  !object(input) ||
  !keys(input,["cells","metricIds","asOf"],["cells","metricIds"])
 ){
  return fail();
 }

 if(
  !Array.isArray(input.cells) ||
  input.cells.length < 1 ||
  input.cells.length > COMPARISON_BATCH_SIZE ||
  !Array.isArray(input.metricIds) ||
  input.metricIds.length < 1 ||
  input.metricIds.length > allowedMetrics.size
 ){
  return fail();
 }

 const metricIds: ComparisonMetricId[] = [];

 for(const value of input.metricIds){
  if(
   typeof value !== "string" ||
   !allowedMetrics.has(value) ||
   metricIds.includes(value as ComparisonMetricId)
  ){
   return fail();
  }

  metricIds.push(value as ComparisonMetricId);
 }

 if(!Number.isFinite(now.getTime())){
  return fail();
 }

 let asOf = now.toISOString();

 if(input.asOf !== undefined){

  if(
   typeof input.asOf !== "string" ||
   !isoPattern.test(input.asOf)
  ){
   return fail();
  }

  const parsed = new Date(input.asOf);

  if(
   !Number.isFinite(parsed.getTime()) ||
   parsed.toISOString() !== input.asOf ||
   parsed.getTime() > now.getTime()
  ){
   return fail();
  }

  asOf = parsed.toISOString();
 }

 const cells: ComparisonSelection[] = [];
 const identities = new Set<string>();

 for(const cell of input.cells){

  if(
   !object(cell) ||
   !keys(cell,["storeId","period"],["storeId","period"]) ||
   typeof cell.storeId !== "string" ||
   !uuidPattern.test(cell.storeId) ||
   !object(cell.period)
  ){
   return fail();
  }

  const storeId = cell.storeId.toLowerCase();
  const period = cell.period;

  if(
   !keys(period,["preset","startDate","endDate"],["preset"]) ||
   typeof period.preset !== "string" ||
   !presets.includes(period.preset as ComparisonPreset)
  ){
   return fail();
  }

  const preset = period.preset as ComparisonPreset;

  let selection: ComparisonPeriodRequest;

  if(preset === "custom"){

   if(
    !validDate(period.startDate) ||
    !validDate(period.endDate) ||
    period.startDate > period.endDate
   ){
    return fail();
   }

   selection = {
    preset,
    startDate:period.startDate,
    endDate:period.endDate,
   };

  }else{

   if(
    "startDate" in period ||
    "endDate" in period
   ){
    return fail();
   }

   selection = {preset};
  }

  const identity = JSON.stringify([
   storeId,
   selection.preset,
   selection.startDate ?? null,
   selection.endDate ?? null,
  ]);

  if(identities.has(identity)){
   return fail();
  }

  identities.add(identity);

  cells.push({
   storeId,
   period:selection,
  });
 }

 return {cells,metricIds,asOf};
}

export async function readComparisonBody(
 request: Request
): Promise<unknown> {

 const contentType =
  request.headers.get("content-type") || "";

 if(
  contentType.split(";")[0].trim().toLowerCase()
   !== "application/json" ||
  !request.body
 ){
  return fail();
 }

 const reader = request.body.getReader();
 const decoder = new TextDecoder("utf-8",{fatal:true});

 let bytes = 0;
 let raw = "";

 try {

  while(true){

   const part = await reader.read();

   if(part.done) break;

   bytes += part.value.byteLength;

   if(bytes > COMPARISON_MAX_BODY_BYTES){
    await reader.cancel().catch(()=>undefined);
    return fail();
   }

   raw += decoder.decode(part.value,{stream:true});
  }

  raw += decoder.decode();

  return JSON.parse(raw);

 }catch{
  return fail();
 }finally{
  reader.releaseLock();
 }
}

export function validateComparisonResponse(
 input: unknown,
 expected: ResolvedComparisonCell[],
 metricIds: ComparisonMetricId[],
 asOf: string
){

 if(
  !object(input) ||
  input.schemaVersion !== 1 ||
  input.timezone !== "America/Sao_Paulo" ||
  typeof input.asOf !== "string" ||
  Date.parse(input.asOf) !== Date.parse(asOf) ||
  !Array.isArray(input.cells) ||
  input.cells.length !== expected.length
 ){
  return invalidResponse();
 }

 const cells = expected.map((cell,index)=>{

  const row: unknown = (input.cells as unknown[])[index];

  if(
   !object(row) ||
   row.storeId !== cell.storeId ||
   row.organizationId !== cell.organizationId ||
   row.startDate !== cell.period.startDate ||
   row.endDateExclusive !== cell.period.endDateExclusive ||
   typeof row.observedFrom !== "string" ||
   typeof row.observedUntil !== "string" ||
   !Number.isFinite(Date.parse(row.observedFrom)) ||
   !Number.isFinite(Date.parse(row.observedUntil)) ||
   Date.parse(row.observedUntil) > Date.parse(asOf) ||
   !object(row.metrics)
  ){
   return invalidResponse();
  }

  const sourceMetrics = row.metrics;

  if(Object.keys(sourceMetrics).length !== metricIds.length){
   return invalidResponse();
  }

  const metrics = Object.fromEntries(
   metricIds.map(id=>{

    const metric = sourceMetrics[id];

    if(
     !object(metric) ||
     !keys(
      metric,
      ["value","availability","reason"],
      ["value","availability","reason"]
     ) ||
     (
      metric.availability !== "available" &&
      metric.availability !== "partial" &&
      metric.availability !== "unavailable"
     ) ||
     (
      metric.value !== null &&
      (
       typeof metric.value !== "number" ||
       !Number.isFinite(metric.value) ||
       Math.abs(metric.value) > Number.MAX_SAFE_INTEGER
      )
     ) ||
     (
      metric.availability === "unavailable" &&
      metric.value !== null
     ) ||
     (
      metric.availability === "available" &&
      metric.value === null
     ) ||
     (
      metric.reason !== null &&
      (
       typeof metric.reason !== "string" ||
       !/^[A-Z0-9_]{1,100}$/.test(metric.reason)
      )
     )
    ){
     return invalidResponse();
    }

    return [id,{
     value:metric.value,
     availability:metric.availability,
     reason:metric.reason,
    }];
   })
  );

  return {
   storeId:cell.storeId,
   organizationId:cell.organizationId,
   period:cell.period,
   observedFrom:row.observedFrom,
   observedUntil:row.observedUntil,
   metrics,
  };
 });

 return {
  schemaVersion:1,
  timezone:"America/Sao_Paulo",
  asOf,
  cells,
 };
}
