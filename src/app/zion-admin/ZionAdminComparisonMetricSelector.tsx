"use client";

import { useState } from "react";
import { ComparisonIcon, ComparisonTile } from "./ZionAdminComparisonVisual";

import type {
 ComparisonMetricId,
} from "@/lib/zion-admin-comparison-request";

import {
 COMPARISON_CATEGORIES,
 COMPARISON_METRICS,
 DEFAULT_COMPARISON_METRICS,
 normalizeMetricSelection,
 setComparisonMetric,
 setComparisonCategory,
 getComparisonCategoryState,
} from "./comparison-metrics";

type Props={
 selected: ComparisonMetricId[];
 onChange: (selected: ComparisonMetricId[])=>void;
};

export default function ZionAdminComparisonMetricSelector({
 selected,
 onChange,
}: Props){

 const [expanded,setExpanded]=useState<string|null>(null);
 const selection=normalizeMetricSelection(selected);
 const ids=new Set(selection);

 const unavailable=COMPARISON_METRICS.filter(
  m=>ids.has(m.id) && !m.supported
 ).length;

 return (
  <section
   aria-label="Indicadores da comparação"
   className="zc-panel zc-metrics"
  >
   <header className="zc-panelhead"><ComparisonTile name="layers"/><div className="zc-grow">
    <h2 className="text-lg font-semibold text-zinc-950">
     Indicadores da comparação
    </h2>
    <p className="mt-1 text-sm text-zinc-500">
     Escolha categorias completas ou indicadores individuais.
    </p></div><span aria-live="polite" className="zc-counter">{selection.length} de {COMPARISON_METRICS.length} selecionados</span>
   </header>

   <div className="zc-metric-actions flex flex-wrap gap-2">
    <button
     type="button"
     onClick={()=>onChange(
      COMPARISON_METRICS.map(m=>m.id)
     )}
     className="rounded-lg border border-zinc-200 px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
    >
     Selecionar todos
    </button>

    <button
     type="button"
     onClick={()=>onChange([])}
     className="rounded-lg border border-zinc-200 px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
    >
     Limpar seleção
    </button>

    <button
     type="button"
     onClick={()=>onChange([...DEFAULT_COMPARISON_METRICS])}
     className="rounded-lg border border-zinc-200 px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
    >
     Seleção inicial
    </button>
   </div>

   <p className="zc-hint">Clique no bloco para abrir · caixa para selecionar categoria.</p>
   <div className="zc-category-grid">
    {COMPARISON_CATEGORIES.map(category=>{
     const state=getComparisonCategoryState(selection,category.id);
     return <div key={category.id} className={`zc-category ${state.selected>0?"zc-category-on":""}`}>
      <button type="button" className="zc-open-category" aria-expanded={expanded===category.id} aria-controls={expanded===category.id?"zc-category-detail":undefined} onClick={()=>setExpanded(expanded===category.id?null:category.id)}>
       <ComparisonTile name={category.id}/><span className="zc-grow"><strong>{category.label}</strong><small>{state.selected} de {state.total} selecionados</small></span><ComparisonIcon name="chevron"/>
      </button>
      <input type="checkbox" aria-label={"Selecionar categoria "+category.label} checked={state.all} ref={node=>{if(node) node.indeterminate=state.selected>0&&!state.all;}} onChange={()=>onChange(setComparisonCategory(selection,category.id,!state.all))}/>
     </div>;
    })}
   </div>
   {COMPARISON_CATEGORIES.filter(category=>category.id===expanded).map(category=>{
    const state=getComparisonCategoryState(selection,category.id);
    return <fieldset id="zc-category-detail" key={category.id} className="zc-category-detail">
     <legend className="zc-detail-legend">{category.label}</legend>
     <div className="flex items-center justify-between gap-2"><span className="zc-counter">{state.selected} de {state.total} selecionados</span><button type="button" onClick={()=>onChange(setComparisonCategory(selection,category.id,!state.all))}>{state.all?"Desmarcar categoria":"Selecionar categoria"}</button></div>
     <div className="zc-metric-grid">
        {COMPARISON_METRICS.filter(
         m=>m.category===category.id
        ).map(metric=>(
         <label
          key={metric.id}
          className="zc-metric"
         >
          <input
           type="checkbox"
           checked={ids.has(metric.id)}
           onChange={event=>onChange(
            setComparisonMetric(
             selection,
             metric.id,
             event.target.checked
            )
           )}
           className="mt-1 h-4 w-4 shrink-0 accent-blue-600"
          />

          <span className="min-w-0">
           <span className="block text-sm font-medium text-zinc-800">
            {metric.label}
           </span>

           {!metric.supported && (
            <span className="mt-1 inline-block rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
             Sem fonte consolidada
            </span>
           )}

           <span className="mt-1 block text-xs leading-relaxed text-zinc-500">
            {metric.note}
           </span>
          </span>
         </label>
        ))}
     </div>
    </fieldset>;
   })}

   {selection.length===0 && (
    <p role="status" className="text-sm text-zinc-500">
     Selecione pelo menos um indicador para comparar.
    </p>
   )}

   {unavailable>0 && (
    <p role="status" className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
     {unavailable} indicador(es) ainda não possuem fonte consolidada.
     Os resultados serão apresentados como indisponíveis, nunca como zero.
    </p>
   )}
  </section>
 );
}
