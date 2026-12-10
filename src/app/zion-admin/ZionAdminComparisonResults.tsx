"use client";

import {useState} from "react";

import type {
 ComparisonMetricId,
} from "@/lib/zion-admin-comparison-request";

import {
 getComparisonMetricDefinition,
 type ComparisonMetricDefinition,
} from "./comparison-metrics";

import type {
 ComparisonStoreOption,
} from "./comparison-selection";

import {
 readMetric,
 confirmedNumber,
 capturedOnly,
 relativeDifference,
 percentagePointDifference,
 dailyMean,
 formatMetricValue,
 formatDifference,
 formatCalendarDate,
 metricStatus,
 barDomain,
 timelineSegments,
 type ComparisonDatum,
 type ComparisonResult,
 type ComparisonTimeline,
 type ComparisonTimelinePoint,
} from "./comparison-results";

import { ComparisonTile } from "./ZionAdminComparisonVisual";

type Props={
 result:ComparisonResult;
 metricIds:ComparisonMetricId[];
 stores:ComparisonStoreOption[];
 timeline?:ComparisonTimeline;
 timelineLoading?:boolean;
 timelineError?:string|null;
 onLoadTimeline?:()=>void;
};

type View="charts"|"table"|"cards";

const colors=[
 "#2563eb","#0d9488","#7c3aed",
 "#b45309","#475569","#be185d",
];

function Value({
 definition,datum,
}:{
 definition:ComparisonMetricDefinition;
 datum:ComparisonDatum;
}){

 return (
  <div>
   <span className="font-semibold tabular-nums text-zinc-900">
    {datum.availability==="unavailable"
     ?"\u2014"
     :formatMetricValue(definition,datum.value)}
   </span>
   {datum.availability!=="available" || capturedOnly(datum) ? (
    <span className="block text-xs text-amber-700">
     {metricStatus(datum)}
    </span>
   ):null}
  </div>
 );
}

function LineChart({
 points,definition,color,label,
}:{
 points:ComparisonTimelinePoint[];
 definition:ComparisonMetricDefinition;
 color:string;
 label:string;
}){

 const values=points.map(point=>{
  const datum=point.metrics[definition.id];
  return datum?confirmedNumber(datum):null;
 });

 if(!values.some(value=>value!==null)){
  return (
   <p className="text-xs text-zinc-500">
    Sem pontos dispon\u00edveis para o gr\u00e1fico.
   </p>
  );
 }

 const {min,max}=barDomain(values);

 const x=(index:number)=>
  16+index*288/Math.max(1,points.length-1);

 const y=(value:number)=>
  108-(value-min)*92/(max-min);

 return (
  <div className="space-y-2">
   <svg
    viewBox="0 0 320 128"
    role="img"
    aria-label={label}
    className="h-auto w-full max-w-xl"
   >
    <title>{label}</title>
    <line
     x1="16" y1={y(0)}
     x2="304" y2={y(0)}
     stroke="#a1a1aa"
     strokeDasharray="4 4"
    />
    {timelineSegments(values).map((segment,index)=>(
     <polyline
      key={index}
      points={segment.map(
       point=>x(point.index)+","+y(point.value)
      ).join(" ")}
      fill="none"
      stroke={color}
      strokeWidth="2"
     />
    ))}
    {values.map((value,index)=>
     value===null?null:(
      <circle
       key={index}
       cx={x(index)}
       cy={y(value)}
       r="3"
       fill={color}
      >
       <title>{
        formatCalendarDate(points[index].startDate)+
        " - "+
        formatCalendarDate(points[index].endDate)+
        ": "+formatMetricValue(definition,value)
       }</title>
      </circle>
     )
    )}
   </svg>

   <div className="flex justify-between text-xs text-zinc-500">
    <span>{formatCalendarDate(points[0].startDate)}</span>
    <span>{formatCalendarDate(points[points.length-1].endDate)}</span>
   </div>

   <details className="text-xs text-zinc-600">
    <summary className="cursor-pointer">
     Ver valores por intervalo
    </summary>
    <div className="mt-2 space-y-2">
     {points.map((point,index)=>(
      <div key={index} className="flex justify-between gap-2">
       <span>
        {formatCalendarDate(point.startDate)}
        {" - "}
        {formatCalendarDate(point.endDate)}
       </span>
       <Value
        definition={definition}
        datum={point.metrics[definition.id]??{
         value:null,
         availability:"unavailable",
         reason:null,
        }}
       />
      </div>
     ))}
    </div>
   </details>
  </div>
 );
}

