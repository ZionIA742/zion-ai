"use client";

import { useMemo, useRef, useState } from "react";

import {
 COMPARISON_PRESETS,
 getComparisonLocalDate,
 resolveComparisonPeriod,
 type ComparisonPreset,
} from "@/lib/zion-admin-comparison-engine";

import {
 COMPARISON_PERIOD_LABELS,
 addComparisonDraft,
 removeComparisonDraft,
 updateComparisonDraft,
 filterComparisonStores,
 validateComparisonDrafts,
 type ComparisonDraft,
 type ComparisonStoreOption,
} from "./comparison-selection";

import { ComparisonTile } from "./ZionAdminComparisonVisual";

type Props = {
 stores: ComparisonStoreOption[];
 drafts: ComparisonDraft[];
 onChange: (drafts: ComparisonDraft[])=>void;
};

export default function ZionAdminComparisonSelector({
 stores,
 drafts,
 onChange,
}: Props){

 const [search,setSearch] = useState("");
 const dialog = useRef<HTMLDialogElement>(null);

 const matches = useMemo(
  ()=>filterComparisonStores(stores,search),
  [stores,search]
 );

 const storeMap = useMemo(
  ()=>new Map(stores.map(store=>[store.id,store])),
  [stores]
 );

 const now = new Date();

 const today = getComparisonLocalDate(now);

 const validation = validateComparisonDrafts(
  drafts,
  stores,
  now,
  resolveComparisonPeriod,
  getComparisonLocalDate
 );

 const uniqueStores = new Set(
  drafts.map(draft=>draft.storeId)
 ).size;

 const add = (storeId: string)=>{
  onChange(addComparisonDraft(drafts,storeId));
  setSearch("");
 };

 return (
  <section
   aria-label="Seleção de lojas e períodos"
   className="zc-panel zc-selector"
  >
   <header className="zc-panelhead">
    <ComparisonTile name="store"/>
    <div className="zc-grow"><h2 className="text-lg font-semibold text-zinc-950">
     Lojas e períodos
    </h2>
    <p className="mt-1 text-sm text-zinc-500">
     Compare lojas diferentes ou uma mesma loja em períodos distintos.
    </p></div>
    <span className="zc-counter">{uniqueStores} loja(s) · {drafts.length} combinação(ões)</span>
    <button type="button" className="zc-primary" aria-haspopup="dialog" onClick={()=>dialog.current?.showModal()}>+ Adicionar loja</button>
   </header>

   <dialog ref={dialog} className="zc-modal" aria-labelledby="zc-store-title">
    <header className="zc-modalhead"><ComparisonTile name="store"/><div className="zc-grow"><h2 id="zc-store-title">Adicionar loja</h2><p>Selecione uma loja ou adicione outro período.</p></div><button type="button" aria-label="Fechar" onClick={()=>dialog.current?.close()}>×</button></header>
    <div className="zc-modalbody space-y-2">
    <label
     htmlFor="zion-comparison-store-search"
     className="block text-sm font-medium text-zinc-700"
    >
     Adicionar loja
    </label>

    <input
     id="zion-comparison-store-search"
     type="search"
     value={search}
     onChange={event=>setSearch(event.target.value)}
     placeholder="Pesquisar loja ou organização"
     className="w-full rounded-xl border border-zinc-300 px-3 py-2.5 text-sm outline-none focus:border-blue-500"
    />

    <div
     aria-label="Lojas disponíveis"
     className="zc-storelist"
    >
     {matches.length === 0 ? (
      <p className="p-4 text-sm text-zinc-500">
       Nenhuma loja encontrada.
      </p>
     ) : matches.map(store=>{

      const selected = drafts.filter(
       draft=>draft.storeId===store.id
      ).length;

      return (
       <button
        key={store.id}
        type="button"
        onClick={()=>add(store.id)}
        aria-label={
         "Adicionar período de "+store.name+
         " — "+store.organizationName+
         " — "+store.id
        }
        className="zc-store"
       >
        <span className="min-w-0">
         <span className="block break-words text-sm font-medium text-zinc-900">
          {store.name}
         </span>
         <span className="block break-words text-xs text-zinc-500">
          {store.organizationName}
          {" · "}
          {store.id.slice(0,8)}
         </span>
        </span>

        <span className="shrink-0 text-xs font-medium text-blue-700">
         {selected > 0
          ? "+ Período ("+selected+")"
          : "+ Adicionar"}
        </span>
       </button>
      );
     })}
    </div>

    <p className="text-xs text-zinc-500">
     {matches.length} de {stores.length} lojas disponíveis.
    </p>
    </div>
    <footer className="zc-modalfoot"><span className="zc-counter">{drafts.length} combinação(ões)</span><button type="button" className="zc-primary" onClick={()=>dialog.current?.close()}>Concluir seleção</button></footer>
   </dialog>

   <div className="zc-selection-head flex flex-wrap items-center justify-between gap-2">
    <h3 className="text-sm font-semibold text-zinc-900">
     Seleções da comparação
    </h3>
    <span
     aria-live="polite"
     className="text-xs text-zinc-500"
    >
     {uniqueStores} loja(s) · {drafts.length} combinação(ões)
    </span>
   </div>

   {drafts.length===0 && (
    <div className="rounded-xl border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500">
     Adicione as lojas e escolha os períodos que deseja comparar.
    </div>
   )}

   <div className="zc-draft-grid">
    {drafts.map((draft,index)=>{

     const store = storeMap.get(draft.storeId);
     const issue = validation.issues[draft.key];

     return (
      <article
       key={draft.key}
       className="zc-draft space-y-2"
      >
       <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
         <p className="text-xs text-zinc-500">
          Seleção {index+1}
         </p>
         <p className="break-words font-semibold text-zinc-900">
          {store?.name ?? "Loja indisponível"}
         </p>
         <p className="break-words text-xs text-zinc-500">
          {store?.organizationName}
          {" · "}
          {draft.storeId.slice(0,8)}
         </p>
        </div>

        <button
         type="button"
         aria-label={"Remover seleção "+(index+1)}
         onClick={()=>onChange(
          removeComparisonDraft(drafts,draft.key)
         )}
         className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
        >
         Remover
        </button>
       </div>

       <label className="block space-y-1">
        <span className="text-xs font-medium text-zinc-600">
         Período
        </span>
        <select
         value={draft.period.preset}
         onChange={event=>onChange(
          updateComparisonDraft(
           drafts,
           draft.key,
           {
            preset:event.target.value as ComparisonPreset,
           }
          )
         )}
         className="w-full rounded-lg border border-zinc-300 bg-white p-2 text-sm"
        >
         {COMPARISON_PRESETS.map(preset=>(
          <option key={preset} value={preset}>
           {COMPARISON_PERIOD_LABELS[preset]}
          </option>
         ))}
        </select>
       </label>

       {draft.period.preset==="custom" && (
        <div className="grid gap-2 sm:grid-cols-2">
         {(["startDate","endDate"] as const).map(field=>(
          <label key={field} className="block min-w-0 space-y-1">
           <span className="text-xs font-medium text-zinc-600">
            {field==="startDate"?"Data inicial":"Data final"}
           </span>
           <input
            type="date"
            max={today}
            value={draft.period[field] ?? ""}
            onChange={event=>onChange(
             updateComparisonDraft(
              drafts,
              draft.key,
              {
               ...draft.period,
               [field]:event.target.value,
              }
             )
            )}
            className="w-full min-w-0 rounded-lg border border-zinc-300 p-2 text-sm"
           />
          </label>
         ))}
        </div>
       )}

       {issue && (
        <p role="alert" className="text-xs text-red-700">
         {issue}
        </p>
       )}

       <button
        type="button"
        disabled={!store}
        onClick={()=>add(draft.storeId)}
        className="text-xs font-medium text-blue-700 hover:underline disabled:opacity-40"
       >
        + Comparar outro período desta loja
       </button>
      </article>
     );
    })}
   </div>

   {validation.globalIssue && (
    <p className="text-sm text-zinc-500">
     {validation.globalIssue}
    </p>
   )}

   {validation.cells && (
    <p
     role="status"
     className="text-sm font-medium text-emerald-700"
    >
     Seleções válidas. Escolha os indicadores da comparação.
    </p>
   )}
  </section>
 );
}
