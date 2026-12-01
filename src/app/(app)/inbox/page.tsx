"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseBrowser";
import { useStoreContext } from "@/components/StoreProvider";
import { buildCrmLeadConversationHref } from "@/lib/server/crm/lead-conversation-opportunity-context";
import { sortFollowupRowsByCanonicalPriority } from "./followup-priority-order";
import {
  buildGoogleMapsDirectionsUrl,
  buildStoreAddressText,
  getTextFromRoutePayload,
  type StoreGeneralAddressLike,
} from "@/lib/google-maps-route";
import {
  parseFollowupMonitoringSnapshot,
  summarizeFollowupMonitoringForDisplay,
  followupMonitoringTimeline,
  type FollowupMonitoringSnapshot,
} from "./followup-monitoring-evidence";


type InboxRow = {
  conversation_id: string;
  lead_id: string;
  store_id: string | null;
  status: string | null;
  is_human_active: boolean | null;
  conversation_created_at: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  last_message_direction: string | null;
  last_message_sender: string | null;
};

type LeadRow = {
  id: string;
  name: string | null;
  phone: string | null;
};

type FollowupCandidateRow = {
  commercial_opportunity_id: string;
  conversation_id: string;
  lead_id: string;
  lead_name: string | null;
  lead_phone: string | null;
  conversation_status: string | null;
  opportunity_stage: string | null;
  is_human_active: boolean | null;
  last_customer_message_at: string | null;
  last_ai_message_at: string | null;
  hours_since_customer: number | null;
  followup_type?: string | null;
  suggested_action: string | null;
  operational_state?: string | null;
  blocked_reason: string | null;
  followup_id?: string | null;
  followup_cycle?: number | null;
  followup_status?: string | null;
  next_action?: string | null;
  next_action_at?: string | null;
  attempt_count?: number | null;
  exhausted?: boolean | null;
  opted_out?: boolean | null;
  consent_restored?: boolean | null;
  reason_code?: string | null;
  reason_details?: string | null;
  context?: Record<string, unknown> | null;
  total_count?: number | null;
  ready_count?: number | null;
  waiting_count?: number | null;
  blocked_count?: number | null;
};

type CommercialHandoffTaskRow = {
  related_conversation_id: string | null;
  commercial_opportunity_id?: string | null;
  task_type: string | null;
  status: string | null;
  task_payload: Record<string, unknown> | null;
};

type CommercialHandoffIndicator = {
  hasVisitRequest: boolean;
  hasQuoteRequest: boolean;
  routeAddressText: string | null;
};

type PriorityRow = {
  commercial_opportunity_id: string;
  priority_band: string | null;
  priority_rank: number | null;
  reason_codes: string[] | null;
};
type CommercialPriorityBand = "urgent" | "high" | "normal" | "low";

type CrmOpportunityContextRow = {
  commercial_opportunity_id: string;
  conversation_id: string | null;
};

type PriorityFlameVisual = {
  label: string;
  description: string;
  buttonClass: string;
  iconClass: string;
};

const PRIORITY_FLAME_VISUALS: Record<
  CommercialPriorityBand,
  PriorityFlameVisual
> = {
  urgent: {
    label: "Muito alta",
    description: "Este lead precisa de atenção imediata. Há sinais fortes de prioridade na negociação.",
    buttonClass:
      "bg-red-50 text-red-600 ring-red-200 hover:bg-red-100",
    iconClass: "text-red-600",
  },
  high: {
    label: "Alta",
    description: "Este lead merece atenção agora. Há sinais importantes para continuar a negociação.",
    buttonClass:
      "bg-orange-50 text-orange-500 ring-orange-200 hover:bg-orange-100",
    iconClass: "text-orange-500",
  },
  normal: {
    label: "Média",
    description: "Este lead está em acompanhamento. A negociação continua ativa, mas sem grande urgência.",
    buttonClass:
      "bg-amber-50 text-amber-400 ring-amber-200 hover:bg-amber-100",
    iconClass: "text-amber-400",
  },
  low: {
    label: "Baixa",
    description: "Este lead está com baixa prioridade no momento. Não há sinais importantes que exijam atenção agora.",
    buttonClass:
      "bg-sky-50 text-sky-400 ring-sky-200 hover:bg-sky-100",
    iconClass: "text-sky-400",
  },
};

const PRIORITY_FLAME_ORDER: CommercialPriorityBand[] = [
  "urgent",
  "high",
  "normal",
  "low",
];

function normalizePriorityFlameBand(
  value: string | null | undefined
): CommercialPriorityBand | null {
  const normalized = String(value || "").trim().toLowerCase();

  if (
    normalized === "urgent" ||
    normalized === "high" ||
    normalized === "normal" ||
    normalized === "low"
  ) {
    return normalized;
  }

  return null;
}

function InboxPriorityFlameIcon({
  className = "h-4 w-4",
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 26"
      aria-hidden="true"
      data-priority-flame-icon="second-row-second"
      className={className}
    >
      <path
        fill="currentColor"
        d="M12 1.35c2.25 3.55 2.15 6.4.25 9.3 3.05-1.35 5.25-4.15 5.7-7.25 3.25 4.35 5.05 8.15 5.05 11.95C23 21.15 18.35 25 12.3 25 6.25 25 1.55 21.15 1.55 15.35c0-4.55 2.5-8.3 7.25-11.55-.5 3.85.35 6.75 2.65 8.65-.45-4.15-.1-8.05.55-11.1Z"
      />
      <path
        fill="white"
        d="M12.35 14.55c2.25 2.15 3.4 4 3.4 5.55 0 2.25-1.5 3.95-3.55 3.95-2.1 0-3.65-1.7-3.65-3.95 0-1.55 1.2-3.45 3.8-5.55Z"
      />
    </svg>
  );
}

function PriorityFlame({
  priorityBand,
}: {
  priorityBand: string | null | undefined;
}) {
  const band = normalizePriorityFlameBand(priorityBand);
  const visual = band ? PRIORITY_FLAME_VISUALS[band] : null;

  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);

  useEffect(() => {
    if (!open || !visual) {
      return;
    }

    function updatePosition() {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect) return;

      const viewportPadding = 12;
      const width = Math.min(320, window.innerWidth - viewportPadding * 2);
      const estimatedHeight = 300;

      const left = Math.min(
        Math.max(viewportPadding, rect.left),
        Math.max(
          viewportPadding,
          window.innerWidth - width - viewportPadding
        )
      );

      const openAbove =
        rect.bottom + 8 + estimatedHeight >
        window.innerHeight - viewportPadding;

      const top = openAbove
        ? Math.max(viewportPadding, rect.top - estimatedHeight - 8)
        : rect.bottom + 8;

      setPosition({
        top,
        left,
        width,
      });
    }

    function handlePointerDown(event: PointerEvent) {
      const target = event.target;

      if (!(target instanceof Node)) {
        return;
      }

      if (buttonRef.current?.contains(target)) {
        return;
      }

      if (popoverRef.current?.contains(target)) {
        return;
      }

      setOpen(false);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    updatePosition();

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, visual]);

  if (!visual) {
    return null;
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={`Prioridade ${visual.label.toLowerCase()}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`Prioridade ${visual.label.toLowerCase()}`}
        onClick={() => setOpen((current) => !current)}
        className={`inline-flex h-11 sm:h-7 w-11 sm:w-7 shrink-0 items-center justify-center rounded-full ring-1 transition ${visual.buttonClass}`}
      >
        <InboxPriorityFlameIcon className="h-[18px] w-[18px]" />
      </button>

      {open && position ? (
        <div
          ref={popoverRef}
          role="dialog"
          aria-label="Temperatura do lead"
          className="fixed z-[120] rounded-2xl bg-white p-4 text-left shadow-xl ring-1 ring-black/10"
          style={{
            top: position.top,
            left: position.left,
            width: position.width,
          }}
        >
          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-gray-400">
            Temperatura do lead
          </div>

          <div className="mt-1 text-sm font-bold text-gray-950">
            Atual: {visual.label}
          </div>

          <p className="mt-1 text-xs leading-5 text-gray-500">
            A cor da chama mostra o nível de atenção que este lead precisa no momento.
          </p>

          <div className="mt-3 space-y-2">
            {PRIORITY_FLAME_ORDER.map((itemBand) => {
              const item = PRIORITY_FLAME_VISUALS[itemBand];

              return (
                <div
                  key={itemBand}
                  className="flex items-start gap-3 rounded-xl bg-gray-50 px-3 py-2.5"
                >
                  <span
                    className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white ring-1 ring-black/5 ${item.iconClass}`}
                  >
                    <InboxPriorityFlameIcon className="h-[18px] w-[18px]" />
                  </span>

                  <div className="min-w-0">
                    <div className="text-xs font-bold text-gray-900">
                      {item.label}
                    </div>
                    <div className="mt-0.5 text-[11px] leading-4 text-gray-500">
                      {item.description}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </>
  );
}

type FollowupTotals = {
  all: number;
  ready: number;
  waiting: number;
  blocked: number;
};

const INBOX_OPEN_SECTION_KEY = "zion:inbox:open-section";
const INBOX_SCROLL_KEY = "zion:inbox:scroll";
const EMPTY_FOLLOWUP_TOTALS: FollowupTotals = {
  all: 0,
  ready: 0,
  waiting: 0,
  blocked: 0,
};
const OPEN_COMMERCIAL_HANDOFF_STATUSES = [
  "open",
  "waiting_user_choice",
  "waiting_customer_response",
  "ready_to_execute",
  "in_progress",
];

function getCommercialHandoffBadgeLabel(indicator: CommercialHandoffIndicator | null | undefined) {
  if (!indicator) return null;
  if (indicator.hasVisitRequest && indicator.hasQuoteRequest) {
    return "Visita e orçamento pendentes";
  }
  if (indicator.hasVisitRequest) {
    return "Pedido de visita pendente";
  }
  if (indicator.hasQuoteRequest) {
    return "Orçamento pendente";
  }
  return null;
}

function getRouteAddressFromCommercialPayload(payload: Record<string, unknown> | null | undefined) {
  return getTextFromRoutePayload(payload);
}

function openGoogleMapsRoute(originAddress: string | null | undefined, destinationAddress: string | null | undefined) {
  const routeUrl = buildGoogleMapsDirectionsUrl({
    origin: originAddress,
    destination: destinationAddress,
  });

  if (!routeUrl) {
    return;
  }

  window.open(routeUrl, "_blank", "noopener,noreferrer");
}

function formatDateTime(value: string | null) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("pt-BR");
}

function shortId(id: string) {
  if (!id) return "-";
  return id.slice(0, 8);
}

function isPendingReply(row: InboxRow) {
  return String(row.last_message_direction || "").toLowerCase() === "incoming";
}

function formatBlockedReason(value: string | null) {
  const normalized = String(value || "").toLowerCase();

  if (!normalized) return "Liberado";
  if (normalized === "humano_ativo") return "Humano ativo";
  if (normalized === "aguardando_janela") return "Aguardando janela";
  if (normalized === "sem_mensagem_cliente") return "Sem mensagem";
  if (normalized === "cliente_ainda_recente") return "Cliente recente";
  if (normalized === "acao_ja_enfileirada") return "Já enfileirado";
  if (normalized === "followup_recente") return "Follow-up recente";
  if (normalized === "followup_ja_ativo") return "Follow-up já ativo";
  if (normalized === "primary_conversation_scope_inconsistency") {
    return "Conversa fora do contexto da oportunidade";
  }
  if (normalized === "multiple_opportunities_same_conversation") {
    return "Mais de uma oportunidade nesta conversa";
  }

  return value ? "Bloqueio não classificado" : "-";
}