export default function ZionAdminComparisonResults({
 result,
 metricIds,
 stores,
 timeline,
 timelineLoading=false,
 timelineError=null,
 onLoadTimeline,
}:Props){

 const [view,setView]=useState<View>("charts");
 const [chart,setChart]=useState<"bars"|"lines">("bars");
 const [reference,setReference]=useState(0);

 const cells=result.cells;

 const referenceIndex=Math.min(
  Math.max(0,reference),
  Math.max(0,cells.length-1)
 );

 const referenceCell=cells[referenceIndex];

 const definitions=metricIds.map(
  getComparisonMetricDefinition
 );

 const label=(index:number)=>{

  const cell=cells[index];

  const store=stores.find(
   item=>item.id===cell.storeId
  );

  return (
   (store?.name??"Loja")+
   " - "+
   (store?.organizationName??cell.organizationId.slice(0,8))+
   " ("+cell.storeId.slice(0,8)+")"
  );
 };

 const periodLabel=(index:number)=>
  formatCalendarDate(cells[index].period.startDate)+
  " - "+
  formatCalendarDate(cells[index].period.endDate);

 const delta=(
  index:number,
  definition:ComparisonMetricDefinition
 )=>{

  if(index===referenceIndex){
   return "Refer\u00eancia";
  }

  if(!referenceCell) return "\u2014";

  const current=readMetric(cells[index],definition.id);
  const baseline=readMetric(referenceCell,definition.id);

  return definition.unit==="percent"
   ?formatDifference(
     percentagePointDifference(current,baseline),
     "points"
    )
   :formatDifference(
     relativeDifference(current,baseline)
    );
 };

 if(cells.length===0) return null;

 return (
  <section
   aria-label="Resultados da compara\u00e7\u00e3o"
   className="zc-panel zc-results"
  >
   <header className="zc-panelhead"><ComparisonTile name="chart"/><div className="zc-grow">
    <h2 className="text-lg font-semibold text-zinc-950">
     Resultados da compara\u00e7\u00e3o
    </h2>
    <p className="mt-1 text-xs text-zinc-500">
     {cells.length} combina\u00e7\u00f5es
     {" | "}
     {definitions.length} indicadores
     {" | Hor\u00e1rio de S\u00e3o Paulo"}
    </p></div>
   </header>

   <div className="zc-results-toolbar"><div className="flex flex-wrap gap-2">
    {([
     ["charts","Gr\u00e1ficos"],
     ["table","Tabela"],
     ["cards","Indicadores"],
    ] as const).map(([id,title])=>(
     <button
      key={id}
      type="button"
      aria-pressed={view===id}
      onClick={()=>setView(id)}
      className={
       "rounded-lg border px-3 py-2 text-sm "+
       (view===id
        ?"border-blue-600 bg-blue-50 text-blue-800"
        :"border-zinc-200 text-zinc-600")
      }
     >
      {title}
     </button>
    ))}
   </div>

   <label className="zc-reference">
    <span className="text-xs font-medium text-zinc-600">
     Refer\u00eancia para diferen\u00e7as
    </span>
    <select
     value={referenceIndex}
     onChange={event=>setReference(Number(event.target.value))}
     className="w-full rounded-lg border border-zinc-300 bg-white p-2 text-sm"
    >
     {cells.map((cell,index)=>(
      <option key={index} value={index}>
       {label(index)}{" | "}{periodLabel(index)}
      </option>
     ))}
    </select>
   </label></div>

   <details className="zc-methodology"><summary>Cobertura, metodologia e limitações</summary><p className="text-xs leading-relaxed text-zinc-500">
    As diferen\u00e7as comparam os totais dos per\u00edodos selecionados.
    Uma refer\u00eancia igual a zero ou dados parciais podem impedir
    o c\u00e1lculo. As m\u00e9dias di\u00e1rias exigem dias completos.
    Os dados representam registros do ZION, n\u00e3o necessariamente
    toda a atividade hist\u00f3rica.
   </p></details>

   {view==="table" && (
    <div className="overflow-x-auto rounded-xl border border-zinc-200">
     <table className="w-full min-w-max text-left text-sm">
      <thead className="bg-zinc-50">
       <tr>
        <th className="p-3">Indicador</th>
        {cells.map((cell,index)=>(
         <th key={index} className="min-w-48 p-3">
          <span className="block">{label(index)}</span>
          <span className="text-xs font-normal text-zinc-500">
           {periodLabel(index)}
          </span>
         </th>
        ))}
       </tr>
      </thead>
      <tbody>
       {definitions.map(definition=>(
        <tr key={definition.id} className="border-t border-zinc-100">
         <th className="max-w-64 whitespace-normal p-3 align-top font-medium">
          {definition.label}
          <span className="mt-1 block text-xs font-normal text-zinc-500">
           {definition.note}
          </span>
         </th>
         {cells.map((cell,index)=>(
          <td key={index} className="p-3 align-top">
           <Value
            definition={definition}
            datum={readMetric(cell,definition.id)}
           />
           <span className="block text-xs text-zinc-500">
            {delta(index,definition)}
           </span>
           {definition.dailyAverage && (
            <span className="block text-xs text-zinc-500">
             {"M\u00e9dia/dia: "}
             {formatMetricValue(definition,dailyMean(cell,definition))}
            </span>
           )}
          </td>
         ))}
        </tr>
       ))}
      </tbody>
     </table>
    </div>
   )}

   {view==="cards" && (
    <div className="grid gap-3 lg:grid-cols-2">
     {cells.map((cell,index)=>(
      <article key={index} className="zc-chart-card space-y-3">
       <header>
        <h3 className="font-semibold">{label(index)}</h3>
        <p className="text-xs text-zinc-500">
         {periodLabel(index)}
        </p>
       </header>
       {definitions.map(definition=>(
        <div key={definition.id} className="border-t border-zinc-100 pt-3">
         <p className="text-xs font-medium text-zinc-600">
          {definition.label}
         </p>
         <Value
          definition={definition}
          datum={readMetric(cell,definition.id)}
         />
         <p className="text-xs text-zinc-500">
          {delta(index,definition)}
         </p>
         {definition.dailyAverage && (
          <p className="text-xs text-zinc-500">
           {"M\u00e9dia/dia: "}
           {formatMetricValue(definition,dailyMean(cell,definition))}
          </p>
         )}
        </div>
       ))}
      </article>
     ))}
    </div>
   )}

   {view==="charts" && (
    <div className="space-y-4">
     <div className="flex flex-wrap gap-2">
      <button
       type="button"
       aria-pressed={chart==="bars"}
       onClick={()=>setChart("bars")}
       className="rounded-lg border border-zinc-200 px-3 py-2 text-xs"
      >
       Barras
      </button>
      <button
       type="button"
       aria-pressed={chart==="lines"}
       onClick={()=>setChart("lines")}
       className="rounded-lg border border-zinc-200 px-3 py-2 text-xs"
      >
       Evolu\u00e7\u00e3o temporal
      </button>
     </div>

     {chart==="lines" && !timeline && (
      <div className="zc-chart-card space-y-3">
       <p className="text-sm text-zinc-600">
        A evolu\u00e7\u00e3o exige consultas dos intervalos reais.
       </p>
       {timelineError && (
        <p role="alert" className="text-xs text-red-700">
         {timelineError}
        </p>
       )}
       <button
        type="button"
        disabled={timelineLoading || !onLoadTimeline}
        onClick={onLoadTimeline}
        className="rounded-lg bg-blue-600 px-3 py-2 text-sm text-white disabled:opacity-50"
       >
        {timelineLoading?"Carregando...":"Consultar evolu\u00e7\u00e3o"}
       </button>
      </div>
     )}

     {chart==="bars" && <div className="zc-result-grid">{definitions.map(definition=>{

      const values=cells.map(cell=>
       confirmedNumber(readMetric(cell,definition.id))
      );

      const domain=barDomain(values);
      const span=domain.max-domain.min;
      const position=(value:number)=>
       (value-domain.min)*100/span;

      return (
       <article key={definition.id} className="zc-chart-card space-y-3">
        <header>
         <h3 className="font-semibold">{definition.label}</h3>
         <p className="text-xs text-zinc-500">{definition.note}</p>
        </header>

        {cells.map((cell,index)=>{

         const value=values[index];

         const color=colors[index%colors.length];

         const zero=position(0);

         const point=value===null?zero:position(value);

         return (
          <div key={index} className="space-y-1">
           <div className="flex flex-wrap justify-between gap-2 text-sm">
            <div>
             <p className="font-medium">{label(index)}</p>
             <p className="text-xs text-zinc-500">{periodLabel(index)}</p>
            </div>
            <div className="text-right">
             <Value
              definition={definition}
              datum={readMetric(cell,definition.id)}
             />
             <p className="text-xs text-zinc-500">
              {delta(index,definition)}
             </p>
            </div>
           </div>

           {value!==null && (
            <div className="relative h-5 overflow-hidden rounded bg-zinc-100">
             <div
              className="absolute inset-y-0"
              style={{
               left:Math.min(zero,point)+"%",
               width:Math.abs(point-zero)+"%",
               backgroundColor:color,
              }}
             />
             <div
              className="absolute inset-y-0 w-px bg-zinc-500"
              style={{left:Math.min(zero,99.8)+"%"}}
             />
            </div>
           )}
          </div>
         );
        })}
       </article>
      );
     })}</div>}

     {chart==="lines" && timeline && (
      <>
       <p className="text-xs text-zinc-500">
        Cada ponto corresponde a um intervalo consultado.
        Os intervalos podem ter durações diferentes.
        Dados parciais e indispon\u00edveis n\u00e3o formam linhas.
        Contagens distintas por intervalo n\u00e3o devem ser somadas.
       </p>

       {definitions.map(definition=>(
        <article key={definition.id} className="zc-chart-card space-y-3">
         <h3 className="font-semibold">{definition.label}</h3>
         <p className="text-xs text-zinc-500">{definition.note}</p>

         {cells.map((cell,index)=>(
          <div key={index} className="space-y-2 border-t border-zinc-100 pt-3">
           <p className="text-sm font-medium">{label(index)}</p>
           <p className="text-xs text-zinc-500">{periodLabel(index)}</p>
           <LineChart
            points={timeline[index]??[]}
            definition={definition}
            color={colors[index%colors.length]}
            label={definition.label+" - "+label(index)}
           />
          </div>
         ))}
        </article>
       ))}
      </>
     )}
    </div>
   )}
  </section>
 );
}
