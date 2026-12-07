"use client";

import { formatCostDisplayDate } from "./zion-admin-costs-display-date";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatCostMetric, type CostCompleteness, type CostSourceAvailability } from "@/lib/server/zion-admin-costs";
import ZionAdminOpenAiOfficialCosts from "./ZionAdminOpenAiOfficialCosts";
import ZionAdminMetaCosts from "./ZionAdminMetaCosts";
import ZionAdminCostsRecalculate from "./ZionAdminCostsRecalculate";
import ZionAdminVariableExpenseCatalog from "./ZionAdminVariableExpenseCatalog";
import ZionAdminManualRevenue from "./ZionAdminManualRevenue";
import ZionAdminFinancialHistory from "./ZionAdminFinancialHistory";
import { CostDisclosure, CostIcon, CostMetric } from "./ZionAdminCostsVisual";
import "./admin-costs-history-light.css";

type CostFrequency = "monthly" | "annual";
type FixedCost = { id: string; name: string; amount_cents: number; frequency: CostFrequency; enabled: boolean; effective_month: string };
type MonthlyRow = { month: string; closed: boolean; fixedCents: number; variableCents: number | null; totalCents: number | null; knownSubtotalCents: number; manualBrlCents: number; manualUsdCents: number; aiCostUsd: number | null; officialOpenAiUsd: number | null; fxRate: number | null; executions: number; unpriced: number; tokens: number | null; costCompleteness: CostCompleteness; operationalCostCompleteness: CostCompleteness; tokenCompleteness: CostCompleteness };
type CostBreakdown = { usd: number | null; tokens: number | null; runs: number; costCompleteness: CostCompleteness; tokenCompleteness: CostCompleteness };
type VariableExpense = { id: string; idempotency_key: string; catalog_item_id: string | null; name: string; category: string; description: string | null; amount_minor: number | string; currency: "BRL" | "USD"; expense_date: string; competence_month: string; source: "manual"; status: "active" | "cancelled"; created_at: string; updated_at: string; cancelled_at: string | null };
type CostData = {
  period: "day" | "week" | "month" | "year";
  anchor: string;
  months: MonthlyRow[];
  fixedCosts: FixedCost[];
  closeCandidates: string[];
  historicalClosures: Array<{ month: string; total_brl_cents: number; fixed_brl_cents: number; variable_brl_cents: number }>;
  totals: {
    fixedCents: number; variableCents: number | null; totalCents: number | null; knownSubtotalCents: number; aiCostUsd: number | null; officialOpenAiUsd: number | null;
    costCompleteness: CostCompleteness; financialCompleteness: CostCompleteness; operationalCostCompleteness: CostCompleteness; tokenCompleteness: CostCompleteness;
    executions: number; tokens: number | null; unpricedExecutions: number;
    messagesSales: number | null; messagesAssistant: number | null;
    breakdown: Record<string,CostBreakdown>;
  };
  dataAvailability?: { aiRuns: CostSourceAvailability; fixedCosts: CostSourceAvailability; ptax: CostSourceAvailability; officialOpenAi?: CostSourceAvailability; metaFinancialEvidence?: CostSourceAvailability; messagesSales: CostSourceAvailability; messagesAssistant: CostSourceAvailability; variableExpenses?: CostSourceAvailability };
  variableExpenses: VariableExpense[] | null;
  note: string;
  fxSource: string;
};
const PALETTE = {
  surface: "rounded-xl border border-[#263540] bg-[#101a22]",
  input: "rounded-lg border border-[#304650] bg-[#08131b] px-3 py-2 text-xs text-[#e9f3f5] outline-none focus:border-[#56c7d8]",
  action: "rounded-lg border border-[#378697] bg-[#153943] px-3 py-2 text-xs font-semibold text-[#b1f0f5] transition hover:bg-[#21505a]",
};
const CATEGORIES = [
  ["sales", "IA vendedora"],["assistant", "IA assistente"],["images", "Geração de imagem"],
  ["catalog", "Catálogo visual"],["unclassified", "Não classificado"],
] as const;
const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
function brl(value: number | null | undefined) {
  return value == null ? "Não apurado" : new Intl.NumberFormat("pt-BR", {style:"currency",currency:"BRL"}).format(value / 100);
}
function usd(value: number | null | undefined) {
  return value == null ? "Não apurado" : new Intl.NumberFormat("en-US", {style:"currency",currency:"USD",minimumFractionDigits:4,maximumFractionDigits:6}).format(value);
}
function number(value: number | null | undefined) {
  return value == null ? "Não verificado" : new Intl.NumberFormat("pt-BR").format(value);
}
export function costUsd(value: number | null | undefined, availability: CostSourceAvailability | unknown, completeness: CostCompleteness | unknown) {
  return formatCostMetric(value, availability, completeness, (known) => usd(known));
}
export function costNumber(value: number | null | undefined, availability: CostSourceAvailability | unknown, completeness: CostCompleteness | unknown) {
  return formatCostMetric(value, availability, completeness, (known) => new Intl.NumberFormat("pt-BR").format(known));
}
function sourceNumber(value: number | null | undefined, availability: CostSourceAvailability | unknown) {
  if (availability === "unavailable") return "Indisponível";
  if (availability === "partial") return "Parcial";
  return number(value);
}
export function formatAiTypeMessages(
  key: string,
  messagesSales: number | null | undefined,
  messagesAssistant: number | null | undefined,
  messagesSalesAvailability: CostSourceAvailability | unknown,
  messagesAssistantAvailability: CostSourceAvailability | unknown,
) {
  if (key === "sales") return `Mensagens: ${sourceNumber(messagesSales, messagesSalesAvailability)}`;
  if (key === "assistant") return `Mensagens: ${sourceNumber(messagesAssistant, messagesAssistantAvailability)}`;
  return null;
}
function localToday() {
  return new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
}
function nextMonthLabel() {
  const parts=localToday().split("-").map(Number);
  const date=new Date(Date.UTC(parts[0],parts[1],1));
  return `${MONTHS[date.getUTCMonth()]} de ${date.getUTCFullYear()}`;
}
function FinancialCard({label,value,sub,accent=false}:{label:string;value:string;sub:string;accent?:boolean}) {
  return <div className={`${PALETTE.surface} min-w-0 p-3 ${accent ? "border-cyan-500/35 bg-[#122c37]" : ""}`}>
    <p className="text-[10px] font-semibold uppercase tracking-[0.13em] text-[#a5bac5]">{label}</p>
    <p className={`mt-1 break-words text-xl font-semibold tabular-nums ${accent ? "text-[#8ae5ef]" : "text-white"}`}>{value}</p>
    <p className="mt-1 text-[11px] leading-4 text-[#8499a9]">{sub}</p>
  </div>;
}