function formatSuggestedAction(value: string | null) {
  const normalized = String(value || "").toLowerCase();

  if (normalized === "followup_offer") return "Proposta";
  if (normalized === "followup_visit") return "Visita";

  return value || "Follow-up";
}

function getFollowupActionValue(row: FollowupCandidateRow) {
  const followupType = String(row.followup_type || "").toLowerCase();
  if (followupType === "offer") return "followup_offer";
  if (followupType === "visit") return "followup_visit";

  const suggestedAction = String(row.suggested_action || "").toLowerCase();
  if (suggestedAction === "followup_offer" || suggestedAction === "followup_visit") {
    return suggestedAction;
  }

  return null;
}

function getFollowupWriterType(row: FollowupCandidateRow) {
  const actionValue = getFollowupActionValue(row);
  if (actionValue === "followup_visit") return "visit";
  if (actionValue === "followup_offer") return "offer";
  return null;
}

function formatStoppedTime(hours: number | null) {
  if (hours == null || Number.isNaN(hours)) return "-";

  const days = hours / 24;
  if (days >= 1) {
    return `${days.toFixed(1)} dia(s) • ${hours.toFixed(1)}h`;
  }

  return `${hours.toFixed(1)}h`;
}

function chipClasses(kind: "ok" | "warn" | "human" | "ia" | "pending" | "neutral") {
  if (kind === "ok") return "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200";
  if (kind === "warn") return "bg-amber-50 text-amber-800 ring-1 ring-amber-200";
  if (kind === "human") return "bg-blue-50 text-blue-700 ring-1 ring-blue-200";
  if (kind === "pending") return "bg-amber-50 text-amber-800 ring-1 ring-amber-200";
  if (kind === "neutral") return "bg-gray-100 text-gray-700 ring-1 ring-black/10";
  return "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200";
}

type FollowupFilter = "all" | "ready" | "waiting" | "blocked";

function getFollowupBucket(row: FollowupCandidateRow): Exclude<FollowupFilter, "all"> {
  const operationalState = String(row.operational_state || "").toLowerCase();
  if (operationalState === "ready" || operationalState === "waiting" || operationalState === "blocked") {
    return operationalState;
  }

  const reason = String(row.blocked_reason || "").toLowerCase();

  if (!reason) return "ready";
  if (["aguardando_janela", "cliente_ainda_recente", "followup_recente", "acao_ja_enfileirada"].includes(reason)) {
    return "waiting";
  }
  return "blocked";
}

function getFollowupBucketLabel(row: FollowupCandidateRow) {
  const bucket = getFollowupBucket(row);
  if (bucket === "ready") return "Pronto para contato";
  if (bucket === "waiting") return "Aguardando momento";
  return "Bloqueado";
}

function getFollowupBucketClasses(row: FollowupCandidateRow) {
  const bucket = getFollowupBucket(row);
  if (bucket === "ready") return "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200";
  if (bucket === "waiting") return "bg-amber-50 text-amber-800 ring-1 ring-amber-200";
  return "bg-gray-100 text-gray-700 ring-1 ring-gray-300";
}

function getFollowupActionClasses(value: string | null) {
  const normalized = String(value || "").toLowerCase();
  if (normalized === "followup_visit") return "bg-orange-50 text-orange-800 ring-1 ring-orange-200";
  if (normalized === "followup_offer") return "bg-blue-50 text-blue-700 ring-1 ring-blue-200";
  if (!normalized) return "bg-gray-100 text-gray-700 ring-1 ring-black/10";
  return "bg-blue-50 text-blue-700 ring-1 ring-blue-200";
}

function normalizePhoneSearch(value: string | null | undefined) {
  return String(value || "").replace(/\D/g, "");
}

function normalizeInboxNameSearch(value: string | null | undefined) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

type MessageFilter = "all" | "waiting" | "zion_last" | "commercial";

function summarizeFollowupSnapshot(
    rows: FollowupCandidateRow[],
    total: number,
    available: boolean
) {
    const unavailable = {
        registered: null,
        attempted: null,
        nextAction: null
    };

    if (!available || !Number.isInteger(total) ||
        total < 0 || rows.length !== total) return unavailable;

    const records = new Map<string, FollowupCandidateRow>();

    for (const row of rows) {
        if (row.followup_id === null) continue;

        if (typeof row.followup_id !== "string" ||
            !row.followup_id.trim()) return unavailable;

        const previous = records.get(row.followup_id);

        if (previous && (
            previous.commercial_opportunity_id !== row.commercial_opportunity_id ||
            previous.attempt_count !== row.attempt_count ||
            previous.next_action_at !== row.next_action_at
        )) return unavailable;

        records.set(row.followup_id, row);
    }

    const registered = [...records.values()];

    const attemptsKnown = registered.every(row =>
        typeof row.attempt_count === "number" &&
        Number.isInteger(row.attempt_count) &&
        row.attempt_count >= 0
    );

    const nextActionsKnown = registered.every(row =>
        row.next_action_at === null ||
        (typeof row.next_action_at === "string" &&
            Number.isFinite(Date.parse(row.next_action_at)))
    );

    return {
        registered: registered.length,
        attempted: attemptsKnown
            ? registered.filter(row => (row.attempt_count ?? 0) > 0).length
            : null,
        nextAction: nextActionsKnown
            ? registered.filter(row => Boolean(row.next_action_at)).length
            : null
    };
}

function countEligibleFollowupClients(
    rows: FollowupCandidateRow[],
    totals: FollowupTotals,
    available: boolean
): number | null {
    if (!available ||
        !Number.isInteger(totals.all) ||
        totals.all < 0 ||
        !Number.isInteger(totals.ready) ||
        totals.ready < 0 ||
        rows.length !== totals.all) {
        return null;
    }

    const eligible = rows.filter(
        row => getFollowupBucket(row) === "ready"
    );

    if (eligible.length !== totals.ready) return null;

    const clients = new Set<string>();

    for (const row of eligible) {
        if (
            typeof row.lead_id !== "string" ||
            !row.lead_id.trim()
        ) return null;

        clients.add(row.lead_id);
    }

    return clients.size;
}

function getFollowupDetailKey(row: FollowupCandidateRow) {
    return JSON.stringify([
        row.commercial_opportunity_id,
        row.conversation_id,
        row.followup_id ?? null
    ]);
}

function resolveFollowupDetailKey(
    rows: FollowupCandidateRow[],
    selected: { scope: string; key: string } | null,
    scope: string,
    available: boolean
) {
    if (!available || !selected || selected.scope !== scope) {
        return null;
    }

    const matching = rows.filter(
        row => getFollowupDetailKey(row) === selected.key
    );

    return matching.length === 1 ? selected.key : null;
}



function matchesFollowupPresentationFilters(
    type: string | null | undefined,
    priority: string | null | undefined,
    selectedType: string,
    selectedPriority: string
) {
    const t = String(type || "").trim().toLowerCase();
    const p = String(priority || "").trim().toLowerCase();
    const knownType = ["offer", "visit"].includes(t);
    const knownPriority = ["urgent", "high", "normal", "low"].includes(p);

    return (
        selectedType === "all" ||
        (selectedType === "unknown" ? !knownType : knownType && t === selectedType)
    ) && (
        selectedPriority === "all" ||
        (selectedPriority === "unknown" ? !knownPriority : knownPriority && p === selectedPriority)
    );
}


