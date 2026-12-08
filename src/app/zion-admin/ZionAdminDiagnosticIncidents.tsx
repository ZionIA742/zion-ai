"use client";

import { safeOperationalRecovery, recoveryElapsed, recoveryEvidenceLabel, type OperationalRecovery } from "@/lib/zion-admin-diagnostic-recovery";
import { useEffect, useMemo, useState } from "react";
import { AlertDetails, AlertIcon, AlertRefresh } from "./ZionAdminAlertsVisual";

type StoreOption = {
  id: string;
  name: string;
  organizationName?: string | null;
};

const DIAGNOSTIC_V2_MODELS = new Set<string>([
  "gpt-4o-mini",
  "gpt-4o",
  "gpt-4.1",
  "gpt-4.1-mini",
  "gpt-4.1-nano",
  "gpt-5",
  "gpt-5-mini",
  "gpt-5-nano",
  "gpt-5.1",
  "gpt-5.2",
  "gpt-5.3",
  "gpt-5.4",
  "gpt-5.5",
  "gpt-5.6",
  "gpt-6",
]);

type DiagnosticEvidenceV2 = {
  registeredComponent:
    | "sales_ai"
    | "assistant_ai"
    | "ai_origin_unknown"
    | "unknown";
  provenOrigin: "assistant_ai" | "unknown";
  executionType: "assistant_chat" | null;
  provider: "openai" | null;
  model: string | null;
  runStatus: string | null;
  latencyMs: number | null;
};

type Diagnostic = {
  incidentId: string;
  occurrenceId: string | null;
  organizationId: string | null;
  storeId: string | null;
  scope: "system" | "organization" | "store";
  sourceFamily: "ai_runs" | "operational" | "backend_api" | "client_browser";
  sourceSystem: string;
  component: string | null;
  category: string | null;
  resolvedAt: string | null;
  operationalRecovery: OperationalRecovery | null;
  technicalLocation: string[];
  status: string | null;
  severity: string | null;
  causeConfidence: string | null;
  title: string | null;
  explanation: string | null;
  impact: string | null;
  nextAction: string | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  occurredAt: string | null;
  capturedAt: string | null;
  errorCode: string | null;
  sourceRecordId: string | null;
  occurrenceCount: number | null;
  historical: boolean;
  v2Evidence: DiagnosticEvidenceV2 | null;
};

type LoadResult = {
  key: string;
  source?: "ai_runs" | "unified" | "unified_v2";
  items: Diagnostic[];
  error: boolean;
};

const PAGE_SIZE = 5;
export type SchedulerAccess = "checking" | "available" | "legacy" | "unavailable";
export function schedulerAccessForSource(source: LoadResult["source"], error: boolean): SchedulerAccess {
  if (error) return "unavailable";
  if (source === "unified" || source === "unified_v2") return "available";
  return source === "ai_runs" ? "legacy" : "checking";
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}

function optionalText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.trim() || null;
}

function parseEvidenceV2(
  value: Record<string, unknown>,
): DiagnosticEvidenceV2 | null {
  if (
    !Object.prototype.hasOwnProperty.call(
      value,
      "registered_component",
    )
  ) {
    return null;
  }

  const rawComponent = value.registered_component;

  const registeredComponent =
    rawComponent === "sales_ai" ||
    rawComponent === "assistant_ai" ||
    rawComponent === "ai_origin_unknown"
      ? rawComponent
      : "unknown";

  const provenAssistant =
    registeredComponent === "assistant_ai" &&
    value.evidence_origin === "assistant_ai" &&
    value.evidence_execution_type === "assistant_chat";

  const provider =
    value.evidence_provider === "openai" ? "openai" : null;

  const candidateModel = value.evidence_model;

  const model =
    provider === "openai" &&
    typeof candidateModel === "string" &&
    DIAGNOSTIC_V2_MODELS.has(candidateModel)
      ? candidateModel
      : null;

  const rawStatus = value.evidence_run_status;

  const runStatus =
    rawStatus === "queued" ||
    rawStatus === "running" ||
    rawStatus === "completed" ||
    rawStatus === "failed" ||
    rawStatus === "error" ||
    rawStatus === "success" ||
    rawStatus === "cancelled"
      ? rawStatus
      : null;

  const rawLatency = value.evidence_latency_ms;

  const latencyMs =
    typeof rawLatency === "number" &&
    Number.isSafeInteger(rawLatency) &&
    rawLatency >= 0 &&
    rawLatency <= 86400000
      ? rawLatency
      : null;

  return {
    registeredComponent,
    provenOrigin: provenAssistant ? "assistant_ai" : "unknown",
    executionType: provenAssistant ? "assistant_chat" : null,
    provider,
    model,
    runStatus,
    latencyMs,
  };
}

