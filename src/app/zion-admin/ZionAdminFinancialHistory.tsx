"use client";

import { useEffect, useState } from "react";
import { CostIcon, CostRefreshButton } from "./ZionAdminCostsVisual";

type HistoryMonth = {
  month: string;
  preclosure: {
    status: "not_generated" | "preliminary";
    revision: number | null;
    pendingSources: string[];
    auditVerified: boolean;
  };
  revenue: {
    status: "not_reported" | "confirmed";
    amountBrlCents: number | null;
    revision: number | null;
    updatedAt: string | null;
  };
  snapshotRevenue: {
    status:
      | "no_preclosure"
      | "legacy_not_recorded"
      | "confirmed"
      | "not_reported";
    amountBrlCents: number | null;
    revision: number | null;
    matchesCurrent: boolean | null;
  };
  costs: {
    fixedRegisteredBrlCents: number | null;
    manualRegisteredBrlCents: number | null;
    openAiKnownBrlCents: number | null;
    knownSubtotalBrlCents: number | null;
    complete: boolean;
  };
  result: {
    status: "unavailable" | "partial";
    netBrlCents: number | null;
    definitive: false;
    basis: string;
  };
};

type AccumulatedFinancialHistory = {
  status: "partial" | "unavailable";
  definitive: false;
  evaluatedMonths: number;
  includedMonths: string[];
  excludedMonths: string[];
  revenueBrlCents: number | null;
  knownCostsBrlCents: number | null;
  netBrlCents: number | null;
  basis: "confirmed_revenues_and_latest_preclosure_known_costs";
};

type FinancialHistoryPayload = {
  months: HistoryMonth[];
  accumulated: AccumulatedFinancialHistory;
  currentMonth: string;
  selectedYear: number;
};
function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function validCents(value: unknown, negative = false): boolean {
  return value === null || (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    (negative || value >= 0)
  );
}

function validateHistory(raw: unknown): HistoryMonth[] {
  const payload = asObject(raw);

  if (
    !payload ||
    payload.ok !== true ||
    !Array.isArray(payload.history) ||
    payload.history.length > 12 ||
    payload.definitiveFinancialCloseAvailable !== false
  ) {
    throw new Error("O histórico financeiro retornou dados inválidos.");
  }

  const months = new Set<string>();

  for (const item of payload.history) {
    const row = asObject(item);
    const pre = asObject(row?.preclosure);
    const revenue = asObject(row?.revenue);
    const snapshot = asObject(row?.snapshotRevenue);
    const costs = asObject(row?.costs);
    const result = asObject(row?.result);

    if (
      !row ||
      typeof row.month !== "string" ||
      !/^20\d{2}-(0[1-9]|1[0-2])-01$/.test(row.month) ||
      months.has(row.month) ||
      !pre || !revenue || !snapshot || !costs || !result ||
      !["not_generated", "preliminary"].includes(String(pre.status)) ||
      !Array.isArray(pre.pendingSources) ||
      !pre.pendingSources.every((v: unknown) => typeof v === "string") ||
      !["confirmed", "not_reported"].includes(String(revenue.status)) ||
      !["no_preclosure", "legacy_not_recorded", "confirmed", "not_reported"]
        .includes(String(snapshot.status)) ||
      !validCents(revenue.amountBrlCents) ||
      !validCents(snapshot.amountBrlCents) ||
      !validCents(costs.knownSubtotalBrlCents) ||
      !validCents(costs.fixedRegisteredBrlCents) ||
      !validCents(costs.manualRegisteredBrlCents) ||
      !validCents(costs.openAiKnownBrlCents) ||
      !validCents(result.netBrlCents, true) ||
      costs.complete !== false ||
      result.definitive !== false ||
      !["partial", "unavailable"].includes(String(result.status))
    ) {
      throw new Error("O histórico financeiro contém valores inconsistentes.");
    }

    if (
      (revenue.status === "confirmed" &&
        (revenue.amountBrlCents === null ||
          !Number.isSafeInteger(revenue.revision))) ||
      (revenue.status === "not_reported" &&
        revenue.amountBrlCents !== null) ||
      (result.status === "partial" && result.netBrlCents === null) ||
      (pre.status === "preliminary" && pre.auditVerified !== true)
    ) {
      throw new Error("O histórico financeiro não pôde ser validado.");
    }

    months.add(row.month);
  }

  return payload.history as HistoryMonth[];
}

