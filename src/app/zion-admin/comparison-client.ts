import type {
 ComparisonSelection,
 ComparisonMetricId,
} from "../../lib/zion-admin-comparison-request";

import type {
 ComparisonResult,
 ComparisonResultCell,
 ComparisonTimelineBucket,
 ComparisonTimeline,
} from "./comparison-results";

export const CLIENT_BATCH_SIZE=20;

export type ComparisonBatchRequest={
 cells:ComparisonSelection[];
 metricIds:ComparisonMetricId[];
 asOf?:string;
};

export type ComparisonTransport=(
 request:ComparisonBatchRequest,
 signal:AbortSignal
)=>Promise<unknown>;

function fail():never{
 throw new Error("INVALID_COMPARISON_BATCH");
}

function object(
 value:unknown
):value is Record<string,unknown>{
 return typeof value==="object" &&
  value!==null && !Array.isArray(value);
}

function validDate(value:unknown):value is string{
 if(
  typeof value!=="string" ||
  !/^\d{4}-\d{2}-\d{2}$/.test(value)
 ) return false;

 const date=new Date(value+"T00:00:00Z");

 return Number.isFinite(date.getTime()) &&
  date.toISOString().slice(0,10)===value;
}

function validClock(value:unknown):value is string{
 if(typeof value!=="string") return false;
 const date=new Date(value);

 return Number.isFinite(date.getTime()) &&
  date.toISOString()===value;
}

export async function postComparison(
 body:ComparisonBatchRequest,
 signal:AbortSignal
):Promise<unknown>{

 const response=await fetch(
  "/api/zion-admin/comparisons",
  {
   method:"POST",
   credentials:"same-origin",
   cache:"no-store",
   headers:{
    "Content-Type":"application/json",
   },
   body:JSON.stringify(body),
   signal,
  }
 );

 if(!response.ok){
  throw new Error(
   "COMPARISON_HTTP_"+response.status
  );
 }

 return response.json();
}

export function validateBatch(
 input:unknown,
 requested:ComparisonBatchRequest
):ComparisonResult{

 if(
  !object(input) ||
  input.ok!==true ||
  input.schemaVersion!==1 ||
  input.timezone!=="America/Sao_Paulo" ||
  !validClock(input.asOf) ||
  (requested.asOf!==undefined &&
   requested.asOf!==input.asOf) ||
  !Array.isArray(input.cells) ||
  input.cells.length!==requested.cells.length
 ) return fail();

 const rows=input.cells as unknown[];

 rows.forEach((row,index)=>{

  const selection=requested.cells[index];

  if(
   !object(row) ||
   row.storeId!==selection.storeId ||
   typeof row.organizationId!=="string" ||
   !object(row.period) ||
   row.period.preset!==selection.period.preset ||
   !validDate(row.period.startDate) ||
   !validDate(row.period.endDate) ||
   !validDate(row.period.endDateExclusive) ||
   row.period.startDate>row.period.endDate ||
   row.period.endDate>=row.period.endDateExclusive ||
   row.period.asOf!==input.asOf ||
   typeof row.observedFrom!=="string" ||
   typeof row.observedUntil!=="string" ||
   !Number.isFinite(Date.parse(row.observedFrom)) ||
   !Number.isFinite(Date.parse(row.observedUntil)) ||
   Date.parse(row.observedUntil)>
    Date.parse(input.asOf as string) ||
   !object(row.metrics)
  ) return fail();

  if(selection.period.preset==="custom" && (
   row.period.startDate!==selection.period.startDate ||
   row.period.endDate!==selection.period.endDate
  )) return fail();

  const metrics=row.metrics;

  if(
   Object.keys(metrics).length!==
    requested.metricIds.length
  ) return fail();

  for(const id of requested.metricIds){

   const metric=metrics[id];

   if(
    !object(metric) ||
    !["available","partial","unavailable"].includes(
     String(metric.availability)
    ) ||
    (
     metric.value!==null &&
     (
      typeof metric.value!=="number" ||
      !Number.isFinite(metric.value)
     )
    ) ||
    (
     metric.availability==="unavailable" &&
     metric.value!==null
    ) ||
    (
     metric.availability==="available" &&
     metric.value===null
    ) ||
    (
     metric.reason!==null &&
     typeof metric.reason!=="string"
    )
   ) return fail();
  }
 });

 return {
  schemaVersion:1,
  timezone:"America/Sao_Paulo",
  asOf:input.asOf,
  cells:rows as ComparisonResultCell[],
 };
}

