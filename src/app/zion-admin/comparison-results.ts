import type {
 ComparisonPeriod,
} from "../../lib/zion-admin-comparison-engine";

import type {
 ComparisonMetricId,
 ComparisonSelection,
} from "../../lib/zion-admin-comparison-request";

import type {
 ComparisonMetricDefinition,
} from "./comparison-metrics";

export type ComparisonDatum = {
 value: number | null;
 availability: "available" | "partial" | "unavailable";
 reason: string | null;
};

export type ComparisonResultCell = {
 storeId: string;
 organizationId: string;
 period: ComparisonPeriod;
 observedFrom: string;
 observedUntil: string;
 metrics: Record<string,ComparisonDatum>;
};

export type ComparisonResult = {
 schemaVersion: 1;
 timezone: "America/Sao_Paulo";
 asOf: string;
 cells: ComparisonResultCell[];
};

export type ComparisonTimelineBucket = {
 cellIndex: number;
 startDate: string;
 endDate: string;
 selection: ComparisonSelection;
};

export type ComparisonTimelinePoint = {
 startDate: string;
 endDate: string;
 metrics: Record<string,ComparisonDatum>;
};

export type ComparisonTimeline =
 Record<number,ComparisonTimelinePoint[]>;

const DAY = 86400000;

export function unavailableDatum(): ComparisonDatum {
 return {
  value:null,
  availability:"unavailable",
  reason:"NO_DATA",
 };
}

export function readMetric(
 cell: ComparisonResultCell,
 id: ComparisonMetricId
): ComparisonDatum {
 return cell.metrics[id] ?? unavailableDatum();
}

export function confirmedNumber(
 datum: ComparisonDatum
): number | null {

 if(
  datum.availability!=="available" ||
  typeof datum.value!=="number" ||
  !Number.isFinite(datum.value)
 ){
  return null;
 }

 return datum.value;
}

export function capturedOnly(
 datum: ComparisonDatum
): boolean {
 return datum.reason==="CAPTURED_INCIDENTS_ONLY";
}

export function relativeDifference(
 current: ComparisonDatum,
 reference: ComparisonDatum
): number | null {

 if(capturedOnly(current) || capturedOnly(reference)){
  return null;
 }

 const value=confirmedNumber(current);
 const baseline=confirmedNumber(reference);

 if(value===null || baseline===null || baseline<=0){
  return null;
 }

 const result=((value-baseline)/baseline)*100;

 return Number.isFinite(result)?result:null;
}

export function percentagePointDifference(
 current: ComparisonDatum,
 reference: ComparisonDatum
): number | null {

 const value=confirmedNumber(current);
 const baseline=confirmedNumber(reference);

 if(
  value===null || baseline===null ||
  value<0 || value>100 ||
  baseline<0 || baseline>100
 ){
  return null;
 }

 return value-baseline;
}

function localMidnightDate(value: string): string | null {

 const date=new Date(value);

 if(!Number.isFinite(date.getTime())) return null;

 const parts=new Intl.DateTimeFormat("en-CA",{
  timeZone:"America/Sao_Paulo",
  year:"numeric",
  month:"2-digit",
  day:"2-digit",
  hour:"2-digit",
  minute:"2-digit",
  second:"2-digit",
  hourCycle:"h23",
 }).formatToParts(date);

 const part=(name:string)=>
  parts.find(p=>p.type===name)?.value;

 if(
  part("hour")!=="00" ||
  part("minute")!=="00" ||
  part("second")!=="00" ||
  date.getUTCMilliseconds()!==0
 ){
  return null;
 }

 return [
  part("year"),part("month"),part("day")
 ].join("-");
}

export function dailyMean(
 cell: ComparisonResultCell,
 definition: ComparisonMetricDefinition
): number | null {

 const datum=readMetric(cell,definition.id);
 const value=confirmedNumber(datum);

 if(
  !definition.dailyAverage ||
  value===null ||
  capturedOnly(datum) ||
  cell.period.includesCurrentDay ||
  !Number.isInteger(cell.period.days) ||
  cell.period.days<=0 ||
  localMidnightDate(cell.observedFrom)!==cell.period.startDate ||
  localMidnightDate(cell.observedUntil)!==cell.period.endDateExclusive
 ){
  return null;
 }

 return value/cell.period.days;
}

