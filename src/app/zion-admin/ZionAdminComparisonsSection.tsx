"use client";

import {useEffect,useRef,useState} from "react";

import {
 resolveComparisonPeriod,
 getComparisonLocalDate,
} from "@/lib/zion-admin-comparison-engine";

import type {
 ComparisonMetricId,
} from "@/lib/zion-admin-comparison-request";

import ZionAdminComparisonSelector
 from "./ZionAdminComparisonSelector";

import ZionAdminComparisonMetricSelector
 from "./ZionAdminComparisonMetricSelector";

import ZionAdminComparisonResults
 from "./ZionAdminComparisonResults";

import {
 validateComparisonDrafts,
 type ComparisonDraft,
 type ComparisonStoreOption,
} from "./comparison-selection";

import {
 DEFAULT_COMPARISON_METRICS,
 getComparisonMetricDefinition,
} from "./comparison-metrics";

import {
 buildTimelineBuckets,
 type ComparisonResult,
 type ComparisonTimeline,
} from "./comparison-results";

import {
 runComparisonBatches,
 runComparisonTimeline,
 postComparison,
 makeComparisonExportRows,
 encodeComparisonCsv,
 encodeComparisonText,
} from "./comparison-client";

type Props={
 stores:ComparisonStoreOption[];
 onClose:()=>void;
};

type Snapshot={
 result:ComparisonResult;
 metricIds:ComparisonMetricId[];
 stores:ComparisonStoreOption[];
};

type Progress={
 completed:number;
 total:number;
};

