"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  CANONICAL_CRM_STAGES,
  type CanonicalCrmStageDefinition,
  type CanonicalCrmStageId,
  getCanonicalCrmStage,
} from "@/config/crm";
import { useStoreContext } from "@/components/StoreProvider";
import { supabase as supabaseClient } from "@/lib/supabaseBrowser";
import { buildCrmLeadConversationHref } from "@/lib/server/crm/lead-conversation-opportunity-context";
import {
  buildManualCommercialLeadCreationSnapshot,
  buildManualCommercialLeadCreationStorageKey,
  clearPendingManualCommercialLeadCreationOperation,
  getOrCreatePendingManualCommercialLeadCreationOperation,
} from "./manual-lead-create-operation";
import { formatManualLeadPhone } from "./manual-lead-phone";
import GeneralQuoteEditor from "./GeneralQuoteEditor";

type CrmOpportunityCardRow = {
  commercial_opportunity_id: string;
  organization_id: string;
  store_id: string | null;
  customer_id: string | null;
  lead_id: string | null;
  conversation_id: string | null;
  name: string | null;
  phone: string | null;
  opportunity_stage: string | null;
  is_human_active: boolean | null;
  is_follow_up_active?: boolean | null;
  stage_changed_at: string | null;
  created_at: string | null;
  updated_at: string | null;
};

type UiCardRow = {
  commercialOpportunityId: string;
  leadId: string | null;
  conversationId: string | null;
  name: string | null;
  phone: string | null;
  opportunityStage: string | null;
  canonicalStage: CanonicalCrmStageDefinition | null;
  stageChangedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  isHumanActive: boolean;
  isFollowUpActive: boolean;
};


type Nivel = "ok" | "pendente" | "critico";

type ManualLeadFormState = {
  name: string;
  phone: string;
};

type ManualLeadCreateApiResponse = {
  ok: true;
  operationId: string;
  leadId: string;
  customerId: string;
  customerStoreLinkId: string;
  leadCustomerLinkId: string;
  commercialOpportunityId: string;
  stage: string | null;
  primaryConversationId: string | null;
  replayed: boolean;
  createdAt: string | null;
};

type BoardView = "active" | "followup" | "attention" | "lost" | "completed";

const PIPELINE_STAGES = CANONICAL_CRM_STAGES.filter((stage) => stage.area === "pipeline");

const BOARD_VIEW_OPTIONS: Array<{ id: BoardView; label: string }> = [
  { id: "active", label: "Ativas" },
  { id: "followup", label: "Follow-up" },
  { id: "attention", label: "Ação necessária" },
  { id: "lost", label: "Perdidas" },
  { id: "completed", label: "Concluídas" },
];

const MOVEMENT_LOCK_MESSAGE =
  "Movimentação temporariamente indisponível enquanto o board migra para oportunidades.";

function cx(...cls: Array<string | false | null | undefined>) {
  return cls.filter(Boolean).join(" ");
}

function nivelToUI(nivel: Nivel) {
  if (nivel === "critico") {
    return {
      dot: "bg-red-500",
      bar: "bg-red-500",
      chip: "bg-red-50 text-red-700 ring-1 ring-red-600/25",
      label: "CRITICO",
    };
  }

  if (nivel === "pendente") {
    return {
      dot: "bg-amber-500",
      bar: "bg-amber-500",
      chip: "bg-amber-50 text-amber-800 ring-1 ring-amber-600/25",
      label: "PENDENTE",
    };
  }

  return {
    dot: "bg-emerald-500",
    bar: "bg-emerald-500",
    chip: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/25",
    label: "OK",
  };
}

function getStageUi(stage: CanonicalCrmStageDefinition | null) {
  if (stage) {
    return nivelToUI(stage.nivel);
  }

  return {
    dot: "bg-slate-500",
    bar: "bg-slate-500",
    chip: "bg-slate-100 text-slate-700 ring-1 ring-slate-300",
    label: "REVISAO",
  };
}

function getCardDate(card: UiCardRow) {
  return card.stageChangedAt || card.updatedAt || card.createdAt || null;
}

function sortCards(cards: UiCardRow[]) {
  return [...cards].sort((a, b) => {
    const da = getCardDate(a) ? new Date(getCardDate(a)!).getTime() : 0;
    const db = getCardDate(b) ? new Date(getCardDate(b)!).getTime() : 0;
    return db - da;
  });
}

function formatCardDate(card: UiCardRow) {
  const value = getCardDate(card);
  if (!value) return "Sem data";
  return new Date(value).toLocaleDateString("pt-BR");
}

function cardTitle(card: UiCardRow) {
  return String(card.name || "Oportunidade sem nome").trim();
}

function cardPhone(card: UiCardRow) {
  return String(card.phone || "").trim();
}

function getAttentionReason() {
  return "Não foi possível identificar corretamente a etapa desta oportunidade.";
}


function getSearchIndex(card: UiCardRow) {
  return [
    cardTitle(card),
    cardPhone(card),
    card.opportunityStage || "",
    card.conversationId || "",
    card.leadId || "",
  ]
    .join(" ")
    .toLowerCase();
}

function normalizeManualLeadText(value: string) {
  const normalized = String(value || "").trim();
  return normalized || null;
}