function parseDiagnostic(value: unknown): Diagnostic | null {
  if (!isRecord(value)) return null;

  const incidentId = optionalText(value.incident_id);
  const organizationId = optionalText(value.organization_id);
  const storeId = optionalText(value.store_id);

  const scope = value.scope === undefined ? "store" : value.scope;
  const family = value.source_family === undefined ? "ai_runs" : value.source_family;
  const origin = value.source_system === undefined ? "ai_runs" : value.source_system;
  if (
    !incidentId || !UUID_PATTERN.test(incidentId) ||
    !(scope === "system" && value.organization_id === null && value.store_id === null ||
      scope === "organization" && !!organizationId && UUID_PATTERN.test(organizationId) && value.store_id === null ||
      scope === "store" && !!organizationId && !!storeId && UUID_PATTERN.test(organizationId) && UUID_PATTERN.test(storeId)) ||
    !(family === "ai_runs" && origin === "ai_runs" && scope === "store" ||
      family === "operational" && scope === "store" && (origin === "channel_whatsapp_inbox" || origin === "ai_run_queue" || origin === "ai_sales_action_queue") ||
      family === "backend_api" && origin === "backend_api" ||
      family === "client_browser" && origin === "client_browser" && (scope === "system" || scope === "store") && value.category === "client_browser_failure" && value.component === "browser" && (value.technical_error_code === "BROWSER_UNCAUGHT_ERROR" || value.technical_error_code === "BROWSER_UNHANDLED_REJECTION")) ||
    typeof value.last_failure_older_than_30_days !== "boolean"
  ) {
    return null;
  }

  const count = value.occurrence_count;

  return {
    incidentId,
    occurrenceId: optionalText(value.occurrence_id),
    organizationId,
    storeId,
    scope,
    sourceFamily: family,
    sourceSystem: origin,
    component: optionalText(value.component),
    category: optionalText(value.category),
    resolvedAt: optionalText(value.resolved_at),
    operationalRecovery: family === "operational"
      ? safeOperationalRecovery(
          value.operational_recovery,
          value.incident_status,
          value.resolved_at,
        )
      : null,
    technicalLocation: buildLocationLines(value, family),
    status: optionalText(value.incident_status),
    severity: optionalText(value.severity),
    causeConfidence: optionalText(value.cause_confidence),
    title: optionalText(value.title_simple),
    explanation: optionalText(value.explanation_simple),
    impact: optionalText(value.impact_simple),
    nextAction: optionalText(value.next_action_simple),
    firstSeenAt: optionalText(value.first_seen_at),
    lastSeenAt: optionalText(value.last_seen_at),
    occurredAt: optionalText(value.occurred_at),
    capturedAt: optionalText(value.captured_at),
    errorCode: optionalText(value.technical_error_code),
    sourceRecordId: optionalText(value.source_record_id),
    occurrenceCount:
      typeof count === "number" &&
      Number.isSafeInteger(count) &&
      count >= 0
        ? count
        : null,
    historical: value.last_failure_older_than_30_days,
    v2Evidence: family === "ai_runs" ? parseEvidenceV2(value) : null,
  };
}

