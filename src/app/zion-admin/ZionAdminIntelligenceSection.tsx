"use client";

import { useEffect, useRef, useState } from "react";
import { COMPARISON_PRESETS, getComparisonLocalDate, type ComparisonPeriodRequest, type ComparisonPreset } from "../../lib/zion-admin-comparison-engine";
import { COMPARISON_PERIOD_LABELS, filterComparisonStores, type ComparisonStoreOption } from "./comparison-selection";
import { getComparisonMetricDefinition } from "./comparison-metrics";
import { formatMetricValue, formatCalendarDate, metricStatus } from "./comparison-results";
import { makeOverviewRequest, fetchOverview, fetchRefreshStatus, requestManualRefresh, type OverviewResult, type RefreshStatus, type StatusResult, type ManualResult } from "./intelligence-client";
import { fetchNucleus, isNucleusTab, makeNucleusRequest, type NucleusEnvelope } from "./intelligence-nuclei-client";
import { presentNucleus, type NucleusPresentation } from "./intelligence-nuclei-presentation";
import { manualBlockReason, manualMessage, nextLocalCooldown, lastSuccessLabel, INTELLIGENCE_TABS } from "./intelligence-ui-state";

import ZionAdminInsightHistory from "./ZionAdminInsightHistory";
import { historyRange } from "./intelligence-history-client";

type Props = { stores: ComparisonStoreOption[]; onClose: () => void };
type Tab = typeof INTELLIGENCE_TABS[number][0];
const field = "w-full rounded border border-zinc-300 bg-white p-2 text-sm text-zinc-900";
const button = "rounded border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 disabled:opacity-50";
const primary = "rounded bg-blue-700 px-3 py-2 text-sm text-white disabled:opacity-50";
const formatClock = (value: string | null) => value ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium", timeZone: "America/Sao_Paulo" }).format(new Date(value)) : "Não registrada";
// A write already in flight remains single-flight even if the section is remounted.
let manualInFlight = false;