export default function InboxPage() {
  const {
    loading: storeLoading,
    error: storeError,
    organizationId,
    activeStoreId,
  } = useStoreContext();

  const [rows, setRows] = useState<InboxRow[]>([]);
  const [leadNames, setLeadNames] = useState<Record<string, string>>({});
  const [leadPhones, setLeadPhones] = useState<Record<string, string>>({});
  const [followupRows, setFollowupRows] = useState<FollowupCandidateRow[]>([]);
  const [followupTotals, setFollowupTotals] = useState<FollowupTotals>(EMPTY_FOLLOWUP_TOTALS);
  const [followupHasLoadedSuccessfully, setFollowupHasLoadedSuccessfully] = useState(false);
  const [priorityByOpportunity, setPriorityByOpportunity] = useState<Record<string, PriorityRow>>({});
  const [opportunityIdByConversation, setOpportunityIdByConversation] =
    useState<Record<string, string>>({});
  const [storeRouteOriginAddress, setStoreRouteOriginAddress] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [followupErrorText, setFollowupErrorText] = useState<string | null>(null);
  const [followupStatusText, setFollowupStatusText] = useState<string | null>(null);
  const [triggeringOpportunityId, setTriggeringOpportunityId] = useState<string | null>(null);
  const [followupTypeChooserOpportunityId, setFollowupTypeChooserOpportunityId] = useState<string | null>(null);
  const [openSection, setOpenSection] = useState<"followup" | "messages" | null>("followup");
  const [messageKpiScope, setMessageKpiScope] = useState<string | null>(null);
  const [commercialKpiScope, setCommercialKpiScope] = useState<string | null>(null);
  const [followupKpiScope, setFollowupKpiScope] = useState<string | null>(null);
  const [messageFilter, setMessageFilter] = useState<MessageFilter>("all");
  const [messageSearchText, setMessageSearchText] = useState("");
  const [followupFilter, setFollowupFilter] = useState<FollowupFilter>("all");
  const [followupSearchText, setFollowupSearchText] = useState("");
  const [followupTypeFilter, setFollowupTypeFilter] = useState("all");
  const [followupPriorityFilter, setFollowupPriorityFilter] = useState("all");
  const [followupDetailSelection, setFollowupDetailSelection] =
      useState<{ scope: string; key: string } | null>(null);
  const [commercialHandoffByConversation, setCommercialHandoffByConversation] = useState<
    Record<string, CommercialHandoffIndicator>
  >({});

  const restoredSectionRef = useRef(false);
  const restoredScrollRef = useRef(false);
  const loadInboxRequestSeqRef = useRef(0);
  const activeInboxRefreshRequestRef = useRef<{ scopeKey: string; requestSeq: number } | null>(null);
  const opportunityContextScopeKeyRef = useRef("");
  const opportunityContextRequestSeqRef = useRef(0);

  const canLoadInbox = useMemo(() => {
    return !storeLoading && !!organizationId;
  }, [storeLoading, organizationId]);

  useEffect(() => {
    if (typeof window === "undefined" || restoredSectionRef.current) return;

    const saved = window.localStorage.getItem(INBOX_OPEN_SECTION_KEY);
    if (saved === "followup" || saved === "messages") {
      setOpenSection(saved);
    } else {
      setOpenSection(null);
    }

    restoredSectionRef.current = true;
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;

    if (openSection) {
      window.localStorage.setItem(INBOX_OPEN_SECTION_KEY, openSection);
    } else {
      window.localStorage.removeItem(INBOX_OPEN_SECTION_KEY);
    }
  }, [openSection]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const saveScroll = () => {
      window.sessionStorage.setItem(INBOX_SCROLL_KEY, String(window.scrollY));
    };

    saveScroll();
    window.addEventListener("scroll", saveScroll, { passive: true });
    return () => window.removeEventListener("scroll", saveScroll);
  }, []);

  const loadFollowupCandidates = useCallback(async () => {
    if (!organizationId) return;

    const pageSize = 100;
    const rows: FollowupCandidateRow[] = [];
    const totals: FollowupTotals = { ...EMPTY_FOLLOWUP_TOTALS };
    let offset = 0;
    let expectedTotal: number | null = null;

    while (expectedTotal === null || offset < expectedTotal) {
      const { data, error } = await supabase.rpc("panel_list_followup_opportunity_candidates_scoped_v4", {
        p_organization_id: organizationId,
        p_store_id: activeStoreId ?? null,
        p_min_hours_since_customer: 24,
        p_limit: pageSize,
        p_offset: offset,
      });

      if (error) {
        console.error("[InboxPage] panel_list_followup_opportunity_candidates_scoped_v4 error:", error);
        setFollowupErrorText(`Erro ao atualizar follow-ups: ${error.message}`);
        return;
      }

      const pageRows = (data || []) as FollowupCandidateRow[];
      const firstRow = pageRows[0];

      if (firstRow) {
        expectedTotal = Number(firstRow.total_count || 0);
        if (offset === 0) {
          totals.all = expectedTotal;
          totals.ready = Number(firstRow.ready_count || 0);
          totals.waiting = Number(firstRow.waiting_count || 0);
          totals.blocked = Number(firstRow.blocked_count || 0);
        }
      } else {
        expectedTotal = 0;
      }

      rows.push(...pageRows);

      if (pageRows.length < pageSize) {
        break;
      }

      offset += pageSize;
    }

    setFollowupErrorText(null);
    setFollowupRows(rows);
    setFollowupTotals(totals);
    setFollowupHasLoadedSuccessfully(true);
    setFollowupKpiScope(JSON.stringify([organizationId, activeStoreId]));
  }, [organizationId, activeStoreId]);

  const loadCommercialPriority = useCallback(async () => {
    if (!organizationId || !activeStoreId) {
      setPriorityByOpportunity({});
      return;
    }

    const { data, error } = await supabase.rpc("panel_list_commercial_opportunity_priority_scoped", {
      p_organization_id: organizationId,
      p_store_id: activeStoreId,
      p_limit: 200,
      p_offset: 0,
      p_as_of: null,
    });

    if (error) {
      console.warn("[InboxPage] panel_list_commercial_opportunity_priority_scoped error:", error);
      setPriorityByOpportunity({});
      return;
    }

    const nextMap: Record<string, PriorityRow> = {};
    for (const row of (data || []) as PriorityRow[]) {
      const opportunityId = String(row.commercial_opportunity_id || "").trim();
      if (opportunityId) nextMap[opportunityId] = row;
    }

    setPriorityByOpportunity(nextMap);
  }, [organizationId, activeStoreId]);

  const loadInboxOpportunityContext = useCallback(
    async (inboxRows: InboxRow[]) => {
      if (!organizationId) {
        opportunityContextScopeKeyRef.current = "";
        opportunityContextRequestSeqRef.current += 1;
        setOpportunityIdByConversation({});
        return;
      }

      const conversationIds = [
        ...new Set(
          inboxRows
            .map((row) => String(row.conversation_id || "").trim())
            .filter(Boolean)
        ),
      ].sort();

      if (conversationIds.length === 0) {
        opportunityContextScopeKeyRef.current = "";
        opportunityContextRequestSeqRef.current += 1;
        setOpportunityIdByConversation({});
        return;
      }

      const scopeKey = [
        organizationId,
        activeStoreId || "*",
        conversationIds.join(","),
      ].join(":");

      if (opportunityContextScopeKeyRef.current === scopeKey) {
        return;
      }

      opportunityContextScopeKeyRef.current = scopeKey;

      const requestSeq =
        opportunityContextRequestSeqRef.current + 1;

      opportunityContextRequestSeqRef.current = requestSeq;

      const { data, error } = await supabase.rpc(
        "panel_list_crm_opportunity_cards_scoped",
        {
          p_organization_id: organizationId,
          p_store_id: activeStoreId ?? null,
          p_limit: 500,
          p_offset: 0,
        }
      );

      if (
        requestSeq !== opportunityContextRequestSeqRef.current ||
        opportunityContextScopeKeyRef.current !== scopeKey
      ) {
        return;
      }

      if (error) {
        console.warn(
          "[InboxPage] panel_list_crm_opportunity_cards_scoped priority context error:",
          error
        );

        setOpportunityIdByConversation({});
        return;
      }

      const requestedConversationIds =
        new Set(conversationIds);

      const opportunityIdsByConversation =
        new Map<string, Set<string>>();

      for (const row of (data || []) as CrmOpportunityContextRow[]) {
        const conversationId = String(
          row.conversation_id || ""
        ).trim();

        const opportunityId = String(
          row.commercial_opportunity_id || ""
        ).trim();

        if (
          !conversationId ||
          !opportunityId ||
          !requestedConversationIds.has(conversationId)
        ) {
          continue;
        }

        const current =
          opportunityIdsByConversation.get(conversationId) ||
          new Set<string>();

        current.add(opportunityId);

        opportunityIdsByConversation.set(
          conversationId,
          current
        );
      }

      const nextMap: Record<string, string> = {};

      for (const conversationId of conversationIds) {
        const opportunityIds =
          opportunityIdsByConversation.get(conversationId);

        if (opportunityIds?.size === 1) {
          nextMap[conversationId] =
            [...opportunityIds][0];
        }
      }

      setOpportunityIdByConversation(nextMap);
    },
    [organizationId, activeStoreId]
  );
  const loadStoreRouteOriginAddress = useCallback(async () => {
    if (!organizationId || !activeStoreId) {
      setStoreRouteOriginAddress(null);
      return;
    }

    const { data, error } = await supabase.rpc("read_store_general_address_settings_scoped", {
      p_organization_id: organizationId,
      p_store_id: activeStoreId,
    });

    if (error) {
      console.warn("[InboxPage] read_store_general_address_settings_scoped error:", error);
      setStoreRouteOriginAddress(null);
      return;
    }

    const rows = Array.isArray(data) ? (data as StoreGeneralAddressLike[]) : [];
    setStoreRouteOriginAddress(buildStoreAddressText(rows[0] || null));
  }, [organizationId, activeStoreId]);

  const loadCommercialHandoffIndicators = useCallback(
    async (inboxRows: InboxRow[]) => {
      if (!organizationId) {
        setCommercialHandoffByConversation({});
        setCommercialKpiScope(null);
        return;
      }

      const conversationIds = [...new Set(inboxRows.map((row) => row.conversation_id).filter(Boolean))];

      if (conversationIds.length === 0) {
        setCommercialHandoffByConversation({});
        setCommercialKpiScope(JSON.stringify([organizationId, activeStoreId]));
        return;
      }

      let query = supabase
        .from("store_assistant_operational_tasks")
        .select("related_conversation_id, commercial_opportunity_id, task_type, status, task_payload")
        .eq("organization_id", organizationId)
        .in("related_conversation_id", conversationIds)
        .in("task_type", ["commercial_visit_request", "commercial_quote_request"])
        .in("status", OPEN_COMMERCIAL_HANDOFF_STATUSES);

      if (activeStoreId) {
        query = query.eq("store_id", activeStoreId);
      } else {
        const storeIds = [...new Set(inboxRows.map((row) => row.store_id).filter(Boolean))];
        if (storeIds.length > 0) {
          query = query.in("store_id", storeIds);
        }
      }

      const { data, error } = await query;

      if (error) {
        console.warn("[InboxPage] erro ao carregar handoffs comerciais:", error);
        setCommercialHandoffByConversation({});
        setCommercialKpiScope(null);
        return;
      }

      const nextMap: Record<string, CommercialHandoffIndicator> = {};

      for (const task of (data || []) as CommercialHandoffTaskRow[]) {
        const conversationId = String(task.related_conversation_id || "").trim();
        if (!conversationId) continue;

        if (!nextMap[conversationId]) {
          nextMap[conversationId] = {
            hasVisitRequest: false,
            hasQuoteRequest: false,
            routeAddressText: null,
          };
        }

        if (task.task_type === "commercial_visit_request") {
          nextMap[conversationId].hasVisitRequest = true;

          const routeAddressText = getRouteAddressFromCommercialPayload(task.task_payload);
          if (routeAddressText && !nextMap[conversationId].routeAddressText) {
            nextMap[conversationId].routeAddressText = routeAddressText;
          }
        }

        if (task.task_type === "commercial_quote_request") {
          nextMap[conversationId].hasQuoteRequest = true;
        }
      }

      setCommercialHandoffByConversation(nextMap);
      setCommercialKpiScope(JSON.stringify([organizationId, activeStoreId]));
    },
    [organizationId, activeStoreId]
  );

  const loadInbox = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false;

      if (!canLoadInbox || !organizationId) return;

      const scopeKey = JSON.stringify([organizationId, activeStoreId]);
      const activeRequest = activeInboxRefreshRequestRef.current;

      if (
        silent &&
        activeRequest?.scopeKey === scopeKey &&
        activeRequest.requestSeq === loadInboxRequestSeqRef.current
      ) return;

      const requestSeq = loadInboxRequestSeqRef.current + 1;
      loadInboxRequestSeqRef.current = requestSeq;
      const request = { scopeKey, requestSeq };
      activeInboxRefreshRequestRef.current = request;

      setRefreshing(silent);
      if (!silent) setLoading(true);

      try {
        setErrorText(null);

        const inboxPageSize = 100;
        const inboxRows: InboxRow[] = [];
        let inboxOffset = 0;

        while (true) {
          const { data, error } = await supabase.rpc("panel_list_inbox", {
            p_organization_id: organizationId,
            p_store_id: activeStoreId ?? null,
            p_limit: inboxPageSize,
            p_offset: inboxOffset,
          });

          if (requestSeq !== loadInboxRequestSeqRef.current) {
            return;
          }

          if (error) {
            console.error("[InboxPage] panel_list_inbox error:", error);
            setErrorText(error.message);

            return;
          }

          const pageRows = (data || []) as InboxRow[];
          inboxRows.push(...pageRows);

          if (pageRows.length < inboxPageSize) {
            break;
          }

          inboxOffset += inboxPageSize;
        }

        setRows(inboxRows);
        setMessageKpiScope(JSON.stringify([organizationId, activeStoreId]));
        await loadCommercialHandoffIndicators(inboxRows);
        if (requestSeq !== loadInboxRequestSeqRef.current) {
          return;
        }

        const leadIds = [...new Set(inboxRows.map((row) => row.lead_id).filter(Boolean))];

        if (leadIds.length > 0) {
          const { data: leads, error: leadsError } = await supabase
            .from("leads")
            .select("id, name, phone")
            .in("id", leadIds);

          if (leadsError) {
            console.error("[InboxPage] erro ao carregar nomes dos leads:", leadsError);
          }

          const map: Record<string, string> = {};
          const phones: Record<string, string> = {};

          (leads || []).forEach((lead: LeadRow) => {
            map[lead.id] = lead.name || "Lead sem nome";
            phones[lead.id] = lead.phone || "";
          });

          if (requestSeq !== loadInboxRequestSeqRef.current) {
            return;
          }

          setLeadNames(map);
          setLeadPhones(phones);
        } else {
          setLeadNames({});
          setLeadPhones({});
        }

        await Promise.all([
          loadFollowupCandidates(),
          loadCommercialPriority(),
          loadInboxOpportunityContext(inboxRows),
          loadStoreRouteOriginAddress(),
        ]);

        if (requestSeq !== loadInboxRequestSeqRef.current) {
          return;
        }

      } catch (error: unknown) {
        if (requestSeq === loadInboxRequestSeqRef.current) {
          setErrorText(
            error instanceof Error
              ? error.message
              : "Nao foi possivel atualizar o Follow-up."
          );
        }
      } finally {
        if (activeInboxRefreshRequestRef.current === request) {
          activeInboxRefreshRequestRef.current = null;
        }
        if (requestSeq === loadInboxRequestSeqRef.current) {
          setRefreshing(false);
          setLoading(false);
        }
      }
    },
    [
      canLoadInbox,
      organizationId,
      activeStoreId,
      loadCommercialHandoffIndicators,
      loadFollowupCandidates,
      loadCommercialPriority,
      loadInboxOpportunityContext,
      loadStoreRouteOriginAddress,
    ]
  );

  useEffect(() => {
    if (!canLoadInbox) return;
    void loadInbox();
  }, [canLoadInbox, loadInbox]);

  useEffect(() => {
    if (!canLoadInbox) return;

    const interval = window.setInterval(() => {
      void loadInbox({ silent: true });
    }, 10000);

    return () => window.clearInterval(interval);
  }, [canLoadInbox, loadInbox]);

  useEffect(() => {
    if (!canLoadInbox) return;

    let lastRefreshAt = 0;

    const triggerSilentRefresh = () => {
      const now = Date.now();
      if (now - lastRefreshAt < 1000) return;
      lastRefreshAt = now;
      void loadInbox({ silent: true });
    };

    const handleFocus = () => {
      triggerSilentRefresh();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        triggerSilentRefresh();
      }
    };

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [canLoadInbox, loadInbox]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (loading || storeLoading) return;
    if (restoredScrollRef.current) return;

    const saved = window.sessionStorage.getItem(INBOX_SCROLL_KEY);
    const parsed = saved ? Number(saved) : 0;

    window.requestAnimationFrame(() => {
      window.scrollTo({ top: Number.isFinite(parsed) ? parsed : 0, behavior: "auto" });
      restoredScrollRef.current = true;
    });
  }, [loading, storeLoading]);

  const pendingReplyCount = useMemo(() => rows.filter(isPendingReply).length, [rows]);
  const commercialPendingConversationCount = useMemo(
    () => Object.keys(commercialHandoffByConversation).length,
    [commercialHandoffByConversation]
  );

  const storeLastMessageCount = useMemo(
    () => rows.filter((row) => String(row.last_message_direction || "").toLowerCase() === "outgoing").length,
    [rows]
  );

  const visibleMessageRows = useMemo(() => {
    const filteredRows =
      messageFilter === "waiting"
        ? rows.filter(isPendingReply)
        : messageFilter === "zion_last"
          ? rows.filter((row) => String(row.last_message_direction || "").toLowerCase() === "outgoing")
          : messageFilter === "commercial"
            ? rows.filter((row) => Boolean(commercialHandoffByConversation[row.conversation_id]))
            : rows;

    const query = messageSearchText.trim();
    if (!query) return filteredRows;

    const normalizedQuery = normalizeInboxNameSearch(query);
    const queryDigits = normalizePhoneSearch(query);

    return filteredRows.filter((row) => {
      const name = leadNames[row.lead_id] || `Lead ${shortId(row.lead_id)}`;
      const phone = leadPhones[row.lead_id];

      return (
        normalizeInboxNameSearch(name).includes(normalizedQuery) ||
        (queryDigits.length > 0 && normalizePhoneSearch(phone).includes(queryDigits))
      );
    });
  }, [commercialHandoffByConversation, leadNames, leadPhones, messageFilter, messageSearchText, rows]);

  const sortedFollowupRows = useMemo(() => {
    return sortFollowupRowsByCanonicalPriority(followupRows, priorityByOpportunity);
  }, [followupRows, priorityByOpportunity]);

  const visibleFollowupRows = useMemo(() => {
    const bucketRows =
      followupFilter === "all"
        ? sortedFollowupRows
        : sortedFollowupRows.filter((row) => getFollowupBucket(row) === followupFilter);

    const query = followupSearchText.trim().toLowerCase();
    if (!query) return bucketRows;

    const queryDigits = normalizePhoneSearch(query);
    return bucketRows.filter((row) => {
      const name = String(row.lead_name || "").toLowerCase();
      const phoneDigits = normalizePhoneSearch(row.lead_phone);
      return name.includes(query) || (queryDigits.length > 0 && phoneDigits.includes(queryDigits));
    });
  }, [followupFilter, followupSearchText, sortedFollowupRows]);

  const followupCountLabel = followupHasLoadedSuccessfully ? String(followupTotals.all) : "-";
  const followupFilterCounts = followupHasLoadedSuccessfully
    ? followupTotals
    : {
        all: "-",
        ready: "-",
        waiting: "-",
        blocked: "-",
      };
  const followupSearchActive = followupSearchText.trim().length > 0;

  async function triggerManualFollowup(candidate: FollowupCandidateRow, selectedFollowupType?: "offer" | "visit") {
    if (!organizationId) {
      setFollowupErrorText("Organização não carregada.");
      return;
    }

    if (!activeStoreId) {
      setFollowupErrorText("Loja não carregada.");
      return;
    }
    if (!candidate.commercial_opportunity_id || !candidate.conversation_id) {
      setFollowupErrorText("Follow-up sem identidade canônica suficiente.");
      return;
    }

    const followupType = selectedFollowupType ?? getFollowupWriterType(candidate);

    if (!followupType) {
      setFollowupTypeChooserOpportunityId(candidate.commercial_opportunity_id);
      return;
    }

    setTriggeringOpportunityId(candidate.commercial_opportunity_id);
    setFollowupTypeChooserOpportunityId(null);
    setFollowupErrorText(null);
    setFollowupStatusText(null);
    const cadenceIntervalMinutes = 1440;
    const operationKey = `inbox-manual:${crypto.randomUUID()}`;
    const nextActionAt = new Date(Date.now() + cadenceIntervalMinutes * 60 * 1000).toISOString();

    const { data, error } = await supabase.rpc("panel_enqueue_followup_opportunity_scoped", {
      p_organization_id: organizationId,
      p_store_id: activeStoreId,
      p_commercial_opportunity_id: candidate.commercial_opportunity_id,
      p_conversation_id: candidate.conversation_id,
      p_followup_type: followupType,
      p_operation_key: operationKey,
      p_cadence_interval_minutes: cadenceIntervalMinutes,
      p_next_action_at: nextActionAt,
    });

    if (error) {
      console.error("[InboxPage] panel_enqueue_followup_opportunity_scoped error:", error);
      setFollowupErrorText(error.message);
      setTriggeringOpportunityId(null);
      return;
    }

    const result = (data || {}) as {
      ok?: boolean;
      error?: string;
      blocked_reason?: string;
      conversation_id?: string;
    };

    if (!result.ok) {
      setFollowupErrorText(
        result.error
          ? `Não foi possível enfileirar o follow-up: ${result.error}${
              result.blocked_reason ? ` (${formatBlockedReason(result.blocked_reason)})` : ""
            }`
          : "Não foi possível enfileirar o follow-up."
      );
      setTriggeringOpportunityId(null);
      await loadFollowupCandidates();
      return;
    }

    setFollowupStatusText(
      `Follow-up enfileirado com sucesso para a conversa ${shortId(
        result.conversation_id || candidate.conversation_id
      )}.`
    );
    setTriggeringOpportunityId(null);
    await loadFollowupCandidates();
  }

  const attentionScope = JSON.stringify([
    organizationId, activeStoreId
]);