type VariableCatalogChoice = {
  id: string;
  name: string;
  category: string;
  currency: "BRL" | "USD";
  archived_at: string | null;
};
export default function ZionAdminCostsSection() {
  const [historyOpen, setHistoryOpen] = useState(false);
  return <div className="zion-costs-v2 zion-costs-v5 min-w-0 space-y-3">
    <div className="zion-costs-page-heading"><span className="zion-costs-v5-eyebrow">ZION ADMINISTRADOR</span><h2 className="text-2xl font-bold text-[#0C1730]">Custos do ZION</h2><p className="text-xs text-[#475569]">Controle financeiro e operacional do ZION.</p></div>
    <nav aria-label="Navegação de custos" className="zion-costs-tabs grid grid-cols-2 gap-2">
      <button type="button" aria-pressed={!historyOpen} onClick={()=>setHistoryOpen(false)} className={!historyOpen ? "rounded-xl bg-gradient-to-r from-[#061632] to-[#174C85] p-3 text-sm font-semibold text-white" : "rounded-xl border border-[#DCE2EB] bg-white p-3 text-sm font-semibold text-[#073B66]"}><CostIcon kind="layers" />Custos e consumo</button>
      <button type="button" aria-pressed={historyOpen} onClick={()=>setHistoryOpen(true)} className={historyOpen ? "rounded-xl bg-gradient-to-r from-[#061632] to-[#174C85] p-3 text-sm font-semibold text-white" : "rounded-xl border border-[#DCE2EB] bg-white p-3 text-sm font-semibold text-[#073B66]"}><CostIcon kind="history" />Histórico</button>
    </nav>
    <div hidden={historyOpen}><ZionAdminCostsLegacy /></div>
    {historyOpen ? <ZionAdminFinancialHistory /> : null}
  </div>;
}
export function projectMonthlyComposition(data: CostData) {
  const row=data.months.find(item=>item.month===`${data.anchor.slice(0,7)}-01`);
  const valid=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
  const fixed=row&&data.dataAvailability?.fixedCosts==="available"&&valid(row.fixedCents)?row.fixedCents:null;
  const manual=row&&!row.closed&&data.dataAvailability?.variableExpenses==="available"&&valid(row.manualBrlCents)?row.manualBrlCents:null;
  const remainder=row&&fixed!==null&&manual!==null&&valid(row.knownSubtotalCents)?row.knownSubtotalCents-fixed-manual:null;
  const services=row&&remainder!==null&&valid(remainder)&&(remainder>0||(data.dataAvailability?.officialOpenAi==="available"&&data.dataAvailability?.ptax==="available"&&row.officialOpenAiUsd===0))?remainder:null;
  return {fixed,manual,services,legacy:row?.closed===true};
}
function CostPendingPanel({kind,title,slot,pending,rows=2}:{kind:Parameters<typeof CostIcon>[0]["kind"];title:string;slot:string;pending:boolean;rows?:number}) {
  return <section className={`zion-v7-placeholder ${slot}`} aria-busy={pending} aria-label={title}>
    <h3><CostIcon kind={kind}/>{title}</h3>
    {pending?<div className="zion-v7-skeleton-group" aria-hidden="true">{Array.from({length:rows},(_,i)=><div className="zion-v7-skeleton-item" key={i}><span className="zion-v7-skeleton-line"/><span className="zion-v7-skeleton-line"/></div>)}</div>:<p>Dados indisponíveis para este recorte.</p>}
  </section>;
}
function ZionAdminCostsLegacy() {
  const [period,setPeriod]=useState<"day"|"week"|"month"|"year">("month");
  const [anchor,setAnchor]=useState(localToday);
  const [costSnapshot,setData]=useState<CostData|null>(null);
  const [monthlySnapshot,setMonthlySnapshot]=useState<CostData|null>(null);
  const [monthlyError,setMonthlyError]=useState<string|null>(null);
  const requestSequence=useRef(0);
  const latestQuery=useRef({period,anchor});
  latestQuery.current={period,anchor};
  const data=costSnapshot?.period===period && costSnapshot.anchor===anchor ? costSnapshot : null;
  const monthAnchor=`${anchor.slice(0,7)}-01`;
  const monthlyData=period==="month" ? data : monthlySnapshot?.period==="month" && monthlySnapshot.anchor===monthAnchor ? monthlySnapshot : null;
  const [error,setError]=useState<string|null>(null);
  const [feedback,setFeedback]=useState<string|null>(null);
  const [loading,setLoading]=useState(false);
  const [settledQuery,setSettledQuery]=useState<string|null>(null);
  const periodPending=loading||settledQuery!==`${period}:${anchor}`;
  const [saving,setSaving]=useState(false);
  const [editing,setEditing]=useState<FixedCost | "new" | null>(null);
  const [name,setName]=useState("");
  const [amount,setAmount]=useState("");
  const [frequency,setFrequency]=useState<CostFrequency>("monthly");
  const [catalogRefreshKey,setCatalogRefreshKey]=useState(0);
  const [catalogSummary,setCatalogSummary]=useState<{month:string;refreshKey:number;count:number|null}|null>(null);
  const [variableEditing,setVariableEditing]=useState<VariableExpense | "new" | null>(null);
  const [variableName,setVariableName]=useState("");
  const [variableCategory,setVariableCategory]=useState("");
  const [variableDescription,setVariableDescription]=useState("");
  const [variableAmount,setVariableAmount]=useState("");
  const [variableCurrency,setVariableCurrency]=useState<"BRL"|"USD">("BRL");
  const [variableDate,setVariableDate]=useState(localToday);
  const variableOperationKey=useRef<string|null>(null);
  const [variableCatalogItems,setVariableCatalogItems]=useState<VariableCatalogChoice[]|null>(null);
  const [variableCatalogLoading,setVariableCatalogLoading]=useState(false);
  const [variableCatalogError,setVariableCatalogError]=useState<string|null>(null);
  const [selectedVariableCatalogId,setSelectedVariableCatalogId]=useState("");
  const catalogRequestSequence=useRef(0);
  const fixedEditorRef=useRef<HTMLDivElement>(null);
  const variableEditorRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const editor=editing?fixedEditorRef.current:variableEditing?variableEditorRef.current:null;
    if(editor&&editor.closest("dialog[open]")){
      editor.scrollIntoView({block:"nearest"});
      editor.focus({preventScroll:true});
    }
  },[editing,variableEditing]);

  const year=Number(anchor.slice(0,4));
  const month=Number(anchor.slice(5,7));

  const fetchCosts=useCallback(async (signal?:AbortSignal) => {
    // Keep the monthly balance separate from the selected expense interval.
    if(latestQuery.current.period!==period || latestQuery.current.anchor!==anchor || signal?.aborted) return;
    const seq=++requestSequence.current;
    const active=()=>!signal?.aborted && requestSequence.current===seq && latestQuery.current.period===period && latestQuery.current.anchor===anchor;
    setLoading(true);setError(null);setMonthlyError(null);
    async function read(p:CostData["period"],a:string):Promise<CostData> {
      const query=new URLSearchParams({period:p,anchor:a});
      const response=await fetch(`/api/zion-admin/costs?${query}`,{cache:"no-store",credentials:"include",signal});
      const payload=await response.json().catch(()=>null);
      if(!response.ok||!payload||!payload.totals||!Array.isArray(payload.months)||payload.period!==p||payload.anchor!==a) throw new Error(payload?.error || "Não foi possível carregar os dados de custos.");
      return payload as CostData;
    }
    const selected=read(period,anchor).then(payload=>{if(active())setData(payload);}).catch(caught=>{if(active()){setData(null);setError(caught instanceof Error?caught.message:"Não foi possível carregar os custos.");}});
    const monthly=period==="month" ? Promise.resolve() : read("month",`${anchor.slice(0,7)}-01`).then(payload=>{if(active())setMonthlySnapshot(payload);}).catch(caught=>{if(active()){setMonthlySnapshot(null);setMonthlyError(caught instanceof Error?caught.message:"Balanço mensal indisponível.");}});
    await Promise.all([selected,monthly]);
    if(active()){setSettledQuery(`${period}:${anchor}`);setLoading(false);}
  },[period,anchor]);
  const latestFetch=useRef(fetchCosts);
  latestFetch.current=fetchCosts;
  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) void fetchCosts(controller.signal);
    });
    return () => controller.abort();
  }, [fetchCosts]);



  function startEditing(item: FixedCost|"new"){
    setEditing(item);setFeedback(null);
    if(item==="new"){setName("");setAmount("");setFrequency("monthly");}
    else {setName(item.name);setAmount((item.amount_cents/100).toFixed(2).replace(".",","));setFrequency(item.frequency);}
  }
  async function loadVariableCatalog(requestId:number){
    setVariableCatalogLoading(true);
    try {
      const response=await fetch("/api/zion-admin/costs/catalog",{
        cache:"no-store",
        credentials:"include",
      });
      const payload:unknown=await response.json().catch(()=>null);

      if(!response.ok || !payload || typeof payload!=="object" ||
         !("items" in payload) || !Array.isArray(payload.items)){
        throw new Error("CATALOGO_INDISPONIVEL");
      }

      const choices:VariableCatalogChoice[]=[];
      const ids=new Set<string>();

      for(const raw of payload.items){
        if(!raw || typeof raw!=="object"){
          throw new Error("ITEM_CATALOGO_INVALIDO");
        }
        const item=raw as Record<string,unknown>;
        const id=item.id;
        const name=item.name;
        const category=item.category;
        const currency=item.currency;
        const archivedAt=item.archived_at;

        if(typeof id!=="string" ||
           !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(id) ||
           ids.has(id) ||
           typeof name!=="string" || !name.trim() ||
           typeof category!=="string" || !category.trim() ||
           (currency!=="BRL" && currency!=="USD") ||
           (archivedAt!==null && typeof archivedAt!=="string")){
          throw new Error("ITEM_CATALOGO_INVALIDO");
        }

        ids.add(id);

        if(archivedAt===null){
          choices.push({
            id,
            name,
            category,
            currency,
            archived_at:null,
          });
        }
      }

      if(catalogRequestSequence.current===requestId){
        setVariableCatalogItems(choices);
        setVariableCatalogError(null);
      }
    } catch {
      if(catalogRequestSequence.current===requestId){
        setVariableCatalogItems(null);
        setVariableCatalogError(
          "Não foi possível carregar o catálogo. Nenhum lançamento foi autorizado."
        );
      }
    } finally {
      if(catalogRequestSequence.current===requestId){
        setVariableCatalogLoading(false);
      }
    }
  }
  function startVariableEditing(item: VariableExpense|"new"){
    setVariableEditing(item);setFeedback(null);variableOperationKey.current=null;
    const requestId=++catalogRequestSequence.current;
    setSelectedVariableCatalogId("");
    setVariableCatalogItems(null);
    setVariableCatalogError(null);
    setVariableCatalogLoading(false);
    if(item==="new") void loadVariableCatalog(requestId);
    if(item==="new"){setVariableName("");setVariableCategory("");setVariableDescription("");setVariableAmount("");setVariableCurrency("BRL");setVariableDate(localToday());}
    else {setVariableName(item.name);setVariableCategory(item.category);setVariableDescription(item.description||"");setVariableAmount((Number(item.amount_minor)/100).toFixed(2));setVariableCurrency(item.currency);setVariableDate(item.expense_date);}
  }
  async function submitVariable(action:"add_variable"|"edit_variable"|"cancel_variable",item?:VariableExpense){
    if(saving) return;
    if(action==="cancel_variable" && !window.confirm("Cancelar esta despesa? O lançamento continuará disponível no histórico de auditoria.")) return;
    if(!variableOperationKey.current) variableOperationKey.current=`zion-admin-variable-${crypto.randomUUID()}`;
    if(action!=="cancel_variable" && (!variableName.trim() || !variableCategory.trim() || !/^\d+(?:[.,]\d{1,2})?$/.test(variableAmount.trim()) || !variableDate)) {setFeedback("Informe nome, categoria, valor e data válidos.");return;}
    if(action==="add_variable"){
      const chosen=variableCatalogItems?.find(
        (entry)=>entry.id===selectedVariableCatalogId
      );
      if(variableCatalogLoading || variableCatalogError || !chosen ||
         chosen.name!==variableName ||
         chosen.category!==variableCategory ||
         chosen.currency!==variableCurrency){
        setFeedback("Selecione um nome permanente ativo e válido.");
        return;
      }
    }
    setSaving(true);setFeedback(null);
    try {
      const response=await fetch("/api/zion-admin/costs",{method:"POST",credentials:"include",headers:{"content-type":"application/json"},body:JSON.stringify({action,operationKey:variableOperationKey.current,catalogItemId:action==="add_variable"?selectedVariableCatalogId:undefined,id:item?.id,name:action==="cancel_variable"?undefined:variableName,category:action==="cancel_variable"?undefined:variableCategory,description:action==="cancel_variable"?undefined:variableDescription,amount:action==="cancel_variable"?undefined:variableAmount.replace(",","."),currency:action==="cancel_variable"?undefined:variableCurrency,expenseDate:action==="cancel_variable"?undefined:variableDate,competenceMonth:action==="cancel_variable"?undefined:`${variableDate.slice(0,7)}-01`,expectedUpdatedAt:action==="edit_variable"?item?.updated_at:undefined})});
      const payload=await response.json().catch(()=>null);
      if(!response.ok) throw new Error(payload?.error||"Não foi possível salvar a despesa variável.");
      setVariableEditing(null);variableOperationKey.current=null;setFeedback(action==="cancel_variable"?"Despesa cancelada e preservada no histórico.":"Despesa variável salva.");setCatalogRefreshKey((value)=>value+1);void latestFetch.current();
    } catch(caught){setFeedback(caught instanceof Error?caught.message:"Falha ao salvar a despesa variável.");}
    finally{setSaving(false);}
  }
  async function submitCost(action:"add"|"edit"|"remove",item?:FixedCost) {
    if(saving) return;
    if(action==="remove" && !window.confirm(`Excluir ${item?.name} dos custos a partir de ${nextMonthLabel()}? Os meses passados serão preservados.`)) return;
    const cleaned=amount.trim().replace(/^R\$\s*/, "").replace(/\s/g,"");
    const clean=cleaned.includes(",") ? cleaned.replace(/\./g,"").replace(",",".") : cleaned;
    const numeric=Number(clean);
    if(action!=="remove" && (!Number.isFinite(numeric)||numeric<0||!/^\d+(?:\.\d{1,2})?$/.test(clean))){
      setFeedback("Informe o valor em reais (ex.: 104,00).");return;
    }
    setSaving(true);setFeedback(null);
    try{
      const response=await fetch("/api/zion-admin/costs",{method:"POST",credentials:"include",headers:{"content-type":"application/json"},body:JSON.stringify({action,id:item?.id,name:action==="remove"?undefined:name,amountCents:action==="remove"?undefined:Math.round(numeric*100),frequency:action==="remove"?undefined:frequency})});
      const payload=await response.json().catch(()=>null);
      if(!response.ok) throw new Error(payload?.error||"Não foi possível salvar.");
      setEditing(null);setFeedback(`Despesa ${action==="remove"?"excluída":"atualizada"} para os meses a partir de ${nextMonthLabel()}. O histórico não mudou.`);
      void latestFetch.current();
    }catch(caught){setFeedback(caught instanceof Error?caught.message:"Falha ao salvar.");}
    finally{setSaving(false);}
  }

  function selectYear(value:number){if(!Number.isFinite(value))return;const chosen=Math.max(2020,Math.min(Number(localToday().slice(0,4)),Math.trunc(value)));const last=chosen===Number(localToday().slice(0,4))?Number(localToday().slice(5,7)):12;setAnchor(`${chosen}-${String(Math.min(month,last)).padStart(2,"0")}-01`);}
  const maxMonth=Math.max(1, Math.min(12, Number(localToday().slice(0,4))===year?Number(localToday().slice(5,7)):12));
  const aiTotal=data?.totals.aiCostUsd;
  const aiItems=data?CATEGORIES.map(([key])=>data.totals.breakdown[key]):[];
  const aiSharesKnown=data?.dataAvailability?.aiRuns==="available"&&data.totals.operationalCostCompleteness==="complete"&&typeof aiTotal==="number"&&Number.isFinite(aiTotal)&&aiTotal>0&&aiItems.every(item=>item&&(item.costCompleteness==="no_runs"||item.costCompleteness==="complete"&&typeof item.usd==="number"&&Number.isFinite(item.usd)&&item.usd>=0))&&Math.abs(aiItems.reduce((sum,item)=>sum+(item.costCompleteness==="no_runs"?0:item.usd??0),0)-aiTotal)<Math.max(1e-10,aiTotal*1e-8);
  return <section className="zion-costs-live zion-costs-v5-grid min-w-0" aria-label="Controle financeiro do ZION">
    <div className={`zion-costs-period-filters ${PALETTE.surface} flex flex-wrap items-center gap-2 p-2`}>
      <strong className="zion-costs-period-title">Período</strong>
      {([ ["day","Dia"],["week","Semana"],["month","Mês"],["year","Ano"]] as const).map(([key,label])=><button key={key} type="button" aria-pressed={period===key} onClick={()=>setPeriod(key)} className={`rounded-lg border px-4 py-2 text-xs font-semibold ${period===key?"border-cyan-400/50 bg-[#164653] text-[#a6f5f7]":"border-[#293944] bg-[#0c141b] text-[#aebec9] hover:border-[#428496]"}`}>{label}</button>)}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {(period==="day"||period==="week")?<label className="text-xs text-[#9fb8c4]">{period==="week"?"Escolha um dia da semana":"Escolha o dia"} <input aria-label="Data de referência" className={`${PALETTE.input} ml-2`} type="date" value={anchor} max={localToday()} onChange={(event)=>{if(event.target.value)setAnchor(event.target.value);}} /></label>:
          <><label className="text-xs text-[#9fb8c4]">Ano <input type="number" aria-label="Ano" className={`${PALETTE.input} ml-1 w-20`} min={2020} max={Number(localToday().slice(0,4))} value={year} onChange={e=>selectYear(Number(e.target.value))}/></label>
          {period==="month"?<label className="text-xs text-[#9fb8c4]">Mês <select aria-label="Mês" className={`${PALETTE.input} ml-1`} value={Math.min(month,maxMonth)} onChange={e=>setAnchor(`${year}-${String(e.target.value).padStart(2,"0")}-01`)}>{MONTHS.slice(0,maxMonth).map((name,index)=><option value={index+1} key={name}>{name}</option>)}</select></label>:null}</>}
      </div>
      <span className="zion-v7-period-status" role="status">{periodPending?<><CostIcon kind="refresh" spinning/><span className="zion-v7-period-message">Atualizando período…</span></>:null}</span>
      <details className="zion-costs-r2-note zion-costs-v5-period-criteria"><summary>Critérios do período</summary><p>{MONTHS[month-1]} de {year} · Balanço mensal e consulta de custos por período. Custos fixos a partir de 23/11/2026 (novembro integral); BRL da IA estimado pela PTAX.</p></details>
    </div>
    {!monthlyData?<ZionAdminCostsRecalculate pending={periodPending} onRecalculated={() => latestFetch.current()} />:null}
    {!periodPending&&error?<div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/[0.08] p-3 text-xs text-amber-100">{error}</div>:null}
    {feedback?<div role="status" className="rounded-xl border border-cyan-500/30 bg-cyan-500/[0.06] p-3 text-xs text-cyan-100">{feedback}</div>:null}
    {!periodPending&&monthlyError ? <p role="alert" className="zion-costs-warning">{monthlyError}</p> : null}
    {monthlyData ? <ZionAdminManualRevenue onRecalculated={() => latestFetch.current()} key={`${anchor.slice(0,7)}-01`} month={`${anchor.slice(0,7)}-01`} totalCostCents={monthlyData.totals.totalCents} knownSubtotalCents={monthlyData.totals.knownSubtotalCents} costsComplete={monthlyData.totals.totalCents !== null && monthlyData.dataAvailability?.metaFinancialEvidence==="available"} composition={projectMonthlyComposition(monthlyData)} closureLabel={monthlyData.months.some(row=>row.month===monthAnchor && row.closed)?"Fechamento legado":monthAnchor===`${localToday().slice(0,7)}-01`?"Mês atual · em aberto":"Consulte a situação no Histórico"} /> : <CostPendingPanel kind="chart" title="Balanço mensal · receita e despesas" slot="zion-costs-balance zion-v7-balance-placeholder" pending={periodPending} rows={5}/>}
    {data?<>
      {period!=="month" ? <section className="zion-costs-period-summary"><h3>Consulta de custos do período</h3><p>O balanço acima continua mensal. Os valores abaixo pertencem somente ao recorte selecionado.</p><div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
        <FinancialCard label="Custos fixos" value={brl(data.totals.fixedCents)} sub="Despesas cadastradas, conforme a vigência" />
        <FinancialCard label="Custos variáveis conhecidos" value={data.totals.variableCents != null ? brl(data.totals.variableCents) : brl(Math.max(0, data.totals.knownSubtotalCents - data.totals.fixedCents))} sub="OpenAI oficial + manuais BRL ativos; USD sem câmbio não incluído" />
        <FinancialCard accent label="Subtotal financeiro" value={data.totals.totalCents != null ? brl(data.totals.totalCents) : brl(data.totals.knownSubtotalCents)} sub={data.totals.totalCents != null ? "Fontes financeiras conhecidas no período" : "Parcial; não representa pagamento comprovado"} />
        <FinancialCard label="Execuções da IA" value={sourceNumber(data.totals.executions,data.dataAvailability?.aiRuns)} sub={`${costNumber(data.totals.tokens,data.dataAvailability?.aiRuns,data.totals.tokenCompleteness)} tokens utilizados`} />
      </div></section> : null}
      {(data.totals.totalCents==null || data.totals.unpricedExecutions>0)?<details className="zion-costs-r2-note zion-costs-partial-note"><summary>Subtotal parcial · fontes financeiras pendentes</summary><p>O subtotal conhecido está parcial: fonte oficial incompleta, câmbio ausente, USD manual sem conversão ou {data.totals.unpricedExecutions} execução(ões) sem custo operacional. Não presumimos custo zero.</p></details>:null}
    </>:null}
    {!data&&period!=="month"?<CostPendingPanel kind="chart" title="Consulta de custos do período" slot="zion-costs-period-summary zion-v7-period-placeholder" pending={periodPending} rows={4}/>:null}
    <ZionAdminOpenAiOfficialCosts />
    <ZionAdminMetaCosts />
    {data?<>
      <div className="zion-costs-r2-management zion-costs-v5-management">
        <CostDisclosure kind="receipt" busy={saving} title="Despesas variáveis manuais" subtitle="Custos adicionais informados manualmente" metrics={<><CostMetric label="Catálogo" value={catalogSummary?.month===monthAnchor&&catalogSummary.refreshKey===catalogRefreshKey&&catalogSummary.count!==null?`${catalogSummary.count} registros`:"Não apurado"}/><CostMetric label="Lançamentos no recorte" value={data.dataAvailability?.variableExpenses==="available"&&data.variableExpenses!==null?data.variableExpenses.length:"Não apurado"}/><CostMetric label="BRL mensal conhecido" tone="total" value={monthlyData?brl(projectMonthlyComposition(monthlyData).manual):"Não apurado"}/></>}>
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-semibold text-white">Despesas variáveis manuais</h3><p className="text-[11px] text-[#91a7b6]">Cadastros, lançamentos e vigência. O catálogo permanece mensal; os lançamentos seguem o recorte selecionado. Lançamentos pontuais da competência selecionada. Despesas ativas em BRL entram no subtotal conhecido. Valores em USD dependem de conversão disponível. O subtotal pode ser parcial.</p></div><button className={PALETTE.action} type="button" onClick={()=>startVariableEditing("new")}>+ Adicionar despesa</button></div>
          <ZionAdminVariableExpenseCatalog month={`${anchor.slice(0, 7)}-01`} refreshKey={catalogRefreshKey} onSummary={setCatalogSummary} />
          {data.dataAvailability?.variableExpenses==="unavailable"||data.variableExpenses===null?<div role="status" className="mt-3 rounded-lg border border-amber-500/35 bg-amber-500/[0.08] p-3 text-xs text-amber-100">Despesas variáveis indisponíveis. Nenhum total foi presumido.</div>:data.variableExpenses.length===0?<p className="mt-3 rounded-lg border border-[#293943] p-3 text-xs text-[#91a7b6]">Nenhuma despesa manual encontrada neste período.</p>:<div className="mt-3 overflow-x-auto"><table className="zion-variable-launch-table w-full text-left text-xs"><thead className="text-[10px] uppercase text-[#7d9bad]"><tr className="border-b border-[#293b46]"><th className="pb-2">Data</th><th className="pb-2">Despesa</th><th className="pb-2">Categoria</th><th className="pb-2 text-right">Valor</th><th className="pb-2">Estado</th><th className="pb-2 text-right">Ações</th></tr></thead><tbody>{data.variableExpenses.map(item=><tr key={item.id} className="border-b border-[#24333c] last:border-0"><td className="py-2.5">{formatCostDisplayDate(item.expense_date)}</td><td className="py-2.5 font-medium text-[#e3f1f2]">{item.name}{item.description?<span className="block text-[10px] text-[#819eae]">{item.description}</span>:null}</td><td className="py-2.5 text-[#90a5b4]">{item.category}</td><td className="py-2.5 text-right tabular-nums">{item.currency} {(Number(item.amount_minor)/100).toFixed(2)}</td><td className={`py-2.5 ${item.status==="cancelled"?"text-[#9aaab3]":"text-emerald-300"}`}>{item.status==="cancelled"?"Cancelada":"Ativa"}</td><td className="py-2.5 text-right whitespace-nowrap">{item.status==="active"?<><button type="button" aria-label={`Editar ${item.name}`} disabled={saving} onClick={()=>startVariableEditing(item)} className="rounded-md p-1.5 text-[#6bd1df] hover:bg-cyan-500/10" title="Editar despesa"><CostIcon kind="edit"/></button><button type="button" aria-label={`Cancelar ${item.name}`} onClick={()=>void submitVariable("cancel_variable",item)} disabled={saving} className="rounded-md p-1.5 text-red-300 hover:bg-red-500/10">Cancelar</button></>:<span className="text-[10px] text-[#819eae]">Histórico</span>}</td></tr>)}</tbody></table></div>}
        {feedback?<p role="status" className="zion-costs-v5-feedback">{feedback}</p>:null}{variableEditing?<div ref={variableEditorRef} tabIndex={-1} className="zion-costs-v5-editor" aria-label="Editar despesa variável"><form onSubmit={e=>{e.preventDefault();void submitVariable(variableEditing==="new"?"add_variable":"edit_variable",variableEditing==="new"?undefined:variableEditing);}} className="w-full max-w-md space-y-3 rounded-2xl border border-[#3b7e8b] bg-[#0d1b24] p-5 shadow-2xl"><h3 className="text-base font-semibold text-white">{variableEditing==="new"?"Adicionar despesa variável":"Editar despesa variável"}</h3>{variableEditing==="new"?(
  <label className="block text-xs text-[#aebdc5]">
    Nome permanente
    <select
      required
      value={selectedVariableCatalogId}
      disabled={saving||variableCatalogLoading||!!variableCatalogError}
      onChange={event=>{
        const chosen=variableCatalogItems?.find(
          entry=>entry.id===event.target.value
        );
        setSelectedVariableCatalogId(chosen?.id||"");
        setVariableName(chosen?.name||"");
        setVariableCategory(chosen?.category||"");
        setVariableCurrency(chosen?.currency||"BRL");
        variableOperationKey.current=null;
      }}
      className={`${PALETTE.input} mt-1 w-full`}
    >
      <option value="">Selecione uma despesa cadastrada</option>
      {(variableCatalogItems||[]).map(entry=>(
        <option key={entry.id} value={entry.id}>
          {entry.name} — {entry.category}
        </option>
      ))}
    </select>
  </label>
):(
  <div className="text-xs text-[#aebdc5]">
    Nome: <span className="text-white">{variableName}</span>
  </div>
)}
{variableEditing==="new" && variableCatalogLoading?(
  <p role="status" className="text-xs text-[#91a7b6]">
    Carregando nomes permanentes...
  </p>
):null}
{variableEditing==="new" && variableCatalogError?(
  <p role="alert" className="text-xs text-amber-200">
    {variableCatalogError}
  </p>
):null}
{variableEditing==="new" && variableCatalogItems?.length===0?(
  <p className="text-xs text-amber-200">
    Nenhum nome ativo cadastrado. Cadastre um nome antes de lançar a despesa.
  </p>
):null}<div className="text-xs text-[#aebdc5]">Categoria: <span className="text-white">{variableCategory||"—"}</span></div><label className="block text-xs text-[#aebdc5]">Descrição opcional<textarea maxLength={2000} value={variableDescription} onChange={e=>setVariableDescription(e.target.value)} className={`${PALETTE.input} mt-1 w-full`} /></label><div className="grid grid-cols-2 gap-2"><label className="block text-xs text-[#aebdc5]">Valor<input required inputMode="decimal" value={variableAmount} onChange={e=>setVariableAmount(e.target.value)} className={`${PALETTE.input} mt-1 w-full`} placeholder="100,00" /></label><div className="text-xs text-[#aebdc5]">Moeda: <span className="text-white">{variableCurrency}</span></div></div><label className="block text-xs text-[#aebdc5]">Data da despesa<input required type="date" value={variableDate} onChange={e=>setVariableDate(e.target.value)} className={`${PALETTE.input} mt-1 w-full`} /></label><p className="text-[11px] text-[#91a7b6]">Competência calculada: {variableDate?`${variableDate.slice(0,7)}-01`:"—"}</p><div className="flex justify-end gap-2"><button type="button" className="rounded-lg border border-[#3e4b57] px-3 py-2 text-xs text-white" onClick={()=>setVariableEditing(null)}>Cancelar</button><button disabled={saving||(variableEditing==="new"&&(!selectedVariableCatalogId||variableCatalogLoading||!!variableCatalogError))} type="submit" className={PALETTE.action}>{saving?"Salvando...":"Salvar despesa"}</button></div></form></div>:null}
        </CostDisclosure>
        <CostDisclosure kind="layers" busy={saving} title="Despesas fixas" subtitle="Custos recorrentes do ZION (assinaturas, infraestrutura)" metrics={<CostMetric label="Total mensal" tone="total" value={monthlyData?brl(projectMonthlyComposition(monthlyData).fixed):"Não apurado"}/>}>
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-semibold text-white">Despesas fixas</h3><p className="text-[11px] text-[#91a7b6]">Edições e exclusões passam a valer em {nextMonthLabel()}.</p></div><button className={PALETTE.action} type="button" onClick={()=>startEditing("new")}>+ Adicionar custo</button></div>
          <div className="mt-3 overflow-x-auto"><table className="w-full text-left text-xs"><thead className="text-[10px] uppercase text-[#7d9bad]"><tr className="border-b border-[#293b46]"><th className="pb-2">Custo</th><th className="pb-2">Periodicidade</th><th className="pb-2 text-right">Valor</th><th className="pb-2 text-right">Ações</th></tr></thead><tbody>{data.fixedCosts.map((item)=><tr className="border-b border-[#24333c] last:border-0" key={item.id}><td className="py-2.5 pr-2 font-medium text-[#e3f1f2]">{item.name}{!item.enabled?<span className="ml-2 text-[10px] text-amber-300">Excluído a partir da vigência</span>:null}</td><td className="py-2 text-[#90a5b4]">{item.frequency==="annual"?"Anual (rateado)":"Mensal"}</td><td className="py-2 text-right text-[#d9f9fb] tabular-nums">{brl(item.amount_cents)}</td><td className="py-2 text-right whitespace-nowrap"><button type="button" aria-label={`Editar ${item.name}`} onClick={()=>startEditing(item)} className="rounded-md p-1.5 text-[#6bd1df] hover:bg-cyan-500/10" title="Editar custo"><CostIcon kind="edit"/></button><button type="button" aria-label={`Excluir ${item.name}`} onClick={()=>void submitCost("remove",item)} disabled={saving} className="rounded-md p-1.5 text-red-300 hover:bg-red-500/10" title="Excluir dos próximos meses"><CostIcon kind="trash"/></button></td></tr>)}</tbody></table></div>
          <p className="mt-2 text-[11px] text-[#819eae]">Domínio: os R$ 40 anuais são distribuídos por 12 meses, com ajuste dos centavos para totalizar exatamente R$ 40 no ano.</p>
        {feedback?<p role="status" className="zion-costs-v5-feedback">{feedback}</p>:null}{editing?<div ref={fixedEditorRef} tabIndex={-1} className="zion-costs-v5-editor" aria-label="Editar despesa fixa"><form onSubmit={e=>{e.preventDefault();void submitCost(editing==="new"?"add":"edit",editing==="new"?undefined:editing);}} className="w-full max-w-md space-y-3 rounded-2xl border border-[#3b7e8b] bg-[#0d1b24] p-5 shadow-2xl"><div><h3 className="text-base font-semibold text-white">{editing==="new"?"Adicionar despesa fixa":"Editar despesa fixa"}</h3><p className="mt-1 text-xs text-[#a2b8c3]">A alteração começará em {nextMonthLabel()}. Fechamentos antigos não serão modificados.</p></div><label className="block text-xs text-[#aebdc5]">Nome<input required maxLength={100} value={name} onChange={e=>setName(e.target.value)} className={`${PALETTE.input} mt-1 w-full`} placeholder="Ex.: Hospedagem"/></label><label className="block text-xs text-[#aebdc5]">Valor em reais<input required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} className={`${PALETTE.input} mt-1 w-full`} placeholder="100,00"/></label><label className="block text-xs text-[#aebdc5]">Frequência<select value={frequency} onChange={e=>setFrequency(e.target.value as CostFrequency)} className={`${PALETTE.input} mt-1 w-full`}><option value="monthly">Mensal</option><option value="annual">Anual (dividido por 12)</option></select></label><div className="flex justify-end gap-2"><button type="button" className="rounded-lg border border-[#3e4b57] px-3 py-2 text-xs text-white" onClick={()=>setEditing(null)}>Cancelar</button><button disabled={saving} type="submit" className={PALETTE.action}>{saving?"Salvando...":"Salvar para o próximo mês"}</button></div></form></div>:null}
        </CostDisclosure>
      </div>
    </>:null}
    {!data?<><CostPendingPanel kind="receipt" title="Despesas variáveis manuais" slot="zion-costs-v5-card zion-v7-source-placeholder" pending={periodPending}/><CostPendingPanel kind="layers" title="Despesas fixas" slot="zion-costs-v5-card zion-v7-source-placeholder" pending={periodPending}/></>:null}
    {!monthlyData?<CostPendingPanel kind="chart" title="Composição das despesas do mês" slot="zion-costs-v5-composition zion-v7-chart-placeholder" pending={periodPending} rows={3}/>:null}
    {!data?<CostPendingPanel kind="cpu" title="Uso da IA por tipo" slot="zion-costs-r2-cpu zion-v7-ai-placeholder" pending={periodPending} rows={5}/>:null}
    {data?<>
      <CostDisclosure kind="cpu" title="Uso da IA por tipo" subtitle="Execuções, tokens e custo operacional estimado" defaultOpen metrics={<CostMetric label="Consumo total em USD" tone="total" value={costUsd(data.totals.aiCostUsd,data.dataAvailability?.aiRuns,data.totals.costCompleteness)}/>}><div className="zion-costs-r2-ai-list">{CATEGORIES.map(([key,label])=>{const item=data.totals.breakdown[key];const messages=formatAiTypeMessages(key,data.totals.messagesSales,data.totals.messagesAssistant,data.dataAvailability?.messagesSales,data.dataAvailability?.messagesAssistant);const share=aiSharesKnown&&typeof aiTotal==="number"&&item?(item.costCompleteness==="no_runs"?0:(item.usd??0)/aiTotal*100):null;return <div key={key} className="zion-costs-r2-ai-row"><CostIcon kind={key}/><div><div className="text-xs font-medium text-[#e8f2f5]">{label}</div><div className="text-[11px] text-[#8ba4b2]">{sourceNumber(item?.runs,data.dataAvailability?.aiRuns)} exec. · {item?.tokenCompleteness==="no_runs"&&data.dataAvailability?.aiRuns==="available"?"Sem execuções":`${costNumber(item?.tokens,data.dataAvailability?.aiRuns,item?.tokenCompleteness)} tokens`}{messages?<> · {messages}</>:null}</div></div><div className="zion-costs-v5-ai-share">{share!==null?<><span className="zion-costs-v5-track"><span style={{width:`${Math.min(100,Math.max(0,share))}%`}}/></span><small>{share.toLocaleString("pt-BR",{maximumFractionDigits:1})}%</small></>:<small>—</small>}</div><div aria-label="Custo individual em USD" className="text-right text-xs font-semibold tabular-nums text-[#8ae6ec]">{costUsd(item?.usd,data.dataAvailability?.aiRuns,item?.costCompleteness)}</div></div>;})}</div><details className="zion-costs-r2-note zion-costs-ai-details"><summary>Critérios e totais operacionais</summary><p className="text-xs text-[#91a7b6]">{sourceNumber(data.totals.executions,data.dataAvailability?.aiRuns)} execuções · {costNumber(data.totals.tokens,data.dataAvailability?.aiRuns,data.totals.tokenCompleteness)} tokens no recorte</p><p className="mt-1 text-[11px] text-[#91a7b6]">O custo pertence à execução de IA, não é cobrado de novo por token ou mensagem.</p><p className="zion-costs-r2-source">Total consolidado da fonte ai_runs.cost_usd</p></details></CostDisclosure>
      <details className="zion-costs-r2-note"><summary>Fontes e critérios de apuração</summary><p className="text-[11px] leading-5 text-[#879da9]">{data.note} Fonte da cotação: {data.fxSource}. Para reconciliação com a fatura real de cartão, é necessário conferir a taxa efetivamente cobrada. Custos operacionais de ai_runs não são somados novamente ao ledger oficial OpenAI.</p></details>
    </>:null}
  </section>;
}