export function formatMetricValue(
 definition: ComparisonMetricDefinition,
 value: number | null
): string {

 if(value===null || !Number.isFinite(value)){
  return "\u2014";
 }

 if(definition.unit==="brl_cents"){
  return new Intl.NumberFormat("pt-BR",{
   style:"currency",
   currency:"BRL",
  }).format(value/100);
 }

 if(definition.unit==="usd"){
  return new Intl.NumberFormat("pt-BR",{
   style:"currency",
   currency:"USD",
   minimumFractionDigits:2,
   maximumFractionDigits:6,
  }).format(value);
 }

 const displayed=definition.unit==="ms"
  ?value/1000
  :value;

 const number=new Intl.NumberFormat("pt-BR",{
  maximumFractionDigits:definition.unit==="ms"?3:2,
 }).format(displayed);

 if(definition.unit==="ms") return number+" s";
 if(definition.unit==="percent") return number+"%";

 return number;
}

export function formatDifference(
 value:number|null,
 unit:"percent"|"points"="percent"
): string {

 if(value===null || !Number.isFinite(value)){
  return "\u2014";
 }

 const number=new Intl.NumberFormat("pt-BR",{
  maximumFractionDigits:2,
  signDisplay:"exceptZero",
 }).format(value);

 return number+(unit==="points"?" p.p.":"%");
}

export function formatCalendarDate(value:string):string {
 const parts=value.split("-");
 return parts.length===3
  ?[parts[2],parts[1],parts[0]].join("/")
  :value;
}

export function metricStatus(datum:ComparisonDatum):string {

 if(datum.availability==="unavailable"){
  return "Indispon\u00edvel";
 }

 if(datum.availability==="partial"){
  return "Parcial";
 }

 if(capturedOnly(datum)){
  return "Cobertura hist\u00f3rica n\u00e3o comprovada";
 }

 return "Registro dispon\u00edvel";
}

export function barDomain(
 values:readonly (number|null)[]
):{min:number;max:number} {

 const numbers=values.filter(
  (v):v is number=>v!==null && Number.isFinite(v)
 );

 const min=Math.min(0,...numbers);
 const max=Math.max(0,...numbers);

 return {min,max:max===min?min+1:max};
}

export function buildTimelineBuckets(
 cells:readonly ComparisonResultCell[],
 targetBuckets=24
): ComparisonTimelineBucket[] {

 if(
  !Number.isInteger(targetBuckets) ||
  targetBuckets<1 ||
  targetBuckets>50
 ){
  throw new Error("INVALID_TIMELINE_BUCKET_COUNT");
 }

 const result:ComparisonTimelineBucket[]=[];

 cells.forEach((cell,cellIndex)=>{

  const start=Date.parse(
   cell.period.startDate+"T00:00:00Z"
  );

  const end=Date.parse(
   cell.period.endDateExclusive+"T00:00:00Z"
  );

  const days=(end-start)/DAY;

  if(!Number.isInteger(days) || days<=0){
   throw new Error("INVALID_TIMELINE_PERIOD");
  }

  const step=Math.max(
   1,Math.ceil(days/targetBuckets)
  );

  for(let offset=0;offset<days;offset+=step){

   const startDate=new Date(
    start+offset*DAY
   ).toISOString().slice(0,10);

   const endDate=new Date(
    start+(Math.min(days,offset+step)-1)*DAY
   ).toISOString().slice(0,10);

   result.push({
    cellIndex,startDate,endDate,
    selection:{
     storeId:cell.storeId,
     period:{
      preset:"custom",
      startDate,
      endDate,
     },
    },
   });
  }
 });

 return result;
}

export function timelineSegments(
 values:readonly (number|null)[]
): {index:number;value:number}[][] {

 const result:{index:number;value:number}[][]=[];
 let current:{index:number;value:number}[]=[];

 values.forEach((value,index)=>{

  if(value===null || !Number.isFinite(value)){

   if(current.length) result.push(current);
   current=[];

  }else{
   current.push({index,value});
  }
 });

 if(current.length) result.push(current);

 return result;
}