const messageKpiAvailable =
    canLoadInbox &&
    !loading &&
    !storeLoading &&
    !errorText &&
    messageKpiScope === attentionScope;

const commercialKpiAvailable =
    messageKpiAvailable &&
    commercialKpiScope === attentionScope;

const followupKpiAvailable =
    canLoadInbox &&
    !loading &&
    !storeLoading &&
    !errorText &&
    !followupErrorText &&
    followupHasLoadedSuccessfully &&
    followupKpiScope === attentionScope;




  function toggleSection(section: "followup" | "messages") { setOpenSection(section); }

  const followupSnapshotVisible =
      canLoadInbox &&
      followupHasLoadedSuccessfully &&
      followupKpiScope === attentionScope;

  const messageSnapshotVisible =
      canLoadInbox &&
      messageKpiScope === attentionScope;

  const followupSummary = useMemo(
      () => summarizeFollowupSnapshot(
          followupRows,
          followupTotals.all,
          followupKpiAvailable
      ),
      [followupRows, followupTotals.all, followupKpiAvailable]
  );

  const presentationFollowupRows = useMemo(
      () => new Set(visibleFollowupRows.filter(row =>
          matchesFollowupPresentationFilters(
              getFollowupWriterType(row),
              priorityByOpportunity[row.commercial_opportunity_id]?.priority_band,
              followupTypeFilter,
              followupPriorityFilter
          )
      )),
      [visibleFollowupRows, priorityByOpportunity, followupTypeFilter, followupPriorityFilter]
  );

  const additionalFiltersActive =
      followupTypeFilter !== "all" ||
      followupPriorityFilter !== "all";

  const displayedFollowupCount = additionalFiltersActive
      ? presentationFollowupRows.size
      : visibleFollowupRows.length;

  const eligibleFollowupClients = useMemo(
      () => countEligibleFollowupClients(
          followupRows,
          followupTotals,
          followupKpiAvailable
      ),
      [followupRows, followupTotals, followupKpiAvailable]
  );

  const activeFollowupDetailKey = resolveFollowupDetailKey(
      [...presentationFollowupRows],
      followupDetailSelection,
      attentionScope,
      followupSnapshotVisible && openSection === "followup"
  );

  // Monitoring is read-only and independent from commercial writers.
  const [monitoringRevision, setMonitoringRevision] = useState(0);
  const [monitoringResult, setMonitoringResult] = useState<{
    key: string;
    pending: boolean;
    snapshot: FollowupMonitoringSnapshot | null;
  } | null>(null);

  const monitoringOpportunityId =
    openSection === "followup" &&
    followupSnapshotVisible &&
    activeFollowupDetailKey
      ? followupRows.find(
          row => getFollowupDetailKey(row) === activeFollowupDetailKey
        )?.commercial_opportunity_id ?? null
      : null;

  const monitoringEnabled =
    canLoadInbox &&
    openSection === "followup" &&
    (!activeFollowupDetailKey || Boolean(monitoringOpportunityId));

  const monitoringKey = JSON.stringify([
    attentionScope,
    monitoringOpportunityId,
    monitoringRevision,
    monitoringEnabled
  ]);

  useEffect(() => {
    if (!monitoringEnabled || !organizationId) {
      setMonitoringResult(null);
      return;
    }

    let cancelled = false;
    let running = false;

    async function readMonitoring() {
      if (cancelled || running) return;
      running = true;

      setMonitoringResult(previous => ({
        key: monitoringKey,
        pending: true,
        snapshot: previous?.key === monitoringKey
          ? previous.snapshot
          : null
      }));

      try {
        const { data, error } = await supabase.rpc(
          "panel_read_followup_monitoring_evidence_scoped_v1",
          {
            p_organization_id: organizationId,
            p_store_id: activeStoreId ?? null,
            p_commercial_opportunity_id: monitoringOpportunityId
          }
        );

        if (cancelled) return;

        const snapshot = error
          ? null
          : parseFollowupMonitoringSnapshot(
              data,
              organizationId!,
              activeStoreId ?? null,
              monitoringOpportunityId
            );

        setMonitoringResult({
          key: monitoringKey,
          pending: false,
          snapshot
        });
      } catch {
        if (!cancelled) {
          setMonitoringResult({
            key: monitoringKey,
            pending: false,
            snapshot: null
          });
        }
      } finally {
        running = false;
      }
    }

    void readMonitoring();

    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void readMonitoring();
      }
    }, 60000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [
    monitoringEnabled,
    monitoringKey,
    organizationId,
    activeStoreId,
    monitoringOpportunityId
  ]);

  const scopedMonitoring =
    monitoringEnabled &&
    monitoringResult?.key === monitoringKey
      ? monitoringResult
      : null;

  const followupMonitoringPending =
    monitoringEnabled &&
    (!scopedMonitoring || scopedMonitoring.pending);

  const monitoringMetrics =
    summarizeFollowupMonitoringForDisplay(
      scopedMonitoring?.snapshot ?? null,
      followupMonitoringPending
    );

  const monitoringTimeline =
    scopedMonitoring?.snapshot && monitoringOpportunityId
      ? followupMonitoringTimeline(
          scopedMonitoring.snapshot,
          monitoringOpportunityId
        )
      : [];


  useEffect(() => {
      setFollowupDetailSelection(null);
  }, [attentionScope]);



  return (
    <div data-zion-followup-premium="" className="min-h-full min-w-0 overflow-x-hidden bg-zion-canvas md:min-h-screen"><style data-zion-followup-premium-styles="">{"[data-zion-followup-premium] [data-zion-premium-content] {\n    padding-top: 8px;\n    padding-bottom: 16px;\n}\n\n/* Overview metrics */\n\n[data-zion-followup-premium] [data-zion-followup-summary] {\n    position: relative;\n    overflow: hidden;\n    min-height: 112px;\n    padding: 12px 14px;\n    border-color: #cbd9ea;\n    border-radius: 13px;\n    background:\n        radial-gradient(\n            ellipse at 0% 0%,\n            rgba(255,255,255,.98),\n            transparent 75%\n        ),\n        linear-gradient(145deg,#ffffff 0%,#f8fbff 52%,#e7eff9 100%);\n    box-shadow:\n        0 4px 10px rgba(26,54,94,.09),\n        0 1px 2px rgba(26,54,94,.08),\n        inset 0 1px 0 #fff;\n}\n\n[data-zion-followup-premium] [data-zion-followup-summary]::before {\n    content: \"\";\n    position: absolute;\n    inset: 0 12px auto;\n    height: 1px;\n    background: linear-gradient(\n        90deg,transparent,#fff 35%,#fff 65%,transparent\n    );\n    pointer-events: none;\n}\n\n[data-zion-followup-premium] [data-zion-followup-summary] > div:first-child > span:first-child {\n    width: 36px;\n    height: 36px;\n    box-shadow:\n        inset 0 1px 2px rgba(255,255,255,.95),\n        0 2px 4px rgba(26,54,94,.08);\n}\n\n[data-zion-followup-premium] [data-zion-followup-summary] > div:nth-child(2) {\n    font-size: 30px;\n    line-height: 1.12;\n    font-weight: 750;\n    letter-spacing: -.035em;\n    color: #071934;\n    font-variant-numeric: tabular-nums;\n}\n\n[data-zion-followup-premium] [data-zion-followup-summary] > p {\n    margin-top: 5px;\n    color: #52637b;\n}\n\n/* Segmented navigation */\n\n[data-zion-followup-premium] [data-zion-segmented-navigation] {\n    padding: 4px;\n    gap: 4px;\n    border-color: #cbd8e9;\n    border-radius: 11px;\n    background: linear-gradient(145deg,#fff,#eef3fa);\n    box-shadow:\n        0 3px 7px rgba(26,54,94,.10),\n        inset 0 1px 0 #fff;\n}\n\n[data-zion-followup-premium] [data-zion-segmented-navigation] > button {\n    min-height: 38px;\n    border-radius: 7px;\n    transition:\n        background-color 160ms ease,\n        box-shadow 160ms ease,\n        filter 160ms ease;\n}\n\n[data-zion-followup-premium] [data-zion-segmented-navigation] > button[aria-pressed=\"true\"] {\n    color: #fff;\n    background:\n        radial-gradient(\n            ellipse at 100% 100%,\n            rgba(29,105,218,.38),\n            transparent 75%\n        ),\n        linear-gradient(110deg,#031335,#06265d 65%,#0b4aa1);\n    box-shadow:\n        inset 0 1px 0 rgba(174,209,255,.44),\n        0 2px 5px rgba(3,24,66,.22);\n}\n\n[data-zion-followup-premium] [data-zion-segmented-navigation] > button[aria-pressed=\"false\"] {\n    color: #163356;\n    background: linear-gradient(145deg,#f3f6fc,#dce5f1);\n    box-shadow:\n        inset 0 1px 0 rgba(255,255,255,.95),\n        inset 0 -1px 0 rgba(155,175,205,.18);\n}\n\n[data-zion-followup-premium] [data-zion-segmented-navigation] > button:hover {\n    filter: brightness(1.07);\n}\n\n/* Operational refresh */\n\n[data-zion-followup-premium] [data-zion-premium-refresh] {\n    border: 1px solid #cbd8e9;\n    border-radius: 10px;\n    color: #0563e8;\n    background: linear-gradient(145deg,#fff,#eaf2fd);\n    box-shadow:\n        0 2px 5px rgba(26,54,94,.10),\n        inset 0 1px 0 #fff;\n}\n\n/* Operational panels */\n\n[data-zion-followup-premium] [data-zion-premium-panel] {\n    border-radius: 14px;\n    background: linear-gradient(\n        160deg,#ffffff 0%,#f7faff 55%,#eef3fa 100%\n    );\n    box-shadow:\n        0 4px 12px rgba(26,54,94,.09),\n        0 0 0 1px #d0dcea;\n}\n\n[data-zion-followup-premium] [data-zion-premium-filter-header] {\n    padding-top: 10px;\n    padding-bottom: 10px;\n    border-bottom-color: #d5dfed;\n    background: linear-gradient(180deg,#ffffff,#f4f8fd);\n}\n\n[data-zion-followup-premium] [data-zion-premium-filter-header] select {\n    min-height: 36px;\n    border-color: #c9d7e9;\n    border-radius: 8px;\n    background-color: #fbfdff;\n    background-image: linear-gradient(180deg,#fff,#f4f8fd);\n    box-shadow:\n        inset 0 1px 0 #fff,\n        0 1px 2px rgba(26,54,94,.05);\n}\n\n[data-zion-followup-premium] [data-zion-premium-search] {\n    min-height: 36px;\n    padding-top: 5px;\n    padding-bottom: 5px;\n    background: linear-gradient(180deg,#fff,#f4f8fd);\n    box-shadow:\n        0 0 0 1px #c9d7e9,\n        inset 0 1px 0 #fff;\n}\n\n[data-zion-followup-premium] [data-zion-premium-search]:focus-within {\n    box-shadow:\n        0 0 0 1px #0563e8,\n        0 0 0 3px rgba(5,99,232,.09);\n}\n\n/* Compact opportunity and message rows */\n\n[data-zion-followup-premium] [data-zion-compact-followup-row],\n[data-zion-followup-premium] [data-zion-premium-message] {\n    border-radius: 11px;\n    background:\n        radial-gradient(\n            ellipse at 0% 0%,\n            rgba(255,255,255,.95),\n            transparent 70%\n        ),\n        linear-gradient(110deg,#fff,#f7faff 72%,#eef4fc);\n    box-shadow:\n        0 2px 5px rgba(26,54,94,.08),\n        inset 0 1px 0 #fff;\n    transition: box-shadow 160ms ease;\n}\n\n[data-zion-followup-premium] [data-zion-compact-followup-row]:hover,\n[data-zion-followup-premium] [data-zion-premium-message]:hover {\n    box-shadow:\n        0 4px 11px rgba(26,54,94,.13),\n        inset 0 1px 0 #fff;\n}\n\n[data-zion-followup-premium] [data-zion-compact-followup-row] > div:first-child {\n    padding: 10px 12px;\n    gap: 10px;\n}\n\n[data-zion-followup-premium] [data-zion-premium-avatar] {\n    width: 40px;\n    height: 40px;\n    border: 1px solid #d1e0f5;\n    color: #174d96;\n    background:\n        radial-gradient(\n            ellipse at 25% 15%,\n            #f9fcff,\n            transparent 75%\n        ),\n        linear-gradient(145deg,#e7f1ff,#b8d0f2);\n    box-shadow:\n        inset 0 1px 0 rgba(255,255,255,.95),\n        0 2px 4px rgba(31,74,136,.12);\n}\n\n[data-zion-followup-premium] [data-zion-premium-name] {\n    color: #0c1730;\n    font-weight: 700;\n    letter-spacing: -.012em;\n}\n\n/* Message density */\n\n[data-zion-followup-premium] [data-zion-premium-message] > div:first-child {\n    height: 2px;\n    opacity: .62;\n}\n\n[data-zion-followup-premium] [data-zion-premium-message] > div:nth-child(2) {\n    padding: 9px 12px;\n}\n\n[data-zion-followup-premium] [data-zion-premium-message] [data-zion-premium-avatar] {\n    width: 32px;\n    height: 32px;\n}\n\n[data-zion-followup-premium] [data-zion-premium-message] [data-zion-premium-avatar] > svg {\n    width: 20px;\n    height: 20px;\n}\n\n[data-zion-followup-premium] [data-zion-premium-message-preview] {\n    margin-top: 3px;\n    line-height: 16px;\n    font-size: 12px;\n    color: #35465e;\n}\n\n/* Primary and secondary actions */\n\n[data-zion-followup-premium] [data-zion-open-followup-detail],\n[data-zion-followup-premium] [data-zion-premium-primary-action] {\n    border: 1px solid #082e6c;\n    border-radius: 8px;\n    color: #fff;\n    background:\n        radial-gradient(\n            ellipse at 100% 100%,\n            rgba(49,126,235,.25),\n            transparent 80%\n        ),\n        linear-gradient(120deg,#031b45,#0b4aa1);\n    box-shadow:\n        inset 0 1px 0 rgba(166,206,255,.40),\n        0 2px 5px rgba(7,41,96,.14);\n    transition:\n        filter 160ms ease,\n        box-shadow 160ms ease;\n}\n\n[data-zion-followup-premium] [data-zion-open-followup-detail]:hover,\n[data-zion-followup-premium] [data-zion-premium-primary-action]:not(:disabled):hover {\n    filter: brightness(1.12);\n    box-shadow:\n        inset 0 1px 0 rgba(166,206,255,.45),\n        0 3px 9px rgba(7,41,96,.20);\n}\n\n[data-zion-followup-premium] [data-zion-premium-primary-action]:disabled {\n    background: #e0e6ef;\n    border-color: #cbd5e1;\n    color: #64748b;\n    box-shadow: none;\n}\n\n[data-zion-followup-premium] [data-zion-premium-secondary-action] {\n    border-radius: 8px;\n    background: linear-gradient(180deg,#fff,#eef4fb);\n    color: #163356;\n    box-shadow: 0 0 0 1px #cbd8e9;\n}\n\n/* Individual opportunity detail */\n\n[data-zion-followup-premium] [data-zion-individual-followup-view] {\n    background: linear-gradient(145deg,#f7faff,#e9f0f9);\n    border-top-color: #cbd8e9;\n}\n\n[data-zion-followup-premium] [data-zion-individual-followup-view] section,\n[data-zion-followup-premium] [data-zion-individual-followup-view] aside,\n[data-zion-followup-premium] [data-zion-followup-details] {\n    border-color: #cbd8e9;\n    background: linear-gradient(145deg,#fff,#f2f6fc);\n    box-shadow:\n        0 2px 6px rgba(26,54,94,.07),\n        inset 0 1px 0 #fff;\n}\n\n[data-zion-followup-premium] [data-zion-individual-followup-view] aside > div:last-child {\n    background: linear-gradient(145deg,#edf4fe,#dfeafa);\n    border: 1px solid #d0dff2;\n}\n\n/* Preserve responsiveness and reduced-motion preferences */\n\n@media (max-width: 639px) {\n    [data-zion-followup-premium] [data-zion-followup-summary] {\n        padding: 10px;\n        min-height: 104px;\n    }\n\n    [data-zion-followup-premium] [data-zion-followup-summary] > div:nth-child(2) {\n        font-size: 26px;\n    }\n\n    [data-zion-followup-premium] [data-zion-compact-followup-row] > div:first-child {\n        padding: 10px;\n    }\n}\n\n@media (prefers-reduced-motion: reduce) {\n    [data-zion-followup-premium] [data-zion-segmented-navigation] > button,\n    [data-zion-followup-premium] [data-zion-compact-followup-row],\n    [data-zion-followup-premium] [data-zion-premium-message],\n    [data-zion-followup-premium] [data-zion-open-followup-detail],\n    [data-zion-followup-premium] [data-zion-premium-primary-action] {\n        transition: none;\n    }\n}"}</style>
      <div data-zion-premium-content="" className="mx-auto w-full min-w-0 overflow-x-hidden px-3 sm:px-5 py-3">
        {storeError ? (
              <div className="mt-2 text-xs font-medium text-red-700">
                Erro ao carregar o contexto da loja: {storeError}
              </div>
            ) : null}

        {errorText ? (
          <div className="mb-4 rounded-xl bg-red-50 p-4 text-red-800 ring-1 ring-red-200">{errorText}</div>
        ) : null}

        {followupErrorText ? (
          <div className="mb-4 rounded-xl bg-red-50 p-4 text-red-800 ring-1 ring-red-200">{followupErrorText}</div>
        ) : null}

        {followupStatusText ? (
          <div className="mb-4 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800 ring-1 ring-emerald-200">
            {followupStatusText}
          </div>
        ) : null}

        {openSection === "followup" && !activeFollowupDetailKey ? (
    <section aria-label="Indicadores de acompanhamento" className="grid min-w-0 grid-cols-2 gap-3 xl:grid-cols-4">
        {([
            {
                label: "Clientes aptos",
                value: eligibleFollowupClients,
                description: eligibleFollowupClients === null
                    ? (loading || storeLoading
                        ? "Carregando..."
                        : "Dados indispon\u00edveis")
                    : "Clientes distintos aptos para contato",
                color: "bg-blue-50 text-zion-accent",
                icon: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M12 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M22 21v-2a4 4 0 0 0-3-4M16 3a4 4 0 0 1 0 8"
            },
            {
                label: "Prontos para envio",
                value: monitoringMetrics.ready.value,
                description: monitoringMetrics.ready.description,
                color: "bg-blue-50 text-zion-accent",
                icon: "m22 2-7 20-4-9-9-4 20-7ZM22 2 11 13"
            },
            {
                label: "Enviados sem resposta",
                value: monitoringMetrics.unanswered.value,
                description: monitoringMetrics.unanswered.description,
                color: "bg-red-50 text-red-700",
                icon: "M12 6v6l4 2M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20"
            },
            {
                label: "Respondidos",
                value: monitoringMetrics.responded.value,
                description: monitoringMetrics.responded.description,
                color: "bg-emerald-50 text-emerald-700",
                icon: "m8 12 3 3 6-6M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20"
            }
        ]).map(metric => (
            <div key={metric.label}
                data-zion-followup-summary
                className="min-w-0 rounded-xl border border-zion-border bg-zion-surface p-3 shadow-sm">
                <div className="flex min-w-0 items-center gap-2">
                    <span className={"flex h-9 w-9 shrink-0 items-center justify-center rounded-full " + metric.color}>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
                            <path d={metric.icon} />
                        </svg>
                    </span>
                    <span className="text-xs font-semibold text-zion-ink sm:text-sm">{metric.label}</span>
                </div>
                <div className="mt-2 text-2xl font-bold text-zion-brand">
                    {metric.value ?? "-"}
                </div>
                <p className="mt-1 text-[11px] text-zion-muted">
                    {metric.description}
                </p>
            </div>
        ))}
    </section>
) : null}
<div className="mt-3 flex min-w-0 items-center gap-2">
    <div role="group" aria-label="Seletor de acompanhamento" data-zion-segmented-navigation
        className="flex min-w-0 flex-1 gap-1 rounded-lg border border-zion-border bg-zion-surface p-1 shadow-sm">
        <button type="button"
            onClick={() => {
                setFollowupDetailSelection(null);
                toggleSection("followup");
            }}
            aria-pressed={openSection === "followup"}
            className={"flex min-h-10 min-w-0 flex-[2] items-center justify-center gap-2 rounded-md px-2 text-xs font-semibold transition sm:text-sm " +
                (openSection === "followup"
                    ? "bg-zion-primary text-white"
                    : "bg-zion-canvas text-zion-primary hover:bg-zion-selected")}>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center [&>svg]:h-5 [&>svg]:w-5">
                <svg
  viewBox="0 0 36 36"
  fill="none"
  stroke="currentColor"
  strokeWidth="1.8"
  strokeLinecap="round"
  strokeLinejoin="round"
  aria-hidden="true"
  className="h-8 w-8 shrink-0"
  data-zion-icon="followup-contact"
>
  <path d="M14 3h8a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3h-4l-4 3v-3a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z" />
  <path d="M15 8h.1M18 8h.1M21 8h.1" strokeWidth="2.6" />
  <circle cx="8" cy="17" r="4" />
  <circle cx="28" cy="17" r="4" />
  <path d="M2 30v-2a6 6 0 0 1 12 0v1M34 30v-2a6 6 0 0 0-12 0v1" />
  <path d="M2 30h9M34 30h-9" />
  <path d="M16 23c-1-1-3 1-2 3 1 3 4 6 7 7 2 1 4-1 3-2l-2-2c-.5-.5-1.5.5-2 1-2-.5-3.5-2-4-4 .5-.5 1.5-1.5 1-2Z" />
</svg>
            </span>
            <span>Follow-ups</span>
        </button>
        <button type="button"
            onClick={() => {
                setFollowupDetailSelection(null);
                toggleSection("messages");
            }}
            aria-pressed={openSection === "messages"}
            className={"flex min-h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-md px-2 text-xs font-semibold transition sm:text-sm " +
                (openSection === "messages"
                    ? "bg-zion-primary text-white"
                    : "bg-zion-canvas text-zion-primary hover:bg-zion-selected")}>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center [&>svg]:h-5 [&>svg]:w-5">
                <svg
  viewBox="0 0 32 32"
  fill="none"
  stroke="currentColor"
  strokeWidth="1.8"
  strokeLinecap="round"
  strokeLinejoin="round"
  aria-hidden="true"
  className="h-7 w-7 shrink-0"
>
  <path d="M7 5h18a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H14l-6 5v-5H7a4 4 0 0 1-4-4V9a4 4 0 0 1 4-4Z" />
  <path d="M9 12h14M9 17h9" />
</svg>
            </span>
            <span>
                Mensagens
                {messageKpiAvailable ? " (" + pendingReplyCount + ")" : ""}
            </span>
        </button>
    </div>
    <div className="flex items-center gap-3">
            <div className="sr-only" role="status" aria-live="polite">{refreshing ? "Atualizando..." : ""}</div>

            <button data-zion-premium-refresh=""
              onClick={() => {
                if (!canLoadInbox || loading || refreshing) return;
                setMonitoringRevision(current => current + 1);
                void loadInbox({ silent: true });
              }}
              disabled={loading || refreshing || storeLoading || !organizationId}
              aria-busy={refreshing}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-zion-surface text-base font-semibold text-zion-accent shadow-sm ring-1 ring-zion-border transition hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-50"
              title="Recarregar"
              aria-label="Recarregar central de atenção"
            >
              <span aria-hidden="true" className={`inline-block ${refreshing ? "motion-safe:animate-spin" : ""}`}>↻</span>
            </button>
          </div>
</div>


        {openSection === "messages" ? (
          (messageSnapshotVisible ? (
<section data-zion-premium-panel="" className="mt-4 min-w-0 overflow-hidden rounded-2xl bg-zion-surface shadow-sm ring-1 ring-zion-border">
            <div data-zion-premium-filter-header="" data-zion-compact-message-filters
    className="min-w-0 border-b border-zion-border px-3 py-3 sm:px-4">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-zion-ink">Mensagens recentes</span>
        <span className="text-xs font-semibold text-zion-muted">{rows.length} conversas</span>
    </div>
    <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,240px)_minmax(0,1fr)] sm:items-start">
        <label className="min-w-0">
            <span className="sr-only">Filtrar mensagens</span>
            <select id="message-status-filter"
                value={messageFilter}
                onChange={event => {
                    const value = event.target.value as MessageFilter;
                    setMessageFilter(value);
                }}
                className="min-h-10 w-full rounded-lg border border-zion-border bg-zion-surface px-2 text-sm text-zion-ink">
                {([
                  ["all", "Todas", rows.length, "bg-zion-primary text-white ring-zion-primary"],
                  ["waiting", "Aguardando resposta", pendingReplyCount, "bg-amber-500 text-white ring-amber-500"],
                  ["zion_last", "Loja respondeu por último", storeLastMessageCount, "bg-emerald-600 text-white ring-emerald-600"],
                  ["commercial", "Pendência comercial", commercialPendingConversationCount, "bg-gray-800 text-white ring-gray-800"],
                ] as const).map(([value, label, count]) => (
                    <option key={value} value={value}>
                        {label} ({value === "commercial" && !commercialKpiAvailable ? "-" : count})
                    </option>
                ))}
            </select>
        </label>
        <div className="w-full min-w-0">
                <label className="sr-only" htmlFor="inbox-message-search">
                  Buscar cliente por nome ou telefone
                </label>

                <div data-zion-premium-search="" className="flex items-center gap-2 rounded-xl bg-zion-surface px-3 py-2 ring-1 ring-zion-border">
                  <svg
                    viewBox="0 0 24 24"
                    className="h-4 w-4 shrink-0 text-zion-accent"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <circle cx="11" cy="11" r="7" />
                    <path d="m16 16 4 4" />
                  </svg>

                  <input
                    id="inbox-message-search"
                    type="search"
                    value={messageSearchText}
                    onChange={(event) => setMessageSearchText(event.target.value)}
                    placeholder="Buscar cliente por nome ou telefone"
                    className="w-full min-w-0 flex-1 bg-transparent text-base text-zion-ink outline-none placeholder:text-gray-400 sm:text-sm"
                  />
                </div>

                {messageSearchText.trim() ? (
                  <div className="mt-2 text-xs font-medium text-zion-muted">
                    {visibleMessageRows.length} resultado(s) encontrados
                  </div>
                ) : null}
              </div>
    </div>
    <p className="mt-2 text-xs text-zion-muted">
        Aguardando resposta: o cliente falou por &uacute;ltimo.
    </p>
</div>

            <div className="min-w-0 space-y-3 p-3">
              {messageFilter === "commercial" && !commercialKpiAvailable ? (<div role="status" className="rounded-xl bg-zion-canvas p-5 text-center text-sm text-zion-muted">Pendências comerciais indisponíveis neste momento.</div>) : (!loading && !storeLoading && visibleMessageRows.length === 0 ? (
                <div className="rounded-xl bg-zion-canvas px-4 py-8 text-center text-sm text-zion-muted ring-1 ring-zion-border">
                  {messageSearchText.trim()
                    ? "Nenhuma conversa encontrada para esta pesquisa."
                    : "Nenhuma conversa encontrada neste filtro."}
                </div>
              ) : (
                visibleMessageRows.map((row) => {
                  const pending = isPendingReply(row);
                  const handoffIndicator = commercialHandoffByConversation[row.conversation_id];
                  const handoffLabel = getCommercialHandoffBadgeLabel(handoffIndicator);
                  const messageOpportunityId =
                    opportunityIdByConversation[row.conversation_id] || null;
                  const messagePriority = messageOpportunityId
                    ? priorityByOpportunity[messageOpportunityId]
                    : null;
                  const routeUrl = buildGoogleMapsDirectionsUrl({
                    origin: storeRouteOriginAddress,
                    destination: handoffIndicator?.routeAddressText,
                  });
                  const conversationHref =
                    buildCrmLeadConversationHref({
                      leadId: row.lead_id,
                      conversationId: row.conversation_id,
                    }) || `/crm/lead/${row.lead_id}`;

                  return (
                    <div data-zion-premium-message=""
                      key={row.conversation_id}
                      className={`min-w-0 overflow-hidden rounded-xl border bg-zion-surface shadow-sm ${pending ? "border-amber-200" : "border-zion-border"}`}
                    >
                      <div className={`h-1 w-full ${pending ? "bg-amber-500" : "bg-emerald-500"}`} />
                      <div className="p-2.5 sm:p-3">
                        <div className="flex min-w-0 flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                <span data-zion-premium-avatar="" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zion-selected text-zion-primary" aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" className="h-6 w-6">
        <circle cx="12" cy="8" r="3.5" />
        <path d="M5 20v-2a7 7 0 0 1 14 0v2" />
    </svg>
</span>
                <div data-zion-premium-name="" className="min-w-0 break-words text-[15px] font-bold text-zion-ink">{leadNames[row.lead_id] || `Lead ${shortId(row.lead_id)}`}</div>
            </div>
                              <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${row.is_human_active ? chipClasses("human") : chipClasses("ia")}`}>
                                {row.is_human_active ? "Atendimento humano" : "IA ativa"}
                              </span>
                              {pending ? (
                                <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">Cliente aguardando</span>
                              ) : (
                                <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200">Respondido</span>
                              )}
                              <PriorityFlame
                                priorityBand={messagePriority?.priority_band}
                              />
                              {handoffLabel ? (
                                <span className="rounded-full bg-orange-50 px-2.5 py-1 text-[11px] font-semibold text-orange-800 ring-1 ring-orange-200">{handoffLabel}</span>
                              ) : null}
                            </div>

                            <div className="mt-2 text-xs text-zion-muted">{formatDateTime(row.last_message_at)} • {row.status || "status não informado"}</div>
                            <div data-zion-premium-message-preview="" className="mt-1 line-clamp-2 break-words text-xs leading-5 text-zion-ink">{row.last_message_preview || "Sem prévia da mensagem."}</div>
                          </div>

                          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 xl:w-auto xl:shrink-0">
                            {handoffIndicator?.hasVisitRequest ? (
                              <button
                                type="button"
                                onClick={() => openGoogleMapsRoute(storeRouteOriginAddress, handoffIndicator.routeAddressText)}
                                disabled={!routeUrl}
                                title={routeUrl ? "Abrir rota no Google Maps" : "Falta endereço para abrir a rota"}
                                className="rounded-xl bg-zion-surface px-3 py-2 text-sm font-semibold text-zion-ink shadow-sm ring-1 ring-zion-border hover:bg-zion-selected disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400"
                              >
                                Rota
                              </button>
                            ) : null}
                            <Link data-zion-premium-primary-action="" href={conversationHref} className="inline-flex min-h-10 flex-1 items-center justify-center rounded-xl bg-zion-primary px-4 py-2 text-center text-sm font-semibold text-white hover:bg-zion-primary-hover sm:flex-none">
                              Abrir conversa
                            </Link>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              ))}
            </div>
          </section>
) : (
    <section role="status" className="mt-4 rounded-xl border border-zion-border bg-zion-surface p-6 text-center text-sm text-zion-muted">
        {loading || storeLoading || refreshing
            ? "Carregando dados..."
            : "Dados indisponíveis neste contexto."}
    </section>
))
        ) : null}

        {openSection === "followup" ? (
          (followupSnapshotVisible ? (
<section data-zion-premium-panel="" className="mt-4 min-w-0 overflow-hidden rounded-2xl bg-zion-surface shadow-sm ring-1 ring-zion-border">
            {!activeFollowupDetailKey ? (
    <div data-zion-premium-filter-header="" className="min-w-0 border-b border-zion-border px-3 py-3 sm:px-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zion-muted">
                {followupCountLabel} oportunidades
            </span>
            <span className="text-xs text-zion-muted">Ordem: prioridade comercial</span>
        </div>
        <div data-zion-compact-followup-filters
            className="grid min-w-0 grid-cols-2 items-end gap-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.6fr)]">
            <label className="min-w-0">
                <span className="mb-1 block text-xs font-semibold text-zion-muted">Status</span>
                <select id="followup-status-filter"
                    value={followupFilter}
                    onChange={event => {
                        const value = event.target.value as FollowupFilter;
                        setFollowupFilter(value);
                    }}
                    className="min-h-10 w-full rounded-lg border border-zion-border bg-zion-surface px-2 text-sm text-zion-ink">
                    {([
                  ["all", "Todos", followupFilterCounts.all, "bg-zion-primary text-white ring-zion-primary"],
                  ["ready", "Prontos agora", followupFilterCounts.ready, "bg-emerald-600 text-white ring-emerald-600"],
                  ["waiting", "Aguardando", followupFilterCounts.waiting, "bg-amber-500 text-white ring-amber-500"],
                  ["blocked", "Bloqueados", followupFilterCounts.blocked, "bg-gray-800 text-white ring-gray-800"],
                ] as const).map(([value, label, count]) => (
                        <option key={value} value={value}>
                            {label} ({count})
                        </option>
                    ))}
                </select>
            </label>
            <label className="min-w-0">
        <span className="mb-1 block text-xs font-semibold text-zion-muted">Tipo de retomada</span>
        <select id="followup-type-filter"
            value={followupTypeFilter}
            onChange={event => setFollowupTypeFilter(event.target.value)}
            className="min-h-10 w-full rounded-lg border border-zion-border bg-zion-surface px-3 text-sm text-zion-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-zion-accent">
            <option value="all">Todos os tipos</option>
            <option value="offer">Proposta</option>
            <option value="visit">Visita</option>
            <option value="unknown">Sem tipo definido</option>
        </select>
    </label>
            <label className="min-w-0">
        <span className="mb-1 block text-xs font-semibold text-zion-muted">Prioridade</span>
        <select id="followup-priority-filter"
            value={followupPriorityFilter}
            onChange={event => setFollowupPriorityFilter(event.target.value)}
            className="min-h-10 w-full rounded-lg border border-zion-border bg-zion-surface px-3 text-sm text-zion-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-zion-accent">
            <option value="all">Todas</option>
            <option value="urgent">Urgente</option>
            <option value="high">Alta</option>
            <option value="normal">Normal</option>
            <option value="low">Baixa</option>
            <option value="unknown">Não informada</option>
        </select>
    </label>
            <div className="min-w-0">
                <span className="mb-1 block text-xs font-semibold text-zion-muted">Cliente</span>
                <div className="w-full min-w-0">
                <label className="sr-only" htmlFor="followup-search">
                  Buscar por nome ou telefone
                </label>
                <div data-zion-premium-search="" className="flex items-center gap-2 rounded-xl bg-zion-surface px-3 py-2 ring-1 ring-zion-border">
                  <span className="text-sm text-zion-accent" aria-hidden="true">⌕</span>
                  <input
                    id="followup-search"
                    value={followupSearchText}
                    onChange={(event) => setFollowupSearchText(event.target.value)}
                    placeholder="Buscar por nome ou telefone"
                    className="w-full min-w-0 flex-1 bg-transparent text-base text-zion-ink outline-none placeholder:text-gray-400 sm:text-sm"
                  />
                </div>
                {followupSearchActive ? (
                  <div className="mt-2 text-xs font-medium text-zion-muted">{displayedFollowupCount} resultado(s) encontrados</div>
                ) : null}
              </div>
            </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
            {additionalFiltersActive ? (
        <>
            <button type="button"
                onClick={() => {
                    setFollowupTypeFilter("all");
                    setFollowupPriorityFilter("all");
                }}
                className="min-h-10 rounded-lg border border-zion-border px-3 text-xs font-semibold text-zion-primary hover:bg-zion-selected">
                Limpar filtros adicionais
            </button>
            <span className="pb-2 text-xs text-zion-muted">
                {displayedFollowupCount} resultado(s)
            </span>
        </>
    ) : null}
        </div>
        <details className="mt-1 text-xs text-zion-muted">
            <summary className="cursor-pointer py-1">
                Resumo dos registros atuais
            </summary>
            <div className="flex flex-wrap gap-x-4 gap-y-1 py-1">
                <span>Registrados: {followupSummary.registered ?? "-"}</span>
                <span>Com tentativas: {followupSummary.attempted ?? "-"}</span>
                <span>Com pr&oacute;xima a&ccedil;&atilde;o: {followupSummary.nextAction ?? "-"}</span>
            </div>
            <p>Prontos agora significa oportunidades aptas para iniciar uma retomada.</p>
        </details>
    </div>
) : null}

            <div className="min-w-0 space-y-3 p-3">
              {!loading && displayedFollowupCount === 0 && (followupSearchActive || additionalFiltersActive) ? (
                <div className="rounded-xl bg-zion-canvas px-4 py-8 text-center text-sm text-zion-muted ring-1 ring-zion-border">
                  Nenhum resultado encontrado para esta busca.
                </div>
              ) : !loading && displayedFollowupCount === 0 ? (
                <div className="rounded-xl bg-zion-canvas px-4 py-8 text-center text-sm text-zion-muted ring-1 ring-zion-border">Nenhum follow-up nesta área.</div>
              ) : (
                visibleFollowupRows.map((row) => {
                  if (!presentationFollowupRows.has(row)) return null;
                  if (
                      activeFollowupDetailKey &&
                      activeFollowupDetailKey !== getFollowupDetailKey(row)
                  ) return null;
                  const blocked = !!row.blocked_reason;
                  const isTriggering = triggeringOpportunityId === row.commercial_opportunity_id;
                  const isChoosingFollowupType = followupTypeChooserOpportunityId === row.commercial_opportunity_id;
                  const bucket = getFollowupBucket(row);
                  const priority = priorityByOpportunity[row.commercial_opportunity_id];
                  const actionValue = getFollowupActionValue(row);
                  const followupConversationHref =
                    buildCrmLeadConversationHref({
                      leadId: row.lead_id,
                      conversationId: row.conversation_id,
                      opportunityId: row.commercial_opportunity_id,
                    }) || `/crm/lead/${row.lead_id}`;

                  return (
                    <div key={`${row.commercial_opportunity_id}:${row.followup_type || row.suggested_action || "followup"}:${row.followup_id || "candidate"}`} className={`min-w-0 overflow-hidden rounded-xl border bg-zion-surface shadow-sm ${bucket === "ready" ? "border-emerald-200" : bucket === "waiting" ? "border-amber-200" : "border-zion-border"}`} data-zion-compact-followup-row>
    <div className="flex min-w-0 flex-col gap-3 p-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-[1.35] items-center gap-3">
            <span data-zion-premium-avatar="" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zion-selected text-zion-primary" aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" className="h-6 w-6">
        <circle cx="12" cy="8" r="3.5" />
        <path d="M5 20v-2a7 7 0 0 1 14 0v2" />
    </svg>
</span>
            <div className="min-w-0">
                <div data-zion-premium-name="" className="min-w-0 break-words text-[15px] font-bold text-zion-ink">{row.lead_name || `Lead ${shortId(row.lead_id)}`}</div>
                <div className="mt-1 text-xs text-zion-muted">{row.lead_phone || "Sem telefone"} • {row.opportunity_stage || "etapa não informada"}</div>
            </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${getFollowupActionClasses(actionValue)}`}>{formatSuggestedAction(actionValue)}</span>
<span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${getFollowupBucketClasses(row)}`}>{getFollowupBucketLabel(row)}</span>
<PriorityFlame
                                priorityBand={priority?.priority_band}
                              />
        </div>
        <div className="min-w-0 flex-1 text-xs text-zion-muted">
            <div className="break-words">
                Mensagem do cliente: {formatDateTime(row.last_customer_message_at)}
            </div>
            <div className="mt-1">
                Tentativas: {row.followup_id ? row.attempt_count ?? "-" : "-"}
            </div>
        </div>
        {activeFollowupDetailKey === getFollowupDetailKey(row) ? (
            <button type="button"
                onClick={() => setFollowupDetailSelection(null)}
                className="min-h-9 shrink-0 rounded-lg border border-zion-border px-3 text-xs font-semibold text-zion-primary hover:bg-zion-selected">
                Voltar
            </button>
        ) : (
            <button type="button"
                data-zion-open-followup-detail
                onClick={() => setFollowupDetailSelection({
                    scope: attentionScope,
                    key: getFollowupDetailKey(row)
                })}
                className="inline-flex min-h-9 shrink-0 items-center justify-center gap-2 rounded-lg bg-zion-primary px-4 text-xs font-semibold text-white hover:bg-zion-primary-hover">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4" aria-hidden="true">
                    <path d="M5 5h14v10H9l-4 4V5Z" />
                </svg>
                Abrir
            </button>
        )}
    </div>
    {activeFollowupDetailKey === getFollowupDetailKey(row) ? (
        <div data-zion-individual-followup-view
            className="grid min-w-0 gap-3 border-t border-zion-border bg-zion-canvas/60 p-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,270px)]">
            <div className="min-w-0 space-y-3">
                <section className="rounded-xl border border-zion-border bg-zion-surface p-3">
                    <h2 className="text-sm font-bold text-zion-brand">
                        Informa&ccedil;&otilde;es comerciais
                    </h2>
                    <div className="mt-2 grid min-w-0 gap-2 sm:grid-cols-3">
                              <div className="rounded-xl bg-zion-canvas px-3 py-2 ring-1 ring-zion-border">
                                <div className="text-[10px] font-semibold uppercase tracking-wide text-zion-muted">Última mensagem do cliente</div>
                                <div className="mt-1 text-xs font-semibold text-zion-ink">{formatDateTime(row.last_customer_message_at)}</div>
                              </div>
                              <div className="rounded-xl bg-zion-canvas px-3 py-2 ring-1 ring-zion-border">
                                <div className="text-[10px] font-semibold uppercase tracking-wide text-zion-muted">Tempo desde a mensagem do cliente</div>
                                <div className="mt-1 text-xs font-semibold text-zion-ink">{formatStoppedTime(row.hours_since_customer)}</div>
                              </div>
                              <div className="min-w-0 rounded-xl bg-zion-canvas px-3 py-2 ring-1 ring-zion-border">
                                <div className="text-[10px] font-semibold uppercase tracking-wide text-zion-muted">Situação</div>
                                <div className="mt-1 break-words text-xs font-semibold leading-4 text-zion-ink">
                                  {blocked ? formatBlockedReason(row.blocked_reason) : "Liberado para contato"}
                                </div>
                              </div>
                            </div>
                    <details open className="mt-3 rounded-lg border border-zion-border bg-zion-surface" data-zion-followup-details>
    <summary className="min-h-10 cursor-pointer px-3 py-2 text-sm font-semibold text-zion-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-zion-accent">
        Detalhes do acompanhamento
    </summary>
    <div className="grid min-w-0 gap-3 border-t border-zion-border p-3 sm:grid-cols-2 xl:grid-cols-4">
        <div>
            <p className="text-xs text-zion-muted">Ciclo registrado</p>
            <p className="mt-1 text-sm font-semibold text-zion-ink">
                {row.followup_id ? row.followup_cycle ?? "-" : "-"}
            </p>
        </div>
        <div>
            <p className="text-xs text-zion-muted">Tentativas registradas</p>
            <p className="mt-1 text-sm font-semibold text-zion-ink">
                {row.followup_id ? row.attempt_count ?? "-" : "-"}
            </p>
        </div>
        <div>
            <p className="text-xs text-zion-muted">Próxima ação prevista</p>
            <p className="mt-1 break-words text-sm font-semibold text-zion-ink">
                {row.followup_id && row.next_action_at
                    ? formatDateTime(row.next_action_at)
                    : "-"}
            </p>
        </div>
        <div>
            <p className="text-xs text-zion-muted">Última mensagem da IA</p>
            <p className="mt-1 break-words text-sm font-semibold text-zion-ink">
                {formatDateTime(row.last_ai_message_at)}
            </p>
        </div>
    </div>
    <div className="border-t border-zion-border px-3 py-2 text-xs text-zion-muted">
        {row.followup_id
            ? "Dados do acompanhamento registrado."
            : row.followup_id === null
                ? "Sem acompanhamento registrado nesta oportunidade."
                : "Registro de acompanhamento indisponível."}
    </div>
</details>
                </section>
            </div>
            <aside className="min-w-0 rounded-xl border border-zion-border bg-zion-surface p-3">
                <h2 className="mb-3 text-sm font-bold text-zion-brand">A&ccedil;&otilde;es</h2>
                <div className="flex w-full min-w-0 flex-col items-stretch gap-2">
                            <Link data-zion-premium-secondary-action="" href={followupConversationHref} className="inline-flex min-h-10 flex-1 items-center justify-center rounded-xl bg-zion-surface px-3 py-2 text-center text-sm font-semibold text-zion-ink shadow-sm ring-1 ring-zion-border hover:bg-zion-selected sm:flex-none">
                              Abrir conversa
                            </Link>
                            <button data-zion-premium-primary-action=""
                              onClick={() => void triggerManualFollowup(row)}
                              disabled={blocked || isTriggering}
                              className="min-h-10 flex-1 rounded-xl bg-zion-primary px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-zion-primary-hover disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-500 sm:flex-none"
                            >
                              {isTriggering ? "Enfileirando..." : "Iniciar follow-up"}
                            </button>
                            {isChoosingFollowupType && !blocked ? (
                              <div className="basis-full rounded-xl bg-zion-surface p-3 text-sm ring-1 ring-zion-border">
                                <div className="font-semibold text-zion-ink">Qual tipo de follow-up deseja iniciar?</div>
                                <div className="mt-3 flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    onClick={() => void triggerManualFollowup(row, "offer")}
                                    className="rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                                  >
                                    Proposta
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void triggerManualFollowup(row, "visit")}
                                    className="rounded-xl bg-orange-600 px-3 py-2 text-xs font-semibold text-white hover:bg-orange-700"
                                  >
                                    Visita
                                  </button>
                                </div>
                              </div>
                            ) : null}
                          </div>
                <div className="mt-4 rounded-lg bg-zion-canvas p-3">
                    <div className="text-xs font-semibold text-zion-muted">
                        Pr&oacute;xima a&ccedil;&atilde;o prevista
                    </div>
                    <div className="mt-2 break-words text-sm font-semibold text-zion-ink">
                        {row.followup_id && row.next_action_at
                            ? formatDateTime(row.next_action_at)
                            : "-"}
                    </div>
                </div>
            </aside>

              <section
                data-zion-monitoring-history
                aria-label="Hist\u00f3rico comercial do acompanhamento"
                className="col-span-full min-w-0 rounded-xl border border-zion-border bg-zion-surface p-3"
              >
                <h3 className="text-sm font-semibold text-zion-ink">
                  {"Hist\u00f3rico do acompanhamento"}
                </h3>
                <p className="mt-1 text-xs text-zion-muted">
                  {"Eventos comerciais e evid\u00eancias de contato registradas pelo ZION."}
                </p>
                {followupMonitoringPending && !scopedMonitoring?.snapshot ? (
                  <p className="mt-3 text-xs text-zion-muted">
                    {"Carregando hist\u00f3rico..."}
                  </p>
                ) : !scopedMonitoring?.snapshot ? (
                  <p className="mt-3 text-xs text-zion-muted">
                    {"Hist\u00f3rico indispon\u00edvel."}
                  </p>
                ) : (
                  <>
                    {(
                      !scopedMonitoring.snapshot.coverageComplete ||
                      !scopedMonitoring.snapshot.historyComplete ||
                      scopedMonitoring.snapshot.legacyMessages > 0
                    ) ? (
                      <p className="mt-2 text-xs text-zion-muted">
                        {"Cobertura parcial: registros antigos ou amb\u00edguos podem n\u00e3o ter comprova\u00e7\u00e3o de envio."}
                      </p>
                    ) : null}
                    {monitoringTimeline.length === 0 ? (
                      <p className="mt-3 text-xs text-zion-muted">
                        {"Nenhum evento rastre\u00e1vel encontrado."}
                      </p>
                    ) : (
                      <ol className="mt-3 max-h-64 min-w-0 space-y-2 overflow-y-auto">
                        {monitoringTimeline.map(item => (
                          <li
                            key={item.id}
                            className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-zion-canvas px-3 py-2"
                          >
                            <div className="min-w-0">
                              <div className="break-words text-xs font-semibold text-zion-ink">
                                {item.label}
                              </div>
                              <div className="text-xs text-zion-muted">
                                Ciclo {item.cycle}
                              </div>
                            </div>
                            <time
                              dateTime={item.date}
                              className="text-xs text-zion-muted"
                            >
                              {new Date(item.date).toLocaleString("pt-BR", {
                                timeZone: "America/Sao_Paulo",
                                dateStyle: "short",
                                timeStyle: "short"
                              })}
                            </time>
                          </li>
                        ))}
                      </ol>
                    )}
                  </>
                )}
              </section>
</div>
    ) : null}
</div>
                  );
                })
              )}
            </div>
          </section>
) : (
    <section role="status" className="mt-4 rounded-xl border border-zion-border bg-zion-surface p-6 text-center text-sm text-zion-muted">
        {loading || storeLoading || refreshing
            ? "Carregando dados..."
            : "Dados indisponíveis neste contexto."}
    </section>
))
        ) : null}
      </div>
    </div>
  );
}