// Browser evidence is reported by the client, not proof of root cause.
function safeBrowserEvidence(r: Record<string, unknown>) {
  const pages = r.scope === "system" ? ["/zion-admin", "/zion-admin/login"] : r.scope === "store" ? ["/assistant", "/configuracoes", "/configuracoes/catalogo/[categoria]", "/configuracoes/piscinas", "/crm", "/crm/lead/[id]", "/crm/opportunity/[id]", "/dashboard", "/documentos", "/help", "/inbox", "/schedule"] : [];
  const pick = (v: unknown, allowed: readonly string[]) => typeof v === "string" && allowed.includes(v) ? v : null;
  const asset = typeof r.browser_asset === "string" && /^\/_next\/static\/chunks\/([0-9]{1,8}-)?[a-f0-9]{8,64}\.js$/.test(r.browser_asset) ? r.browser_asset : null;
  const pos = (v: unknown) => asset && typeof v === "number" && Number.isSafeInteger(v) && v >= 1 && v <= 1000000 ? v : null;
  return {
    browser_page: pick(r.browser_page, pages),
    browser_kind: pick(r.browser_kind, r.technical_error_code === "BROWSER_UNCAUGHT_ERROR" ? ["uncaught_error"] : r.technical_error_code === "BROWSER_UNHANDLED_REJECTION" ? ["unhandled_rejection"] : []),
    browser_error_name: pick(r.browser_error_name, ["Error", "TypeError", "ReferenceError", "RangeError", "SyntaxError", "URIError", "EvalError", "AggregateError"]),
    browser_asset: asset,
    browser_line: pos(r.browser_line),
    browser_column: pos(r.browser_column),
  };
}

function buildLocationLines(value: Record<string, unknown>, family: string): string[] {
  const path = (v: unknown, prefix: string, limit: number) => typeof v === "string" && v.startsWith(prefix) && v.length <= limit && /^[a-zA-Z0-9_./\[\]()-]+$/.test(v) && !v.includes("..") ? v : null;
  const integer = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max ? v : null;
  if (family === "operational") return ["Tentativas registradas: " + (integer(value.operational_attempt_count, 0, 2147483647) ?? "Indisponível")];
  if (family === "client_browser") {
    const b = safeBrowserEvidence(value);
    return [
      "Origem: relato do navegador, causa não comprovada.",
      "Página: " + (b.browser_page ?? "Indisponível"),
      "Tipo de falha: " + (b.browser_kind ?? "Indisponível"),
      "Nome técnico: " + (b.browser_error_name ?? "Indisponível"),
      "Arquivo compilado: " + (b.browser_asset ?? "Indisponível"),
      "Linha compilada: " + (b.browser_line ?? "Indisponível"),
      "Coluna compilada: " + (b.browser_column ?? "Indisponível"),
    ];
  }
  if (family !== "backend_api") return [];
  const file = path(value.backend_source_file, "src/", 300);
  return [
    "Rota: " + (path(value.backend_route, "/api/", 200) ?? "Indisponível"),
    "Método HTTP: " + (optionalText(value.backend_method) ?? "Indisponível"),
    "Tipo de falha: " + (optionalText(value.backend_kind) ?? "Indisponível"),
    "Status HTTP: " + (integer(value.backend_http_status, 500, 599) ?? "Indisponível"),
    "Nome técnico: " + (optionalText(value.backend_error_name) ?? "Indisponível"),
    "Código reportado: " + (optionalText(value.backend_reported_error_code) ?? "Indisponível"),
    "Arquivo: " + (file ?? "Indisponível"),
    "Linha: " + (file ? integer(value.backend_source_line, 1, 1000000) ?? "Indisponível" : "Indisponível"),
    "Coluna: " + (file ? integer(value.backend_source_column, 1, 1000000) ?? "Indisponível" : "Indisponível"),
  ];
}
function diagnosticLocation(item: Diagnostic, names: ReadonlyMap<string, string>): string {
  if (item.scope === "system") return "Sistema ZION";
  if (item.scope === "organization") return "Organização " + item.organizationId;
  return names.get(item.storeId?.toLowerCase() ?? "") ?? "Loja não identificada";
}

function formatDiagnosticDate(value: string | null, technical = true): string {
  if (!value) return "Não informado";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Não informado";

  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", ...(technical ? { second: "2-digit" } : {}),
    timeZone: "America/Sao_Paulo",
  }).format(date);
}