function validateAccumulated(
  raw: unknown,
  history: HistoryMonth[],
): AccumulatedFinancialHistory {
  const payload = asObject(raw);
  const accumulated = asObject(payload?.accumulated);

  if (
    !accumulated ||
    accumulated.definitive !== false ||
    accumulated.basis !==
      "confirmed_revenues_and_latest_preclosure_known_costs" ||
    accumulated.evaluatedMonths !== history.length ||
    !["partial", "unavailable"].includes(String(accumulated.status)) ||
    !Array.isArray(accumulated.includedMonths) ||
    !Array.isArray(accumulated.excludedMonths)
  ) {
    throw new Error("Acumulado financeiro invalido.");
  }

  const included: string[] = [];
  const excluded: string[] = [];
  let revenueTotal = 0;
  let costsTotal = 0;
  let netTotal = 0;

  for (const item of history) {
    if (
      item.result.definitive !== false ||
      item.costs.complete !== false
    ) {
      throw new Error("Acumulado financeiro invalido.");
    }

    const revenue = item.revenue.amountBrlCents;
    const costs = item.costs.knownSubtotalBrlCents;
    const net = item.result.netBrlCents;

    if (
      item.revenue.status !== "confirmed" ||
      revenue === null ||
      costs === null ||
      item.result.status !== "partial" ||
      net === null
    ) {
      excluded.push(item.month);
      continue;
    }

    if (
      !Number.isSafeInteger(revenue) ||
      revenue < 0 ||
      !Number.isSafeInteger(costs) ||
      costs < 0 ||
      !Number.isSafeInteger(net) ||
      revenue - costs !== net
    ) {
      throw new Error("Acumulado financeiro inconsistente.");
    }

    const nextRevenue = revenueTotal + revenue;
    const nextCosts = costsTotal + costs;
    const nextNet = netTotal + net;

    if (
      !Number.isSafeInteger(nextRevenue) ||
      !Number.isSafeInteger(nextCosts) ||
      !Number.isSafeInteger(nextNet)
    ) {
      throw new Error("Acumulado financeiro excedeu o limite.");
    }

    revenueTotal = nextRevenue;
    costsTotal = nextCosts;
    netTotal = nextNet;
    included.push(item.month);
  }

  const available = included.length > 0;

  if (
    accumulated.includedMonths.length !== included.length ||
    accumulated.excludedMonths.length !== excluded.length ||
    accumulated.includedMonths.some(
      (value: unknown, index: number) => value !== included[index],
    ) ||
    accumulated.excludedMonths.some(
      (value: unknown, index: number) => value !== excluded[index],
    ) ||
    accumulated.status !== (available ? "partial" : "unavailable") ||
    accumulated.revenueBrlCents !== (available ? revenueTotal : null) ||
    accumulated.knownCostsBrlCents !== (available ? costsTotal : null) ||
    accumulated.netBrlCents !== (available ? netTotal : null)
  ) {
    throw new Error("Acumulado financeiro nao confere com o historico.");
  }

  return accumulated as AccumulatedFinancialHistory;
}
async function loadHistory(signal: AbortSignal, year: number | "current"): Promise<FinancialHistoryPayload> {
  const response = await fetch(`/api/zion-admin/financial-history?year=${year}`, {
    credentials: "include",
    cache: "no-store",
    signal,
  });

  const payload: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const error = asObject(payload)?.error;
    throw new Error(
      typeof error === "string"
        ? error
        : "Não foi possível consultar o histórico financeiro.",
    );
  }

  const months = validateHistory(payload);
  const accumulated = validateAccumulated(payload, months);
  const calendar = asObject(payload);
  const currentMonth = calendar?.currentMonth;
  const selectedYear = calendar?.selectedYear;
  if (typeof currentMonth !== "string" || !/^20\d{2}-(0[1-9]|1[0-2])-01$/.test(currentMonth) ||
      typeof selectedYear !== "number" || !Number.isInteger(selectedYear) || selectedYear < 2026 ||
      selectedYear > Number(currentMonth.slice(0,4)) || (year !== "current" && year !== selectedYear) ||
      (year === "current" && selectedYear !== Number(currentMonth.slice(0,4)))) {
    throw new Error("Período do histórico inválido.");
  }
  const count = selectedYear === Number(currentMonth.slice(0,4)) ? Number(currentMonth.slice(5,7)) : 12;
  if (months.length !== count || months.some((item, index) => item.month !== `${selectedYear}-${String(count-index).padStart(2,"0")}-01`)) {
    throw new Error("Competências do histórico incompletas ou fora do período.");
  }
  return { months, accumulated, currentMonth, selectedYear };
}