export default function ZionAdminIntelligenceSection({ stores, onClose }: Props) {
  const [tab, setTab] = useState<Tab>("overview");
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
  return (
    <section aria-label="Inteligência" className="min-w-0 space-y-4 rounded border border-zinc-200 bg-white p-4 text-zinc-900">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-xl font-semibold">Inteligência</h2><p className="text-sm text-zinc-600">Indicadores e histórico administrativo.</p></div>
        <button type="button" className={button} onClick={onClose}>Voltar</button>
      </header>
      <section aria-label="Atualização oficial dos Insights" className="space-y-2 rounded border p-3">
        <h3 className="font-medium">Atualização oficial dos Insights</h3>
        <p className="text-sm">Última atualização confirmada: {lastSuccessLabel(lastConfirmed, status, statusBusy)}</p>
        <p role="status" className="text-sm">{statusBusy ? "Consultando status..." : status?.status === "available" ? ({ ready: "Disponível", running: "Em execução", failed: "Última execução falhou", expired: "Execução interrompida", never_run: "Ainda não executada" }[status.value.state]) : status?.status === "disabled" ? "Atualização desabilitada" : status?.status === "denied" ? "Acesso negado" : "Status não confirmado"}</p>
        <p className="text-xs text-zinc-600">Atualização global, independente da loja e do período selecionados. Consultar indicadores não grava histórico.</p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={primary} disabled={Boolean(block)} onClick={() => void updateInsights()}>{manualBusy ? "Atualizando..." : "Atualizar Insights"}</button>
          <button type="button" className={button} disabled={statusBusy || manualBusy} onClick={() => void readStatus()}>Consultar status</button>
        </div>
        {block && <p className="text-xs text-zinc-600">{block}</p>}
        {remaining > 0 && <p className="text-xs">Bloqueio local estimado: {remaining} s. O servidor decide a disponibilidade.</p>}
        {outcome && <p role="status" className="text-sm">{manualMessage(outcome)}</p>}
      </section>
      <nav aria-label="Áreas da Inteligência" className="flex flex-wrap gap-2">
        {INTELLIGENCE_TABS.map(([id, label]) => <button key={id} type="button" aria-current={tab === id ? "page" : undefined} className={tab === id ? primary : button} onClick={() => { if (tab !== id) { invalidate(); setTab(id); } }}>{label}</button>)}
      </nav>
      <section aria-label="Filtros compartilhados" className="space-y-3 rounded border p-3">
        <h3 className="font-medium">Loja e período</h3>
        <div className="grid gap-3 sm:grid-cols-2">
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
        {(tab === "overview" || isNucleusTab(tab)) && <div className="flex flex-wrap gap-2"><button type="button" className={primary} disabled={busy || !request} onClick={() => void consult()}>{busy ? "Consultando..." : "Consultar indicadores"}</button>{busy && <button type="button" className={button} onClick={invalidate}>Cancelar consulta</button>}</div>}
      </section>
      {isNucleusTab(tab) ? <section aria-label="Indicadores do núcleo" className="space-y-3">
        <h3 className="font-medium">{INTELLIGENCE_TABS.find(([id]) => id === tab)?.[1]}</h3>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {busy && <p role="status">Consultando dados...</p>}
        {!busy && !nucleus && !error && <p className="text-sm text-zinc-600">Escolha os filtros e consulte os indicadores.</p>}
        {nucleus && nucleus.envelope.tab === tab && request && <>
          <p className="text-sm">{nucleus.envelope.scope.kind === "global" ? "Visão global" : selected?.name ?? "Loja selecionada"} · {nucleus.envelope.period ? `${formatCalendarDate(nucleus.envelope.period.startDate)} a ${formatCalendarDate(nucleus.envelope.period.endDate)}` : "Sem intervalo elegível"} · São Paulo</p>
          <p className="text-xs">Consulta: {formatClock(nucleus.envelope.asOf)} · {nucleus.envelope.eligibleStoreCount} de {nucleus.envelope.selectedStoreCount} lojas elegíveis.</p>
          <p className="text-sm">{nucleus.presentation.note}</p>
          {nucleus.presentation.groups.map((group,index) => <details key={group.title} className="rounded border p-3" open={index === 0}>
            <summary className="cursor-pointer font-medium">{group.title}</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{group.cards.map(item => <article key={item.id} className="min-w-0 space-y-1 rounded border p-3"><h4 className="break-words text-sm font-medium">{item.label}</h4><p className="break-words text-lg font-semibold">{item.value}</p>{item.percent !== undefined && <progress aria-label={item.label} max={100} value={item.percent} className="w-full" />}<p className="text-xs">{item.status}</p>{item.reason && <p className="break-words text-xs">Motivo: {item.reason}</p>}{item.detail && <p className="text-xs">{item.detail}</p>}</article>)}</div>
          </details>)}
        </>}
      </section> : tab !== "overview" ? request ? <ZionAdminInsightHistory key={JSON.stringify([request.scope,request.period,today])} scope={request.scope} range={historyRange(request.period,new Date(clock))} stores={stores} /> : <p role="status">Selecione filtros válidos para consultar o histórico.</p> : <section aria-label="Indicadores da visão geral" className="space-y-3">
        <h3 className="font-medium">Visão geral</h3>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {busy && <p role="status">Consultando dados...</p>}
        {!busy && !snapshot && !error && <p className="text-sm text-zinc-600">Escolha os filtros e consulte os indicadores.</p>}
        {snapshot && request && <>
          <p className="text-sm">{snapshot.scope.kind === "global" ? "Visão global" : selected?.name ?? "Loja selecionada"} · {snapshot.period ? `${formatCalendarDate(snapshot.period.startDate)} a ${formatCalendarDate(snapshot.period.endDate)}` : "Sem intervalo elegível"} · São Paulo</p>
          <p className="text-xs">Consulta: {formatClock(snapshot.asOf)} · {snapshot.eligibleStoreCount} de {snapshot.selectedStoreCount} lojas elegíveis.</p>
          {snapshot.eligibleStoreCount === 0 && <p role="status" className="text-sm">Nenhuma loja elegível no período. Os indicadores indisponíveis não representam zero.</p>}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(snapshot.metrics).map(([id, item]) => {
            const definition = getComparisonMetricDefinition(id as keyof OverviewResult["metrics"]);
            return <article key={id} className="min-w-0 space-y-1 rounded border p-3"><h4 className="text-sm font-medium">{definition.label}</h4><p className="text-lg font-semibold">{formatMetricValue(definition, item.metric.value)}</p><p className="text-xs">{metricStatus(item.metric)}</p><p className="text-xs">Cobertura: {item.coverage.availableStores} de {item.coverage.eligibleStores} lojas completas</p>{item.metric.reason && <p className="break-words text-xs">Motivo: {item.metric.reason}</p>}{item.sourceLimitation && <p className="break-words text-xs">Limitação: {item.sourceLimitation}</p>}</article>;
          })}</div>
        </>}
      </section>}
    </section>
  );
}