function buildEvidenceV2Lines(
  evidence: DiagnosticEvidenceV2 | null,
): string[] {
  if (!evidence) {
    return [
      "Evidências estruturadas V2: indisponíveis nesta consulta.",
    ];
  }

  const component =
    evidence.registeredComponent === "sales_ai"
      ? "sales_ai (classificação histórica; não comprova IA Vendedora)"
      : evidence.registeredComponent === "assistant_ai"
        ? "assistant_ai (verificar origem comprovada abaixo)"
        : evidence.registeredComponent === "ai_origin_unknown"
          ? "Origem não identificada"
          : "Classificação indisponível";

  return [
    "Evidências estruturadas V2: disponíveis",
    "Componente registrado: " + component,
    "Origem comprovada: " +
      (evidence.provenOrigin === "assistant_ai"
        ? "IA Assistente"
        : "Não identificada por evidência"),
    "Tipo de execução: " +
      (evidence.executionType ?? "Indisponível"),
    "Provedor registrado: " +
      (evidence.provider ?? "Indisponível"),
    "Modelo registrado: " +
      (evidence.model ?? "Indisponível"),
    "Estado registrado da execução: " +
      (evidence.runStatus ?? "Indisponível"),
    "Latência registrada: " +
      (evidence.latencyMs === null
        ? "Indisponível"
        : String(evidence.latencyMs) + " ms"),
  ];
}

function buildTechnicalText(
  item: Diagnostic,
  storeName: string,
): string {
  return [
    item.sourceFamily === "ai_runs" ? "ZION Administrador - Diagnóstico de IA" : "ZION Administrador - Diagnóstico de incidente",
    `Escopo: ${item.scope}`,
    `Loja: ${storeName}`,
    `Loja ID: ${item.storeId ?? "Não se aplica"}`,
    `Organização ID: ${item.organizationId ?? "Não se aplica"}`,
    `Incidente ID: ${item.incidentId}`,
    `Ocorrência ID: ${item.occurrenceId ?? "Indisponível"}`,
    `Execução de origem: ${item.sourceRecordId ?? "Indisponível"}`,
    `Sistema de origem: ${item.sourceSystem}`,
    `Componente: ${item.component ?? "Indisponível"}`,
    `Categoria: ${item.category ?? "Indisponível"}`,
    ...item.technicalLocation,
    `Código técnico: ${item.errorCode ?? "Indisponível"}`,
    `Situação administrativa: ${item.status ?? "Indisponível"}`,
    `Gravidade registrada: ${item.severity ?? "Indisponível"}`,
    `Confiança da causa: ${item.causeConfidence ?? "Indisponível"}`,
    `Ocorrências vinculadas: ${item.occurrenceCount ?? "Indisponível"}`,
    `Primeiro registro: ${formatDiagnosticDate(item.firstSeenAt)}`,
    `Última falha registrada: ${formatDiagnosticDate(item.lastSeenAt)}`,
    `Data da ocorrência: ${formatDiagnosticDate(item.occurredAt)}`,
    `Data da captura: ${formatDiagnosticDate(item.capturedAt)}`,
    `Última falha com mais de 30 dias: ${item.historical ? "Sim" : "Não"}`,
    `Resumo: ${item.title ?? "Não informado"}`,
    `Explicação: ${item.explanation ?? "Não informada"}`,
    `Impacto: ${item.impact ?? "Não confirmado"}`,
    `Próxima verificação: ${item.nextAction ?? "Não informada"}`,
    "Mensagem original de erro: não armazenada nesta versão.",
    "Stack trace: não armazenado nesta versão.",
    ...(item.sourceFamily === "ai_runs" ? [...buildEvidenceV2Lines(item.v2Evidence)] : []),
    `Resolução administrativa registrada: ${formatDiagnosticDate(item.resolvedAt)}`,
    ...buildRecoveryLines(item),
    "Situação operacional atual: não verificada por este diagnóstico.",
    "O estado aberto não comprova falha ativa.",
  ].join("\n");
}