export default function ZionAdminComparisonsSection({
 stores,onClose,
}:Props){

 const [drafts,setDrafts]=useState<
  ComparisonDraft[]
 >([]);

 const [metricIds,setMetricIds]=useState<
  ComparisonMetricId[]
 >([...DEFAULT_COMPARISON_METRICS]);

 const [snapshot,setSnapshot]=useState<Snapshot|null>(
  null
 );

 const [timeline,setTimeline]=useState<
  ComparisonTimeline|undefined
 >(undefined);

 const [busy,setBusy]=useState<
  "totals"|"timeline"|null
 >(null);

 const [progress,setProgress]=useState<Progress|null>(
  null
 );

 const [error,setError]=useState<string|null>(null);

 const [timelineError,setTimelineError]=useState<
  string|null
 >(null);

 const [notice,setNotice]=useState("");

 const active=useRef<AbortController|null>(null);

 useEffect(()=>()=>{
  active.current?.abort();
  active.current=null;
 },[]);

 const validation=validateComparisonDrafts(
  drafts,
  stores,
  new Date(),
  resolveComparisonPeriod,
  getComparisonLocalDate
 );

 function cancel(){

  const controller=active.current;

  if(!controller) return;

  active.current=null;
  controller.abort();

  setBusy(null);
  setProgress(null);
  setNotice("Consulta cancelada.");
 }

 function invalidate(){

  cancel();

  setSnapshot(null);
  setTimeline(undefined);
  setError(null);
  setTimelineError(null);
  setNotice("");
 }

 function start(kind:"totals"|"timeline"){

  active.current?.abort();

  const controller=new AbortController();

  active.current=controller;

  setBusy(kind);
  setProgress(null);
  setNotice("");

  return controller;
 }

 function finish(controller:AbortController){

  if(active.current!==controller) return;

  active.current=null;
  setBusy(null);
  setProgress(null);
 }

 async function compare(){

  if(busy || !metricIds.length) return;

  const checked=validateComparisonDrafts(
   drafts,
   stores,
   new Date(),
   resolveComparisonPeriod,
   getComparisonLocalDate
  );

  if(!checked.cells) return;

  const selection=[...metricIds];

  const storeSnapshot=stores.map(store=>({...store}));

  const controller=start("totals");

  setSnapshot(null);
  setTimeline(undefined);
  setError(null);
  setTimelineError(null);

  try{

   const result=await runComparisonBatches(
    checked.cells,
    selection,
    controller.signal,
    postComparison,
    (completed,total)=>{

     if(active.current===controller){
      setProgress({completed,total});
     }
    }
   );

   if(active.current!==controller) return;

   setSnapshot({
    result,
    metricIds:selection,
    stores:storeSnapshot,
   });

  }catch{

   if(
    active.current===controller &&
    !controller.signal.aborted
   ){
    setError(
     "N\u00e3o foi poss\u00edvel concluir a compara\u00e7\u00e3o. Verifique as sele\u00e7\u00f5es e tente novamente."
    );
   }

  }finally{
   finish(controller);
  }
 }

 async function loadTimeline(){

  if(!snapshot || busy) return;

  const current=snapshot;

  const controller=start("timeline");

  setTimelineError(null);

  try{

   const buckets=buildTimelineBuckets(
    current.result.cells
   );

   const result=await runComparisonTimeline(
    buckets,
    current.metricIds,
    current.result.asOf,
    controller.signal,
    postComparison,
    (completed,total)=>{

     if(active.current===controller){
      setProgress({completed,total});
     }
    }
   );

   if(active.current===controller){
    setTimeline(result);
   }

  }catch{

   if(
    active.current===controller &&
    !controller.signal.aborted
   ){
    setTimelineError(
     "N\u00e3o foi poss\u00edvel consultar todos os intervalos. Tente novamente."
    );
   }

  }finally{
   finish(controller);
  }
 }

 function exportRows(){

  if(!snapshot) return null;

  return makeComparisonExportRows(
   snapshot.result,
   snapshot.metricIds,
   getComparisonMetricDefinition,
   id=>{

    const store=snapshot.stores.find(s=>s.id===id);

    return store
     ?store.name+" - "+store.organizationName
     :id;
   }
  );
 }

 function download(){

  const rows=exportRows();

  if(!rows || !snapshot) return;

  const blob=new Blob(
   [encodeComparisonCsv(rows)],
   {type:"text/csv;charset=utf-8"}
  );

  const url=URL.createObjectURL(blob);
  const link=document.createElement("a");

  link.href=url;

  link.download=
   "zion-comparacoes-"+
   snapshot.result.asOf.slice(0,10)+
   ".csv";

  document.body.appendChild(link);

  link.click();
  link.remove();

  window.setTimeout(
   ()=>URL.revokeObjectURL(url),
   1000
  );

  setNotice("Arquivo CSV gerado.");
 }

 async function copy(){

  const rows=exportRows();

  if(!rows || !snapshot) return;

  try{

   await navigator.clipboard.writeText(
    "ZION - Comparacoes\n"+
    "Registros consultados; cobertura historica pode ser incompleta.\n"+
    encodeComparisonText(rows)
   );

   setNotice(
    "Compara\u00e7\u00e3o copiada."
   );

  }catch{

   setNotice(
    "N\u00e3o foi poss\u00edvel copiar. Utilize a exporta\u00e7\u00e3o CSV."
   );
  }
 }

 return (
  <section
   aria-label={"Central de compara\u00e7\u00f5es"}
   className="min-w-0 space-y-4"
  >

   <header className="flex flex-wrap items-start justify-between gap-3">
    <div>
     <h2 className="text-xl font-semibold text-zinc-950">
      {"Compara\u00e7\u00f5es"}
     </h2>
     <p className="mt-1 text-sm text-zinc-500">
      {"Compare lojas, per\u00edodos e indicadores."}
     </p>
    </div>
    <button
     type="button"
     onClick={()=>{
      cancel();
      onClose();
     }}
     className="rounded-lg border border-zinc-200 px-3 py-2 text-sm"
    >
     Voltar
    </button>
   </header>

   <fieldset
    disabled={busy!==null}
    className="min-w-0 space-y-4 disabled:opacity-70"
   >

    <ZionAdminComparisonSelector
     stores={stores}
     drafts={drafts}
     onChange={next=>{
      invalidate();
      setDrafts(next);
     }}
    />

    <ZionAdminComparisonMetricSelector
     selected={metricIds}
     onChange={next=>{
      invalidate();
      setMetricIds(next);
     }}
    />

   </fieldset>

   <div className="flex flex-wrap items-center gap-3">

    <button
     type="button"
     disabled={
      busy!==null ||
      !validation.cells ||
      metricIds.length===0
     }
     onClick={()=>void compare()}
     className="rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
    >
     {busy==="totals"
      ?"Consultando..."
      :"Comparar"}
    </button>

    {busy!==null && (
     <button
      type="button"
      onClick={cancel}
      className="rounded-lg border border-zinc-300 px-3 py-2 text-sm"
     >
      Cancelar consulta
     </button>
    )}

    {progress && (
     <span role="status" className="text-sm text-zinc-500">
      {progress.completed} de {progress.total}
      {" combina\u00e7\u00f5es consultadas"}
     </span>
    )}

   </div>

   {error && (
    <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
     {error}
    </p>
   )}

   {snapshot && (
    <>

     <div className="flex flex-wrap gap-2">
      <button
       type="button"
       onClick={download}
       className="rounded-lg border border-zinc-200 px-3 py-2 text-sm"
      >
       Exportar CSV
      </button>
      <button
       type="button"
       onClick={()=>void copy()}
       className="rounded-lg border border-zinc-200 px-3 py-2 text-sm"
      >
       {"Copiar compara\u00e7\u00e3o"}
      </button>
     </div>

     <p className="text-xs text-zinc-500">
      {"Exporta\u00e7\u00e3o dos totais registrados, unidades originais e disponibilidade."}
      {" Consultas posteriores podem refletir corre\u00e7\u00f5es dos registros."}
     </p>

     <ZionAdminComparisonResults
      key={snapshot.result.asOf}
      result={snapshot.result}
      metricIds={snapshot.metricIds}
      stores={snapshot.stores}
      timeline={timeline}
      timelineLoading={busy==="timeline"}
      timelineError={timelineError}
      onLoadTimeline={()=>void loadTimeline()}
     />

    </>
   )}

   {notice && (
    <p role="status" className="text-sm text-zinc-600">
     {notice}
    </p>
   )}

  </section>
 );
}
