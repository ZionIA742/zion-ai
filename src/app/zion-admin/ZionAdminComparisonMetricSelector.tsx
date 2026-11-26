"use client";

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

 const selection=normalizeMetricSelection(selected);
 const ids=new Set(selection);

 const unavailable=COMPARISON_METRICS.filter(
  m=>ids.has(m.id) && !m.supported
 ).length;

 return (
  <section
   aria-label="Indicadores da comparação"
   className="space-y-5 rounded-2xl border border-zinc-200 bg-white p-4 sm:p-6"
  >
   <header>
    <h2 className="text-lg font-semibold text-zinc-950">
     Indicadores da comparação
    </h2>
    <p className="mt-1 text-sm text-zinc-500">
     Escolha categorias completas ou indicadores individuais.
    </p>
   </header>

   <div className="flex flex-wrap gap-2">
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

   <p aria-live="polite" className="text-sm font-medium text-zinc-700">
    {selection.length} de {COMPARISON_METRICS.length} indicadores selecionados
   </p>

   <div className="grid items-start gap-3 lg:grid-cols-2">
    {COMPARISON_CATEGORIES.map(category=>{

     const state=getComparisonCategoryState(
      selection,category.id
     );

     return (
      <fieldset
       key={category.id}
       className="min-w-0 rounded-xl border border-zinc-200 p-3"
      >
       <legend className="px-1 text-sm font-semibold text-zinc-900">
        {category.label}
       </legend>

       <div className="mb-3 flex items-center justify-between gap-2">
        <span className="text-xs text-zinc-500">
         {state.selected} de {state.total} selecionados
        </span>

        <button
         type="button"
         onClick={()=>onChange(
          setComparisonCategory(
           selection,category.id,!state.all
          )
         )}
         className="rounded-lg px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50"
        >
         {state.all
          ? "Desmarcar categoria"
          : "Selecionar categoria"}
        </button>
       </div>

       <div className="space-y-1">
        {COMPARISON_METRICS.filter(
         m=>m.category===category.id
        ).map(metric=>(
         <label
          key={metric.id}
          className="flex cursor-pointer items-start gap-2 rounded-lg p-2 hover:bg-zinc-50"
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
      </fieldset>
     );
    })}
   </div>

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