function buildRecoveryLines(
  item: Diagnostic,
): string[] {

  const recovery = item.operationalRecovery;

  if (item.sourceFamily !== "operational") {
    return [
      "Recupera\u00e7\u00e3o operacional: n\u00e3o comprovada por este registro.",
    ];
  }

  if (!recovery) {
    return [
      "Recupera\u00e7\u00e3o operacional: evid\u00eancia indispon\u00edvel.",
    ];
  }

  const lines = [
    recovery.confirmed
      ? "Recupera\u00e7\u00e3o operacional: comprovada."
      : "Recupera\u00e7\u00e3o operacional: ainda n\u00e3o comprovada.",
  ];

  if (recovery.confirmed) {

    lines.push(
      "Recuperado em: " +
        formatDiagnosticDate(recovery.recovered_at),
      "Evid\u00eancia: " +
        recoveryEvidenceLabel(recovery.evidence_kind),
      "Intervalo entre a \u00faltima falha e a recupera\u00e7\u00e3o: " +
        (recoveryElapsed(recovery) ?? "Indispon\u00edvel"),
    );

  }

  if (recovery.events.length > 0) {

    lines.push(
      "Hist\u00f3rico operacional (at\u00e9 20 eventos mais recentes):"
    );

    for (const event of recovery.events) {

      lines.push(
        formatDiagnosticDate(event.at) + " - " +
          (
            event.kind === "recovery"
              ? recoveryEvidenceLabel(event.code)
              : "Falha registrada: " + event.code
          )
      );

    }

  }

  return lines;

}