function brl(value: number | null): string {
  if (value === null) return "Não informado";

  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value / 100);
}

function monthName(month: string): string {
  const year = Number(month.slice(0, 4));
  const number = Number(month.slice(5, 7));

  const formattedMonth = new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, number - 1, 1)));
  return formattedMonth.charAt(0).toLocaleUpperCase("pt-BR") +
    formattedMonth.slice(1);
}

const pendingLabels: Record<string, string> = {
  fixed_costs: "Custos fixos",
  manual_expenses: "Despesas manuais",
  manual_revenue: "Receita não informada",
  openai_official: "Apuração oficial OpenAI",
  openai_ptax: "Conversão PTAX",
  meta_financial_authority: "Comprovação financeira da Meta",
  meta_invoice: "Comprovação financeira da Meta",
};

function snapshotRevenueLabel(item: HistoryMonth): string {
  const snapshot = item.snapshotRevenue;

  switch (snapshot.status) {
    case "confirmed":
      return `${brl(snapshot.amountBrlCents)} (revisão ${snapshot.revision})`;
    case "not_reported":
      return "Não informada no pré-fechamento";
    case "legacy_not_recorded":
      return "Não registrada no modelo anterior";
    default:
      return "Sem pré-fechamento";
  }
}

type LiveCosts = {
  month: string; fixed: number; manual: number | null; services: number | null;
  total: number; closed: boolean; manualUsd: number | null;
  closures: Array<{month: string; fixed: number; variable: number; total: number}>;
  closeCandidates: string[];
};
function nonnegative(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function projectLiveCosts(raw: unknown, month: string): LiveCosts {
  const data = asObject(raw);
  const row = asObject(data?.selectedMonth);
  const availability = asObject(data?.dataAvailability);
  if (!data || data.period !== "month" || !row || row.month !== month ||
      !availability || availability.fixedCosts !== "available" || typeof row.closed !== "boolean" ||
      !nonnegative(row.fixedCents) || !nonnegative(row.knownSubtotalCents) ||
      row.knownSubtotalCents < row.fixedCents || !Array.isArray(data.historicalClosures)) {
    throw new Error("Custos atuais não puderam ser validados.");
  }
  const manual = !row.closed && availability.variableExpenses === "available" && nonnegative(row.manualBrlCents) ? row.manualBrlCents : null;
  const remainder = manual === null ? null : row.knownSubtotalCents - row.fixedCents - manual;
  // A positive remainder is already included in the canonical subtotal. Zero needs stronger evidence.
  const services = remainder !== null && nonnegative(remainder) &&
    (remainder > 0 || (availability.officialOpenAi === "available" && availability.ptax === "available" && row.officialOpenAiUsd === 0)) ? remainder : null;
  const closures: LiveCosts["closures"] = [];
  for (const rawClosure of data.historicalClosures) {
    const c = asObject(rawClosure);
    if (!c || typeof c.month !== "string" || !/^20\d{2}-(0[1-9]|1[0-2])-01$/.test(c.month)) throw new Error("Registro de fechamento inválido.");
    const f = c.fixed_brl_cents, v = c.variable_brl_cents, t = c.total_brl_cents;
    if (!nonnegative(f) || !nonnegative(v) || !nonnegative(t) || f + v !== t || closures.some(item => item.month === c.month)) throw new Error("Valores de fechamento inconsistentes.");
    closures.push({month:c.month,fixed:f,variable:v,total:t});
  }
  return {month, fixed:row.fixedCents, manual, services, total:row.knownSubtotalCents, closed:row.closed,
    manualUsd:manual !== null && nonnegative(row.manualUsdCents) ? row.manualUsdCents : null, closures,
    closeCandidates: Array.isArray(data.closeCandidates) ? data.closeCandidates.filter((v): v is string => typeof v === "string" && /^20\d{2}-(0[1-9]|1[0-2])-01$/.test(v)) : []};
}
async function loadLiveCosts(month: string, signal: AbortSignal): Promise<LiveCosts> {
  const query = new URLSearchParams({period:"month",anchor:month});
  const response = await fetch(`/api/zion-admin/costs?${query}`, {credentials: "include", cache: "no-store", signal});
  if (!response.ok) throw new Error("Não foi possível consultar as despesas do mês em aberto.");
  return projectLiveCosts(await response.json(), month);
}
const panel = "rounded-xl border border-[#DCE2EB] bg-white p-4 shadow-sm";
const action = "rounded-lg border border-[#DCE2EB] bg-white px-4 py-2 text-sm font-semibold text-[#073B66] hover:bg-[#E0EBFF] focus-visible:outline-2 focus-visible:outline-[#0563E8]";
const activeAction = "rounded-lg border border-[#073B66] bg-gradient-to-r from-[#061632] to-[#174C85] px-4 py-2 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-[#0563E8]";
function HistoryIcon({kind}: {kind:"in"|"out"|"result"|"fixed"|"manual"|"api"|"calendar"}) {
  const paths = {in:"M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",out:"M12 15V3m-5 5 5-5 5 5M4 16v4h16v-4",result:"M4 19V5m0 14h16M8 15l4-4 3 2 5-6",fixed:"M4 5h16v14H4zM4 9h16m-4 5h2",manual:"M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6m-6 4h6",api:"M8 7h8v10H8zM12 3v4m0 10v4M4 12h4m8 0h4",calendar:"M4 6h16v14H4zM8 3v6m8-6v6M4 10h16"};
  return <span className={`zion-costs-v6-history-icon zion-costs-v6-history-${kind} inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg`} aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[kind]}/></svg></span>;
}
function metric(label: string, value: string, negative = false) {
  const kind = label.startsWith("Entradas") ? "in" : label.startsWith("Saídas") ? "out" : label.startsWith("Resultado") ? "result" : label.startsWith("Gastos fixos") ? "fixed" : label.startsWith("Gastos variáveis") ? "manual" : "api";
  return <div className={`zion-costs-v6-history-metric zion-costs-v6-history-${kind} flex min-w-0 items-center gap-3 rounded-xl border border-[#DCE2EB] p-3`}><HistoryIcon kind={kind}/><div className="min-w-0"><p className="text-xs font-medium text-[#475569]">{label}</p><p className={`mt-1 break-words text-xl font-bold tabular-nums ${negative ? "text-[#B91C1C]" : "text-[#0C1730]"}`}>{value}</p></div></div>;
}
function financialView(item: HistoryMonth, currentMonth: string, live: LiveCosts | null) {
  const current = item.month === currentMonth;
  const currentLive = current && live?.month === currentMonth ? live : null;
  const revenue = item.revenue.status === "confirmed" ? item.revenue.amountBrlCents : null;
  const frozen = !current && item.preclosure?.status === "not_generated" ? live?.closures.find(row=>row.month===item.month) ?? null : null;
  const fixed = currentLive ? currentLive.fixed : frozen ? frozen.fixed : item.costs.fixedRegisteredBrlCents;
  const manual = currentLive ? currentLive.manual : item.costs.manualRegisteredBrlCents;
  const services = currentLive ? currentLive.services : item.costs.openAiKnownBrlCents;
  const total = currentLive ? currentLive.total : frozen ? frozen.total : item.costs.knownSubtotalBrlCents;
  const net = (currentLive || frozen) ? (revenue !== null && total !== null && Number.isSafeInteger(revenue-total) ? revenue-total : null) : item.result.netBrlCents;
  return {current,currentLive,frozen,revenue,fixed,manual,services,total,net};
}
export default function ZionAdminFinancialHistory() {
  const [history, setHistory] = useState<FinancialHistoryPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"month"|"year">("month");
  const [year, setYear] = useState<number|"current">("current");
  const [selected, setSelected] = useState<string|null>(null);
  const [expandedYear, setExpandedYear] = useState<number|null>(null);
  const [revision, setRevision] = useState(0);
  const [live, setLive] = useState<LiveCosts|null>(null);
  const [liveError, setLiveError] = useState<string|null>(null);
  const [currentMonth,setCurrentMonth] = useState<string|null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void loadHistory(controller.signal, year).then(result => {
      if (!controller.signal.aborted) { setHistory(result); setCurrentMonth(result.currentMonth); }
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Histórico financeiro indisponível.");
    });
    return () => controller.abort();
  }, [year, revision]);
  useEffect(() => {
    if (!currentMonth) return;
    const controller = new AbortController();
    void loadLiveCosts(currentMonth, controller.signal).then(result => {
      if (!controller.signal.aborted) setLive(result);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setLiveError(cause instanceof Error ? cause.message : "Custos atuais indisponíveis.");
    });
    return () => controller.abort();
  }, [currentMonth, revision]);
  function changeYear(value: number|"current") {
    if (value !== year) { setHistory(null); setError(null); setYear(value); }
  }
  function openMonth(month: string) { setSelected(month); setMode("month"); if(history && Number(month.slice(0,4))!==history.selectedYear)changeYear(Number(month.slice(0,4))); }
  function stepMonth(delta:number) {
    const base=selected ?? history?.currentMonth;
    if(!base || !currentMonth)return;
    const date=new Date(`${base}T00:00:00Z`);date.setUTCMonth(date.getUTCMonth()+delta);
    const next=date.toISOString().slice(0,10);
    if(next>="2026-01-01"&&next<=currentMonth)openMonth(next);
  }
  function showCurrentMonth() {
    setSelected(null); setMode("month"); setExpandedYear(null); changeYear("current");
  }
  function showYears() { setMode("year"); setExpandedYear(null); }
  const refreshing = (!history && !error) || Boolean(currentMonth && !live && !liveError);
  function refresh() { setError(null); setLiveError(null); setLive(null); setHistory(null); setRevision(v=>v+1); }
  const latestYear = currentMonth ? Number(currentMonth.slice(0,4)) : null;
  const years = latestYear === null ? [] : Array.from({length:latestYear-2026+1}, (_,i)=>latestYear-i);
  const item = history?.months.find(row=>row.month === (selected ?? history.currentMonth)) ?? null;
  function monthRows(rows: HistoryMonth[]) {
    return <div className="mt-3 space-y-2">{rows.map(row=>{
      const view = financialView(row, history!.currentMonth, live);
      return <button type="button" key={row.month} aria-label={`Abrir ${monthName(row.month)}`} onClick={()=>openMonth(row.month)} className="zion-costs-monthrow grid w-full text-left items-center gap-2 rounded-lg border border-[#DCE2EB] bg-[#F4F6FA] p-3 sm:grid-cols-[1.4fr_1fr_1fr_1fr_auto]">
        <div className="zion-costs-v6-month-name"><HistoryIcon kind="calendar"/><div><p className="font-semibold">{monthName(row.month)}</p><p className="text-xs text-[#475569]">{view.current ? "Mês atual · em aberto" : view.frozen ? "Fechamento legado" : row.preclosure.status === "preliminary" ? `Pré-fechamento · revisão ${row.preclosure.revision}` : "Sem pré-fechamento"}</p></div></div>
        <div><p className="text-xs text-[#475569]">Entradas</p>{view.revenue === null ? "Não informada" : brl(view.revenue)}</div>
        <div><p className="text-xs text-[#475569]">Saídas conhecidas</p>{view.total === null ? "Não apurados" : brl(view.total)}</div>
        <div><p className="text-xs text-[#475569]">Resultado parcial</p>{view.net === null ? "Não calculável" : brl(view.net)}</div>
        <span aria-hidden="true" className="zion-costs-chevron"><CostIcon kind="chevronRight"/></span>
      </button>;
    })}</div>;
  }
  return <section aria-label="Histórico financeiro mensal" className="zion-costs-v6-history space-y-3 text-sm text-[#0C1730]">
    <div className={`${panel} flex flex-wrap items-center justify-between gap-3`}>
      <div className="flex items-center gap-3"><HistoryIcon kind="calendar"/><div><h3 className="text-lg font-bold">Histórico financeiro</h3><p className="text-xs text-[#475569]">Consulte as entradas e saídas de cada competência.</p></div></div>
      <div className="flex flex-wrap gap-2"><button type="button" aria-pressed={mode==="month"} className={mode==="month"?activeAction:action} onClick={showCurrentMonth}>Mês</button><button type="button" aria-pressed={mode==="year"} className={mode==="year"?activeAction:action} onClick={showYears}>Ano</button><CostRefreshButton label="Atualizar histórico" loading={refreshing} onClick={refresh}/></div>
    </div>
    {error ? <div role="alert" className={panel}>{error}</div> : !history ? <div role="status" className={panel}>Carregando histórico financeiro...</div> : mode === "year" ? <div className={panel}>
      <h3 className="text-lg font-bold">Anos disponíveis</h3><p className="text-xs text-[#475569]">Selecione um ano para consultar seus meses.</p>
      <div className="mt-3 space-y-2">{years.map(value=><div key={value} className="rounded-lg border border-[#DCE2EB] p-3">
        <button type="button" className="flex w-full items-center justify-between font-semibold" aria-expanded={expandedYear===value} onClick={()=>{if(expandedYear===value){setExpandedYear(null);return;} setExpandedYear(value);changeYear(value);}}>{value}<span className="zion-costs-chevron" aria-hidden="true"><CostIcon kind={expandedYear===value?"chevronDown":"chevronRight"}/></span></button>
        {expandedYear===value && history.selectedYear===value ? <><p className="mt-2 text-xs text-[#475569]">{history.accumulated.includedMonths.length} de {history.accumulated.evaluatedMonths} meses comparáveis nos pré-fechamentos. Entradas: {brl(history.accumulated.revenueBrlCents)} · Saídas conhecidas: {brl(history.accumulated.knownCostsBrlCents)} · Saldo parcial acumulado: {brl(history.accumulated.netBrlCents)}.</p>{history.accumulated.excludedMonths.length ? <details className="mt-2 text-xs text-[#475569]"><summary className="cursor-pointer">Meses não incluídos no acumulado</summary>{history.accumulated.excludedMonths.map(monthName).join(", ")}</details> : null}{monthRows(history.months)}</> : null}
      </div>)}</div>
    </div> : item ? (()=>{
      const view=financialView(item,history.currentMonth,live);
      const frozen=live?.closures.find(row=>row.month===item.month);
      return <>
        <div className={panel}>
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-lg font-bold">{monthName(item.month)}</h3><span className="text-xs font-semibold text-[#073B66]">{view.current ? "Mês atual · em aberto" : view.frozen ? "Fechamento legado" : item.preclosure.status === "preliminary" ? "Pré-fechamento" : "Sem pré-fechamento"}</span></div><div className="flex flex-wrap items-center gap-2"><button type="button" aria-label="Mês anterior" className={action+" zion-costs-arrow"} disabled={item.month<="2026-01-01"} onClick={()=>stepMonth(-1)}><CostIcon kind="chevronLeft"/></button><select aria-label="Mês do histórico" className={action} value={item.month} onChange={e=>openMonth(e.target.value)}>{history.months.map(row=><option key={row.month} value={row.month}>{monthName(row.month)}</option>)}</select><button type="button" aria-label="Próximo mês" className={action+" zion-costs-arrow"} disabled={item.month>=history.currentMonth} onClick={()=>stepMonth(1)}><CostIcon kind="chevronRight"/></button><button type="button" className={action} onClick={showCurrentMonth}>Mês atual</button></div></div>
          <p className="mt-1 text-xs text-[#475569]">{view.currentLive ? "Custos conhecidos nos registros atuais." : view.frozen ? "Valores do fechamento legado preservado; variáveis sem separação comprovada por categoria." : "Valores registrados no último pré-fechamento disponível."} Resultados parciais não representam lucro ou prejuízo definitivo.</p>
          {view.current && !view.currentLive ? <p role={liveError?"alert":"status"} className="mt-3 rounded-lg bg-[#FFF7E6] p-3 text-[#92400E]">{liveError ?? "Consultando despesas atuais..."} {item.preclosure.status === "preliminary" ? "Exibindo apenas o pré-fechamento registrado." : "Nenhum valor atual presumido."}</p> : null}
          <div className="mt-4 grid gap-2 sm:grid-cols-3">{metric("Entradas · assinaturas", view.revenue===null?"Não informada":brl(view.revenue))}{metric("Saídas conhecidas",view.total===null?"Não apurados":brl(view.total))}{metric("Resultado parcial",view.net===null?"Não calculável":brl(view.net),view.net!==null&&view.net<0)}</div>
          <h4 className="mt-4 font-bold">Para onde o dinheiro foi</h4>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">{metric("Gastos fixos",brl(view.fixed))}{metric("Gastos variáveis",brl(view.manual))}{metric("APIs e serviços variáveis recorrentes · OpenAI conhecido",brl(view.services))}</div>
          {view.frozen ? <p className="mt-2 text-xs text-[#475569]">Variáveis no fechamento legado (sem divisão comprovada): {brl(view.frozen.variable)}.</p> : null}
          <p className="mt-3 text-xs text-[#92400E]">Meta/WhatsApp não incluída no subtotal sem comprovação. Valores em BRL da OpenAI usam estimativa PTAX; custos conhecidos não comprovam pagamento. {view.currentLive?.manualUsd ? `Despesas manuais em USD sem conversão no subtotal: ${new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(view.currentLive.manualUsd/100)}.` : ""}</p>
          <details key={item.month} className="zion-costs-v6-history-details mt-3 rounded-lg border border-[#DCE2EB] p-3 text-xs text-[#475569]"><summary className="cursor-pointer font-semibold text-[#073B66]">Origem e situação dos registros</summary>
            <table className="zion-costs-origin"><thead><tr><th>Registro</th><th>Valor (BRL)</th><th>Origem</th></tr></thead><tbody>{[["Receita de assinaturas",view.revenue,"Registro mensal"],["Despesas fixas",view.fixed,"Vigência / registro"],["OpenAI conhecida",view.services,"PTAX estimada"],["Despesas manuais",view.manual,"Lançamentos"],["Meta / WhatsApp",null,"Sem valor incluído sem comprovação"]].map(([label,value,source])=><tr key={String(label)}><td>{label}</td><td>{typeof value==="number"?brl(value):"Não apurado"}</td><td>{source}</td></tr>)}</tbody></table>
            <p className="mt-2">Revisão da receita atual: {item.revenue.revision ?? "Não registrada"}. Receita no pré-fechamento: {snapshotRevenueLabel(item)}.</p>
            {item.snapshotRevenue.matchesCurrent === false ? <p className="mt-2 text-[#92400E]">A receita atual difere daquela registrada no pré-fechamento.</p>:null}
            {item.preclosure.status === "not_generated" ? <p className="mt-2">Pré-fechamento ainda não gerado.</p>:<p className="mt-2">Revisão do pré-fechamento: {item.preclosure.revision}. Custos registrados: {brl(item.costs.knownSubtotalBrlCents)}.</p>}
            {item.preclosure.pendingSources.length ? <ul className="mt-2 list-inside list-disc">{item.preclosure.pendingSources.map(source=><li key={source}>{pendingLabels[source] ?? source}</li>)}</ul>:null}
            {live?.closeCandidates.includes(item.month) ? <p className="mt-2">Competência pendente no leitor de fechamentos.</p> : null}
            {frozen ? <div className="mt-2 border-t border-[#DCE2EB] pt-2"><strong>Fechamento anterior preservado (registro legado)</strong><p>Fixos: {brl(frozen.fixed)} · Variáveis: {brl(frozen.variable)} · Total: {brl(frozen.total)}. Não somado novamente nem usado para reclassificar o pré-fechamento.</p></div>:null}
          </details>
        </div>
        <details key={item.month} className={`${panel} zion-costs-v6-history-details`}><summary className="cursor-pointer text-base font-bold">Outros meses de {history.selectedYear}</summary>{monthRows(history.months.filter(row=>row.month!==item.month))}</details>
      </>;
    })() : <div className={panel}>Competência não encontrada. <button type="button" className={action} onClick={showCurrentMonth}>Voltar ao mês atual</button></div>}
  </section>;
}