export async function runComparisonBatches(
 cells:ComparisonSelection[],
 metricIds:ComparisonMetricId[],
 signal:AbortSignal,
 transport:ComparisonTransport=postComparison,
 onProgress?:(completed:number,total:number)=>void,
 fixedAsOf?:string
):Promise<ComparisonResult>{

 if(!cells.length || !metricIds.length){
  return fail();
 }

 let asOf=fixedAsOf;

 const results:ComparisonResultCell[]=[];
 const identities=new Set<string>();

 for(
  let offset=0;
  offset<cells.length;
  offset+=CLIENT_BATCH_SIZE
 ){

  signal.throwIfAborted();

  const request:ComparisonBatchRequest={
   cells:cells.slice(
    offset,offset+CLIENT_BATCH_SIZE
   ),
   metricIds,
   ...(asOf?{asOf}:{}),
  };

  const response=validateBatch(
   await transport(request,signal),
   request
  );

  signal.throwIfAborted();

  asOf=response.asOf;

  for(const row of response.cells){

   const identity=JSON.stringify([
    row.storeId,
    row.period.startDate,
    row.period.endDateExclusive,
   ]);

   if(identities.has(identity)){
    return fail();
   }

   identities.add(identity);
   results.push(row);
  }

  onProgress?.(results.length,cells.length);
 }

 if(!asOf) return fail();

 return {
  schemaVersion:1,
  timezone:"America/Sao_Paulo",
  asOf,
  cells:results,
 };
}

export function timelineBucketKey(
 bucket:ComparisonTimelineBucket
):string{

 return JSON.stringify([
  bucket.selection.storeId,
  bucket.startDate,
  bucket.endDate,
 ]);
}

export async function runComparisonTimeline(
 buckets:ComparisonTimelineBucket[],
 metricIds:ComparisonMetricId[],
 asOf:string,
 signal:AbortSignal,
 transport:ComparisonTransport=postComparison,
 onProgress?:(completed:number,total:number)=>void
):Promise<ComparisonTimeline>{

 const unique=new Map<
  string,ComparisonTimelineBucket
 >();

 for(const bucket of buckets){
  unique.set(timelineBucketKey(bucket),bucket);
 }

 const planned=[...unique.values()];

 const result=await runComparisonBatches(
  planned.map(bucket=>bucket.selection),
  metricIds,
  signal,
  transport,
  onProgress,
  asOf
 );

 const indexed=new Map(
  planned.map((bucket,index)=>[
   timelineBucketKey(bucket),
   result.cells[index],
  ])
 );

 const timeline:ComparisonTimeline={};

 for(const bucket of buckets){

  const row=indexed.get(
   timelineBucketKey(bucket)
  );

  if(!row) return fail();

  (timeline[bucket.cellIndex]??=[]).push({
   startDate:bucket.startDate,
   endDate:bucket.endDate,
   metrics:row.metrics,
  });
 }

 return timeline;
}

export type ExportField=string|number|null;

function safeText(value:string):string{

 if(/^[\s\uFEFF]*[=+\-@]/.test(value) ||
    /^[\t\r\n]/.test(value)){
  return "'"+value;
 }

 return value;
}

export function csvField(value:ExportField):string{

 if(value===null) return '""';

 const text=typeof value==="number"
  ?String(value)
  :safeText(value);

 return '"'+text.replace(/"/g,'""')+'"';
}

export function encodeComparisonCsv(
 rows:ExportField[][]
):string{

 return "\uFEFF"+rows.map(
  row=>row.map(csvField).join(";")
 ).join("\r\n");
}

export function encodeComparisonText(
 rows:ExportField[][]
):string{

 return rows.map(row=>row.map(value=>{

  if(value===null) return "";

  return String(value).replace(
   /[\t\r\n]+/g," "
  );

 }).join("\t")).join("\n");
}

export function makeComparisonExportRows(
 result:ComparisonResult,
 metricIds:ComparisonMetricId[],
 describe:(id:ComparisonMetricId)=>{
  label:string;
  unit:string;
 },
 storeLabel:(id:string)=>string
):ExportField[][]{

 const rows:ExportField[][]=[[
  "Loja",
  "ID da loja",
  "ID da organizacao",
  "Inicio do periodo",
  "Fim do periodo",
  "Dias selecionados",
  "Observado desde",
  "Observado ate",
  "Indicador",
  "ID do indicador",
  "Unidade original",
  "Valor registrado",
  "Disponibilidade",
  "Motivo",
  "Corte da consulta",
  "Fuso horario",
 ]];

 for(const cell of result.cells){

  for(const id of metricIds){

   const definition=describe(id);

   const metric=cell.metrics[id];

   rows.push([
    storeLabel(cell.storeId),
    cell.storeId,
    cell.organizationId,
    cell.period.startDate,
    cell.period.endDate,
    cell.period.days,
    cell.observedFrom,
    cell.observedUntil,
    definition.label,
    id,
    definition.unit,
    metric?.availability==="unavailable"
     ?null
     :metric?.value??null,
    metric?.availability??"unavailable",
    metric?.reason??null,
    result.asOf,
    result.timezone,
   ]);
  }
 }

 return rows;
}