export default function ZionAdminDiagnosticIncidents({
  stores, onSchedulerAccess,
}: {
  stores: readonly StoreOption[];
  onSchedulerAccess: (access: SchedulerAccess) => void;
}) {
  const [storeFilter, setStoreFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<LoadResult | null>(null);
  const [copyStatus, setCopyStatus] = useState<{
    incidentId: string;
    success: boolean;
  } | null>(null);

  const requestKey = `${storeFilter || "all"}:${sourceFilter || "all"}:${offset}:${refresh}`;

  const storeNames = useMemo(() => {
    return new Map(
      stores.map((store) => [
        store.id.toLowerCase(),
        store.name,
      ]),
    );
  }, [stores]);

  useEffect(() => {
    const controller = new AbortController();
    const parameters = new URLSearchParams({
      limit: String(PAGE_SIZE),
      offset: String(offset),
    });

    if (storeFilter) {
      parameters.set("store_id", storeFilter);
    }

    if (sourceFilter) parameters.set("source", sourceFilter);

    async function load() {
      try {
        const response = await fetch(
          `/api/zion-admin/diagnostics?${parameters.toString()}`,
          {
            method: "GET",
            credentials: "include",
            cache: "no-store",
            signal: controller.signal,
          },
        );

        if (!response.ok) {
          throw new Error("DIAGNOSTICS_REQUEST_UNAVAILABLE");
        }

        const payload: unknown = await response.json();

        if (
          !isRecord(payload) ||
          payload.ok !== true ||
          (payload.source !== "ai_runs" && payload.source !== "unified" && payload.source !== "unified_v2") ||
          !Array.isArray(payload.items) ||
          payload.items.length > PAGE_SIZE
        ) {
          throw new Error("DIAGNOSTICS_INVALID_RESPONSE");
        }

        const items: Diagnostic[] = [];

        for (const row of payload.items) {
          const parsed = parseDiagnostic(row);

          if (!parsed || (payload.source !== "ai_runs" && (!isRecord(row) || row.source_family === undefined || row.scope === undefined || row.source_system === undefined)) || (payload.source === "ai_runs" && parsed.sourceFamily !== "ai_runs") || (payload.source !== "unified_v2" && parsed.sourceFamily === "client_browser")) {
            throw new Error("DIAGNOSTICS_INVALID_ITEM");
          }

          items.push(parsed);
        }

        if (!controller.signal.aborted) {
          setResult({ key: requestKey, source: payload.source, items, error: false });
        }
      } catch {
        if (!controller.signal.aborted) {
          setResult({
            key: requestKey,
            items: [],
            error: true,
          });
        }
      }
    }

    void load();

    return () => controller.abort();
  }, [requestKey, offset, storeFilter, sourceFilter]);

  const loading = result?.key !== requestKey;
  const items = loading ? [] : (result?.items ?? []);
  const error = !loading && result?.error === true;
  const schedulerAccess = schedulerAccessForSource(result?.source, result?.error === true);
  useEffect(() => { onSchedulerAccess(schedulerAccess); }, [onSchedulerAccess, schedulerAccess]);

  async function copyTechnicalDetails(item: Diagnostic) {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("CLIPBOARD_UNAVAILABLE");
      }

      await navigator.clipboard.writeText(
        buildTechnicalText(
          item,
          diagnosticLocation(item, storeNames),
        ),
      );

      setCopyStatus({
        incidentId: item.incidentId,
        success: true,
      });
    } catch {
      setCopyStatus({
        incidentId: item.incidentId,
        success: false,
      });
    }
  }

  return (
    <section
      aria-label="Diagnósticos persistidos"
      className="zion-alert-panel zion-alert-diagnostics"
    >
      <div className="zion-alert-panel-head"><span className="zion-alert-icon"><AlertIcon kind="shield"/></span><div className="flex-1 min-w-0">
        <h4 className="text-base font-semibold text-[#0C1730]">
          Diagnósticos registrados
        </h4>
        <p className="text-xs leading-5 text-[#475569]">
          Ocorrências guardadas para investigação. Uma falha
          antiga ou um incidente aberto não significa que a
          loja esteja com problema neste momento.
        </p>
      </div>{!loading && !error && result?.source ? <span className="zion-alert-reader">{result.source === "unified_v2" ? "Leitor unificado V2" : result.source === "unified" ? "Leitor unificado" : "Leitor de IA"}</span>:null}<AlertRefresh label="Atualizar diagnósticos" loading={loading} onClick={()=>{setCopyStatus(null);setRefresh(n=>n+1);}}/></div>

      <div className="zion-alert-filters">
      <label className="block space-y-1 text-xs text-[#475569]">
        <span>Filtrar por loja</span>
        <select
          value={storeFilter}
          onChange={(event) => {
            setStoreFilter(event.target.value);
            setOffset(0);
            setCopyStatus(null);
          }}
          className="w-full rounded-lg border border-[#DCE2EB] bg-[#F1F5FB] px-3 py-2 text-[#475569]"
        >
          <option value="">Todas as lojas</option>
          {stores.map((store) => (
            <option key={store.id} value={store.id}>
              {store.name}
            </option>
          ))}
        </select>
      </label>

      <label className="block space-y-1 text-xs text-[#475569]">
        <span>Filtrar por origem</span>
        <select value={sourceFilter} disabled={result?.source !== "unified" && result?.source !== "unified_v2" && !sourceFilter}
          onChange={(event) => { setSourceFilter(event.target.value); setOffset(0); setCopyStatus(null); }}
          className="w-full rounded-lg border border-[#DCE2EB] bg-[#F1F5FB] px-3 py-2 text-[#475569]">
          <option value="">Todas as origens disponíveis</option>
          <option value="ai_runs">Execuções de IA</option>
          <option value="operational">Filas operacionais</option>
          <option value="backend_api">Backend e APIs</option>
          {result?.source === "unified_v2" || sourceFilter === "client_browser" ? <option value="client_browser">Erros do navegador</option> : null}
        </select>
      </label>
      </div>
      {result?.source === "ai_runs" && !loading ? <p className="text-xs text-[#475569]">Leitor anterior ativo: somente incidentes de IA.</p> : null}
      {loading ? (
        <p role="status" className="text-xs text-[#475569]">
          Consultando diagnósticos...
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="zion-alert-notice">
          Não foi possível consultar os diagnósticos. Isso
          não significa que não existam erros registrados.
        </p>
      ) : null}

      {!loading && !error && items.length === 0 ? (
        <p className="text-xs text-[#475569]">
          Nenhum diagnóstico retornado nesta página.
          Outras fontes de falhas ainda podem existir.
        </p>
      ) : null}

      {!loading && !error && items.length>0 ? <div className="zion-alert-diagnostic-table" aria-label="Lista de diagnósticos registrados"><div className="zion-alert-table-head"><span>Diagnóstico registrado</span><span>Origem</span><span>Situação</span><span>Ações</span></div>
      {items.map((item) => {
        const storeName =
          diagnosticLocation(item, storeNames);

        const technical = buildTechnicalText(item, storeName);

        return (
          <AlertDetails key={item.incidentId} title={item.title ?? "Erro registrado"} kind={item.sourceFamily === "ai_runs" ? "brain" : item.sourceFamily === "operational" ? "layers" : "shield"}
            summary={<><strong>{item.title ?? "Erro registrado"}</strong><small>{storeName} · {formatDiagnosticDate(item.occurredAt ?? item.lastSeenAt, false)}</small></>}
            meta={item.sourceSystem} status={<><span>{item.historical ? "Registro histórico (>30 dias)" : "Registro recente"}</span>{item.sourceFamily === "operational" ? <small>{item.operationalRecovery?.confirmed ? "Recuperação comprovada" : "Recuperação não comprovada"}</small>:null}<small>Atividade atual não confirmada</small></>}
            action={<button type="button" className="zion-alert-action zion-alert-copy-action" onClick={()=>void copyTechnicalDetails(item)}><AlertIcon kind="copy"/> {copyStatus?.incidentId===item.incidentId && copyStatus.success ? "Copiado" : "Copiar detalhes"}</button>}>
            {item.sourceFamily === "operational" && (
              <div className="mt-3 mb-3 space-y-1 text-sm text-[#475569]">
                {buildRecoveryLines(item).map((line, index) => (
                  <p key={index}>{line}</p>
                ))}
              </div>
            )}

            <div className="mt-3 space-y-3 border-t border-[#DCE2EB] pt-3 text-xs leading-5 text-[#475569]">
              <div className="space-y-1">
                <p className="font-semibold text-[#0C1730]">
                  O que aconteceu
                </p>
                <p>
                  {item.explanation ??
                    "Uma falha foi registrada. A causa ainda é desconhecida."}
                </p>
              </div>

              <div className="space-y-1">
                <p className="font-semibold text-[#0C1730]">
                  Impacto
                </p>
                <p>
                  {item.impact ??
                    "Não foi possível confirmar o impacto na loja."}
                </p>
              </div>

              <div className="space-y-1">
                <p className="font-semibold text-[#0C1730]">
                  O que fazer
                </p>
                <p>
                  {item.nextAction ??
                    "Investigar o registro antes de concluir a causa."}
                </p>
              </div>

              <div className="space-y-2 border-t border-[#DCE2EB] pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-[#475569]">
                    Detalhes técnicos
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      void copyTechnicalDetails(item);
                    }}
                    className="zion-alert-action"
                  >
                    <AlertIcon kind="copy"/> Copiar detalhes
                  </button>
                </div>

                <pre className="zion-alert-technical">
                  {technical}
                </pre>

                {copyStatus?.incidentId === item.incidentId ? (
                  <p role="status">
                    {copyStatus.success
                      ? "Detalhes copiados."
                      : "Não foi possível copiar automaticamente. Selecione o texto acima."}
                  </p>
                ) : null}
              </div>
            </div>
          </AlertDetails>
        );
      })}</div> : null}

      {copyStatus ? <p role="status" className="zion-alert-copy-status">{copyStatus.success ? "Detalhes copiados." : "Não foi possível copiar automaticamente. Abra os detalhes e selecione o texto."}</p>:null}
      {!loading && !error ? (
        <div className="zion-alert-pagination flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-[#475569]" aria-live="polite">
            Página {Math.floor(offset / PAGE_SIZE) + 1}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={offset === 0}
              onClick={() => {
                setOffset(Math.max(0, offset - PAGE_SIZE));
                setCopyStatus(null);
              }}
              className="zion-alert-page-button" aria-label="Página anterior"
            >
              <span className="zion-alert-page-prev"><AlertIcon kind="chevron"/></span> Anterior
            </button>
            <button
              type="button"
              disabled={items.length < PAGE_SIZE || offset >= 5000}
              onClick={() => {
                setOffset(offset + PAGE_SIZE);
                setCopyStatus(null);
              }}
              className="zion-alert-page-button" aria-label="Próxima página"
            >
              Próxima <AlertIcon kind="chevron"/>
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
