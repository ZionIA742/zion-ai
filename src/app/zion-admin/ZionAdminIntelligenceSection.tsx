"use client";

import { useEffect, useRef, useState } from "react";
import { COMPARISON_PRESETS, getComparisonLocalDate, type ComparisonPeriodRequest, type ComparisonPreset } from "../../lib/zion-admin-comparison-engine";
import { COMPARISON_PERIOD_LABELS, filterComparisonStores, type ComparisonStoreOption } from "./comparison-selection";
import { getComparisonMetricDefinition } from "./comparison-metrics";
import { formatMetricValue, formatCalendarDate, metricStatus } from "./comparison-results";
import { OVERVIEW_METRIC_IDS, makeOverviewRequest, fetchOverview, fetchRefreshStatus, requestManualRefresh, type OverviewResult, type RefreshStatus, type StatusResult, type ManualResult } from "./intelligence-client";
import { fetchNucleus, isNucleusTab, makeNucleusRequest, type NucleusEnvelope } from "./intelligence-nuclei-client";
import { presentNucleus, describePendingNucleus, pendingCard, type NucleusPresentation } from "./intelligence-nuclei-presentation";
import { manualBlockReason, manualMessage, nextLocalCooldown, lastSuccessLabel, INTELLIGENCE_TABS } from "./intelligence-ui-state";

import { INTELLIGENCE_SCOPED_CSS } from "./admin-intelligence-light-runtime";
import {IntelIcon, IconTile, TabIcon, Highlights, Groups, ContextDetails, decorateGroups, type VisualCard, type VisualGroup} from "./ZionAdminIntelligenceVisual";
import ZionAdminInsightHistory from "./ZionAdminInsightHistory";
import { historyRange } from "./intelligence-history-client";

type Props = { stores: ComparisonStoreOption[]; onClose: () => void };
type Tab = typeof INTELLIGENCE_TABS[number][0];
const field = "zi-field";
const button = "zi-button";
const primary = "zi-primary";
const formatClock = (value: string | null) => value ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium", timeZone: "America/Sao_Paulo" }).format(new Date(value)) : "Não registrada";
// A write already in flight remains single-flight even if the section is remounted.
let manualInFlight = false;

