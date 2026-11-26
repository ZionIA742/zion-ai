import type {
 ComparisonPreset,
 ComparisonPeriodRequest,
 resolveComparisonPeriod,
 getComparisonLocalDate,
} from "../../lib/zion-admin-comparison-engine";

import type {
 ComparisonSelection,
} from "../../lib/zion-admin-comparison-request";

export type ComparisonStoreOption = {
 id: string;
 name: string;
 organizationId: string;
 organizationName: string;
 createdAt: string | null;
};

export type ComparisonDraft = {
 key: number;
 storeId: string;
 period: ComparisonPeriodRequest;
};

export const COMPARISON_PERIOD_LABELS: Record<
 ComparisonPreset,string
> = {
 today:"Hoje",
 yesterday:"Ontem",
 last_7_days:"Últimos 7 dias",
 last_15_days:"Últimos 15 dias",
 last_30_days:"Últimos 30 dias",
 last_60_days:"Últimos 60 dias",
 last_90_days:"Últimos 90 dias",
 current_week:"Semana atual",
 previous_week:"Semana anterior",
 current_month:"Mês atual",
 previous_month:"Mês anterior",
 current_year:"Ano atual",
 previous_year:"Ano anterior",
 custom:"Período personalizado",
 all_time:"Desde o início",
};

const defaultPresets: ComparisonPreset[] = [
 "last_30_days",
 "previous_month",
 "current_month",
 "last_7_days",
 "previous_week",
 "current_week",
 "today",
 "yesterday",
 "last_15_days",
 "last_60_days",
 "last_90_days",
 "current_year",
 "previous_year",
 "all_time",
];

function normalize(value: string): string {
 return value.normalize("NFD")
  .replace(/[\u0300-\u036f]/g,"")
  .toLowerCase()
  .trim();
}

export function filterComparisonStores(
 stores: ComparisonStoreOption[],
 query: string
): ComparisonStoreOption[] {

 const terms = normalize(query)
  .split(/\s+/)
  .filter(Boolean);

 return stores.filter(store=>{

  const haystack = normalize([
   store.name,
   store.organizationName,
   store.id,
   store.organizationId,
  ].join(" "));

  return terms.every(term=>
   haystack.includes(term)
  );
 });
}

export function addComparisonDraft(
 drafts: ComparisonDraft[],
 storeId: string
): ComparisonDraft[] {

 const used = new Set(
  drafts
   .filter(draft=>draft.storeId===storeId)
   .map(draft=>draft.period.preset)
 );

 const preset = defaultPresets.find(
  value=>!used.has(value)
 ) ?? "custom";

 const key = drafts.reduce(
  (maximum,draft)=>Math.max(maximum,draft.key),
  0
 ) + 1;

 return [
  ...drafts,
  {
   key,
   storeId,
   period:{preset},
  },
 ];
}

export function removeComparisonDraft(
 drafts: ComparisonDraft[],
 key: number
): ComparisonDraft[] {
 return drafts.filter(draft=>draft.key!==key);
}

export function updateComparisonDraft(
 drafts: ComparisonDraft[],
 key: number,
 period: ComparisonPeriodRequest
): ComparisonDraft[] {

 return drafts.map(draft=>
  draft.key === key
   ? {...draft,period}
   : draft
 );
}

export function validateComparisonDrafts(
 drafts: ComparisonDraft[],
 stores: ComparisonStoreOption[],
 now: Date,
 resolvePeriod: typeof resolveComparisonPeriod,
 localDate: typeof getComparisonLocalDate
): {
 cells: ComparisonSelection[] | null;
 issues: Record<number,string>;
 globalIssue: string | null;
} {

 const storeMap = new Map(
  stores.map(store=>[store.id,store])
 );

 const issues: Record<number,string> = {};

 const resolvedKeys = new Map<string,number>();

 for(const draft of drafts){

  const store = storeMap.get(draft.storeId);

  if(!store){
   issues[draft.key] =
    "Esta loja não está disponível.";
   continue;
  }

  try{

   const startDate = store.createdAt
    ? localDate(new Date(store.createdAt))
    : undefined;

   const period = resolvePeriod(
    draft.period,now,startDate
   );

   const identity = JSON.stringify([
    draft.storeId,
    period.startDate,
    period.endDateExclusive,
   ]);

   const previous = resolvedKeys.get(identity);

   if(previous !== undefined){

    issues[previous] =
     "Esta combinação de loja e período está repetida.";

    issues[draft.key] =
     "Esta combinação de loja e período está repetida.";

   }else{
    resolvedKeys.set(identity,draft.key);
   }

  }catch{

   issues[draft.key] =
    draft.period.preset === "all_time"
    ? "A data de início da loja não está disponível."
    : "Informe um período válido, sem datas futuras.";
  }
 }

 const globalIssue = drafts.length < 2
  ? "Selecione pelo menos duas combinações para comparar."
  : null;

 const cells =
  globalIssue || Object.keys(issues).length
   ? null
   : drafts.map(draft=>({
      storeId:draft.storeId,
      period:{...draft.period},
     }));

 return {cells,issues,globalIssue};
}