export default function CrmPage() {
  const router = useRouter();
  const { loading: storeLoading, organizationId, activeStoreId } = useStoreContext();

  const [loading, setLoading] = useState(true);
  const [crmRefreshing, setCrmRefreshing] = useState(false);
  const [cards, setCards] = useState<UiCardRow[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchText, setSearchText] = useState("");
  const [boardView, setBoardView] = useState<BoardView>("active");
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [selectedPipelineStageId, setSelectedPipelineStageId] = useState<CanonicalCrmStageId | null>(
    PIPELINE_STAGES[0]?.id ?? null,
  );
  const [showAllSelectedStageCards, setShowAllSelectedStageCards] = useState(false);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [manualLeadForm, setManualLeadForm] = useState<ManualLeadFormState>({
    name: "",
    phone: "",
  });
  const [manualLeadCreateError, setManualLeadCreateError] = useState<string | null>(null);
  const [isCreatingManualLead, setIsCreatingManualLead] = useState(false);

  const canAutoRefresh = useMemo(() => {
    return !storeLoading && !!organizationId;
  }, [storeLoading, organizationId]);

  const canOpenManualLeadModal = useMemo(() => {
    return !storeLoading && !!organizationId;
  }, [organizationId, storeLoading]);


  const crmScopeKey = JSON.stringify([organizationId, activeStoreId]);
  const [quoteEditorScope, setQuoteEditorScope] = useState<string | null>(null);
  const canOpenGeneralQuoteEditor = Boolean(!storeLoading && organizationId && activeStoreId);

  // Loading changes must not close an already open quote.
  // Only a real change of organization or store invalidates it.
  useLayoutEffect(() => {
    setQuoteEditorScope(null);
  }, [crmScopeKey]);

  const closeGeneralQuoteEditor = useCallback(() => {
    setQuoteEditorScope(null);
  }, []);
  const currentCrmScopeRef = useRef(crmScopeKey);
  const latestCrmFetchRef = useRef(0);
  const activeCrmFetchRef = useRef<{ scopeKey: string; requestId: number } | null>(null);

  useLayoutEffect(() => {
    currentCrmScopeRef.current = crmScopeKey;
    setCrmRefreshing(false);
    latestCrmFetchRef.current += 1;
    return () => {
      latestCrmFetchRef.current += 1;
    };
  }, [crmScopeKey]);
  const fetchPageData = useCallback(
    async (options?: { silent?: boolean; force?: boolean }) => {
      const silent = options?.silent ?? false;
      const force = options?.force === true;
      const scopeKey = crmScopeKey;

      if (!organizationId) {
        setCards([]);
        setLoading(false);
        setCrmRefreshing(false);
        return;
      }

      if (
        silent && !force &&
        activeCrmFetchRef.current?.scopeKey === scopeKey &&
        activeCrmFetchRef.current.requestId === latestCrmFetchRef.current
      ) return;

      const requestId = ++latestCrmFetchRef.current;
      const request = { scopeKey, requestId };
      activeCrmFetchRef.current = request;
      setCrmRefreshing(silent);
      const isCurrentRequest = () =>
        currentCrmScopeRef.current === scopeKey &&
        latestCrmFetchRef.current === requestId;

      setErrorMsg(null);
      if (!silent) {
        setLoading(true);
      }

      try {
        const { data, error } = await supabaseClient.rpc(
          "panel_list_crm_opportunity_cards_scoped",
          {
            p_organization_id: organizationId,
            p_store_id: activeStoreId ?? null,
            p_limit: 500,
            p_offset: 0,
          }
        );

        if (!isCurrentRequest()) return;

        if (error) {
          throw error;
        }

        const nextCards: UiCardRow[] = ((data || []) as CrmOpportunityCardRow[]).map((row) => ({
          commercialOpportunityId: row.commercial_opportunity_id,
          leadId: row.lead_id || null,
          conversationId: row.conversation_id || null,
          name: row.name || null,
          phone: row.phone || null,
          opportunityStage: row.opportunity_stage || null,
          canonicalStage: getCanonicalCrmStage(row.opportunity_stage),
          stageChangedAt: row.stage_changed_at || null,
          createdAt: row.created_at || null,
          updatedAt: row.updated_at || null,
          isHumanActive: row.is_human_active === true,
          isFollowUpActive: row.is_follow_up_active === true,
        }));

        setCards(nextCards);
      } catch (error: unknown) {
        if (!isCurrentRequest()) return;
        const message =
          error instanceof Error
            ? error.message
            : "Falha ao carregar o board canônico de oportunidades.";
        setErrorMsg(message || "Falha ao carregar o board canônico de oportunidades.");
        setCards([]);
      } finally {
        if (activeCrmFetchRef.current === request) {
          activeCrmFetchRef.current = null;
        }
        if (isCurrentRequest()) {
          setLoading(false);
          setCrmRefreshing(false);
        }
      }
    },
    [organizationId, activeStoreId, crmScopeKey]
  );

  useEffect(() => {
    if (canAutoRefresh) {
      void fetchPageData();
    }
  }, [canAutoRefresh, fetchPageData]);

  useEffect(() => {
    if (!canAutoRefresh) return;

    const interval = window.setInterval(() => {
      void fetchPageData({ silent: true });
    }, 10000);

    return () => window.clearInterval(interval);
  }, [canAutoRefresh, fetchPageData]);

  useEffect(() => {
    if (!canAutoRefresh) return;

    let lastRefreshAt = 0;

    const triggerSilentRefresh = () => {
      const now = Date.now();
      if (now - lastRefreshAt < 1000) return;
      lastRefreshAt = now;
      void fetchPageData({ silent: true });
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
  }, [canAutoRefresh, fetchPageData]);

  const stageCardsById = useMemo(() => {
    const map = new Map<CanonicalCrmStageId, UiCardRow[]>();

    for (const stage of CANONICAL_CRM_STAGES) {
      map.set(stage.id, []);
    }

    for (const card of cards) {
      if (!card.canonicalStage) continue;
      map.get(card.canonicalStage.id)?.push(card);
    }

    for (const [stageId, stageCards] of map.entries()) {
      map.set(stageId, sortCards(stageCards));
    }

    return map;
  }, [cards]);

  const pipelineCards = useMemo(() => {
    return sortCards(cards.filter((card) => card.canonicalStage?.area === "pipeline"));
  }, [cards]);

  const lostCards = useMemo(() => {
    return sortCards(cards.filter((card) => card.canonicalStage?.area === "lost"));
  }, [cards]);

  const completedCards = useMemo(() => {
    return sortCards(cards.filter((card) => card.canonicalStage?.area === "completed"));
  }, [cards]);

  const attentionCards = useMemo(() => {
    return sortCards(cards.filter((card) => !card.canonicalStage));
  }, [cards]);

  const followUpCards = useMemo(() => {
    return sortCards(
      cards.filter(
        (card) => card.isFollowUpActive && card.canonicalStage?.area === "pipeline",
      ),
    );
  }, [cards]);

  const searchResults = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    if (!query) return [];

    return sortCards(cards.filter((card) => getSearchIndex(card).includes(query)));
  }, [cards, searchText]);

  const selectedCard = useMemo(() => {
    if (!selectedCardId) return null;
    return cards.find((card) => card.commercialOpportunityId === selectedCardId) || null;
  }, [cards, selectedCardId]);

  const selectedPipelineStage = useMemo(() => {
    if (!selectedPipelineStageId) return PIPELINE_STAGES[0] ?? null;
    return PIPELINE_STAGES.find((stage) => stage.id === selectedPipelineStageId) ?? PIPELINE_STAGES[0] ?? null;
  }, [selectedPipelineStageId]);

  const selectedPipelineStageCards = useMemo(() => {
    if (!selectedPipelineStage) return [];
    return stageCardsById.get(selectedPipelineStage.id) || [];
  }, [selectedPipelineStage, stageCardsById]);

  const visibleSelectedPipelineStageCards = useMemo(() => {
    return showAllSelectedStageCards
      ? selectedPipelineStageCards
      : selectedPipelineStageCards.slice(0, 9);
  }, [selectedPipelineStageCards, showAllSelectedStageCards]);

  const selectedViewCards = useMemo(() => {
    if (boardView === "followup") return followUpCards;
    if (boardView === "attention") return attentionCards;
    if (boardView === "lost") return lostCards;
    if (boardView === "completed") return completedCards;
    return pipelineCards;
  }, [attentionCards, boardView, completedCards, followUpCards, lostCards, pipelineCards]);

  const selectedViewMeta = useMemo(() => {
    if (boardView === "followup") {
      return {
        title: "Follow-up",
        description: "Oportunidades ativas em acompanhamento, sem mudar a etapa comercial.",
      };
    }

    if (boardView === "attention") {
      return {
        title: "Ação necessária",
        description: "Oportunidades cuja etapa precisa de revisão antes de seguir.",
      };
    }

    if (boardView === "lost") {
      return {
        title: "Perdidas",
        description: "Oportunidades encerradas como perda.",
      };
    }

    if (boardView === "completed") {
      return {
        title: "Concluídas",
        description: "Oportunidades encerradas sem novas ações comerciais.",
      };
    }

    return {
      title: "Oportunidades de venda",
      description: "Acompanhe as oportunidades ativas por etapa comercial.",
    };
  }, [boardView]);

  const openManualLeadModal = useCallback(() => {
    setManualLeadCreateError(null);
    setIsCreateModalOpen(true);
  }, []);

  const closeManualLeadModal = useCallback(() => {
    if (isCreatingManualLead) return;
    setIsCreateModalOpen(false);
    setManualLeadCreateError(null);
  }, [isCreatingManualLead]);

  const updateManualLeadField = useCallback(
    <K extends keyof ManualLeadFormState>(field: K, value: ManualLeadFormState[K]) => {
      setManualLeadForm((current) => ({
        ...current,
        [field]: value,
      }));
    },
    [],
  );

  const handleCreateManualLeadSubmit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();

      if (isCreatingManualLead) {
        return;
      }

      if (!organizationId) {
        setManualLeadCreateError(
          "Não foi possível identificar a organização autorizada para criar o lead.",
        );
        return;
      }

      const name = normalizeManualLeadText(manualLeadForm.name);
      const phone = normalizeManualLeadText(
        formatManualLeadPhone(manualLeadForm.phone),
      );

      if (!name && !phone) {
        setManualLeadCreateError(
          "Informe pelo menos o nome ou o telefone do novo lead comercial.",
        );
        return;
      }

      const requestSnapshot = buildManualCommercialLeadCreationSnapshot({
        name,
        phone,
      });
      const storageKey = buildManualCommercialLeadCreationStorageKey({
        organizationId,
        storeId: activeStoreId ?? null,
      });

      let operationId: string;

      try {
        operationId = getOrCreatePendingManualCommercialLeadCreationOperation({
          storage: window.localStorage,
          storageKey,
          requestSnapshot,
          createOperationId: () => crypto.randomUUID(),
        }).operationId;
      } catch (error) {
        setManualLeadCreateError(
          error instanceof Error
            ? error.message
            : "Não foi possível preparar a operação local do novo lead.",
        );
        return;
      }

      setIsCreatingManualLead(true);
      setManualLeadCreateError(null);

      try {
        const response = await fetch("/api/crm/leads/manual", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            operationId,
            name,
            phone,
          }),
        });

        const body = (await response.json().catch(() => null)) as
          | (ManualLeadCreateApiResponse & Record<string, unknown>)
          | { ok?: false; message?: string; error?: string }
          | null;

        if (!response.ok || !body?.ok) {
          const message =
            typeof body?.message === "string" && body.message.trim()
              ? body.message.trim()
              : "Não foi possível criar o novo lead comercial.";
          throw new Error(message);
        }

        const href = buildCrmLeadConversationHref({
          leadId: body.leadId,
          conversationId: body.primaryConversationId,
          opportunityId: body.commercialOpportunityId,
        });

        if (!href) {
          throw new Error(
            "Não foi possível montar a navegação da oportunidade criada.",
          );
        }

        clearPendingManualCommercialLeadCreationOperation({
          storage: window.localStorage,
          storageKey,
        });
        setIsCreateModalOpen(false);
        setManualLeadForm({
          name: "",
          phone: "",
        });
        setManualLeadCreateError(null);
        await fetchPageData({ silent: true, force: true });
        router.push(href);
      } catch (error) {
        setManualLeadCreateError(
          error instanceof Error
            ? error.message
            : "Não foi possível criar o novo lead comercial.",
        );
      } finally {
        setIsCreatingManualLead(false);
      }
    },
    [activeStoreId, fetchPageData, isCreatingManualLead, manualLeadForm, organizationId, router],
  );

  function renderCard(card: UiCardRow, options?: { showStage?: boolean }) {
    const showStage = options?.showStage === true;
    const stage = card.canonicalStage;
    const ui = getStageUi(stage);

    return (
      <button
        key={card.commercialOpportunityId}
        type="button"
        onClick={() => setSelectedCardId(card.commercialOpportunityId)}
        className="group relative flex h-full w-full min-w-0 flex-col overflow-hidden rounded-2xl border border-zion-border bg-zion-surface text-left shadow-sm transition hover:-translate-y-0.5 hover:border-zion-accent hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zion-accent"
      >
        <div className={cx("absolute inset-x-0 top-0 h-1", ui.bar)} />

        <div className="flex w-full min-w-0 flex-1 flex-col p-3.5 pt-4 sm:p-4 sm:pt-5">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-2.5">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-zion-selected/60 text-zion-accent ring-1 ring-zion-border">
                <svg data-crm-card-decoration="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2" />
                </svg>
              </span>
              <div className="min-w-0 flex-1">
                <div className="break-words text-[15px] font-bold leading-5 text-zion-brand">
                  {cardTitle(card)}
                </div>
                <div className="mt-1 break-words text-xs leading-5 text-zion-muted sm:text-[13px]">
                  {cardPhone(card) || "Sem telefone"}
                </div>
              </div>
            </div>

            <span className="ml-auto shrink-0 rounded-full bg-zion-canvas px-2.5 py-1 text-[10px] font-medium tabular-nums text-zion-muted ring-1 ring-zion-border sm:text-[11px]">
              {formatCardDate(card)}
            </span>
          </div>

          {showStage ? (
            <div className="mt-3 inline-flex max-w-full self-start items-center gap-1.5 rounded-lg bg-zion-canvas px-2.5 py-1.5 text-[11px] font-semibold text-zion-muted ring-1 ring-zion-border">
              <span className={cx("h-1.5 w-1.5 rounded-full", ui.dot)} />
              <span className="min-w-0 break-words">{stage ? stage.title : "Ação necessária"}</span>
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2 pb-3">
            {card.isFollowUpActive ? (
              <span className="rounded-full bg-violet-50 px-2.5 py-1 text-[11px] font-semibold text-violet-800 ring-1 ring-violet-200">
                Follow-up
              </span>
            ) : null}

            {card.isHumanActive ? (
              <span className="rounded-full bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-sky-800 ring-1 ring-sky-200">
                Humano assumiu
              </span>
            ) : null}

            {!stage ? (
              <span className="rounded-full bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 ring-1 ring-red-200">
                Ação necessária
              </span>
            ) : null}

            {!card.conversationId ? (
              <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                Sem conversa
              </span>
            ) : null}
          </div>

          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-zion-border pt-3 text-xs">
            <span className="text-zion-muted">
              {card.isFollowUpActive ? "Acompanhamento ativo" : "Oportunidade"}
            </span>
            <span className="font-semibold text-zion-accent transition group-hover:translate-x-0.5 group-hover:text-zion-primary">
              Ver detalhes →
            </span>
          </div>
        </div>
      </button>
    );
  }

  return (
    <div className="min-h-[calc(100dvh-4rem)] min-w-0 overflow-x-hidden bg-zion-canvas md:min-h-[calc(100vh-151px)]">
      <div className="min-h-[calc(100dvh-4rem)] md:min-h-[calc(100vh-151px)]">
        <div className="bg-zion-canvas">
          <div className="w-full min-w-0 px-3 pt-3 sm:px-5 sm:pt-3">
            <div className="flex min-w-0 flex-col gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <div className="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-xl border border-zion-border bg-zion-surface px-3 py-2.5 shadow-sm transition focus-within:border-zion-accent focus-within:ring-1 focus-within:ring-zion-accent sm:px-4 lg:w-auto lg:grow lg:shrink lg:basis-[260px]">
                  <span className="shrink-0 text-sm text-zion-accent"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true"><circle cx="11" cy="11" r="6" /><path d="m16 16 4 4" /></svg></span>
                  <input
                    id="crm-search"
                    value={searchText}
                    onChange={(event) => setSearchText(event.target.value)}
                    placeholder="Buscar oportunidade por nome, telefone ou identificadores"
                    className="min-w-0 flex-1 bg-transparent text-base text-zion-ink outline-none placeholder:text-zion-muted sm:text-sm"
                  />
                  {searchText.trim() ? (
                    <button
                      type="button"
                      onClick={() => setSearchText("")}
                      className="shrink-0 rounded-lg bg-zion-canvas px-2.5 py-1.5 text-xs font-semibold text-zion-primary ring-1 ring-zion-border transition hover:bg-zion-selected"
                    >
                      Limpar
                    </button>
                  ) : null}
                </div>

                <div className="flex w-full flex-wrap items-center justify-start gap-2 sm:w-auto sm:shrink-0 sm:justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      if (!canAutoRefresh || loading || crmRefreshing) return;
                      void fetchPageData({ silent: true });
                    }}
                    disabled={!canAutoRefresh || loading || crmRefreshing}
                    aria-busy={crmRefreshing}
                    title="Recarregar CRM"
                    aria-label="Recarregar CRM"
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-zion-border bg-zion-surface text-zion-accent shadow-sm transition hover:border-zion-accent hover:bg-zion-selected focus-visible:outline-2 focus-visible:outline-zion-accent disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={`h-5 w-5 ${crmRefreshing ? "motion-safe:animate-spin" : ""}`} aria-hidden="true"><path d="M20 4v6h-6 M20 10a8 8 0 1 0 0 5" /></svg>
                  </button>

                  <button
                    type="button"
                    onClick={() => setQuoteEditorScope(crmScopeKey)}
                    disabled={!canOpenGeneralQuoteEditor || isCreateModalOpen}
                    className="min-h-11 rounded-xl border border-zion-primary bg-zion-surface px-4 py-2.5 text-sm font-semibold text-zion-primary shadow-sm transition hover:bg-zion-selected focus-visible:outline-2 focus-visible:outline-zion-accent disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    + Orçamento
                  </button>

                  <button
                    type="button"
                    onClick={openManualLeadModal}
                    disabled={!canOpenManualLeadModal}
                  className="min-h-11 rounded-xl border border-zion-primary bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-zion-accent disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    + Novo lead
                  </button>
                </div>
              </div>

              {!searchText.trim() ? (
                  <div className="grid min-w-0 grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-5">
                    {BOARD_VIEW_OPTIONS.map((option) => {
                      const count =
                        option.id === "active"
                          ? pipelineCards.length
                          : option.id === "followup"
                            ? followUpCards.length
                            : option.id === "attention"
                              ? attentionCards.length
                              : option.id === "lost"
                                ? lostCards.length
                                : completedCards.length;
                      const selected = boardView === option.id;

                      return (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => setBoardView(option.id)}
                          aria-pressed={selected}
                          className={cx(
                            "group relative flex min-h-[112px] min-w-0 flex-col items-start overflow-hidden rounded-xl border p-3 text-left shadow-sm transition hover:shadow-md focus-visible:outline-2 focus-visible:outline-zion-accent",
                            selected
                              ? "border-zion-accent/40 bg-zion-selected/40 ring-1 ring-zion-accent/20"
                              : "border-zion-border bg-zion-surface hover:border-zion-accent",
                          )}
                        >
                          {selected ? (
                            <span className="pointer-events-none absolute bottom-3 left-0 top-3 w-1 rounded-r-full bg-zion-primary" />
                          ) : null}
                          <span className="flex w-full min-w-0 items-center gap-2">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zion-selected/60 text-zion-accent">
                              <svg data-crm-filter-icon="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
                                <path d={{
                                  active: "M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M17 3a4 4 0 0 1 0 8M20 21v-2a4 4 0 0 0-3-4",
                                  followup: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 6v6l4 2",
                                  attention: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 7v6M12 17h.01",
                                  lost: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M8 8l8 8M16 8l-8 8",
                                  completed: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M7 12l3 3 7-7",
                                }[option.id]} />
                              </svg>
                            </span>
                            <span className="min-w-0 break-words text-xs font-semibold leading-tight text-zion-ink sm:text-sm">
                              {option.label}
                            </span>
                          </span>
                          <span className="mt-2 block text-2xl font-bold leading-none tracking-tight text-zion-ink tabular-nums">
                            {count}
                          </span>
                          <span className="mt-1.5 block break-words text-[11px] leading-relaxed text-zion-muted">
                            {{
                              active: "Oportunidades ativas",
                              followup: "Em acompanhamento",
                              attention: "Etapas a revisar",
                              lost: "Encerradas como perda",
                              completed: "Oportunidades encerradas",
                            }[option.id]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
            </div>
          </div>
        </div>

        <div className="w-full min-w-0 px-3 py-4 sm:px-5 sm:py-5">
          {errorMsg ? (
            <div className="mb-4 rounded-xl bg-red-50 p-4 text-sm text-red-800 ring-1 ring-red-600/20">
              <div className="font-semibold">Erro</div>
              <div className="mt-1 break-words">{errorMsg}</div>
            </div>
          ) : null}

          {loading ? (
            <div className="rounded-2xl bg-zion-surface p-6 text-sm shadow-sm ring-1 ring-zion-border">
              Carregando oportunidades...
            </div>
          ) : searchText.trim() ? (
            <div className="rounded-2xl bg-zion-surface shadow-sm ring-1 ring-zion-border">
              <div className="border-b border-zion-border px-5 py-4">
                <div className="text-base font-semibold text-zion-ink">Resultados da busca</div>
                <div className="mt-1 text-sm text-zion-muted">
                  {searchResults.length} resultado(s) encontrado(s)
                </div>
              </div>

              <div className="min-w-0 bg-zion-canvas/70 p-3 sm:p-5">
                {searchResults.length === 0 ? (
                  <div className="rounded-xl bg-zion-surface p-5 text-sm text-zion-muted ring-1 ring-zion-border">
                    Nenhuma oportunidade encontrada com essa busca.
                  </div>
                ) : (
                  <div className="grid gap-4 lg:grid-cols-2">
                    {searchResults.map((card) => renderCard(card, { showStage: true }))}
                  </div>
                )}
              </div>
            </div>
          ) : boardView === "active" ? (
            <div className="space-y-3">
              <section className="overflow-hidden rounded-2xl border border-zion-border bg-zion-surface shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zion-border px-4 py-3 sm:px-5">
                  <div>
                    <div className="flex items-center gap-2.5 text-base font-bold text-zion-brand">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-zion-selected/60 text-zion-accent">
                        <svg data-crm-stage-decoration="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
                          <path d="M4 20V10M9 20V5M14 20v-8M19 20V3" />
                        </svg>
                      </span>
                      Etapas da venda
                    </div>
                  </div>
                  <div className="rounded-full bg-zion-canvas px-3 py-1.5 text-xs font-medium text-zion-muted ring-1 ring-zion-border sm:text-sm">
                    {pipelineCards.length} oportunidade(s) ativas
                  </div>
                </div>

                <div className="grid min-w-0 auto-rows-fr grid-cols-1 gap-3 bg-zion-canvas/40 p-3 sm:grid-cols-2 sm:p-4 xl:grid-cols-4">
                  {PIPELINE_STAGES.map((stage) => {
                    const items = stageCardsById.get(stage.id) || [];
                    const ui = getStageUi(stage);
                    const selected = selectedPipelineStage?.id === stage.id;

                    return (
                      <button
                        key={stage.id}
                        type="button"
                        onClick={() => {
                          setSelectedPipelineStageId(stage.id);
                          setShowAllSelectedStageCards(false);
                        }}
                        aria-pressed={selected}
                        className={cx(
                          "group flex h-full min-h-[86px] min-w-0 items-start gap-3 rounded-xl border p-3 text-left transition focus-visible:outline-2 focus-visible:outline-zion-accent",
                          selected
                            ? "border-zion-primary bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] text-white shadow-md"
                            : "border-zion-border bg-zion-surface text-zion-ink shadow-sm hover:border-zion-accent hover:shadow-md",
                        )}
                      >
                        <span
                          className={cx(
                            "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
                            selected ? "bg-white/15 text-white" : "bg-zion-selected/60 text-zion-accent",
                          )}
                        >
                          <svg data-crm-stage-decoration="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
                            <path d={({
                              "Novo Lead": "M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M19 8v6M16 11h6",
                              "Qualificação": "M10 6h11M10 12h11M10 18h11M3 5l2 2 3-4M3 11l2 2 3-4M3 17l2 2 3-4",
                              "Orçamento": "M6 3h9l5 5v13H6zM14 3v6h6M9 13h8M9 17h8",
                              "Visita Técnica": "M3 6h18v15H3zM3 10h18M7 3v6M17 3v6M8 15h3",
                              "Negociação": "M3 7h18M17 3l4 4-4 4M21 17H3M7 13l-4 4 4 4",
                              "Fechamento / Pagamento": "M3 5h18v15H3zM3 10h18M7 15h3M15 15h2",
                              "Instalação / Entrega": "M2 5h12v12H2zM14 10h5l3 4v3h-8M9 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0M20 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
                              "Pós-venda": "M4 12a8 8 0 0 1 16 0v5h-4v-6h4M4 11h4v6H4zM20 17q0 4-7 4",
                            } as Record<string, string>)[stage.title] || "M4 7h16M4 12h16M4 17h16"} />
                          </svg>
                        </span>

                        <div className="flex min-w-0 flex-1 flex-col gap-2">
                          <div className="flex min-w-0 items-start gap-2">
                            <span className={cx("h-2 w-2 shrink-0 rounded-full", ui.dot)} />
                            <span className="min-w-0 break-words text-xs font-semibold leading-tight sm:text-sm">{stage.title}</span>
                          </div>
                          <div className="flex min-w-0 items-center justify-between gap-2">
                            <span className="text-2xl font-bold leading-none tracking-tight tabular-nums">
                              {items.length}
                            </span>
                            <svg data-crm-stage-decoration="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={cx("h-4 w-4 shrink-0", selected ? "text-white/80" : "text-zion-muted")} aria-hidden="true">
                              <path d="m9 18 6-6-6-6" />
                            </svg>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="rounded-2xl bg-zion-surface shadow-sm ring-1 ring-zion-border">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zion-border px-5 py-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={cx(
                        "h-2.5 w-2.5 shrink-0 rounded-full",
                        getStageUi(selectedPipelineStage).dot,
                      )}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-base font-semibold text-zion-ink">
                        {selectedPipelineStage?.title || "Etapa"}
                      </div>
                      <div className="mt-0.5 text-sm text-zion-muted">
                        {selectedPipelineStageCards.length} oportunidade(s) nesta etapa
                      </div>
                    </div>
                  </div>

                  {selectedPipelineStageCards.length > 9 ? (
                    <button
                      type="button"
                      onClick={() => setShowAllSelectedStageCards((current) => !current)}
                      className="rounded-xl bg-zion-canvas px-3.5 py-2 text-xs font-semibold text-zion-muted ring-1 ring-zion-border transition hover:bg-zion-selected"
                    >
                      {showAllSelectedStageCards
                        ? "Mostrar menos"
                        : `Ver todas as ${selectedPipelineStageCards.length}`}
                    </button>
                  ) : null}
                </div>

                <div className="min-w-0 bg-zion-canvas/60 p-3 sm:p-4">
                  {selectedPipelineStageCards.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-zion-border bg-zion-surface px-5 py-10 text-center text-sm text-zion-muted">
                      Nenhuma oportunidade nesta etapa.
                    </div>
                  ) : (
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                      {visibleSelectedPipelineStageCards.map((card) => renderCard(card))}
                    </div>
                  )}
                </div>
              </section>
            </div>
          ) : (
            <div className="rounded-2xl bg-zion-surface shadow-sm ring-1 ring-zion-border">
              <div className="border-b border-zion-border px-5 py-4">
                <div className="text-base font-semibold text-zion-ink">{selectedViewMeta.title}</div>
                <div className="mt-1 text-sm text-zion-muted">{selectedViewMeta.description}</div>
              </div>

              <div className="min-w-0 bg-zion-canvas/70 p-3 sm:p-5">
                {selectedViewCards.length === 0 ? (
                  <div className="rounded-xl bg-zion-surface p-5 text-sm text-zion-muted ring-1 ring-zion-border">
                    Nenhuma oportunidade nesta visão.
                  </div>
                ) : (
                  <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
                    {selectedViewCards.map((card) => renderCard(card, { showStage: true }))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {selectedCard ? (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/30"
          onClick={() => setSelectedCardId(null)}
        >
          <aside
            className="flex h-dvh w-full min-w-0 max-w-none flex-col bg-zion-surface shadow-2xl sm:max-w-[480px] sm:border-l sm:border-zion-border"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="shrink-0 border-b border-zion-border bg-zion-surface px-4 py-4 sm:px-5 sm:py-5">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="mb-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-zion-muted">
                    Oportunidade comercial
                  </div>
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-zion-selected/60 text-zion-accent ring-1 ring-zion-border">
                      <svg data-crm-drawer-decoration="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-7 w-7" aria-hidden="true"><path d="M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2" /></svg>
                    </span>
                    <div className="min-w-0 flex-1">
                      <h2 className="break-words text-lg font-bold leading-tight tracking-tight text-zion-brand sm:text-xl">
                        {cardTitle(selectedCard)}
                      </h2>
                      <div className="mt-1 flex min-w-0 items-center gap-1.5 break-words text-sm text-zion-muted">
                        <span className="shrink-0 text-zion-accent">
                          <svg data-crm-drawer-decoration="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true"><path d="M6 3h4l2 5-3 2a13 13 0 0 0 5 5l2-3 5 2v4a3 3 0 0 1-3 3A18 18 0 0 1 3 6a3 3 0 0 1 3-3" /></svg>
                        </span>
                        <span className="min-w-0 break-words">
                          {cardPhone(selectedCard) || "Sem telefone"}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedCardId(null)}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-zion-border bg-zion-surface text-lg font-semibold text-zion-muted shadow-sm transition hover:bg-zion-selected focus-visible:outline-2 focus-visible:outline-zion-accent"
                  aria-label="Fechar detalhes da oportunidade"
                >
                  ×
                </button>
              </div>
            </div>

            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-zion-canvas p-3 sm:p-5">
              <div className="space-y-4">
                <div className="rounded-2xl border border-zion-border bg-zion-surface p-4 shadow-sm">
                  <div className="flex items-center gap-2.5 border-b border-zion-border pb-3 text-sm font-bold text-zion-brand">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zion-selected/60 text-zion-accent">
                      <svg data-crm-drawer-decoration="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true"><path d="M12 3 3 8l9 5 9-5-9-5M3 12l9 5 9-5M3 16l9 5 9-5" /></svg>
                    </span>
                    Etapa atual
                  </div>
                  <div className="mt-4 flex min-w-0 items-center gap-2.5">
                    <span
                      className={cx(
                        "h-2.5 w-2.5 rounded-full",
                        getStageUi(selectedCard.canonicalStage).dot,
                      )}
                    />
                    <span className="min-w-0 break-words text-lg font-bold leading-snug text-zion-brand">
                      {selectedCard.canonicalStage?.title || "Ação necessária"}
                    </span>
                  </div>
                  <div className="mt-3 text-xs leading-relaxed text-zion-muted">
                    Atualizada em {formatCardDate(selectedCard)}.
                  </div>
                </div>

                <div className="rounded-2xl border border-zion-border bg-zion-surface p-4 shadow-sm">
                  <div className="flex items-center gap-2.5 border-b border-zion-border pb-3 text-sm font-bold text-zion-brand">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zion-selected/60 text-zion-accent">
                      <svg data-crm-drawer-decoration="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true"><path d="M3 12h4l3-7 4 14 3-7h4" /></svg>
                    </span>
                    Situação operacional
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    {selectedCard.isFollowUpActive ? (
                      <span className="rounded-full bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-800 ring-1 ring-violet-200">
                        Follow-up ativo
                      </span>
                    ) : (
                      <span className="rounded-full bg-zion-canvas px-2.5 py-1 text-xs font-semibold text-zion-muted ring-1 ring-zion-border">
                        Sem follow-up ativo
                      </span>
                    )}

                    {selectedCard.isHumanActive ? (
                      <span className="rounded-full bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-800 ring-1 ring-sky-200">
                        Humano assumiu
                      </span>
                    ) : (
                      <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
                        IA disponível
                      </span>
                    )}

                    {!selectedCard.canonicalStage ? (
                      <span className="rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 ring-1 ring-red-200">
                        Revisar etapa
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="rounded-2xl border border-zion-border bg-zion-surface p-4 shadow-sm">
                  <div className="flex items-center gap-2.5 border-b border-zion-border pb-3 text-sm font-bold text-zion-brand">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zion-selected/60 text-zion-accent">
                      <svg data-crm-drawer-decoration="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true"><path d="M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2M14 11a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2" /></svg>
                    </span>
                    Vínculos
                  </div>
                  <dl className="mt-1 divide-y divide-zion-border text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <dt className="text-zion-muted">Conversa</dt>
                      <dd className="font-semibold text-zion-ink">
                        {selectedCard.conversationId ? "Vinculada" : "Não vinculada"}
                      </dd>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <dt className="text-zion-muted">Lead</dt>
                      <dd className="font-semibold text-zion-ink">
                        {selectedCard.leadId ? "Vinculado" : "Não vinculado"}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="flex items-start gap-3 rounded-xl border border-dashed border-zion-border bg-zion-surface/80 p-4 text-xs leading-relaxed text-zion-muted">
                  <span className="shrink-0 text-zion-accent">
                    <svg data-crm-drawer-decoration="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20M12 11v6M12 7h.01" /></svg>
                  </span>
                  <span className="min-w-0 break-words">
                    {selectedCard.canonicalStage ? MOVEMENT_LOCK_MESSAGE : getAttentionReason()}
                  </span>
                </div>
              </div>
            </div>

            <div className="shrink-0 border-t border-zion-border bg-zion-surface p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:p-4">
              {buildCrmLeadConversationHref({
                leadId: selectedCard.leadId,
                conversationId: selectedCard.conversationId,
                opportunityId: selectedCard.commercialOpportunityId,
              }) ? (
                <Link
                  href={
                    buildCrmLeadConversationHref({
                      leadId: selectedCard.leadId,
                      conversationId: selectedCard.conversationId,
                      opportunityId: selectedCard.commercialOpportunityId,
                    })!
                  }
                  className="flex min-h-12 w-full items-center justify-center gap-2.5 rounded-xl bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-zion-accent"
                >
                  Abrir oportunidade
                  <svg data-crm-drawer-decoration="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6" /></svg>
                </Link>
              ) : (
                <div className="rounded-xl border border-zion-border bg-zion-canvas px-4 py-3.5 text-center text-sm font-semibold text-zion-muted">
                  Oportunidade sem navegação disponível
                </div>
              )}
            </div>
          </aside>
        </div>
      ) : null}

      {isCreateModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/35 px-3 py-3 sm:px-4 sm:py-6"
          onClick={closeManualLeadModal}
        >
          <div
            className="max-h-[calc(100dvh-1.5rem)] w-full max-w-md overflow-y-auto rounded-2xl bg-zion-surface shadow-2xl ring-1 ring-zion-border"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-zion-border px-5 py-4">
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-zion-ink">Novo lead</h2>
                <p className="mt-1 text-sm text-zion-muted">
                  Cadastre um novo lead comercial manual sem criar conversa ou mensagem fictícia.
                </p>
              </div>

              <button
                type="button"
                onClick={closeManualLeadModal}
                disabled={isCreatingManualLead}
                className="rounded-lg bg-zion-surface px-3 py-2 text-xs font-semibold text-zion-muted ring-1 ring-zion-border hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-50"
                aria-label="Fechar modal de novo lead"
              >
                X
              </button>
            </div>

            <form onSubmit={handleCreateManualLeadSubmit} className="px-5 py-4">
              <div className="space-y-4">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                    Nome
                  </span>
                  <input
                    value={manualLeadForm.name}
                    onChange={(event) =>
                      updateManualLeadField("name", event.target.value)
                    }
                    disabled={isCreatingManualLead}
                    placeholder="Ex.: Cliente interessado em piscina"
                    className="w-full min-w-0 rounded-xl bg-zion-surface px-3 py-2 text-base text-zion-ink ring-1 ring-zion-border outline-none transition focus:ring-2 focus:ring-zion-accent disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                    Telefone
                  </span>
                  <input
                    value={manualLeadForm.phone}
                    onChange={(event) =>
                      updateManualLeadField(
                        "phone",
                        formatManualLeadPhone(event.target.value),
                      )
                    }
                    disabled={isCreatingManualLead}
                    inputMode="numeric"
                    placeholder="Ex.: (11) 99999-9999"
                    className="w-full min-w-0 rounded-xl bg-zion-surface px-3 py-2 text-base text-zion-ink ring-1 ring-zion-border outline-none transition focus:ring-2 focus:ring-zion-accent disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm"
                  />
                </label>

                <div className="rounded-xl bg-zion-canvas px-3 py-3 text-xs text-zion-muted ring-1 ring-zion-border">
                  Preencha pelo menos nome ou telefone. O telefone informado aqui não
                  define identidade WhatsApp.
                </div>

                {manualLeadCreateError ? (
                  <div className="rounded-xl bg-red-50 px-3 py-3 text-sm text-red-800 ring-1 ring-red-200">
                    {manualLeadCreateError}
                  </div>
                ) : null}
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={closeManualLeadModal}
                  disabled={isCreatingManualLead}
                  className="rounded-lg bg-zion-surface px-4 py-2 text-sm font-semibold text-zion-muted ring-1 ring-zion-border hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Cancelar
                </button>

                <button
                  type="submit"
                  disabled={isCreatingManualLead}
                  className="rounded-lg bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-4 py-2 text-sm font-semibold text-white shadow-sm hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isCreatingManualLead ? "Criando lead..." : "Criar lead"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
      {quoteEditorScope === crmScopeKey &&
      organizationId && activeStoreId ? (
        <GeneralQuoteEditor
          key={crmScopeKey}
          organizationId={organizationId}
          storeId={activeStoreId}
          onClose={closeGeneralQuoteEditor}
          onLeadQuoteAccepted={async () => {
            if (currentCrmScopeRef.current !== crmScopeKey) return;

            await fetchPageData({
              silent: true,
              force: true,
            });
          }}
        />
      ) : null}
    </div>
  );
}