export default function ZionAdminIntelligenceSection({ stores }: Props) {
  const [tab, setTab] = useState<Tab>("overview");
  const styleRoot = useRef<HTMLElement>(null);
  const [styleFailed, setStyleFailed] = useState(false);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const root = styleRoot.current;
      const tabs = root?.querySelector<HTMLElement>(".zi-tabs");
      const update = root?.querySelector<HTMLElement>(".zi-update");
      if (!root || !tabs || !update) return;
      const applied = getComputedStyle(root).display === "grid" &&
        getComputedStyle(tabs).display === "grid" &&
        getComputedStyle(update).display === "flex" &&
        parseFloat(getComputedStyle(update).borderTopWidth) > 0;
      root.dataset.zionIntelligenceStyle = applied ? "pass" : "fail";
      setStyleFailed(!applied);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [tab]);
  const [storeId, setStoreId] = useState("");
  const [search, setSearch] = useState("");
  const [period, setPeriod] = useState<ComparisonPeriodRequest>({ preset: "last_30_days" });
  const [snapshot, setSnapshot] = useState<OverviewResult | null>(null);
  const [nucleus, setNucleus] = useState<{envelope:NucleusEnvelope; presentation:NucleusPresentation} | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<StatusResult | null>(null);
  const [lastConfirmed, setLastConfirmed] = useState<RefreshStatus | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);
  const [manualBusy, setManualBusy] = useState(false);
  const [outcome, setOutcome] = useState<ManualResult | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [clock, setClock] = useState(() => Date.now());
  const queryRef = useRef<AbortController | null>(null);
  const statusRef = useRef<AbortController | null>(null);
  const epoch = useRef(0);
  const selected = stores.find(s => s.id === storeId);
  const matches = filterComparisonStores(stores, search);
  const today = getComparisonLocalDate(new Date(clock));
  let request: ReturnType<typeof makeOverviewRequest> | null = null;
  try {
    if (!storeId || selected) request = makeOverviewRequest(storeId ? { kind: "store", storeId } : { kind: "global" }, period);
  } catch { /* Invalid draft is never sent. */ }

  function invalidate() {
    queryRef.current?.abort(); queryRef.current = null;
    setBusy(false); setSnapshot(null); setNucleus(null); setError("");
  }
  async function consult() {
    if (!request || queryRef.current || (tab !== "overview" && !isNucleusTab(tab))) return;
    const c = new AbortController(); queryRef.current = c;
    setBusy(true); setError(""); setSnapshot(null); setNucleus(null);
    try {
      if (isNucleusTab(tab)) {
        const envelope = await fetchNucleus(tab, makeNucleusRequest(request.scope, request.period), AbortSignal.any([c.signal, AbortSignal.timeout(45000)]));
        const presentation = presentNucleus(envelope);
        if (queryRef.current === c && !c.signal.aborted) setNucleus({envelope,presentation});
      } else {
        const result = await fetchOverview(request, AbortSignal.any([c.signal, AbortSignal.timeout(45000)]));
        if (queryRef.current === c) setSnapshot(result);
      }
    } catch {
      if (queryRef.current === c && !c.signal.aborted) setError("Não foi possível consultar os indicadores. Verifique a sessão e tente novamente.");
    } finally {
      if (queryRef.current === c) { queryRef.current = null; setBusy(false); }
    }
  }
  async function readStatus() {
    statusRef.current?.abort();
    const c = new AbortController(); statusRef.current = c;
    setStatusBusy(true);
    const result = await fetchRefreshStatus(AbortSignal.any([c.signal, AbortSignal.timeout(45000)]));
    if (statusRef.current !== c) return;
    statusRef.current = null; setStatusBusy(false); setStatus(result); setClock(Date.now());
    if (result.status === "available") setLastConfirmed(result.value);
  }
  useEffect(() => {
    ++epoch.current;
    void readStatus();
    return () => {
      ++epoch.current;
      queryRef.current?.abort(); queryRef.current = null;
      statusRef.current?.abort(); statusRef.current = null;
    };
    // Read-only status at entry. No write or polling on mount.
  }, []);
  useEffect(() => {
    // Local display clock only. Never poll the server.
    const id = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const block = manualBlockReason(status, statusBusy || manualBusy, cooldownUntil, clock);
  async function updateInsights() {
    if (manualInFlight || manualBlockReason(status, statusBusy || manualBusy, cooldownUntil, Date.now())) return;
    manualInFlight = true;
    const startedEpoch = epoch.current;
    setManualBusy(true); setOutcome(null);
    try {
      const result = await requestManualRefresh(AbortSignal.timeout(260000));
      if (epoch.current !== startedEpoch) return;
      const observed = Date.now();
      setOutcome(result); setClock(observed);
      setCooldownUntil(previous => nextLocalCooldown(previous, result, observed));
      // Do not infer success/failure from transport uncertainty or automatically replay a write.
      setStatus(null);
      if (result.status !== "unconfirmed") await readStatus();
    } finally {
      manualInFlight = false;
      if (epoch.current === startedEpoch) setManualBusy(false);
    }
  }
  const remaining = Math.max(0, Math.ceil((cooldownUntil - clock) / 1000));
  const pendingStatus=busy?"Consultando...":error?"Consulta não confirmada":"Aguardando consulta";
  const overviewCards: VisualCard[] = snapshot ? Object.entries(snapshot.metrics).map(([id,item])=>{
    const definition=getComparisonMetricDefinition(id as keyof OverviewResult["metrics"]);
    return {id,label:definition.label,value:formatMetricValue(definition,item.metric.value),status:metricStatus(item.metric),reason:item.metric.reason??null,detail:`Cobertura: ${item.coverage.availableStores} de ${item.coverage.eligibleStores} lojas completas${item.sourceLimitation ? ` · Limitação: ${item.sourceLimitation}` : ""}`};
  }):OVERVIEW_METRIC_IDS.map(id=>pendingCard(id,getComparisonMetricDefinition(id).label,pendingStatus));
  const groupBy=(title:string,ids:string[],icon:VisualGroup["icon"],description:string):VisualGroup=>({title,icon,description,cards:ids.flatMap(id=>overviewCards.filter(c=>c.id===id))});
  const overviewGroups=[
    groupBy("Desempenho comercial",["leads_created","opportunities_created","quotes_created","quotes_sent_recorded","human_quote_customer_sends","contracts_completed","payment_confirmed_cents","payment_reversed_cents","payment_net_cents"],"chart","Vendas e oportunidades"),
    groupBy("Saúde operacional",["ai_runs_recorded","ai_runs_succeeded","ai_runs_failed","diagnostic_occurrences","operational_tasks_created","appointments_created"],"gauge","Execuções e operação"),
    groupBy("Resumo de IA",["sales_ai_messages","assistant_messages","assistant_incoming_messages","ai_runs_with_cost","ai_tokens_total"],"spark","Atividade e consumo registrados")
  ];
  const remainingCards=overviewCards.filter(c=>!overviewGroups.some(g=>g.cards.some(item=>item.id===c.id)));
  const coverageGroup:VisualGroup={title:"Cobertura das fontes",icon:"database",description:"Lojas elegíveis e selecionadas; cobertura por indicador nos detalhes.",cards:snapshot?[{id:"coverage.eligible",label:"Lojas elegíveis",value:String(snapshot.eligibleStoreCount),status:"Registro disponível",reason:null},{id:"coverage.selected",label:"Lojas selecionadas",value:String(snapshot.selectedStoreCount),status:"Registro disponível",reason:null}]:[pendingCard("coverage.eligible","Lojas elegíveis",pendingStatus),pendingCard("coverage.selected","Lojas selecionadas",pendingStatus)]};
  const allOverviewGroups=[...overviewGroups,coverageGroup,...(remainingCards.length?[{title:"Outros indicadores",cards:remainingCards}]:[])];
  const originalNucleusGroups=nucleus?.presentation.groups??(isNucleusTab(tab)?describePendingNucleus(tab,!storeId,pendingStatus):[]);
  const aiModuleDefinitions: {title:string;icon:VisualGroup["icon"];description:string;prefixes:string[]}[]=[
    {title:"Operação das IAs",icon:"activity",description:"Volume, conclusões e estabilidade das execuções.",prefixes:["all.executions."]},
    {title:"Custos e tokens",icon:"database",description:"Custos registrados, consumo e cobertura.",prefixes:["all.costs.","all.tokens."]},
    {title:"Latência registrada",icon:"gauge",description:"Duração observada e cobertura das amostras.",prefixes:["all.latency."]},
    {title:"Identificação e cobertura",icon:"layers",description:"Atribuição das execuções às IAs e limitações.",prefixes:["identification."]}
  ];
  const allNucleusCards=originalNucleusGroups.flatMap(g=>g.cards);
  const aiModules:VisualGroup[]=aiModuleDefinitions.map(({prefixes,...group})=>({...group,cards:allNucleusCards.filter(c=>prefixes.some(prefix=>c.id.startsWith(prefix)))}));
  const aiRemaining=originalNucleusGroups.map(g=>({...g,cards:g.cards.filter(c=>!aiModuleDefinitions.some(m=>m.prefixes.some(prefix=>c.id.startsWith(prefix))))})).filter(g=>g.cards.length);
  const rawNucleusGroups=tab==="ai-performance"&&aiModules.every(g=>g.cards.length)?[...aiModules,...aiRemaining]:originalNucleusGroups;
  const nucleusGroups=decorateGroups(rawNucleusGroups,tab);
  const nucleusCards=nucleusGroups.flatMap(g=>g.cards);
  const aiIds=["all.executions.recorded","all.executions.successRatePercent","all.costs.recordedUsd","all.tokens.total","all.executions.completedFailed"];
  const nucleusHighlights=tab==="ai-performance"?aiIds.flatMap(id=>nucleusCards.filter(c=>c.id===id)):nucleusCards.slice(0,3);
  const officialStatus=statusBusy ? "Consultando status..." : status?.status === "available" ? ({ ready: "Disponível", running: "Em execução", failed: "Última execução falhou", expired: "Execução interrompida", never_run: "Ainda não executada" }[status.value.state]) : status?.status === "disabled" ? "Atualização desabilitada" : status?.status === "denied" ? "Acesso negado" : "Status não confirmado";
  return (
    <section ref={styleRoot} aria-label="Inteligência" className="zion-intelligence">
      <style data-zion-intelligence-css="r2.1">{INTELLIGENCE_SCOPED_CSS}</style>
      {styleFailed && <p role="alert">A apresentação visual da Inteligência não foi carregada corretamente. Recarregue a página e informe o problema.</p>}
      <section aria-label="Atualização oficial dos Insights" className="zi-update">
        <IconTile kind="brain"/>
        <div className="zi-update-text"><h3>Atualização oficial dos Insights</h3>
        <p>Última atualização: <strong>{lastSuccessLabel(lastConfirmed, status, statusBusy)}</strong> <span role="status" className="zi-state">{officialStatus}</span></p>
        <p className="zi-help">Atualização global, independente dos filtros. Consultar indicadores não grava histórico.</p></div>
        <div className="zi-update-actions">
          <button type="button" className={primary} disabled={Boolean(block)} onClick={() => void updateInsights()}>{manualBusy&&<IntelIcon kind="refresh" spinning/>}{manualBusy ? "Atualizando..." : "Atualizar Insights"}</button>
          <button type="button" className="zi-button zi-icon-button" aria-label="Consultar status" title="Consultar status" aria-busy={statusBusy} disabled={statusBusy || manualBusy} onClick={() => void readStatus()}><IntelIcon kind="refresh" spinning={statusBusy}/></button>
        </div>
        {(block||remaining>0||outcome)&&<div className="zi-update-notes">{block&&<p>{block}</p>}{remaining>0&&<p>Bloqueio local estimado: {remaining} s. O servidor decide a disponibilidade.</p>}{outcome&&<p role="status">{manualMessage(outcome)}</p>}</div>}
      </section>
      <nav aria-label="Áreas da Inteligência" className="zi-tabs">
        {INTELLIGENCE_TABS.map(([id, label]) => <button key={id} type="button" aria-current={tab === id ? "page" : undefined} className={tab === id ? primary : button} onClick={() => { if (tab !== id) { invalidate(); setTab(id); } }}><TabIcon id={id}/>{label}</button>)}
      </nav>
      <section aria-label="Filtros compartilhados" className="zi-filters">
        <div className="zi-filter-title"><IntelIcon kind="filter"/><span><h3>Loja e período</h3><small>Defina os filtros e consulte.</small></span></div>
        <div className="zi-fields">
          <label className="space-y-1 text-sm">Pesquisar lojas<input type="search" className={field} value={search} onChange={e => setSearch(e.target.value)} placeholder="Nome ou organização" /></label>
          <label className="space-y-1 text-sm">Abrangência<select className={field} value={storeId} onChange={e => { invalidate(); setStoreId(e.target.value); }}>
            <option value="">Visão global</option>
            {selected && !matches.some(s => s.id === selected.id) && <option value={selected.id}>{selected.name} — {selected.organizationName}</option>}
            {storeId && !selected && <option value={storeId} disabled>Loja indisponível</option>}
            {matches.map(s => <option key={s.id} value={s.id}>{s.name} — {s.organizationName} ({s.id.slice(0, 8)})</option>)}
          </select></label>
          <label className="space-y-1 text-sm">Período<select className={field} value={period.preset} onChange={e => { invalidate(); setPeriod({ preset: e.target.value as ComparisonPreset }); }}>
            {COMPARISON_PRESETS.map(preset => <option key={preset} value={preset}>{COMPARISON_PERIOD_LABELS[preset]}</option>)}
          </select></label>
          {period.preset === "custom" && (["startDate", "endDate"] as const).map(key => <label key={key} className="space-y-1 text-sm">{key === "startDate" ? "Data inicial" : "Data final"}<input type="date" max={today} className={field} value={period[key] ?? ""} onChange={e => { invalidate(); setPeriod(previous => ({ ...previous, [key]: e.target.value })); }} /></label>)}
        </div>
        {!request && <p role="alert" className="text-sm text-red-700">Selecione uma loja disponível e um período válido, sem datas futuras.</p>}
        {(tab === "overview" || isNucleusTab(tab)) && <div className="zi-filter-actions"><button type="button" className={primary} disabled={busy || !request} onClick={() => void consult()}>{busy ? "Consultando..." : "Consultar indicadores"}</button>{busy && <button type="button" className={button} onClick={invalidate}>Cancelar consulta</button>}</div>}
      </section>
      {isNucleusTab(tab) ? <section aria-label="Indicadores do núcleo" className="zi-results" aria-busy={busy}>
        <h3 className="zi-result-title">{INTELLIGENCE_TABS.find(([id]) => id === tab)?.[1]}</h3>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {busy && <p role="status">Consultando dados...</p>}
        {!busy && !nucleus && !error && <p className="zi-help" role="status">Aguardando consulta. Escolha os filtros e consulte os indicadores.</p>}
        {nucleus && nucleus.envelope.tab === tab && request && <>
          <p className="text-sm">{nucleus.envelope.scope.kind === "global" ? "Visão global" : selected?.name ?? "Loja selecionada"} · {nucleus.envelope.period ? `${formatCalendarDate(nucleus.envelope.period.startDate)} a ${formatCalendarDate(nucleus.envelope.period.endDate)}` : "Sem intervalo elegível"} · São Paulo</p>
          <ContextDetails><p>Consulta: {formatClock(nucleus.envelope.asOf)} · {nucleus.envelope.eligibleStoreCount} de {nucleus.envelope.selectedStoreCount} lojas elegíveis.</p><p>{nucleus.presentation.note}</p></ContextDetails>
        </>}
        <Highlights cards={nucleusHighlights.length?nucleusHighlights:nucleusCards.slice(0,3)} icons={tab==="ai-performance"?["layers","check","database","chip","warning"]:undefined}/>
        <Groups groups={nucleusGroups}/>
      </section> : tab !== "overview" ? request ? <ZionAdminInsightHistory key={JSON.stringify([request.scope,request.period,today])} scope={request.scope} range={historyRange(request.period,new Date(clock))} stores={stores} officialStatus={officialStatus} lastUpdate={lastSuccessLabel(lastConfirmed, status, statusBusy)} /> : <p role="status">Selecione filtros válidos para consultar o histórico.</p> : <section aria-label="Indicadores da visão geral" className="zi-results" aria-busy={busy}>
        <h3 className="zi-result-title">Visão geral</h3>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {busy && <p role="status">Consultando dados...</p>}
        {!busy && !snapshot && !error && <p className="zi-help" role="status">Aguardando consulta. Escolha os filtros e consulte os indicadores.</p>}
        {snapshot && request && <>
          <p className="text-sm">{snapshot.scope.kind === "global" ? "Visão global" : selected?.name ?? "Loja selecionada"} · {snapshot.period ? `${formatCalendarDate(snapshot.period.startDate)} a ${formatCalendarDate(snapshot.period.endDate)}` : "Sem intervalo elegível"} · São Paulo</p>
          <p className="text-xs">Consulta: {formatClock(snapshot.asOf)} · {snapshot.eligibleStoreCount} de {snapshot.selectedStoreCount} lojas elegíveis.</p>
          {snapshot.eligibleStoreCount === 0 && <p role="status" className="text-sm">Nenhuma loja elegível no período. Os indicadores indisponíveis não representam zero.</p>}
        </>}
        <Highlights cards={["ai_runs_recorded","ai_runs_succeeded","ai_runs_failed"].flatMap(id=>overviewCards.filter(c=>c.id===id))} icons={["layers","check","warning"]}/>
        <Groups groups={allOverviewGroups}/>
      </section>}
    </section>
  );
}
