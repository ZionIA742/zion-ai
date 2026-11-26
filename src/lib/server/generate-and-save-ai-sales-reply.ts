import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { getCanonicalCrmStage } from "@/config/crm";
import {
  detectPaymentOrClosingSubtype,
  generateAiSalesReply,
  type CrossSellSuggestionIncluded,
  type HumanHandoffContext,
  type CommercialHandoffContext,
  type OperationalFollowUpDecision,
  type PaymentOrClosingSubtype,
  type ResponseAnchorCommercialContext,
} from "./generate-ai-sales-reply";
import {
  evaluateContractWorkflowDecision,
  type ContractWorkflowDecisionTrigger,
} from "./sales-contracts/contract-workflow-decision";
import {
  buildCustomerContractAcceptanceConfirmationText,
  detectStrongCustomerContractAcceptance,
  findEligibleSentContractForCustomerAcceptance,
  signSalesContractAsCustomer,
} from "./sales-contracts/customer-contract-acceptance";
import { ContractAccessError } from "./sales-contracts/contract-auth";
import { pushAssistantContractWorkflowDecisionMessage } from "./assistant/contract-workflow-messages";
import {
  loadSalesAiOperatingWindowAuthority,
} from "./sales-ai-operating-window";
import {
  createSalesAiErrorDiagnostic,
  SalesAiPersistenceError,
  type SalesAiErrorDiagnostic,
} from "./sales-ai-error-diagnostics";
import {
  issueQuotePreparationTaskAuthorizationBySystem,
  QuotePreparationTaskAuthorizationError,
  type QuotePreparationTaskAuthorizationResult,
} from "./sales-quotes/issue-quote-preparation-task-authorization-by-system";
import {
  enqueueQuotePreparationTaskBySystem,
  type QuotePreparationQueueResult,
} from "./sales-quotes/enqueue-quote-preparation-task-by-system";
import {
  isCommercialMemoryCrmPromotionEnabled,
  promoteCommercialMemoryToOpportunity,
  shouldPromoteCommercialMemoryForDecision,
} from "./promote-commercial-memory-to-opportunity";
import { recordDetectedPhysicalSignaturePreference } from "./physical-contract-signature";
import type { PhysicalSignatureSupabase } from "./physical-contract-signature";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type ScheduledSalesResumeReason =
  | "sales_ai_after_hours_policy"
  | "fast_lead_delay"
  | "normal_reply_delay"
  | "next_day_window"
  | "customer_requested_tomorrow"
  | "customer_requested_next_week"
  | "customer_requested_next_month"
  | "customer_needs_internal_alignment"
  | "customer_requested_later";

type ScheduledSalesResumeExecutionContext = {
  kind: "scheduled_resume";
  queueId: string;
  queueKey: string | null;
  reason: ScheduledSalesResumeReason;
  resumeAt: string;
  anchorMessageId: string;
  styleHint?: string | null;
};

export type SalesAiWorkerClaimContext = {
  kind: "inbox" | "ai_run_queue";
  id: string;
  token: string;
};

type GenerateAndSaveAiSalesReplyParams = {
  organizationId: string;
  storeId: string;
  conversationId: string;
  executionContext?: ScheduledSalesResumeExecutionContext;
  workerClaim?: SalesAiWorkerClaimContext;
  simulationAnchorMessageId?: string | null;
};

type GenerateAndSaveAiSalesReplyResult =
  | {
      ok: true;
      aiText: string;
      context?: any;
      usage?: AiSalesReplyUsage | null;
      persisted: true;
      messageId: string | null;
    }
  | {
      ok: false;
      error: string;
      message: string;
      aiText?: string;
      context?: any;
      diagnostic?: SalesAiErrorDiagnostic;
    };

type AiSalesReplyUsage = {
  provider?: string;
  model?: string;
  tokensPrompt?: number | null;
  tokensCompletion?: number | null;
  totalTokens?: number | null;
  costUsd?: number | null;
  inputTokenPriceUsdPer1M?: number | null;
  outputTokenPriceUsdPer1M?: number | null;
  pricingSource?: string;
};

type GenerateAndSaveAiSalesReplyDeps = {
  createSupabaseClient: typeof createClient;
  detectOpenAssistantOperationalFlow: typeof detectOpenAssistantOperationalFlow;
  loadConversationMessageBoundaryState: typeof loadConversationMessageBoundaryState;
  tryHandleCustomerContractAcceptance: typeof tryHandleCustomerContractAcceptance;
  generateAiSalesReply: typeof generateAiSalesReply;
  updateLatestRunningAiRunUsage: typeof updateLatestRunningAiRunUsage;
  sendAiPanelMessage: typeof sendAiPanelMessage;
  materializeSalesAiReplySet?: typeof materializeSalesAiReplySet;
  readSalesAiReplySetByAnchor?: typeof readSalesAiReplySetByAnchor;
  createHumanAssistantHandoff: typeof createHumanAssistantHandoff;
  createCommercialAssistantHandoff: typeof createCommercialAssistantHandoff;
  loadSalesAiOperatingWindowAuthority: typeof loadSalesAiOperatingWindowAuthority;
  recordPhysicalSignaturePreference: typeof recordDetectedPhysicalSignaturePreference;
};

const QUOTE_PREPARATION_AUTHORIZATION_ENABLED_ENV =
  "P19A_QUOTE_PREPARATION_AUTHORIZATION_ENABLED";

function buildDurableCommercialMemoryPromotionPayload(args: {
  organizationId: string;
  storeId: string;
  leadId: string;
  conversationId: string;
  responseAnchorCommercialContext: ResponseAnchorCommercialContext | null;
  commercialMessageIntentResolution: {
    decisionKind: string | null;
    resolvedCommercialOpportunityId: string | null;
  } | null;
}) {
  const context = args.responseAnchorCommercialContext;
  const resolution = args.commercialMessageIntentResolution;
  const conversationSessionId = String(context?.conversationSessionId || "").trim();
  const commercialOpportunityId = String(
    resolution?.resolvedCommercialOpportunityId || "",
  ).trim();
  if (
    !isCommercialMemoryCrmPromotionEnabled() ||
    !args.leadId.trim() ||
    !args.conversationId.trim() ||
    !conversationSessionId ||
    !commercialOpportunityId ||
    !shouldPromoteCommercialMemoryForDecision({
      enabled: true,
      decisionKind: resolution?.decisionKind || null,
      resolvedCommercialOpportunityId: commercialOpportunityId,
    })
  ) {
    return null;
  }

  return {
    organization_id: args.organizationId,
    store_id: args.storeId,
    lead_id: args.leadId,
    conversation_id: args.conversationId,
    conversation_session_id: conversationSessionId,
    commercial_opportunity_id: commercialOpportunityId,
    decision_kind: resolution?.decisionKind || null,
  };
}

export function isQuotePreparationTaskAuthorizationEnabled() {
  return process.env[QUOTE_PREPARATION_AUTHORIZATION_ENABLED_ENV] === "true";
}

export type QuotePreparationAuthorizationAttempt =
  | {
      outcome:
        | "not_applicable"
        | "gate_off"
        | "task_not_persisted"
        | "request_message_missing"
        | "task_identity_invalid"
        | "anchor_not_current";
      attempted: false;
    }
  | {
      outcome: "created" | "idempotent_replay" | "blocked" | "uncertain" | "rejected";
      attempted: true;
      authorizationId?: string | null;
      errorCode?: string | null;
      error?: string | null;
    };

export type QuotePreparationQueueAttempt =
  | {
      attempted: false;
      outcome:
        | "not_applicable"
        | "gate_off"
        | "authorization_not_confirmed";
    }
  | {
      attempted: true;
      outcome: "created" | "idempotent_replay" | "rejected" | "uncertain";
      queueId?: string | null;
      errorCode?: string | null;
      error?: string | null;
    };

function canIssueQuotePreparationTaskAuthorization(args: {
  taskType: string;
  taskPersisted: boolean;
  taskId: string | null | undefined;
  requestMessageId: string | null | undefined;
  anchorStillCurrent: boolean;
}) {
  return (
    args.taskType === "commercial_quote_request" &&
    args.taskPersisted &&
    Boolean(args.taskId && UUID_PATTERN.test(args.taskId)) &&
    Boolean(args.requestMessageId) &&
    UUID_PATTERN.test(args.requestMessageId || "") &&
    args.anchorStillCurrent
  );
}

export function shouldAuthorizeExternalSalesAiReply(args: {
  anchorOrigin: string | null | undefined;
  hasExternalReplyMetadata: boolean;
  simulationAnchorMessageId?: string | null;
  generationAnchorMessageId?: string | null;
}) {
  const simulationAnchorMatches = Boolean(
    args.simulationAnchorMessageId &&
      args.simulationAnchorMessageId === args.generationAnchorMessageId &&
      args.anchorOrigin === "simulated_customer",
  );

  return (
    !simulationAnchorMatches &&
    args.hasExternalReplyMetadata
  );
}

const AI_REPLY_GENERATION_ANCHOR_MISMATCH =
  "AI_REPLY_GENERATION_ANCHOR_MISMATCH";
const AI_REPLY_SUPERSEDED_BY_NEWER_CUSTOMER_MESSAGE =
  "AI_REPLY_SUPERSEDED_BY_NEWER_CUSTOMER_MESSAGE";

type CrossSellSuggestionLedgerResult = {
  attempted: number;
  registered: number;
  failed: number;
};

export function buildCrossSellSuggestionLedgerOperationKey(args: {
  messageId: string;
  suggestion: CrossSellSuggestionIncluded;
}): string {
  const canonicalId =
    args.suggestion.candidateKind === "pool"
      ? args.suggestion.poolId
      : args.suggestion.catalogItemId;

  return `cross-sell-suggestion:${args.messageId}:${args.suggestion.candidateKind}:${canonicalId}`;
}

export function buildCrossSellSuggestionLedgerFingerprint(payload: {
  organizationId: string;
  storeId: string;
  commercialOpportunityId: string;
  conversationId: string;
  messageId: string;
  suggestion: CrossSellSuggestionIncluded;
}): string {
  const canonicalPayload = {
    catalogItemId: payload.suggestion.catalogItemId,
    candidateKind: payload.suggestion.candidateKind,
    commercialOpportunityId: payload.commercialOpportunityId,
    conversationId: payload.conversationId,
    messageId: payload.messageId,
    organizationId: payload.organizationId,
    poolId: payload.suggestion.poolId,
    storeId: payload.storeId,
  };

  return createHash("sha256")
    .update(JSON.stringify(canonicalPayload))
    .digest("hex");
}

const SCHEDULED_SALES_RESUME_REASONS = new Set<ScheduledSalesResumeReason>([
  "sales_ai_after_hours_policy",
  "fast_lead_delay",
  "normal_reply_delay",
  "next_day_window",
  "customer_requested_tomorrow",
  "customer_requested_next_week",
  "customer_requested_next_month",
  "customer_needs_internal_alignment",
  "customer_requested_later",
]);

function resolveScheduledSalesResumeExecutionContext(
  value: unknown,
): ScheduledSalesResumeExecutionContext | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const candidate = value as Partial<ScheduledSalesResumeExecutionContext>;
  const queueId = String(candidate.queueId || "").trim();
  const queueKey =
    candidate.queueKey == null
      ? null
      : String(candidate.queueKey || "").trim() || null;
  const reason = String(candidate.reason || "").trim() as ScheduledSalesResumeReason;
  const resumeAt = String(candidate.resumeAt || "").trim();
  const anchorMessageId = String(candidate.anchorMessageId || "").trim();
  const styleHint =
    candidate.styleHint == null
      ? null
      : String(candidate.styleHint || "").trim() || null;
  const resumeAtMs = Date.parse(resumeAt);

  if (
    candidate.kind !== "scheduled_resume" ||
    !queueId ||
    !anchorMessageId ||
    !SCHEDULED_SALES_RESUME_REASONS.has(reason) ||
    !Number.isFinite(resumeAtMs) ||
    resumeAtMs > Date.now()
  ) {
    return null;
  }

  return {
    kind: "scheduled_resume",
    queueId,
    queueKey,
    reason,
    resumeAt,
    anchorMessageId,
    styleHint,
  };
}

function normalizeCrossSellSuggestionsActuallyIncluded(
  value: unknown,
): CrossSellSuggestionIncluded[] {
  if (!Array.isArray(value)) return [];

  const suggestions: CrossSellSuggestionIncluded[] = [];

  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
      const suggestion = entry as Partial<CrossSellSuggestionIncluded>;
      const candidateKind = String(suggestion.candidateKind || "").trim();
      const candidateKey = String(suggestion.candidateKey || "").trim();
      const poolId =
        suggestion.poolId == null
          ? null
          : String(suggestion.poolId || "").trim() || null;
      const catalogItemId =
        suggestion.catalogItemId == null
          ? null
          : String(suggestion.catalogItemId || "").trim() || null;

      if (!candidateKey) continue;
      if (candidateKind === "pool" && poolId && !catalogItemId) {
        suggestions.push({
          candidateKey,
          candidateKind: "pool",
          poolId,
          catalogItemId: null,
        });
        continue;
      }

      if (candidateKind === "catalog_item" && catalogItemId && !poolId) {
        suggestions.push({
          candidateKey,
          candidateKind: "catalog_item",
          poolId: null,
          catalogItemId,
        });
      }
  }

  return suggestions;
}

type RecoveryWriteBinding = {
  responseSetId: string;
  queueId: string;
  claimToken: string;
  anchorMessageId: string;
  leadId: string | null;
};

async function recordIncludedCrossSellSuggestionsBySystem(args: {
  systemSupabase: any;
  organizationId: string;
  storeId: string;
  commercialOpportunityId: string | null;
  conversationId: string;
  suggestionMessageId: string | null;
  sourceMessageId: string;
  suggestions: CrossSellSuggestionIncluded[];
  recoveryResponseSetId?: string | null;
  recoveryBinding?: RecoveryWriteBinding;
}): Promise<CrossSellSuggestionLedgerResult> {
  if (
    !args.commercialOpportunityId ||
    !args.suggestionMessageId ||
    args.suggestions.length === 0
  ) {
    return {
      attempted: 0,
      registered: 0,
      failed: 0,
    };
  }

  const result: CrossSellSuggestionLedgerResult = {
    attempted: args.suggestions.length,
    registered: 0,
    failed: 0,
  };

  if (
    Boolean(args.recoveryResponseSetId) !==
    Boolean(args.recoveryBinding) ||
    (
      args.recoveryBinding &&
      (
        args.recoveryBinding.responseSetId !== args.recoveryResponseSetId ||
        args.recoveryBinding.anchorMessageId !== args.sourceMessageId ||
        !args.recoveryBinding.queueId ||
        !args.recoveryBinding.claimToken ||
        !args.recoveryBinding.leadId
      )
    )
  ) {
    return {
      attempted: args.suggestions.length,
      registered: 0,
      failed: args.suggestions.length,
    };
  }

  for (const suggestion of args.suggestions) {
    const operationKey = buildCrossSellSuggestionLedgerOperationKey({
      messageId: args.suggestionMessageId,
      suggestion,
    });
    const requestFingerprint = buildCrossSellSuggestionLedgerFingerprint({
      organizationId: args.organizationId,
      storeId: args.storeId,
      commercialOpportunityId: args.commercialOpportunityId,
      conversationId: args.conversationId,
      messageId: args.suggestionMessageId,
      suggestion,
    });

    try {
      const { error } = await args.systemSupabase.rpc(
        "record_commercial_cross_sell_suggestion_by_system",
        {
          p_organization_id: args.organizationId,
          p_store_id: args.storeId,
          p_commercial_opportunity_id: args.commercialOpportunityId,
          p_conversation_id: args.conversationId,
          p_suggestion_message_id: args.suggestionMessageId,
          p_candidate_kind: suggestion.candidateKind,
          p_pool_id: suggestion.poolId,
          p_catalog_item_id: suggestion.catalogItemId,
          p_operation_key: operationKey,
          p_request_fingerprint: requestFingerprint,
          p_metadata: {
            source: "sales_ai_outbound_structured_cross_sell_v1",
            candidate_key: suggestion.candidateKey,
            source_message_id: args.sourceMessageId,
            ...(args.recoveryResponseSetId
              ? { p9_recovery_response_set_id: args.recoveryResponseSetId }
              : {}),
            ...(args.recoveryBinding
              ? {
                  p9_recovery_queue_id: args.recoveryBinding.queueId,
                  p9_recovery_claim_token: args.recoveryBinding.claimToken,
                  p9_recovery_anchor_message_id: args.recoveryBinding.anchorMessageId,
                }
              : {}),
          },
        },
      );

      if (error) {
        result.failed += 1;
        console.warn("[zion-ai-cross-sell] Failed to record outbound suggestion", {
          organizationId: args.organizationId,
          storeId: args.storeId,
          conversationId: args.conversationId,
          commercialOpportunityId: args.commercialOpportunityId,
          suggestionMessageId: args.suggestionMessageId,
          candidateKey: suggestion.candidateKey,
          error: error.message,
        });
        continue;
      }

      result.registered += 1;
    } catch (error: any) {
      result.failed += 1;
      console.warn("[zion-ai-cross-sell] Unexpected failure recording outbound suggestion", {
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        commercialOpportunityId: args.commercialOpportunityId,
        suggestionMessageId: args.suggestionMessageId,
        candidateKey: suggestion.candidateKey,
        error: error?.message || String(error || ""),
      });
    }
  }

  return result;
}
const CONVERSATION_SCOPE_MISMATCH_ERRORS = new Set([
  "CONVERSATION_SCOPE_ORGANIZATION_MISSING",
  "CONVERSATION_SCOPE_LEAD_MISSING",
  "CONVERSATION_SCOPE_STORE_MISSING",
  "CONVERSATION_SCOPE_LEAD_ORGANIZATION_MISMATCH",
  "CONVERSATION_SCOPE_ORGANIZATION_MISMATCH",
  "CONVERSATION_SCOPE_STORE_MISMATCH",
  "CONVERSATION_SCOPE_STORE_NOT_FOUND",
  "CONVERSATION_SCOPE_STORE_ORGANIZATION_MISMATCH",
]);

export function mapGenerateAndSaveAiSalesReplyError(
  error: unknown,
): GenerateAndSaveAiSalesReplyResult {
  if (error instanceof ContractAccessError) {
    const context: Record<string, unknown> = {};
    const details = (error as ContractAccessError & { details?: unknown }).details;
    const sqlState = (error as ContractAccessError & { sqlState?: string | null }).sqlState;
    const deterministicMessage = (
      error as ContractAccessError & { deterministicMessage?: string | null }
    ).deterministicMessage;

    if (details !== undefined) {
      context.details = details;
    }

    if (sqlState) {
      context.sqlState = sqlState;
    }

    if (deterministicMessage) {
      context.deterministicMessage = deterministicMessage;
    }

    return {
      ok: false,
      error: error.code,
      message: error.message,
      ...(Object.keys(context).length > 0 ? { context } : {}),
    };
  }

  return {
    ok: false,
    error: "GENERATE_AND_SAVE_AI_SALES_REPLY_FAILED",
    message:
      (error as { message?: string } | null | undefined)?.message ||
      "Erro interno ao gerar e salvar resposta comercial da IA.",
  };
}

function normalizeConversationScopeLead(
  value:
    | {
        organization_id: string | null;
        store_id: string | null;
      }
    | Array<{
        organization_id: string | null;
        store_id: string | null;
      }>
    | null
    | undefined,
) {
  if (Array.isArray(value)) {
    return value[0] || null;
  }

  if (value && typeof value === "object") {
    return value;
  }

  return null;
}

async function resolveConversationAiWindowStateScope(args: {
  supabase: any;
  conversationId: string;
  expectedOrganizationId?: string | null;
  expectedStoreId?: string | null;
}) {
  const { data, error } = await args.supabase
    .from("conversations")
    .select("id, organization_id, lead_id, status, is_human_active, leads!inner(organization_id, store_id)")
    .eq("id", args.conversationId)
    .maybeSingle();

  if (error) {
    throw new Error(
      `Falha ao resolver escopo canonico da janela da IA: ${error.message}`
    );
  }

  const conversation =
    data && typeof data === "object"
      ? (data as ConversationRow & {
          leads?:
            | {
                organization_id: string | null;
                store_id: string | null;
              }
            | Array<{
                organization_id: string | null;
                store_id: string | null;
              }>
            | null;
        })
      : null;

  if (!conversation?.id) {
    throw new Error("CONVERSATION_SCOPE_NOT_FOUND");
  }

  const canonicalOrganizationId = String(conversation.organization_id || "").trim();
  const canonicalLeadId = String(conversation.lead_id || "").trim();
  const lead = normalizeConversationScopeLead(conversation.leads);
  const leadOrganizationId = String(lead?.organization_id || "").trim();
  const canonicalStoreId = String(lead?.store_id || "").trim();

  if (!canonicalOrganizationId) {
    throw new Error("CONVERSATION_SCOPE_ORGANIZATION_MISSING");
  }

  if (!canonicalLeadId) {
    throw new Error("CONVERSATION_SCOPE_LEAD_MISSING");
  }

  if (!canonicalStoreId) {
    throw new Error("CONVERSATION_SCOPE_STORE_MISSING");
  }

  if (!leadOrganizationId || leadOrganizationId !== canonicalOrganizationId) {
    throw new Error("CONVERSATION_SCOPE_LEAD_ORGANIZATION_MISMATCH");
  }

  const expectedOrganizationId = String(args.expectedOrganizationId || "").trim();
  if (expectedOrganizationId && expectedOrganizationId !== canonicalOrganizationId) {
    throw new Error("CONVERSATION_SCOPE_ORGANIZATION_MISMATCH");
  }

  const expectedStoreId = String(args.expectedStoreId || "").trim();
  if (expectedStoreId && expectedStoreId !== canonicalStoreId) {
    throw new Error("CONVERSATION_SCOPE_STORE_MISMATCH");
  }

  const { data: store, error: storeError } = await args.supabase
    .from("stores")
    .select("id, organization_id")
    .eq("id", canonicalStoreId)
    .maybeSingle();

  if (storeError) {
    throw new Error(
      `Falha ao validar loja canonica da janela da IA: ${storeError.message}`
    );
  }

  const storeOrganizationId = String(
    (store as { organization_id?: string | null } | null)?.organization_id || ""
  ).trim();

  if (!storeOrganizationId) {
    throw new Error("CONVERSATION_SCOPE_STORE_NOT_FOUND");
  }

  if (storeOrganizationId !== canonicalOrganizationId) {
    throw new Error("CONVERSATION_SCOPE_STORE_ORGANIZATION_MISMATCH");
  }

  const conversationStatus = String(
    (conversation as ConversationRow & { status?: string | null }).status || "",
  ).trim().toLowerCase();

  return {
    conversationId: String(conversation.id).trim(),
    organizationId: canonicalOrganizationId,
    leadId: canonicalLeadId,
    storeId: canonicalStoreId,
    isHumanActive: conversation.is_human_active ?? null,
    conversationStatus,
  };
}

function mapConversationScopeResolutionError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || "");

  if (message === "CONVERSATION_SCOPE_NOT_FOUND") {
    return {
      ok: false as const,
      result: {
        ok: false,
        error: "CONVERSATION_NOT_FOUND",
        message: "Conversa não encontrada para a organização informada.",
      } satisfies GenerateAndSaveAiSalesReplyResult,
    };
  }

  if (CONVERSATION_SCOPE_MISMATCH_ERRORS.has(message)) {
    return {
      ok: false as const,
      result: {
        ok: false,
        error: "CONVERSATION_SCOPE_MISMATCH",
        message:
          "A conversa não corresponde ao escopo informado para persistir a janela da IA.",
      } satisfies GenerateAndSaveAiSalesReplyResult,
    };
  }

  return {
    ok: true as const,
  };
}

async function transitionConversationStateAsInternalActor(args: {
  supabase: any;
  conversationId: string;
  toState: string;
  reason: string;
  actorType: "ai" | "system";
  source: string;
  eventKey?: string | null;
  metadata?: Record<string, unknown> | null;
}) {
  const { error } = await args.supabase.rpc(
    "transition_conversation_state_internal",
    {
      p_conversation_id: args.conversationId,
      p_to_state: args.toState,
      p_reason: args.reason,
      p_actor_type: args.actorType,
      p_source: args.source,
      p_event_key: args.eventKey ?? null,
      p_metadata: args.metadata ?? {},
    }
  );

  return { error };
}

function buildAiSalesAutoProgressEventKey(args: {
  taskId: string;
  step: "prepare_qualification" | "prepare_budget" | "budget_direct";
}) {
  return `ai_sales_auto_progress:${args.taskId}:${args.step}`;
}

function buildAiSalesSignalProgressEventKey(args: {
  generationAnchorMessageId: string;
  targetStage: "qualificacao";
}) {
  return `ai_sales_signal_progress:${args.generationAnchorMessageId}:${args.targetStage}`;
}

type CommercialStageTransitionRpcRow = {
  commercial_opportunity_id: string;
  stage: string;
  lifecycle_cycle: number | null;
  lifecycle_event_id: string | null;
  event_type: string | null;
  reason_code: string | null;
  stage_changed_at: string | null;
  updated_at: string | null;
};

function summarizeCommercialHandoffEvidence(
  handoff: CommercialHandoffContext,
): string | null {
  return (
    cleanText(handoff.conversationSummary) ||
    cleanText(handoff.nextStep) ||
    cleanText(handoff.lastCustomerMessage) ||
    null
  );
}

function buildCommercialHandoffReasonDetails(
  handoff: CommercialHandoffContext,
): string | null {
  const parts = [
    cleanText(handoff.lastCustomerMessage)
      ? `last_customer_message=${cleanText(handoff.lastCustomerMessage)}`
      : null,
    cleanText(handoff.conversationSummary)
      ? `conversation_summary=${cleanText(handoff.conversationSummary)}`
      : null,
    cleanText(handoff.nextStep)
      ? `next_step=${cleanText(handoff.nextStep)}`
      : null,
  ].filter(Boolean);

  return parts.length > 0 ? parts.join(" | ") : null;
}

async function transitionCommercialOpportunityStageBySystem(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  commercialOpportunityId: string;
  idempotencyKey: string;
  targetStage: string;
  reasonDetails?: string | null;
  evidenceType: string;
  evidenceMessageId?: string | null;
  evidenceSummary?: string | null;
  source: string;
}) {
  const { data, error } = await args.supabase.rpc(
    "transition_commercial_opportunity_stage_by_system",
    {
      p_organization_id: args.organizationId,
      p_store_id: args.storeId,
      p_commercial_opportunity_id: args.commercialOpportunityId,
      p_idempotency_key: args.idempotencyKey,
      p_target_stage: args.targetStage,
      p_reason_details: args.reasonDetails ?? null,
      p_evidence_type: args.evidenceType,
      p_evidence_message_id: args.evidenceMessageId ?? null,
      p_evidence_summary: args.evidenceSummary ?? null,
      p_source: args.source,
    },
  );

  const rows = Array.isArray(data)
    ? (data as CommercialStageTransitionRpcRow[])
    : data
      ? ([data] as CommercialStageTransitionRpcRow[])
      : [];

  return {
    data: rows[0] || null,
    error,
  };
}

type CommercialOpportunityStageRow = {
  id: string;
  stage: string | null;
};

async function loadCanonicalCommercialOpportunityStage(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  commercialOpportunityId: string;
}) {
  const { data, error } = await args.supabase
    .from("commercial_opportunities")
    .select("id, stage")
    .eq("id", args.commercialOpportunityId)
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .maybeSingle();

  if (error) {
    console.warn("[zion-ai-sales-opportunity] canonical stage load failed", {
      reason: "canonical_stage_lookup_failed",
      commercialOpportunityId: args.commercialOpportunityId,
      organizationId: args.organizationId,
      storeId: args.storeId,
      error: error.message,
    });
    return {
      ok: false as const,
      reason: "canonical_stage_lookup_failed",
      stage: null,
    };
  }

  const row =
    data && typeof data === "object"
      ? (data as CommercialOpportunityStageRow)
      : null;
  const stage = getCanonicalCrmStage(row?.stage)?.id ?? null;

  if (row?.id !== args.commercialOpportunityId || !stage) {
    console.info("[zion-ai-sales-opportunity] canonical stage unavailable", {
      reason: "canonical_stage_not_found",
      commercialOpportunityId: args.commercialOpportunityId,
      organizationId: args.organizationId,
      storeId: args.storeId,
    });
    return {
      ok: false as const,
      reason: "canonical_stage_not_found",
      stage: null,
    };
  }

  return {
    ok: true as const,
    reason: "canonical_stage_loaded",
    stage,
  };
}

type CatalogPhotoAction = {
  shouldSend: true;
  reason: "explicit_strong_product_photo_request";
  targetType: "pool" | "catalog_item";
  poolId: string | null;
  poolName: string | null;
  catalogItemId: string | null;
  catalogItemName: string | null;
  catalogItemSku: string | null;
  organizationId: string;
  storeId: string;
  source: "pool_photos" | "pool_photo_url" | "store_catalog_item_photos";
  bucket: "pool-photos" | "store-catalog-photos" | null;
  storagePath: string | null;
  publicUrl: string;
  caption: string;
};

export type CustomerCatalogDocumentAction = {
  shouldSend: true;
  reason: "explicit_customer_catalog_file_request";
  organizationId: string;
  storeId: string;
  importFileId: string;
  sortOrder: number;
  originalFileName: string;
  mimeType: string | null;
  extension: string | null;
  storageBucket: string;
  storagePath: string;
  caption: string;
};

type ConversationRow = {
  id: string;
  organization_id: string;
  lead_id: string | null;
  is_human_active: boolean | null;
};

type OpenOperationalTaskRow = {
  id: string;
  task_type: string | null;
  status: string | null;
  organization_id?: string | null;
  store_id?: string | null;
  related_lead_id?: string | null;
  related_conversation_id?: string | null;
  commercial_opportunity_id?: string | null;
  task_payload?: Record<string, unknown> | null;
};

type StoreScheduleSettingsRow = {
  timezone_name: string | null;
};

type CrmCardStateRow = {
  conversation_id: string | null;
  effective_state: string | null;
  lead_state: string | null;
  conversation_status: string | null;
  is_human_active: boolean | null;
};

type CrmAutoProgressResult = {
  attempted: boolean;
  progressed: boolean;
  reason: string;
  skippedReason?: string | null;
  currentState?: string | null;
  previousState?: string | null;
  error?: string | null;
};

type CommercialHandoffCreationResult = {
  created: boolean;
  skipped: boolean;
  reason: string;
  error?: string | null;
  taskId?: string | null;
  taskType?: string | null;
  notificationCreated?: boolean;
  notificationError?: string | null;
  crmAutoProgressAttempted?: boolean;
  crmAutoProgressed?: boolean;
  crmAutoProgressReason?: string | null;
  crmAutoProgressSkippedReason?: string | null;
  crmAutoProgressError?: string | null;
  crmAutoProgressResult?: CrmAutoProgressResult | null;
  quotePreparationAuthorization?: QuotePreparationAuthorizationAttempt;
  quotePreparationQueue?: QuotePreparationQueueAttempt;
};

export type CommercialAssistantHandoffDeps = {
  findExistingTask: typeof findExistingCommercialHandoffTask;
  enqueueNotification: typeof enqueueCommercialHandoffNotification;
  autoProgressBudgetFromQuote: typeof maybeAutoProgressCrmToBudgetFromQuoteHandoffCanonical;
  issueQuotePreparationTaskAuthorization?: typeof issueQuotePreparationTaskAuthorizationBySystem;
  enqueueQuotePreparationTask?: typeof enqueueQuotePreparationTaskBySystem;
};

type CurrentCommercialProposalRow = {
  organization_id: string;
  store_id: string;
  commercial_opportunity_id: string;
  lifecycle_cycle: number | null;
  proposal_state: string | null;
  current_quote_id: string | null;
  current_quote_version_id: string | null;
  quote_number: string | null;
  lead_id: string | null;
  conversation_id: string | null;
  version_status: string | null;
  version_number: number | null;
  version_sent_at: string | null;
  reason_code: string | null;
};

type CurrentCommercialProposalLoadResult = {
  proposal: CurrentCommercialProposalRow | null;
  reason: string | null;
};

type CurrentCommercialProposalQuote = {
  id: string;
  organization_id: string;
  store_id: string;
  lead_id: string | null;
  conversation_id: string | null;
  quote_number: string | null;
  current_version_id: string;
};

type ExistingContractStateRow = {
  id: string;
  status: string | null;
};

type CustomerIncomingMessageRow = {
  id: string;
  organization_id: string | null;
  store_id: string | null;
  conversation_id: string | null;
  sender: string | null;
  direction: string | null;
  content: string | null;
  created_at: string | null;
};

type ConversationChannelMessageRow = {
  id: string;
  sender: string | null;
  direction: string | null;
  created_at: string | null;
  metadata?: Record<string, unknown> | null;
};

type ContractWorkflowCardCreationResult = {
  attempted: boolean;
  created: boolean;
  deduped?: boolean;
  reason: string;
  quoteId?: string | null;
  quoteNumber?: string | null;
  trigger?: ContractWorkflowDecisionTrigger | null;
  error?: string | null;
};

const NO_RESUME_REASON = "none";
const AUTO_PROGRESS_TO_ORCAMENTO_ALLOWED_FROM = new Set([
  "novo_lead",
  "qualificacao",
]);
const AUTO_PROGRESS_TO_ORCAMENTO_BLOCKED = new Set([
  "orcamento",
  "negociacao",
  "fechamento_pagamento",
  "pagamento_pendente_confirmacao",
  "agendar_instalacao",
  "pos_venda_nps",
  "perdido",
  "humano_assumiu",
]);
const AUTO_PROGRESS_TO_QUALIFICACAO_ALLOWED_FROM = new Set(["novo_lead"]);
const AUTO_PROGRESS_TO_QUALIFICACAO_BLOCKED = new Set([
  "qualificacao",
  "orcamento",
  "negociacao",
  "fechamento_pagamento",
  "pagamento_pendente_confirmacao",
  "agendar_instalacao",
  "pos_venda_nps",
  "perdido",
  "humano_assumiu",
]);

function normalizeCatalogPhotoAction(action: unknown): CatalogPhotoAction | null {
  if (!action || typeof action !== "object") {
    return null;
  }

  const candidate = action as Record<string, unknown>;
  const shouldSend = candidate.shouldSend === true;
  const targetType =
    candidate.targetType === "catalog_item" ? "catalog_item" : candidate.targetType === "pool" ? "pool" : null;
  const poolId = String(candidate.poolId || "").trim() || null;
  const poolName = String(candidate.poolName || "").trim() || null;
  const catalogItemId = String(candidate.catalogItemId || "").trim() || null;
  const catalogItemName = String(candidate.catalogItemName || "").trim() || null;
  const catalogItemSku = String(candidate.catalogItemSku || "").trim() || null;
  const organizationId = String(candidate.organizationId || "").trim();
  const storeId = String(candidate.storeId || "").trim();
  const publicUrl = String(candidate.publicUrl || "").trim();
  const source =
    candidate.source === "pool_photo_url"
      ? "pool_photo_url"
      : candidate.source === "pool_photos"
        ? "pool_photos"
        : candidate.source === "store_catalog_item_photos"
          ? "store_catalog_item_photos"
        : null;
  const bucket =
    candidate.bucket === "pool-photos"
      ? "pool-photos"
      : candidate.bucket === "store-catalog-photos"
        ? "store-catalog-photos"
        : null;
  const storagePath =
    typeof candidate.storagePath === "string" && candidate.storagePath.trim().length > 0
      ? candidate.storagePath.trim()
      : null;
  const caption = String(candidate.caption || "").trim();

  if (
    !shouldSend ||
    !targetType ||
    !organizationId ||
    !storeId ||
    !source ||
    !caption ||
    (targetType === "pool" && (!poolId || !poolName)) ||
    (targetType === "pool" && catalogItemId !== null) ||
    (targetType === "catalog_item" && (!catalogItemId || poolId !== null))
  ) {
    return null;
  }

  return {
    shouldSend: true,
    reason: "explicit_strong_product_photo_request",
    targetType,
    poolId,
    poolName,
    catalogItemId,
    catalogItemName,
    catalogItemSku,
    organizationId,
    storeId,
    source,
    bucket,
    storagePath,
    publicUrl,
    caption,
  };
}

function normalizeCustomerCatalogDocumentActions(
  actions: unknown,
): CustomerCatalogDocumentAction[] {
  if (!Array.isArray(actions)) {
    return [];
  }

  const normalized: CustomerCatalogDocumentAction[] = [];
  const seenImportFileIds = new Set<string>();

  for (const action of actions) {
    if (!action || typeof action !== "object") {
      continue;
    }

    const candidate = action as Record<string, unknown>;
    const organizationId = String(candidate.organizationId || "").trim();
    const storeId = String(candidate.storeId || "").trim();
    const importFileId = String(candidate.importFileId || "").trim();
    const sortOrder = Number(candidate.sortOrder);
    const originalFileName = String(candidate.originalFileName || "").trim();
    const mimeType =
      typeof candidate.mimeType === "string" && candidate.mimeType.trim()
        ? candidate.mimeType.trim()
        : null;
    const extension =
      typeof candidate.extension === "string" && candidate.extension.trim()
        ? candidate.extension.trim().replace(/^\./, "").toLowerCase()
        : null;
    const storageBucket = String(candidate.storageBucket || "").trim();
    const storagePath = String(candidate.storagePath || "").trim();
    const caption = String(candidate.caption || "").trim();

    if (
      candidate.shouldSend !== true ||
      candidate.reason !== "explicit_customer_catalog_file_request" ||
      !organizationId ||
      !storeId ||
      !importFileId ||
      !Number.isInteger(sortOrder) ||
      sortOrder < 1 ||
      !originalFileName ||
      !storageBucket ||
      !storagePath ||
      !caption ||
      seenImportFileIds.has(importFileId)
    ) {
      continue;
    }

    seenImportFileIds.add(importFileId);
    normalized.push({
      shouldSend: true,
      reason: "explicit_customer_catalog_file_request",
      organizationId,
      storeId,
      importFileId,
      sortOrder,
      originalFileName,
      mimeType,
      extension,
      storageBucket,
      storagePath,
      caption,
    });
  }

  normalized.sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      a.importFileId.localeCompare(b.importFileId),
  );

  return normalized;
}

type MessageBoundaryRow = {
  id: string;
  sender: string | null;
  direction: string | null;
  content?: string | null;
  created_at: string | null;
};

type ConversationMessageBoundaryState = {
  lastIncomingCustomerMessageId: string | null;
  lastIncomingCustomerMessageAt: string | null;
  lastIncomingCustomerMessageContent?: string | null;
  lastAiMessageId: string | null;
  lastAiMessageAt: string | null;
};

type OperationalTaskGuardResult =
  | {
      blocked: false;
    }
  | {
      blocked: true;
      reason: "open_operational_task" | "pending_operational_queue";
      taskId?: string | null;
      queueId?: string | null;
      taskType?: string | null;
      taskStatus?: string | null;
      queueStatus?: string | null;
    };

export type AssistantOperationalTaskClassification = {
  kind: "informational" | "human_action" | "action_specific";
  blocksSalesAi: boolean;
  reason: string;
};

const SALES_AI_ACTION_SPECIFIC_TASK_TYPES = new Set([
  "appointment_create_with_customer",
  "appointment_reschedule_with_customer",
  "appointment_reschedule_find_customer_availability",
]);

export function classifyAssistantOperationalTask(
  task: OpenOperationalTaskRow | null | undefined,
): AssistantOperationalTaskClassification {
  const taskType = normalizeText(task?.task_type);
  const payload =
    task?.task_payload && typeof task.task_payload === "object"
      ? task.task_payload
      : null;

  if (taskType === "customer_human_handoff_request") {
    return {
      kind: "human_action",
      blocksSalesAi: true,
      reason: "explicit_human_handoff_requires_human_control",
    };
  }

  if (
    taskType === "commercial_visit_request" ||
    taskType === "commercial_quote_request"
  ) {
    if (payload?.["allow_sales_ai_while_pending"] === false) {
      return {
        kind: "human_action",
        blocksSalesAi: true,
        reason: "commercial_handoff_explicitly_blocks_sales_ai",
      };
    }

    return {
      kind: "human_action",
      blocksSalesAi: false,
      reason:
        payload?.["allow_sales_ai_while_pending"] === true
          ? "commercial_handoff_allows_sales_ai_while_pending"
          : "legacy_commercial_handoff_allows_sales_ai",
    };
  }

  if (SALES_AI_ACTION_SPECIFIC_TASK_TYPES.has(taskType)) {
    return {
      kind: "action_specific",
      blocksSalesAi: false,
      reason: "assistant_action_is_routed_before_sales_ai",
    };
  }

  return {
    kind: "action_specific",
    blocksSalesAi: true,
    reason: "unclassified_operational_task_fails_closed",
  };
}

function isAiSalesCommercialHandoffTask(task: OpenOperationalTaskRow | null | undefined) {
  return classifyAssistantOperationalTask(task).blocksSalesAi === false;
}

function getOpenCommercialHandoffStatuses() {
  return [
    "open",
    "waiting_user_choice",
    "waiting_customer_response",
    "ready_to_execute",
    "in_progress",
  ];
}

export async function findExistingCommercialHandoffTask(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  taskType: string;
  commercialOpportunityId: string;
}) {
  const { data, error } = await args.supabase
    .from("store_assistant_operational_tasks")
    .select("id, organization_id, store_id, task_type, status, related_lead_id, related_conversation_id, commercial_opportunity_id, task_payload")
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .eq("related_conversation_id", args.conversationId)
    .eq("commercial_opportunity_id", args.commercialOpportunityId)
    .eq("task_type", args.taskType)
    .in("status", getOpenCommercialHandoffStatuses())
    .order("updated_at", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(`Falha ao verificar handoff comercial existente: ${error.message}`);
  }

  return (data as OpenOperationalTaskRow | null) || null;
}

function getQuotePreparationRequestMessageId(task: OpenOperationalTaskRow): string | null {
  const payload = task.task_payload;
  const quotePreparation =
    payload && typeof payload === "object" && !Array.isArray(payload) &&
    payload.quote_preparation && typeof payload.quote_preparation === "object" &&
    !Array.isArray(payload.quote_preparation)
      ? payload.quote_preparation as Record<string, unknown>
      : null;
  const requestMessageId = quotePreparation?.request_message_id;
  return typeof requestMessageId === "string" && UUID_PATTERN.test(requestMessageId.trim())
    ? requestMessageId.trim()
    : null;
}

function isValidQuotePreparationUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function isCanonicalQuotePreparationQueueRow(args: {
  row: unknown;
  organizationId: string;
  storeId: string;
  taskId: string;
  conversationId: string;
  requestMessageId: string;
  leadId: string;
  commercialOpportunityId: string;
}): boolean {
  if (!args.row || typeof args.row !== "object" || Array.isArray(args.row)) return false;
  const row = args.row as Record<string, unknown>;
  const payload = row.payload;
  const payloadRecord = payload && typeof payload === "object" && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : null;
  return (
    typeof row.id === "string" && UUID_PATTERN.test(row.id) &&
    row.organization_id === args.organizationId &&
    row.store_id === args.storeId &&
    row.task_id === args.taskId &&
    row.conversation_id === args.conversationId &&
    row.message_id === args.requestMessageId &&
    row.queue_type === "quote_preparation_request" &&
    payloadRecord?.request_message_id === args.requestMessageId &&
    payloadRecord.lead_id === args.leadId &&
    payloadRecord.commercial_opportunity_id === args.commercialOpportunityId &&
    typeof payloadRecord.authorization_id === "string" &&
    UUID_PATTERN.test(payloadRecord.authorization_id)
  );
}

type QuotePreparationRecoveryQuery = {
  insert(payload: Record<string, unknown>): QuotePreparationRecoveryQuery;
  select(columns: string): QuotePreparationRecoveryQuery;
  eq(column: string, value: unknown): QuotePreparationRecoveryQuery;
  maybeSingle(): Promise<{ data: unknown; error: { message?: string } | null }>;
};

type QuotePreparationRecoverySupabase = {
  from(table: string): QuotePreparationRecoveryQuery;
  rpc(
    functionName: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { code?: unknown; message?: unknown } | null }>;
};

async function reconcileExistingQuotePreparationTask(args: {
  supabase: QuotePreparationRecoverySupabase;
  task: OpenOperationalTaskRow;
  organizationId: string;
  storeId: string;
  deps: CommercialAssistantHandoffDeps;
  recoveryResponseSetId?: string | null;
  recoveryBinding?: RecoveryWriteBinding;
}): Promise<{
  authorization: QuotePreparationAuthorizationAttempt;
  queue: QuotePreparationQueueAttempt;
}> {
  const task = args.task;
  const taskId = task.id;
  const organizationId = task.organization_id as string | undefined;
  const storeId = task.store_id as string | undefined;
  const conversationId = task.related_conversation_id as string | undefined;
  const leadId = task.related_lead_id as string | undefined;
  const commercialOpportunityId = task.commercial_opportunity_id as string | undefined;
  const requestMessageId = getQuotePreparationRequestMessageId(task);

  const invalidIdentity = !isValidQuotePreparationUuid(taskId) ||
    !isValidQuotePreparationUuid(organizationId) ||
    !isValidQuotePreparationUuid(storeId) ||
    !isValidQuotePreparationUuid(conversationId) ||
    !isValidQuotePreparationUuid(leadId) ||
    !isValidQuotePreparationUuid(commercialOpportunityId) ||
    !requestMessageId;

  if (invalidIdentity) {
    return {
      authorization: { attempted: false, outcome: "request_message_missing" },
      queue: { attempted: false, outcome: "authorization_not_confirmed" },
    };
  }

  const canonicalOrganizationId = organizationId as string;
  const canonicalStoreId = storeId as string;
  const canonicalConversationId = conversationId as string;
  const canonicalLeadId = leadId as string;
  const canonicalCommercialOpportunityId = commercialOpportunityId as string;

  let queueResult: { data: unknown; error: { message?: string } | null };
  try {
    queueResult = await args.supabase
      .from("store_assistant_operational_task_queue")
      .select("id, organization_id, store_id, task_id, conversation_id, message_id, queue_type, payload")
      .eq("organization_id", canonicalOrganizationId)
      .eq("store_id", canonicalStoreId)
      .eq("task_id", taskId)
      .eq("conversation_id", canonicalConversationId)
      .eq("message_id", requestMessageId)
      .eq("queue_type", "quote_preparation_request")
      .maybeSingle();
  } catch (error) {
    return {
      authorization: { attempted: false, outcome: "task_identity_invalid" },
      queue: {
        attempted: true,
        outcome: "uncertain",
        errorCode: "P19A_QUOTE_PREP_QUEUE_RECONCILIATION_UNCERTAIN",
        error: error instanceof Error ? error.message : String(error),
      },
    };
  }

  if (queueResult.error) {
    return {
      authorization: { attempted: false, outcome: "task_identity_invalid" },
      queue: {
        attempted: true,
        outcome: "uncertain",
        errorCode: "P19A_QUOTE_PREP_QUEUE_RECONCILIATION_FAILED",
        error: queueResult.error.message || "A fila existente nao foi confirmada.",
      },
    };
  }

  if (queueResult.data !== null) {
    if (!isCanonicalQuotePreparationQueueRow({
      row: queueResult.data,
      organizationId: canonicalOrganizationId,
      storeId: canonicalStoreId,
      taskId,
      conversationId: canonicalConversationId,
      requestMessageId,
      leadId: canonicalLeadId,
      commercialOpportunityId: canonicalCommercialOpportunityId,
    })) {
      return {
        authorization: { attempted: false, outcome: "task_identity_invalid" },
        queue: {
          attempted: true,
          outcome: "uncertain",
          errorCode: "P19A_QUOTE_PREP_QUEUE_IDENTITY_CONFLICT",
          error: "A fila existente diverge da identidade canonica persistida.",
        },
      };
    }

    const queueRow = queueResult.data as { id: string };

    return {
      authorization: { attempted: false, outcome: "task_not_persisted" },
      queue: {
        attempted: true,
        outcome: "idempotent_replay",
        queueId: queueRow.id,
      },
    };
  }

  let authorization: QuotePreparationTaskAuthorizationResult;
  try {
    authorization = await (args.deps.issueQuotePreparationTaskAuthorization ||
      issueQuotePreparationTaskAuthorizationBySystem)({
      organizationId: canonicalOrganizationId,
      storeId: canonicalStoreId,
      taskId,
      requestMessageId,
      ...(args.recoveryResponseSetId
        ? { recoveryResponseSetId: args.recoveryResponseSetId }
        : {}),
      ...(args.recoveryBinding
        ? { recoveryBinding: args.recoveryBinding }
        : {}),
      supabase: args.supabase,
    });
  } catch (error: unknown) {
    const typedError = error instanceof QuotePreparationTaskAuthorizationError ? error : null;
    return {
      authorization: {
        attempted: true,
        outcome: typedError?.kind === "rejected" ? "rejected" : "uncertain",
        errorCode: typedError?.code || "P19A_QUOTE_PREP_AUTH_UNCERTAIN",
        error: typedError?.message || (error instanceof Error ? error.message : String(error)),
      },
      queue: { attempted: false, outcome: "authorization_not_confirmed" },
    };
  }

  const authorizationAttempt: QuotePreparationAuthorizationAttempt = {
    attempted: true,
    outcome: authorization.outcome,
    authorizationId: authorization.authorizationId,
  };
  if (authorization.outcome === "blocked") {
    return {
      authorization: authorizationAttempt,
      queue: { attempted: false, outcome: "authorization_not_confirmed" },
    };
  }

  try {
    const queue = await (args.deps.enqueueQuotePreparationTask || enqueueQuotePreparationTaskBySystem)({
      organizationId: canonicalOrganizationId,
      storeId: canonicalStoreId,
      taskId,
      conversationId: canonicalConversationId,
      requestMessageId,
      leadId: canonicalLeadId,
      commercialOpportunityId: canonicalCommercialOpportunityId,
      authorizationId: authorization.authorizationId,
      ...(args.recoveryResponseSetId
        ? { recoveryResponseSetId: args.recoveryResponseSetId }
        : {}),
        ...(args.recoveryBinding ? { recoveryBinding: args.recoveryBinding } : {}),
      supabase: args.supabase,
    });
    return {
      authorization: authorizationAttempt,
      queue: { attempted: true, outcome: queue.outcome, queueId: queue.queueId },
    };
  } catch (error: unknown) {
    const typedError = error instanceof Error ? error : null;
    return {
      authorization: authorizationAttempt,
      queue: {
        attempted: true,
        outcome: (error as { kind?: unknown })?.kind === "rejected" ? "rejected" : "uncertain",
        errorCode: typeof (error as { code?: unknown })?.code === "string"
          ? String((error as { code: string }).code)
          : "P19A_QUOTE_PREP_QUEUE_UNCERTAIN",
        error: typedError?.message || String(error || ""),
      },
    };
  }
}

export async function findExistingHumanHandoffTask(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  taskType: "customer_human_handoff_request";
}) {
  const { data, error } = await args.supabase
    .from("store_assistant_operational_tasks")
    .select("id, task_type, status, commercial_opportunity_id, task_payload")
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .eq("related_conversation_id", args.conversationId)
    .eq("task_type", args.taskType)
    .in("status", getOpenCommercialHandoffStatuses())
    .order("updated_at", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(
      `Falha ao verificar pedido de atendimento humano existente: ${error.message}`,
    );
  }

  return (data as OpenOperationalTaskRow | null) || null;
}

async function findHandoffTaskByOperationKey(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
  commercialOpportunityId: string | null;
  taskType:
    | "commercial_visit_request"
    | "commercial_quote_request"
    | "customer_human_handoff_request";
  operationKey: string;
}) {
  const { data, error } = await args.supabase
    .from("store_assistant_operational_tasks")
    .select("id, task_type, status, related_lead_id, related_conversation_id, commercial_opportunity_id, task_payload")
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .eq("related_conversation_id", args.conversationId)
    .eq("task_type", args.taskType)
    .eq("task_payload->>operation_key", args.operationKey)
    .limit(2);

  if (error) {
    throw new Error(
      `Falha ao verificar identidade de pendencia comercial existente: ${error.message}`,
    );
  }

  const matches = ((data || []) as OpenOperationalTaskRow[]).filter((task) => {
    const payload =
      task.task_payload && typeof task.task_payload === "object"
        ? task.task_payload
        : {};
    return (
      String(payload.operation_key || "") === args.operationKey &&
      String(task.related_conversation_id || "") === args.conversationId &&
      String(task.related_lead_id || "") === String(args.leadId || "") &&
      String(task.commercial_opportunity_id || "") ===
        String(args.commercialOpportunityId || "")
    );
  });

  if (matches.length > 1) {
    throw new Error("P9_B11_DUPLICATE_HANDOFF_OPERATION_KEY");
  }

  return matches[0] || null;
}
function buildCommercialHandoffNotificationBody(handoff: CommercialHandoffContext) {
  const headline =
    handoff.taskType === "commercial_quote_request"
      ? `${handoff.customerName || "Cliente"} pediu um orcamento. Revise o contexto antes de retornar ao cliente.`
      : `${handoff.customerName || "Cliente"} pediu uma visita. Verifique disponibilidade e procedimento da loja antes de confirmar qualquer horario.`;

  const details = [
    handoff.spaceText ? `Espaco informado: ${handoff.spaceText}.` : null,
    handoff.customerPreferences
      ? `Preferencia: ${handoff.customerPreferences}.`
      : null,
    handoff.recommendedModel
      ? `Modelo recomendado: ${handoff.recommendedModel}.`
      : null,
    handoff.relevantObjection
      ? `Ponto relevante: ${handoff.relevantObjection}.`
      : null,
  ].filter(Boolean);

  return [headline, ...details].join(" ");
}

async function findExistingCommercialHandoffNotification(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
  taskId: string;
  notificationType: string;
}) {
  const { data, error } = await args.supabase
    .from("store_assistant_notification_queue")
    .select("id, notification_type, status, context")
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .eq("related_conversation_id", args.conversationId)
    .eq("related_lead_id", args.leadId || null)
    .eq("notification_type", args.notificationType)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) {
    throw new Error(
      `Falha ao verificar notificacao comercial existente: ${error.message}`
    );
  }

  return ((data || []) as Array<{
    id?: string | null;
    context?: Record<string, unknown> | null;
    related_lead_id?: string | null;
  }>).find((row) => {
    const context =
      row.context && typeof row.context === "object" ? row.context : null;
    const sameTaskId = String(context?.["task_id"] || "").trim() === args.taskId;
    const sameSource = String(context?.["source"] || "").trim() === "ai_sales";
    const sameEventKey = String(context?.["event_key"] || "") ===
      "ai_sales_handoff:" +
      String(context?.["task_type"] || "") +
      ":" + args.taskId;

    return sameTaskId && (sameSource || sameEventKey);
  });
}

async function enqueueCommercialHandoffNotification(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
  taskId: string;
  handoff: CommercialHandoffContext;
  recoveryResponseSetId?: string | null;
  recoveryBinding?: RecoveryWriteBinding;
}) {
  if (
    Boolean(args.recoveryResponseSetId) !==
    Boolean(args.recoveryBinding)
  ) {
    throw new Error("P9_RECOVERY_NOTIFICATION_BINDING_REQUIRED");
  }

  const notificationType = "important_alert";
  const title =
    args.handoff.taskType === "commercial_quote_request"
      ? "Novo pedido comercial de orcamento"
      : "Novo pedido comercial de visita";
  const body = buildCommercialHandoffNotificationBody(args.handoff);
  const eventKey = `ai_sales_handoff:${args.handoff.taskType}:${args.taskId}`;
  const context = {
    source: "ai_sales",
    reason: args.handoff.taskType,
    task_id: args.taskId,
    task_type: args.handoff.taskType,
    handoff_type: args.handoff.taskType,
    event_key: eventKey,
    conversation_id: args.conversationId,
    lead_id: args.leadId || null,
    customer_name: args.handoff.customerName || null,
    customer_phone: args.handoff.customerPhone || null,
    needs_human_action: true,
    space_text: args.handoff.spaceText || null,
    recommended_model: args.handoff.recommendedModel || null,
    customer_preferences: args.handoff.customerPreferences || null,
    relevant_objection: args.handoff.relevantObjection || null,
    ...(args.recoveryResponseSetId
      ? { p9_recovery_response_set_id: args.recoveryResponseSetId }
      : {}),
  };

  try {
    console.info("[zion-ai-sales-handoff] tentando criar notificacao interna", {
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      leadId: args.leadId || null,
      taskId: args.taskId,
      taskType: args.handoff.taskType,
      notificationType,
      payload: {
        p_notification_type: notificationType,
        p_title: title,
        p_body: body,
        p_priority: "high",
        p_context: context,
      },
    });

    const existingNotification = await findExistingCommercialHandoffNotification({
      supabase: args.supabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      leadId: args.leadId || null,
      taskId: args.taskId,
      notificationType,
    });

    if (existingNotification?.id) {
      console.info("[zion-ai-sales-handoff] notificacao interna ignorada por dedupe", {
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        leadId: args.leadId || null,
        taskId: args.taskId,
        taskType: args.handoff.taskType,
        notificationId: existingNotification.id,
      });

      return {
        created: false,
        error: null,
        reason: "similar_notification_already_exists",
      };
    }

    const { error } = await args.supabase.rpc("assistant_enqueue_internal_notification", {
      p_organization_id: args.organizationId,
      p_store_id: args.storeId,
      p_notification_type: notificationType,
      p_title: title,
      p_body: body,
      p_priority: "high",
      p_context: {
        ...context,
        ...(args.recoveryBinding
          ? {
              p9_recovery_queue_id: args.recoveryBinding.queueId,
              p9_recovery_claim_token: args.recoveryBinding.claimToken,
              p9_recovery_anchor_message_id: args.recoveryBinding.anchorMessageId,
            }
          : {}),
      },
      p_related_lead_id: args.leadId || null,
      p_related_conversation_id: args.conversationId,
      p_related_appointment_id: null,
      p_event_key: eventKey,
    });

    if (error) {
      console.warn(
        "[zion-ai-sales-handoff] assistant_enqueue_internal_notification error:",
        {
          organizationId: args.organizationId,
          storeId: args.storeId,
          conversationId: args.conversationId,
          leadId: args.leadId || null,
          taskId: args.taskId,
          taskType: args.handoff.taskType,
          notificationType,
          error,
        }
      );
      return {
        created: false,
        error: error.message || "COMMERCIAL_HANDOFF_NOTIFICATION_RPC_FAILED",
      };
    }

    console.info("[zion-ai-sales-handoff] notificacao interna criada via rpc", {
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      leadId: args.leadId || null,
      taskId: args.taskId,
      taskType: args.handoff.taskType,
      notificationType,
    });

    return {
      created: true,
      error: null,
      reason: "notification_created",
    };
  } catch (error: any) {
    console.warn(
      "[zion-ai-sales-handoff] commercial handoff notification exception:",
      {
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        leadId: args.leadId || null,
        taskId: args.taskId,
        taskType: args.handoff.taskType,
        notificationType,
        error,
      }
    );
    return {
      created: false,
      error:
        error?.message || "COMMERCIAL_HANDOFF_NOTIFICATION_EXCEPTION",
    };
  }
}

async function findExistingHumanHandoffNotification(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
  taskId: string;
  notificationType: string;
}) {
  const { data, error } = await args.supabase
    .from("store_assistant_notification_queue")
    .select("id, notification_type, status, context")
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .eq("related_conversation_id", args.conversationId)
    .eq("related_lead_id", args.leadId || null)
    .eq("notification_type", args.notificationType)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) {
    throw new Error(
      `Falha ao verificar notificacao de atendimento humano existente: ${error.message}`,
    );
  }

  return ((data || []) as Array<{
    id?: string | null;
    context?: Record<string, unknown> | null;
  }>).find((row) => {
    const context =
      row.context && typeof row.context === "object"
        ? row.context
        : null;

    const sameTaskId =
      String(context?.["task_id"] || "").trim() ===
      args.taskId;

    const sameSource =
      String(context?.["source"] || "").trim() ===
      "customer_human_handoff_request";

    return sameTaskId && sameSource;
  });
}

async function enqueueHumanHandoffNotification(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
  taskId: string;
  humanHandoff: HumanHandoffContext;
}) {
  const notificationType = "important_alert";
  const title = "Cliente solicitou atendimento humano";

  const customerMessage =
    String(args.humanHandoff.lastCustomerMessage || "").trim();

  const body = customerMessage
    ? `Cliente solicitou atendimento de uma pessoa da loja. Mensagem: ${customerMessage}`
    : "Cliente solicitou atendimento de uma pessoa da loja.";

  const eventKey =
    `customer_human_handoff_request:${args.taskId}`;

  const context = {
    source: "customer_human_handoff_request",
    reason: "explicit_customer_request",
    task_id: args.taskId,
    task_type: "customer_human_handoff_request",
    handoff_type: "customer_human_handoff_request",
    event_key: eventKey,
    conversation_id: args.conversationId,
    lead_id: args.leadId || null,
    needs_human_action: true,
    last_customer_message: customerMessage || null,
  };

  try {
    const existingNotification =
      await findExistingHumanHandoffNotification({
        supabase: args.supabase,
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        leadId: args.leadId || null,
        taskId: args.taskId,
        notificationType,
      });

    if (existingNotification?.id) {
      return {
        created: false,
        error: null,
        reason: "similar_notification_already_exists",
      };
    }

    const { error } = await args.supabase.rpc(
      "assistant_enqueue_internal_notification",
      {
        p_organization_id: args.organizationId,
        p_store_id: args.storeId,
        p_notification_type: notificationType,
        p_title: title,
        p_body: body,
        p_priority: "high",
        p_context: context,
        p_related_lead_id: args.leadId || null,
        p_related_conversation_id: args.conversationId,
        p_related_appointment_id: null,
        p_event_key: eventKey,
      },
    );

    if (error) {
      return {
        created: false,
        error:
          error.message ||
          "HUMAN_HANDOFF_NOTIFICATION_RPC_FAILED",
        reason: "notification_enqueue_failed",
      };
    }

    return {
      created: true,
      error: null,
      reason: "notification_created",
    };
  } catch (error: any) {
    return {
      created: false,
      error:
        error?.message ||
        "HUMAN_HANDOFF_NOTIFICATION_EXCEPTION",
      reason: "notification_enqueue_failed",
    };
  }
}
export async function detectOpenAssistantOperationalFlow(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
}): Promise<OperationalTaskGuardResult> {
  const { supabase, organizationId, storeId, conversationId } = args;

  const openTaskStatuses = [
    "open",
    "waiting_user_choice",
    "waiting_customer_response",
    "ready_to_execute",
    "in_progress",
  ];

  const { data: openTasks, error: openTaskError } = await supabase
    .from("store_assistant_operational_tasks")
    .select("id, organization_id, store_id, task_type, status, related_lead_id, related_conversation_id, commercial_opportunity_id, task_payload")
    .eq("organization_id", organizationId)
    .eq("store_id", storeId)
    .eq("related_conversation_id", conversationId)
    .in("status", openTaskStatuses)
    .order("updated_at", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(10);

  if (openTaskError) {
    throw new Error(
      `Falha ao verificar tarefas operacionais abertas: ${openTaskError.message}`
    );
  }

  const blockingTask = ((openTasks || []) as OpenOperationalTaskRow[]).find(
    (task) => !isAiSalesCommercialHandoffTask(task)
  );

  if (blockingTask) {
    return {
      blocked: true,
      reason: "open_operational_task",
      taskId: blockingTask.id || null,
      taskType: blockingTask.task_type || null,
      taskStatus: blockingTask.status || null,
    };
  }

  const { data: pendingQueue, error: pendingQueueError } = await supabase
    .from("store_assistant_operational_task_queue")
    .select("id, task_id, conversation_id, status")
    .eq("organization_id", organizationId)
    .eq("store_id", storeId)
    .eq("conversation_id", conversationId)
    .in("status", ["pending", "processing"])
    .order("created_at", { ascending: false })
    .limit(20);

  if (pendingQueueError) {
    throw new Error(
      `Falha ao verificar fila operacional pendente: ${pendingQueueError.message}`
    );
  }

  const pendingQueues = Array.isArray(pendingQueue)
    ? pendingQueue
    : pendingQueue
      ? [pendingQueue]
      : [];

  for (const queue of pendingQueues) {
    const queueTaskId = String(queue?.task_id || "").trim();
    if (!queueTaskId) {
      return {
        blocked: true,
        reason: "pending_operational_queue",
        queueId: queue?.id || null,
        taskId: null,
        queueStatus: queue?.status || null,
      };
    }

    let queuedTask = ((openTasks || []) as OpenOperationalTaskRow[]).find(
      (task) => String(task.id || "") === queueTaskId,
    ) || null;

    if (!queuedTask) {
      const { data: queuedTaskData, error: queuedTaskError } = await supabase
        .from("store_assistant_operational_tasks")
        .select("id, organization_id, store_id, task_type, status, related_lead_id, related_conversation_id, commercial_opportunity_id, task_payload")
        .eq("id", queueTaskId)
        .eq("organization_id", organizationId)
        .eq("store_id", storeId)
        .maybeSingle();

      if (queuedTaskError) {
        throw new Error(
          `Falha ao classificar tarefa da fila operacional: ${queuedTaskError.message}`,
        );
      }
      queuedTask = (queuedTaskData as OpenOperationalTaskRow | null) || null;
    }

    const taskIdentityMatches = Boolean(
      queuedTask &&
        String(queuedTask.organization_id || organizationId) === organizationId &&
        String(queuedTask.store_id || storeId) === storeId &&
        String(queuedTask.related_conversation_id || "") === conversationId &&
        String(queue.conversation_id || conversationId) === conversationId &&
        (queuedTask.task_type === "commercial_visit_request" ||
          queuedTask.task_type === "commercial_quote_request"
          ? Boolean(queuedTask.commercial_opportunity_id)
          : true),
    );

    if (
      !taskIdentityMatches ||
      classifyAssistantOperationalTask(queuedTask).blocksSalesAi
    ) {
      return {
        blocked: true,
        reason: "pending_operational_queue",
        queueId: queue?.id || null,
        taskId: queueTaskId,
        queueStatus: queue?.status || null,
      };
    }
  }

  return {
    blocked: false,
  };
}

function normalizeText(value: string | null | undefined): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function cleanText(value: unknown): string | null {
  const text = String(value || "").trim();
  return text || null;
}

function buildCommercialHandoffOperationKey(args: {
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
  commercialOpportunityId: string | null;
  taskType:
    | "commercial_visit_request"
    | "commercial_quote_request"
    | "customer_human_handoff_request";
  sourceObjectId?: string | null;
  fallbackParts?: unknown[];
}): string {
  const sourceObjectId = cleanText(args.sourceObjectId);
  const sourceIdentity =
    sourceObjectId ||
    createHash("sha256")
      .update(
        JSON.stringify(
          (args.fallbackParts || []).map((part) =>
            typeof part === "string" ? normalizeText(part) : part,
          ),
        ),
      )
      .digest("hex");

  return [
    "p9_b11_handoff",
    "v1",
    args.organizationId,
    args.storeId,
    args.conversationId,
    args.leadId || "",
    args.commercialOpportunityId || "",
    args.taskType,
    sourceIdentity,
  ].join(":");
}

function isUniqueViolation(error: unknown): boolean {
  return String((error as { code?: unknown } | null)?.code || "") === "23505";
}

function hasAnyPhrase(text: string, phrases: string[]) {
  return phrases.some((phrase) => text.includes(phrase));
}

function hasNegativeClosingOrContractSignal(text: string) {
  return hasAnyPhrase(text, [
    "nao fechado",
    "nao esta fechado",
    "nao está fechado",
    "nao quero fechar",
    "nao vou fechar",
    "nao aceito",
    "nao aprovado",
    "nao manda contrato",
    "nao quero contrato",
    "nao precisa de contrato",
    "sem contrato",
  ]);
}

function inferPreContractCustomerSignalTrigger(
  lastCustomerMessage: string | null | undefined
): ContractWorkflowDecisionTrigger | null {
  const text = normalizeText(lastCustomerMessage);
  if (!text) return null;
  if (hasNegativeClosingOrContractSignal(text)) return null;

  const subtype = detectPaymentOrClosingSubtype(text);

  if (subtype === "contract_request") {
    const strongContractRequest = hasAnyPhrase(text, [
      "manda o contrato",
      "pode mandar o contrato",
      "me manda o contrato",
      "pode enviar o contrato",
      "envia o contrato",
      "quero o contrato",
      "emitir o contrato",
      "emite o contrato",
    ]);

    return strongContractRequest ? "customer_requested_contract" : null;
  }

  if (subtype === "closing_or_buying") {
    return "customer_accepted_quote";
  }

  const explicitAcceptanceSignal = hasAnyPhrase(text, [
    "aceito o orcamento",
    "aceito o orçamento",
    "orcamento aprovado",
    "orçamento aprovado",
    "esta aprovado",
    "está aprovado",
    "fechado",
    "vamos fechar",
    "quero fechar",
    "pode seguir",
    "vamos fazer",
  ]);

  return explicitAcceptanceSignal ? "customer_accepted_quote" : null;
}

function hasClearCommercialQualificationSignal(message: string | null | undefined): boolean {
  const raw = String(message || "").trim();
  const text = normalizeText(raw);

  if (!text) return false;
  if (text.length < 6) return false;

  const blockedExact = new Set([
    "oi",
    "ola",
    "olá",
    "bom dia",
    "boa tarde",
    "boa noite",
    "teste",
    "?",
    "ta ai",
    "tá aí",
    "chama",
    "preciso falar",
    "me chama",
  ]);

  if (blockedExact.has(text)) return false;

  const blockedPatterns = [
    /^o+i+$/,
    /^ola+$/,
    /^ol+a+$/,
    /^bom dia+$/,
    /^boa tarde+$/,
    /^boa noite+$/,
    /^ta ai\??$/,
    /^to ai\??$/,
    /^tem alguem ai\??$/,
    /^me chama+$/,
    /^chama+$/,
    /^preciso falar+$/,
    /^[?!. ]+$/,
  ];

  if (blockedPatterns.some((pattern) => pattern.test(text))) {
    return false;
  }

  const commercialPatterns = [
    /\bpiscina\b/,
    /\bpreco\b/,
    /\bvalor\b/,
    /\bquanto custa\b/,
    /\borcamento\b/,
    /\binstalac(?:ao|oes|ao)\b/,
    /\binstalar\b/,
    /\bfibra\b/,
    /\bvinil\b/,
    /\bpequena\b/,
    /\bgrande\b/,
    /\bchacara\b/,
    /\bcasa\b/,
    /\bespaco\b/,
    /\bmedida\b/,
    /\bmedidas\b/,
    /\bmetro\b/,
    /\bmetros\b/,
    /\bcabe\b/,
    /\banuncio\b/,
    /\bmodelo\b/,
    /\bcatalogo\b/,
    /\bentrega\b/,
    /\bmanutencao\b/,
    /\bproduto\b/,
    /\bacessorio\b/,
    /\bacessorios\b/,
    /\bquimico\b/,
    /\bquimicos\b/,
    /\bcloro\b/,
    /\bparecida\b/,
    /\bopcao\b/,
    /\bopcoes\b/,
    /\bminha cidade\b/,
    /\batendem\b/,
    /\batende\b/,
    /\bvi o anuncio\b/,
    /\bqueria saber\b/,
    /\bquero saber\b/,
    /\bquero uma piscina\b/,
    /\btenho um espaco\b/,
    /\btenho espaco\b/,
  ];

  return commercialPatterns.some((pattern) => pattern.test(text));
}

async function loadConservativeCrmStateForQuoteAutoProgress(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
}) {
  let rpcRow: CrmCardStateRow | null = null;

  try {
    const { data, error } = await args.supabase.rpc(
      "panel_list_crm_cards_scoped",
      {
        p_organization_id: args.organizationId,
        p_store_id: args.storeId || null,
        p_limit: 500,
        p_offset: 0,
      }
    );

    if (error) {
      console.warn("[zion-ai-sales-handoff] falha ao consultar estado efetivo do CRM", {
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        error: error.message,
      });
    } else {
      rpcRow =
        ((data || []) as CrmCardStateRow[]).find(
          (row) => String(row.conversation_id || "").trim() === args.conversationId
        ) || null;
    }
  } catch (error: any) {
    console.warn("[zion-ai-sales-handoff] erro inesperado ao consultar estado efetivo do CRM", {
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      error: error?.message || String(error),
    });
  }

  const { data: conversationRow, error: conversationError } = await args.supabase
    .from("conversations")
    .select("status, is_human_active")
    .eq("id", args.conversationId)
    .eq("organization_id", args.organizationId)
    .maybeSingle();

  if (conversationError) {
    throw new Error(
      `Falha ao consultar status atual da conversa para autoavanço do CRM: ${conversationError.message}`
    );
  }

  let leadState = "";

  if (args.leadId) {
    const { data: leadRow, error: leadError } = await args.supabase
      .from("leads")
      .select("state")
      .eq("id", args.leadId)
      .eq("organization_id", args.organizationId)
      .maybeSingle();

    if (leadError) {
      throw new Error(
        `Falha ao consultar estado atual do lead para autoavanço do CRM: ${leadError.message}`
      );
    }

    leadState = normalizeText(String(leadRow?.state || ""));
  }

  const effectiveState = normalizeText(rpcRow?.effective_state);
  const conversationStatus = normalizeText(
    String(conversationRow?.status || rpcRow?.conversation_status || "")
  );
  const rpcLeadState = normalizeText(rpcRow?.lead_state);
  const bestLeadState = leadState || rpcLeadState;
  const isHumanActive =
    conversationRow?.is_human_active === true || rpcRow?.is_human_active === true;

  if (effectiveState) {
    return {
      currentState: effectiveState,
      source: "crm_rpc_effective_state",
      isHumanActive,
      leadState: bestLeadState || null,
      conversationStatus: conversationStatus || null,
    };
  }

  if (isHumanActive || conversationStatus === "humano_assumiu") {
    return {
      currentState: "humano_assumiu",
      source: "conversation_human_control",
      isHumanActive,
      leadState: bestLeadState || null,
      conversationStatus: conversationStatus || null,
    };
  }

  const candidates = [conversationStatus, bestLeadState].filter(Boolean);
  const blockedCandidate = candidates.find((state) =>
    AUTO_PROGRESS_TO_ORCAMENTO_BLOCKED.has(state)
  );

  if (blockedCandidate) {
    return {
      currentState: blockedCandidate,
      source: "fallback_blocked_state",
      isHumanActive,
      leadState: bestLeadState || null,
      conversationStatus: conversationStatus || null,
    };
  }

  if (candidates.length === 0) {
    return {
      currentState: null,
      source: "state_not_found",
      isHumanActive,
      leadState: bestLeadState || null,
      conversationStatus: conversationStatus || null,
    };
  }

  const allAllowed = candidates.every((state) =>
    AUTO_PROGRESS_TO_ORCAMENTO_ALLOWED_FROM.has(state)
  );

  if (!allAllowed) {
    return {
      currentState: null,
      source: "state_not_safe_for_auto_progress",
      isHumanActive,
      leadState: bestLeadState || null,
      conversationStatus: conversationStatus || null,
    };
  }

  return {
    currentState:
      conversationStatus === "qualificacao" || bestLeadState === "qualificacao"
        ? "qualificacao"
        : "novo_lead",
    source: "fallback_allowed_state",
    isHumanActive,
    leadState: bestLeadState || null,
    conversationStatus: conversationStatus || null,
  };
}

async function maybeAutoProgressCrmToBudgetFromQuoteHandoff(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
  taskId: string;
  handoff: CommercialHandoffContext;
}): Promise<CrmAutoProgressResult> {
  if (args.handoff.taskType !== "commercial_quote_request") {
    console.info("[zion-ai-sales-handoff] autoavanço do CRM ignorado", {
      reason: "handoff_is_not_quote_request",
      taskId: args.taskId,
      taskType: args.handoff.taskType,
      conversationId: args.conversationId,
    });
    return {
      attempted: false,
      progressed: false,
      reason: "handoff_is_not_quote_request",
      skippedReason: "handoff_is_not_quote_request",
    };
  }

  if (!args.organizationId || !args.conversationId) {
    console.info("[zion-ai-sales-handoff] autoavanço do CRM ignorado", {
      reason: "missing_organization_or_conversation",
      taskId: args.taskId,
      taskType: args.handoff.taskType,
      conversationId: args.conversationId,
    });
    return {
      attempted: false,
      progressed: false,
      reason: "missing_organization_or_conversation",
      skippedReason: "missing_organization_or_conversation",
    };
  }

  const stateSnapshot = await loadConservativeCrmStateForQuoteAutoProgress({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    leadId: args.leadId || null,
  });

  if (!stateSnapshot.currentState) {
    console.info("[zion-ai-sales-handoff] autoavanço do CRM ignorado", {
      reason: stateSnapshot.source,
      taskId: args.taskId,
      taskType: args.handoff.taskType,
      conversationId: args.conversationId,
      leadState: stateSnapshot.leadState,
      conversationStatus: stateSnapshot.conversationStatus,
      isHumanActive: stateSnapshot.isHumanActive,
    });
    return {
      attempted: false,
      progressed: false,
      reason: stateSnapshot.source,
      skippedReason: stateSnapshot.source,
    };
  }

  if (!AUTO_PROGRESS_TO_ORCAMENTO_ALLOWED_FROM.has(stateSnapshot.currentState)) {
    console.info("[zion-ai-sales-handoff] autoavanço do CRM ignorado", {
      reason: "current_state_not_allowed",
      taskId: args.taskId,
      taskType: args.handoff.taskType,
      conversationId: args.conversationId,
      currentState: stateSnapshot.currentState,
      stateSource: stateSnapshot.source,
      leadState: stateSnapshot.leadState,
      conversationStatus: stateSnapshot.conversationStatus,
      isHumanActive: stateSnapshot.isHumanActive,
    });
    return {
      attempted: false,
      progressed: false,
      reason: "current_state_not_allowed",
      skippedReason: "current_state_not_allowed",
      currentState: stateSnapshot.currentState,
    };
  }

  if (stateSnapshot.currentState === "novo_lead") {
    console.info("[zion-ai-sales-handoff] autoavanço do CRM tentando transição em duas etapas", {
      taskId: args.taskId,
      taskType: args.handoff.taskType,
      conversationId: args.conversationId,
      currentState: stateSnapshot.currentState,
      stateSource: stateSnapshot.source,
      leadState: stateSnapshot.leadState,
      conversationStatus: stateSnapshot.conversationStatus,
    });

    const { error: qualificationError } =
      await transitionConversationStateAsInternalActor({
        supabase: args.supabase,
        conversationId: args.conversationId,
        toState: "qualificacao",
        reason: "auto_progress_from_ai_sales_quote_request_prepare_qualification",
        actorType: "ai",
        source: "ai_sales_auto_progress",
        eventKey: buildAiSalesAutoProgressEventKey({
          taskId: args.taskId,
          step: "prepare_qualification",
        }),
      });

    if (qualificationError) {
      console.warn("[zion-ai-sales-handoff] falha na primeira etapa do autoavanço para orçamento", {
        taskId: args.taskId,
        taskType: args.handoff.taskType,
        conversationId: args.conversationId,
        fromState: stateSnapshot.currentState,
        toState: "qualificacao",
        error: qualificationError.message,
        details: (qualificationError as any)?.details ?? null,
        hint: (qualificationError as any)?.hint ?? null,
        code: (qualificationError as any)?.code ?? null,
      });
      return {
        attempted: true,
        progressed: false,
        reason: "crm_transition_to_qualification_failed",
        currentState: stateSnapshot.currentState,
        error: qualificationError.message,
      };
    }

    console.info("[zion-ai-sales-handoff] primeira etapa do autoavanço concluída", {
      taskId: args.taskId,
      taskType: args.handoff.taskType,
      conversationId: args.conversationId,
      fromState: "novo_lead",
      toState: "qualificacao",
    });

    const { error: budgetAfterQualificationError } =
      await transitionConversationStateAsInternalActor({
        supabase: args.supabase,
        conversationId: args.conversationId,
        toState: "orcamento",
        reason: "auto_progress_from_ai_sales_quote_request",
        actorType: "ai",
        source: "ai_sales_auto_progress",
        eventKey: buildAiSalesAutoProgressEventKey({
          taskId: args.taskId,
          step: "prepare_budget",
        }),
      });

    if (budgetAfterQualificationError) {
      console.warn("[zion-ai-sales-handoff] falha na segunda etapa do autoavanço para orçamento", {
        taskId: args.taskId,
        taskType: args.handoff.taskType,
        conversationId: args.conversationId,
        fromState: "qualificacao",
        toState: "orcamento",
        error: budgetAfterQualificationError.message,
        details: (budgetAfterQualificationError as any)?.details ?? null,
        hint: (budgetAfterQualificationError as any)?.hint ?? null,
        code: (budgetAfterQualificationError as any)?.code ?? null,
      });
      return {
        attempted: true,
        progressed: false,
        reason: "crm_transition_to_budget_failed_after_qualification",
        previousState: "qualificacao",
        currentState: "qualificacao",
        error: budgetAfterQualificationError.message,
      };
    }

    console.info("[zion-ai-sales-handoff] segunda etapa do autoavanço concluída", {
      taskId: args.taskId,
      taskType: args.handoff.taskType,
      conversationId: args.conversationId,
      fromState: "qualificacao",
      toState: "orcamento",
    });

    return {
      attempted: true,
      progressed: true,
      reason: "crm_auto_progress_completed_via_qualification",
      previousState: stateSnapshot.currentState,
      currentState: "orcamento",
    };
  }

  console.info("[zion-ai-sales-handoff] autoavanço do CRM tentando mover para orçamento", {
    taskId: args.taskId,
    taskType: args.handoff.taskType,
    conversationId: args.conversationId,
    currentState: stateSnapshot.currentState,
    stateSource: stateSnapshot.source,
    leadState: stateSnapshot.leadState,
    conversationStatus: stateSnapshot.conversationStatus,
  });

  const { error } = await transitionConversationStateAsInternalActor({
    supabase: args.supabase,
    conversationId: args.conversationId,
    toState: "orcamento",
    reason: "auto_progress_from_ai_sales_quote_request",
    actorType: "ai",
    source: "ai_sales_auto_progress",
    eventKey: buildAiSalesAutoProgressEventKey({
      taskId: args.taskId,
      step: "budget_direct",
    }),
  });

  if (error) {
    console.warn("[zion-ai-sales-handoff] erro ao autoavancar CRM para orçamento", {
      taskId: args.taskId,
      taskType: args.handoff.taskType,
      conversationId: args.conversationId,
      currentState: stateSnapshot.currentState,
      stateSource: stateSnapshot.source,
      error: error.message,
      details: (error as any)?.details ?? null,
      hint: (error as any)?.hint ?? null,
      code: (error as any)?.code ?? null,
    });
    return {
      attempted: true,
      progressed: false,
      reason: "crm_transition_rpc_failed",
      currentState: stateSnapshot.currentState,
      error: error.message,
    };
  }

  console.info("[zion-ai-sales-handoff] autoavanço do CRM concluído", {
    taskId: args.taskId,
    taskType: args.handoff.taskType,
    conversationId: args.conversationId,
    fromState: stateSnapshot.currentState,
    toState: "orcamento",
  });

  return {
    attempted: true,
    progressed: true,
    reason: "crm_auto_progress_completed",
    previousState: stateSnapshot.currentState,
    currentState: "orcamento",
  };
}

async function maybeAutoProgressCrmToQualificationFromSalesSignal(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
  lastCustomerMessage: string | null | undefined;
}): Promise<CrmAutoProgressResult> {
  if (!args.organizationId || !args.conversationId) {
    console.info("[zion-ai-sales-qualification] autoavanço ignorado", {
      reason: "missing_organization_or_conversation",
      conversationId: args.conversationId,
    });
    return {
      attempted: false,
      progressed: false,
      reason: "missing_organization_or_conversation",
      skippedReason: "missing_organization_or_conversation",
    };
  }

  if (!hasClearCommercialQualificationSignal(args.lastCustomerMessage)) {
    console.info("[zion-ai-sales-qualification] autoavanço ignorado", {
      reason: "no_clear_commercial_signal",
      conversationId: args.conversationId,
      lastCustomerMessage: args.lastCustomerMessage || null,
    });
    return {
      attempted: false,
      progressed: false,
      reason: "no_clear_commercial_signal",
      skippedReason: "no_clear_commercial_signal",
    };
  }

  const stateSnapshot = await loadConservativeCrmStateForQuoteAutoProgress({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    leadId: args.leadId || null,
  });

  if (!stateSnapshot.currentState) {
    console.info("[zion-ai-sales-qualification] autoavanço ignorado", {
      reason: stateSnapshot.source,
      conversationId: args.conversationId,
      leadState: stateSnapshot.leadState,
      conversationStatus: stateSnapshot.conversationStatus,
      isHumanActive: stateSnapshot.isHumanActive,
    });
    return {
      attempted: false,
      progressed: false,
      reason: stateSnapshot.source,
      skippedReason: stateSnapshot.source,
    };
  }

  if (AUTO_PROGRESS_TO_QUALIFICACAO_BLOCKED.has(stateSnapshot.currentState)) {
    console.info("[zion-ai-sales-qualification] autoavanço ignorado", {
      reason: "current_state_blocked",
      conversationId: args.conversationId,
      currentState: stateSnapshot.currentState,
      leadState: stateSnapshot.leadState,
      conversationStatus: stateSnapshot.conversationStatus,
      isHumanActive: stateSnapshot.isHumanActive,
    });
    return {
      attempted: false,
      progressed: false,
      reason: "current_state_blocked",
      skippedReason: "current_state_blocked",
      currentState: stateSnapshot.currentState,
    };
  }

  if (!AUTO_PROGRESS_TO_QUALIFICACAO_ALLOWED_FROM.has(stateSnapshot.currentState)) {
    console.info("[zion-ai-sales-qualification] autoavanço ignorado", {
      reason: "current_state_not_allowed",
      conversationId: args.conversationId,
      currentState: stateSnapshot.currentState,
      leadState: stateSnapshot.leadState,
      conversationStatus: stateSnapshot.conversationStatus,
      isHumanActive: stateSnapshot.isHumanActive,
    });
    return {
      attempted: false,
      progressed: false,
      reason: "current_state_not_allowed",
      skippedReason: "current_state_not_allowed",
      currentState: stateSnapshot.currentState,
    };
  }

  console.info("[zion-ai-sales-qualification] autoavanço tentando mover para qualificação", {
    conversationId: args.conversationId,
    currentState: stateSnapshot.currentState,
    leadState: stateSnapshot.leadState,
    conversationStatus: stateSnapshot.conversationStatus,
    isHumanActive: stateSnapshot.isHumanActive,
  });

  const { error } = await transitionConversationStateAsInternalActor({
    supabase: args.supabase,
    conversationId: args.conversationId,
    toState: "qualificacao",
    reason: "auto_progress_from_ai_sales_qualification_signal",
    actorType: "ai",
    source: "ai_sales_auto_progress",
  });

  if (error) {
    console.warn("[zion-ai-sales-qualification] erro ao autoavançar CRM para qualificação", {
      conversationId: args.conversationId,
      currentState: stateSnapshot.currentState,
      error: error.message,
      details: (error as any)?.details ?? null,
      hint: (error as any)?.hint ?? null,
      code: (error as any)?.code ?? null,
    });
    return {
      attempted: true,
      progressed: false,
      reason: "crm_transition_rpc_failed",
      currentState: stateSnapshot.currentState,
      error: error.message,
    };
  }

  console.info("[zion-ai-sales-qualification] autoavanço concluído", {
    conversationId: args.conversationId,
    fromState: stateSnapshot.currentState,
    toState: "qualificacao",
  });

  return {
    attempted: true,
    progressed: true,
    reason: "crm_auto_progress_completed",
    previousState: stateSnapshot.currentState,
  };
}

async function maybeAutoProgressCrmToBudgetFromQuoteHandoffCanonical(args: {
  supabase: any;
  systemSupabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
  taskId: string;
  handoff: CommercialHandoffContext;
  generationAnchorMessageId?: string | null;
  recoveryBinding?: RecoveryWriteBinding;
}): Promise<CrmAutoProgressResult> {
  if (args.handoff.taskType !== "commercial_quote_request") {
    console.info("[zion-ai-sales-handoff] crm auto progress skipped", {
      reason: "handoff_is_not_quote_request",
      taskId: args.taskId,
      taskType: args.handoff.taskType,
      conversationId: args.conversationId,
    });
    return {
      attempted: false,
      progressed: false,
      reason: "handoff_is_not_quote_request",
      skippedReason: "handoff_is_not_quote_request",
    };
  }

  if (!args.organizationId || !args.conversationId) {
    console.info("[zion-ai-sales-handoff] crm auto progress skipped", {
      reason: "missing_organization_or_conversation",
      taskId: args.taskId,
      taskType: args.handoff.taskType,
      conversationId: args.conversationId,
    });
    return {
      attempted: false,
      progressed: false,
      reason: "missing_organization_or_conversation",
      skippedReason: "missing_organization_or_conversation",
    };
  }

  const commercialOpportunityId = readCommercialOpportunityIdFromHandoff(args.handoff);

  if (!commercialOpportunityId) {
    console.info("[zion-ai-sales-handoff] crm auto progress skipped", {
      reason: "missing_commercial_opportunity_context",
      taskId: args.taskId,
      taskType: args.handoff.taskType,
      conversationId: args.conversationId,
    });
    return {
      attempted: false,
      progressed: false,
      reason: "missing_commercial_opportunity_context",
      skippedReason: "missing_commercial_opportunity_context",
    };
  }

  const handoffReasonDetails = buildCommercialHandoffReasonDetails(args.handoff);
  const handoffEvidenceSummary = summarizeCommercialHandoffEvidence(args.handoff);
  const evidenceMessageId = cleanText(args.generationAnchorMessageId) || null;

  if (
    args.recoveryBinding &&
    (
      !args.recoveryBinding.responseSetId ||
      !args.recoveryBinding.queueId ||
      !args.recoveryBinding.claimToken ||
      !args.recoveryBinding.leadId ||
      args.recoveryBinding.leadId !== args.leadId ||
      args.recoveryBinding.anchorMessageId !== evidenceMessageId
    )
  ) {
    throw new Error("P9_RECOVERY_BUDGET_BINDING_INVALID");
  }

  const stageSnapshot = await loadCanonicalCommercialOpportunityStage({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    commercialOpportunityId,
  });

  if (!stageSnapshot.ok) {
    return {
      attempted: false,
      progressed: false,
      reason: stageSnapshot.reason,
      skippedReason: stageSnapshot.reason,
    };
  }

  const currentStage = stageSnapshot.stage;

  if (!AUTO_PROGRESS_TO_ORCAMENTO_ALLOWED_FROM.has(currentStage)) {
    return {
      attempted: false,
      progressed: false,
      reason: "current_state_not_allowed",
      skippedReason: "current_state_not_allowed",
      currentState: currentStage,
    };
  }

  const transitionLegacyState = async (args2: {
    toState: "qualificacao" | "orcamento";
    reason: string;
    eventKey: string;
    previousState: string;
    failureReason:
      | "crm_transition_to_qualification_failed"
      | "crm_transition_to_budget_failed_after_qualification"
      | "crm_transition_rpc_failed";
  }) => {
    if (args.recoveryBinding) return null;

    const { error } = await transitionConversationStateAsInternalActor({
      supabase: args.supabase,
      conversationId: args.conversationId,
      toState: args2.toState,
      reason: args2.reason,
      actorType: "ai",
      source: "ai_sales_auto_progress",
      eventKey: args2.eventKey,
    });

    if (error) {
      console.warn("[zion-ai-sales-handoff] legacy transition failed", {
        reason: "legacy_transition_failed",
        taskId: args.taskId,
        conversationId: args.conversationId,
        commercialOpportunityId,
        previousState: args2.previousState,
        toState: args2.toState,
        error: error.message,
      });
      return {
        attempted: true,
        progressed: false,
        reason: args2.failureReason,
        previousState: args2.previousState,
        currentState: args2.previousState,
        error: error.message,
      } satisfies CrmAutoProgressResult;
    }

    return null;
  };

  const transitionCanonicalStage = async (args2: {
    targetStage: "qualificacao" | "orcamento";
    idempotencyKey: string;
    currentState: string;
    failureReason:
      | "canonical_transition_to_qualification_failed"
      | "canonical_transition_to_budget_failed_after_qualification"
      | "canonical_transition_to_budget_failed";
  }) => {
    const { error } = args.recoveryBinding
      ? await args.systemSupabase.rpc(
          "p9_10_4_d_transition_recovery_stage_by_system",
          {
            p_response_set_id: args.recoveryBinding.responseSetId,
            p_queue_id: args.recoveryBinding.queueId,
            p_claim_token: args.recoveryBinding.claimToken,
            p_organization_id: args.organizationId,
            p_store_id: args.storeId,
            p_conversation_id: args.conversationId,
            p_anchor_message_id: args.recoveryBinding.anchorMessageId,
            p_lead_id: args.recoveryBinding.leadId,
            p_commercial_opportunity_id: commercialOpportunityId,
            p_idempotency_key: args2.idempotencyKey,
            p_target_stage: args2.targetStage,
            p_reason_details: handoffReasonDetails,
            p_evidence_type: "commercial_handoff_task",
            p_evidence_message_id: evidenceMessageId,
            p_evidence_summary: handoffEvidenceSummary,
            p_source: "ai_sales_auto_progress",
          }
        )
      : await transitionCommercialOpportunityStageBySystem({
      supabase: args.systemSupabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      commercialOpportunityId,
      idempotencyKey: args2.idempotencyKey,
      targetStage: args2.targetStage,
      reasonDetails: handoffReasonDetails,
      evidenceType: "commercial_handoff_task",
      evidenceMessageId,
      evidenceSummary: handoffEvidenceSummary,
      source: "ai_sales_auto_progress",
    });

    if (error) {
      console.warn("[zion-ai-sales-handoff] canonical transition failed", {
        reason: "canonical_transition_failed",
        taskId: args.taskId,
        conversationId: args.conversationId,
        commercialOpportunityId,
        currentState: args2.currentState,
        targetStage: args2.targetStage,
        error: error.message,
      });
      return {
        attempted: true,
        progressed: false,
        reason: args2.failureReason,
        previousState: args2.currentState,
        currentState: args2.currentState,
        error: error.message,
      } satisfies CrmAutoProgressResult;
    }

    return null;
  };

  if (currentStage === "novo_lead") {
    const qualificationEventKey = buildAiSalesAutoProgressEventKey({
      taskId: args.taskId,
      step: "prepare_qualification",
    });
    const qualificationCanonicalFailure = await transitionCanonicalStage({
      targetStage: "qualificacao",
      idempotencyKey: qualificationEventKey,
      currentState: currentStage,
      failureReason: "canonical_transition_to_qualification_failed",
    });

    if (qualificationCanonicalFailure) {
      return qualificationCanonicalFailure;
    }

    const qualificationLegacyFailure = await transitionLegacyState({
      toState: "qualificacao",
      reason: "auto_progress_from_ai_sales_quote_request_prepare_qualification",
      eventKey: qualificationEventKey,
      previousState: currentStage,
      failureReason: "crm_transition_to_qualification_failed",
    });

    if (qualificationLegacyFailure) {
      return qualificationLegacyFailure;
    }

    const budgetEventKey = buildAiSalesAutoProgressEventKey({
      taskId: args.taskId,
      step: "prepare_budget",
    });
    const budgetCanonicalFailure = await transitionCanonicalStage({
      targetStage: "orcamento",
      idempotencyKey: budgetEventKey,
      currentState: "qualificacao",
      failureReason: "canonical_transition_to_budget_failed_after_qualification",
    });

    if (budgetCanonicalFailure) {
      return budgetCanonicalFailure;
    }

    const budgetLegacyFailure = await transitionLegacyState({
      toState: "orcamento",
      reason: "auto_progress_from_ai_sales_quote_request",
      eventKey: budgetEventKey,
      previousState: "qualificacao",
      failureReason: "crm_transition_to_budget_failed_after_qualification",
    });

    if (budgetLegacyFailure) {
      return budgetLegacyFailure;
    }

    return {
      attempted: true,
      progressed: true,
      reason: "crm_auto_progress_completed_via_qualification",
      previousState: currentStage,
      currentState: "orcamento",
    };
  }

  const budgetEventKey = buildAiSalesAutoProgressEventKey({
    taskId: args.taskId,
    step: currentStage === "qualificacao" ? "prepare_budget" : "budget_direct",
  });
  const budgetCanonicalFailure = await transitionCanonicalStage({
    targetStage: "orcamento",
    idempotencyKey: budgetEventKey,
    currentState: currentStage,
    failureReason: "canonical_transition_to_budget_failed",
  });

  if (budgetCanonicalFailure) {
    return budgetCanonicalFailure;
  }

  const budgetLegacyFailure = await transitionLegacyState({
    toState: "orcamento",
    reason: "auto_progress_from_ai_sales_quote_request",
    eventKey: budgetEventKey,
    previousState: currentStage,
    failureReason: "crm_transition_rpc_failed",
  });

  if (budgetLegacyFailure) {
    return budgetLegacyFailure;
  }

  return {
    attempted: true,
    progressed: true,
    reason: "crm_auto_progress_completed",
    previousState: currentStage,
    currentState: "orcamento",
  };
}

async function maybeAutoProgressCrmToQualificationFromSalesSignalCanonical(args: {
  supabase: any;
  systemSupabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
  lastCustomerMessage: string | null | undefined;
  commercialOpportunityId: string | null;
  generationAnchorMessageId: string | null;
  recoveryAuthority?: {
    responseSetId: string;
    queueId: string;
    claimToken: string;
    leadId: string;
    commercialOpportunityId: string;
  };
}): Promise<CrmAutoProgressResult> {
  if (!args.organizationId || !args.conversationId) {
    return {
      attempted: false,
      progressed: false,
      reason: "missing_organization_or_conversation",
      skippedReason: "missing_organization_or_conversation",
    };
  }

  if (!hasClearCommercialQualificationSignal(args.lastCustomerMessage)) {
    return {
      attempted: false,
      progressed: false,
      reason: "no_clear_commercial_signal",
      skippedReason: "no_clear_commercial_signal",
    };
  }

  const commercialOpportunityId = cleanText(args.commercialOpportunityId);
  const generationAnchorMessageId = cleanText(args.generationAnchorMessageId);

  if (!commercialOpportunityId || !generationAnchorMessageId) {
    console.info("[zion-ai-sales-qualification] auto progress skipped", {
      reason: "missing_commercial_opportunity_context",
      conversationId: args.conversationId,
    });
    return {
      attempted: false,
      progressed: false,
      reason: "missing_commercial_opportunity_context",
      skippedReason: "missing_commercial_opportunity_context",
    };
  }

  const stageSnapshot = await loadCanonicalCommercialOpportunityStage({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    commercialOpportunityId,
  });

  if (!stageSnapshot.ok) {
    return {
      attempted: false,
      progressed: false,
      reason: stageSnapshot.reason,
      skippedReason: stageSnapshot.reason,
    };
  }

  const currentStage = stageSnapshot.stage;

  if (AUTO_PROGRESS_TO_QUALIFICACAO_BLOCKED.has(currentStage)) {
    return {
      attempted: false,
      progressed: false,
      reason: "current_state_blocked",
      skippedReason: "current_state_blocked",
      currentState: currentStage,
    };
  }

  if (!AUTO_PROGRESS_TO_QUALIFICACAO_ALLOWED_FROM.has(currentStage)) {
    return {
      attempted: false,
      progressed: false,
      reason: "current_state_not_allowed",
      skippedReason: "current_state_not_allowed",
      currentState: currentStage,
    };
  }

  const qualificationSignalEventKey = buildAiSalesSignalProgressEventKey({
    generationAnchorMessageId,
    targetStage: "qualificacao",
  });
  const canonicalTransition = args.recoveryAuthority
    ? await args.systemSupabase.rpc("p9_10_4_d_transition_recovery_stage_by_system", {
        p_response_set_id: args.recoveryAuthority.responseSetId,
        p_queue_id: args.recoveryAuthority.queueId,
        p_claim_token: args.recoveryAuthority.claimToken,
        p_organization_id: args.organizationId,
        p_store_id: args.storeId,
        p_conversation_id: args.conversationId,
        p_anchor_message_id: generationAnchorMessageId,
        p_lead_id: args.recoveryAuthority.leadId,
        p_commercial_opportunity_id: commercialOpportunityId,
        p_idempotency_key: qualificationSignalEventKey,
        p_target_stage: "qualificacao",
        p_reason_details: "clear_customer_qualification_signal_detected",
        p_evidence_type: "incoming_customer_message",
        p_evidence_message_id: generationAnchorMessageId,
        p_evidence_summary: "Mensagem do cliente contém sinal comercial claro para qualificação.",
        p_source: "ai_sales_auto_progress",
      })
    : await transitionCommercialOpportunityStageBySystem({
      supabase: args.systemSupabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      commercialOpportunityId,
      idempotencyKey: qualificationSignalEventKey,
      targetStage: "qualificacao",
      reasonDetails: "clear_customer_qualification_signal_detected",
      evidenceType: "incoming_customer_message",
      evidenceMessageId: generationAnchorMessageId,
      evidenceSummary:
        "Mensagem do cliente contém sinal comercial claro para qualificação.",
      source: "ai_sales_auto_progress",
    });
  const canonicalError = canonicalTransition.error;

  if (canonicalError) {
    console.warn("[zion-ai-sales-qualification] canonical transition failed", {
      reason: "canonical_transition_failed",
      conversationId: args.conversationId,
      commercialOpportunityId,
      generationAnchorMessageId,
      currentState: currentStage,
      error: canonicalError.message,
    });
    return {
      attempted: true,
      progressed: false,
      reason: "canonical_transition_to_qualification_failed",
      currentState: currentStage,
      error: canonicalError.message,
    };
  }

  const { error: legacyError } = args.recoveryAuthority
    ? { error: null }
    : await transitionConversationStateAsInternalActor({
    supabase: args.supabase,
    conversationId: args.conversationId,
    toState: "qualificacao",
    reason: "auto_progress_from_ai_sales_qualification_signal",
    actorType: "ai",
    source: "ai_sales_auto_progress",
  });

  if (legacyError) {
    console.warn("[zion-ai-sales-qualification] legacy transition failed", {
      reason: "legacy_transition_failed",
      conversationId: args.conversationId,
      commercialOpportunityId,
      generationAnchorMessageId,
      currentState: currentStage,
      error: legacyError.message,
    });
    return {
      attempted: true,
      progressed: false,
      reason: "crm_transition_rpc_failed",
      currentState: currentStage,
      error: legacyError.message,
    };
  }

  return {
    attempted: true,
    progressed: true,
    reason: "crm_auto_progress_completed",
    previousState: currentStage,
  };
}

function isCustomerIncomingMessage(row: MessageBoundaryRow): boolean {
  return (
    normalizeText(row.sender) === "user" &&
    normalizeText(row.direction) === "incoming"
  );
}

function isAiOutgoingMessage(row: MessageBoundaryRow): boolean {
  const sender = normalizeText(row.sender);

  return (
    sender.includes("ai") ||
    sender.includes("assistant") ||
    sender.includes("bot")
  );
}

function compareIsoDates(a: string | null, b: string | null): number {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;

  const aTime = Date.parse(a);
  const bTime = Date.parse(b);

  if (!Number.isFinite(aTime) && !Number.isFinite(bTime)) return 0;
  if (!Number.isFinite(aTime)) return -1;
  if (!Number.isFinite(bTime)) return 1;

  return aTime - bTime;
}

async function loadConversationMessageBoundaryState(args: {
  supabase: any;
  conversationId: string;
}): Promise<ConversationMessageBoundaryState> {
  const { supabase, conversationId } = args;

  const { data, error } = await supabase
    .from("messages")
    .select("id, sender, direction, content, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) {
    throw new Error(
      `Falha ao verificar mensagens recentes da conversa: ${error.message}`
    );
  }

  const rows = Array.isArray(data) ? (data as MessageBoundaryRow[]) : [];
  const lastIncomingCustomerMessage =
    rows.find(isCustomerIncomingMessage) || null;
  const lastAiMessage = rows.find(isAiOutgoingMessage) || null;

  return {
    lastIncomingCustomerMessageId: lastIncomingCustomerMessage?.id || null,
    lastIncomingCustomerMessageAt:
      lastIncomingCustomerMessage?.created_at || null,
    lastIncomingCustomerMessageContent:
      lastIncomingCustomerMessage?.content || null,
    lastAiMessageId: lastAiMessage?.id || null,
    lastAiMessageAt: lastAiMessage?.created_at || null,
  };
}

function hasAiReplyAfterLatestCustomerMessage(
  state: ConversationMessageBoundaryState
): boolean {
  if (!state.lastIncomingCustomerMessageAt || !state.lastAiMessageAt) {
    return false;
  }

  return (
    compareIsoDates(
      state.lastAiMessageAt,
      state.lastIncomingCustomerMessageAt
    ) > 0
  );
}

async function loadAnchoredIncomingCustomerMessage(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  messageId: string;
}): Promise<CustomerIncomingMessageRow | null> {
  const { data, error } = await args.supabase
    .from("messages")
    .select(
      "id, organization_id, store_id, conversation_id, sender, direction, content, created_at"
    )
    .eq("id", args.messageId)
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .eq("conversation_id", args.conversationId)
    .eq("sender", "user")
    .eq("direction", "incoming")
    .maybeSingle();

  if (error) {
    throw new Error(
      `Falha ao carregar a mensagem-ancora do cliente: ${error.message}`
    );
  }

  const row =
    data && typeof data === "object" ? (data as CustomerIncomingMessageRow) : null;

  if (!row || cleanText(row.content) == null) {
    return null;
  }

  return row;
}

type CustomerContractAcceptanceFlowDeps = {
  detectStrongCustomerContractAcceptance: typeof detectStrongCustomerContractAcceptance;
  findEligibleSentContractForCustomerAcceptance: typeof findEligibleSentContractForCustomerAcceptance;
  signSalesContractAsCustomer: typeof signSalesContractAsCustomer;
  buildCustomerContractAcceptanceConfirmationText: typeof buildCustomerContractAcceptanceConfirmationText;
  sendAiPanelMessage: typeof sendAiPanelMessage;
  loadConversationMessageBoundaryState: typeof loadConversationMessageBoundaryState;
};

function buildCustomerContractAcceptanceContext(args: {
  contractId: string;
  contractNumber: string | null;
  matchedBy: string;
  triggerMessageId: string;
  triggerMessageContent: string;
  partialSuccess: boolean;
  confirmationPersisted: boolean;
  confirmationStatus: "suppressed" | "failed" | "sent";
  confirmationReason: string | null;
  confirmationErrorMessage?: string;
  acceptanceOutcome?: string | null;
  replayed?: boolean;
  reconciled?: boolean;
  signatureId?: string | null;
  contractStatus?: string | null;
  versionStatus?: string | null;
  sideEffects?: {
    businessEvent: "completed" | "failed" | "skipped";
    documentReview: "completed" | "failed" | "skipped";
  } | null;
}) {
  return {
    flow: "customer_contract_text_acceptance",
    partialSuccess: args.partialSuccess,
    contractAccepted: true,
    confirmationPersisted: args.confirmationPersisted,
    confirmationStatus: args.confirmationStatus,
    confirmationReason: args.confirmationReason,
    ...(args.confirmationErrorMessage
      ? { confirmationErrorMessage: args.confirmationErrorMessage }
      : {}),
    contractId: args.contractId,
    contractNumber: args.contractNumber,
    matchedBy: args.matchedBy,
    ...(args.acceptanceOutcome ? { acceptanceOutcome: args.acceptanceOutcome } : {}),
    ...(typeof args.replayed === "boolean" ? { replayed: args.replayed } : {}),
    ...(typeof args.reconciled === "boolean" ? { reconciled: args.reconciled } : {}),
    ...(args.signatureId ? { signatureId: args.signatureId } : {}),
    ...(args.contractStatus ? { contractStatus: args.contractStatus } : {}),
    ...(args.versionStatus ? { versionStatus: args.versionStatus } : {}),
    ...(args.sideEffects ? { sideEffects: args.sideEffects } : {}),
    triggerMessageId: args.triggerMessageId,
    triggerMessageContent: args.triggerMessageContent,
  };
}

function normalizeConfirmedPanelMessageId(messageId: string | null | undefined) {
  const confirmedMessageId = String(messageId || "").trim();
  return confirmedMessageId || null;
}

function buildAiReplySupersededResult(aiText?: string): Extract<
  GenerateAndSaveAiSalesReplyResult,
  { ok: false }
> {
  return {
    ok: false,
    error: AI_REPLY_SUPERSEDED_BY_NEWER_CUSTOMER_MESSAGE,
    message:
      "Entrou mensagem mais nova do cliente durante a geracao. Ignorando esta resposta antiga.",
    ...(aiText ? { aiText } : {}),
  };
}

async function ensureBoundaryStillMatchesAnchor(args: {
  deps: CustomerContractAcceptanceFlowDeps;
  supabase: any;
  conversationId: string;
  anchorMessageId: string;
  aiText?: string;
}): Promise<Extract<GenerateAndSaveAiSalesReplyResult, { ok: false }> | null> {
  const boundary = await args.deps.loadConversationMessageBoundaryState({
    supabase: args.supabase,
    conversationId: args.conversationId,
  });

  if (boundary.lastIncomingCustomerMessageId !== args.anchorMessageId) {
    return buildAiReplySupersededResult(args.aiText);
  }

  return null;
}

export async function tryHandleCustomerContractAcceptance(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
  anchorMessageId: string;
}, deps?: Partial<CustomerContractAcceptanceFlowDeps>): Promise<GenerateAndSaveAiSalesReplyResult | null> {
  const resolvedDeps: CustomerContractAcceptanceFlowDeps = {
    detectStrongCustomerContractAcceptance,
    findEligibleSentContractForCustomerAcceptance,
    signSalesContractAsCustomer,
    buildCustomerContractAcceptanceConfirmationText,
    sendAiPanelMessage,
    loadConversationMessageBoundaryState,
    ...deps,
  };

  const anchoredCustomerMessage = await loadAnchoredIncomingCustomerMessage({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    messageId: args.anchorMessageId,
  });

  if (!anchoredCustomerMessage) {
    return {
      ok: false,
      error: "INVALID_GENERATION_ANCHOR_MESSAGE",
      message:
        "A mensagem-ancora explicita nao e elegivel como mensagem de cliente para a geracao comercial.",
    };
  }

  const acceptanceText = cleanText(anchoredCustomerMessage.content);

  if (!acceptanceText) {
    return {
      ok: false,
      error: "INVALID_GENERATION_ANCHOR_MESSAGE",
      message:
        "A mensagem-ancora explicita nao e elegivel como mensagem de cliente para a geracao comercial.",
    };
  }

  if (!resolvedDeps.detectStrongCustomerContractAcceptance(acceptanceText)) {
    return null;
  }

  const eligibleContract =
    await resolvedDeps.findEligibleSentContractForCustomerAcceptance({
      supabase: args.supabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      leadId: args.leadId,
      anchorMessageId: anchoredCustomerMessage.id,
      allowLeadFallback: false,
    });

  if (eligibleContract.outcome === "single") {
    const supersededBeforeSign = await ensureBoundaryStillMatchesAnchor({
      deps: resolvedDeps,
      supabase: args.supabase,
      conversationId: args.conversationId,
      anchorMessageId: anchoredCustomerMessage.id,
    });

    if (supersededBeforeSign) {
      return supersededBeforeSign;
    }

    const acceptanceResult = await resolvedDeps.signSalesContractAsCustomer({
      scope: eligibleContract.scope,
      expectedAnchorMessageId: anchoredCustomerMessage.id,
      acceptanceText,
      metadataSource: "sales_ai_conversation_customer_acceptance_v1",
      metadata: {
        accepted_via: "conversation_text",
        channel: "conversation",
        conversation_id: args.conversationId,
        lead_id: args.leadId,
        trigger_message_id: anchoredCustomerMessage.id,
        trigger_message_content: acceptanceText,
        contract_number: eligibleContract.contractNumber,
        matched_by: eligibleContract.matchedBy,
      },
    });

    const aiText = resolvedDeps.buildCustomerContractAcceptanceConfirmationText();
    const supersededBeforeSend = await ensureBoundaryStillMatchesAnchor({
      deps: resolvedDeps,
      supabase: args.supabase,
      conversationId: args.conversationId,
      anchorMessageId: anchoredCustomerMessage.id,
      aiText,
    });

    if (supersededBeforeSend) {
      return supersededBeforeSend;
    }

    let messageId: string | null = null;

    try {
        messageId = await resolvedDeps.sendAiPanelMessage({
        supabase: args.supabase,
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        aiText,
      });
    } catch (sendError: any) {
      return {
        ok: false,
        error: "PANEL_SEND_MESSAGE_FAILED",
        message: sendError?.message || "Falha ao enviar resposta da IA.",
        aiText,
        context: buildCustomerContractAcceptanceContext({
          contractId: eligibleContract.contractId,
          contractNumber: eligibleContract.contractNumber,
          matchedBy: eligibleContract.matchedBy,
          acceptanceOutcome: acceptanceResult.outcome,
          replayed: acceptanceResult.replayed,
          reconciled: acceptanceResult.reconciled,
          signatureId: acceptanceResult.signatureId,
          contractStatus: acceptanceResult.contractStatus,
          versionStatus: acceptanceResult.versionStatus,
          sideEffects: acceptanceResult.sideEffects || null,
          triggerMessageId: anchoredCustomerMessage.id,
          triggerMessageContent: acceptanceText,
          partialSuccess: true,
          confirmationPersisted: false,
          confirmationStatus: "failed",
          confirmationReason: "PANEL_SEND_MESSAGE_FAILED",
          confirmationErrorMessage:
            sendError?.message || "Falha ao enviar resposta da IA.",
        }),
      };
    }

    messageId = normalizeConfirmedPanelMessageId(messageId);

    if (!messageId) {
      return {
        ok: false,
        error: "PANEL_SEND_MESSAGE_FAILED",
        message: "PANEL_SEND_MESSAGE_NOT_CONFIRMED",
        aiText,
        context: buildCustomerContractAcceptanceContext({
          contractId: eligibleContract.contractId,
          contractNumber: eligibleContract.contractNumber,
          matchedBy: eligibleContract.matchedBy,
          acceptanceOutcome: acceptanceResult.outcome,
          replayed: acceptanceResult.replayed,
          reconciled: acceptanceResult.reconciled,
          signatureId: acceptanceResult.signatureId,
          contractStatus: acceptanceResult.contractStatus,
          versionStatus: acceptanceResult.versionStatus,
          sideEffects: acceptanceResult.sideEffects || null,
          triggerMessageId: anchoredCustomerMessage.id,
          triggerMessageContent: acceptanceText,
          partialSuccess: true,
          confirmationPersisted: false,
          confirmationStatus: "failed",
          confirmationReason: "PANEL_SEND_MESSAGE_FAILED",
          confirmationErrorMessage: "PANEL_SEND_MESSAGE_NOT_CONFIRMED",
        }),
      };
    }

    return {
      ok: true,
      aiText,
      context: buildCustomerContractAcceptanceContext({
        contractId: eligibleContract.contractId,
        contractNumber: eligibleContract.contractNumber,
        matchedBy: eligibleContract.matchedBy,
        acceptanceOutcome: acceptanceResult.outcome,
        replayed: acceptanceResult.replayed,
        reconciled: acceptanceResult.reconciled,
        signatureId: acceptanceResult.signatureId,
        contractStatus: acceptanceResult.contractStatus,
        versionStatus: acceptanceResult.versionStatus,
        sideEffects: acceptanceResult.sideEffects || null,
        triggerMessageId: anchoredCustomerMessage.id,
        triggerMessageContent: acceptanceText,
        partialSuccess: false,
        confirmationPersisted: true,
        confirmationStatus: "sent",
        confirmationReason: null,
      }),
      usage: null,
      persisted: true,
      messageId,
    };
  }

  if (eligibleContract.outcome === "multiple") {
    const aiText =
      "Recebi seu aceite. Como encontrei mais de um contrato enviado em aberto para voce, preciso que a loja confirme qual deles seguir antes de registrar formalmente.";
    const supersededBeforeSend = await ensureBoundaryStillMatchesAnchor({
      deps: resolvedDeps,
      supabase: args.supabase,
      conversationId: args.conversationId,
      anchorMessageId: anchoredCustomerMessage.id,
      aiText,
    });

    if (supersededBeforeSend) {
      return supersededBeforeSend;
    }

    let messageId: string | null = null;

    try {
      messageId = await resolvedDeps.sendAiPanelMessage({
        supabase: args.supabase,
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        aiText,
      });
    } catch (sendError: any) {
      return {
        ok: false,
        error: "PANEL_SEND_MESSAGE_FAILED",
        message: sendError?.message || "Falha ao enviar resposta da IA.",
        aiText,
      };
    }

    messageId = normalizeConfirmedPanelMessageId(messageId);

    if (!messageId) {
      return {
        ok: false,
        error: "PANEL_SEND_MESSAGE_FAILED",
        message: "PANEL_SEND_MESSAGE_NOT_CONFIRMED",
        aiText,
      };
    }

    return {
      ok: true,
      aiText,
      context: {
        flow: "customer_contract_text_acceptance_ambiguous",
        candidateCount: eligibleContract.candidateCount,
        candidates: eligibleContract.candidates,
        matchedBy: eligibleContract.matchedBy,
        triggerMessageId: anchoredCustomerMessage.id,
        triggerMessageContent: acceptanceText,
      },
      usage: null,
      persisted: true,
      messageId,
    };
  }

  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isRealWhatsappIncomingMessage(row: ConversationChannelMessageRow): boolean {
  if (String(row.sender || "").trim() !== "user") {
    return false;
  }

  if (String(row.direction || "").trim() !== "incoming") {
    return false;
  }

  const metadata = isRecord(row.metadata) ? row.metadata : null;
  if (!metadata) {
    return false;
  }

  return (
    String(metadata.source || "").trim() === "meta_whatsapp_webhook" &&
    String(metadata.channel || "").trim() === "whatsapp" &&
    String(metadata.external_channel || "").trim() === "whatsapp"
  );
}

async function conversationHasRecentRealWhatsappIncomingMessage(args: {
  supabase: any;
  conversationId: string;
}): Promise<boolean> {
  const { data, error } = await args.supabase
    .from("messages")
    .select("id, sender, direction, created_at, metadata")
    .eq("conversation_id", args.conversationId)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) {
    throw new Error(
      `Falha ao verificar origem WhatsApp da conversa: ${error.message}`
    );
  }

  const rows = Array.isArray(data) ? (data as ConversationChannelMessageRow[]) : [];
  return rows.some(isRealWhatsappIncomingMessage);
}

async function hasActiveWhatsappIntegration(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
}): Promise<boolean> {
  const { data, error } = await args.supabase
    .from("external_integrations")
    .select("id")
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .eq("provider", "whatsapp")
    .eq("is_active", true)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(
      `Falha ao verificar integracao WhatsApp ativa: ${error.message}`
    );
  }

  return Boolean(data && typeof data === "object" && "id" in data && data.id);
}

async function isRealWhatsappConversation(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
}): Promise<boolean> {
  const [hasRecentIncomingWhatsappMessage, hasWhatsappIntegration] =
    await Promise.all([
      conversationHasRecentRealWhatsappIncomingMessage({
        supabase: args.supabase,
        conversationId: args.conversationId,
      }),
      hasActiveWhatsappIntegration({
        supabase: args.supabase,
        organizationId: args.organizationId,
        storeId: args.storeId,
      }),
    ]);

  return hasRecentIncomingWhatsappMessage && hasWhatsappIntegration;
}

function buildCustomerCatalogDocumentActionKey(args: {
  anchorMessageId: string;
  importFileId: string;
}) {
  return `ai_sales_customer_catalog:${args.anchorMessageId}:${args.importFileId}`;
}

export async function persistCustomerCatalogDocumentActions(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  anchorMessageId: string;
  actions: CustomerCatalogDocumentAction[];
  sendExternal: boolean;
}) {
  if (args.actions.length === 0) {
    return {
      inserted: 0,
      deduped: 0,
    };
  }

  for (const action of args.actions) {
    if (
      action.organizationId !== args.organizationId ||
      action.storeId !== args.storeId
    ) {
      throw new Error("CUSTOMER_CATALOG_DOCUMENT_SCOPE_MISMATCH");
    }
  }

  const { data: existingRows, error: existingRowsError } = await args.supabase
    .from("messages")
    .select("id, metadata")
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .eq("conversation_id", args.conversationId)
    .eq("sender", "ai")
    .eq("direction", "outgoing")
    .eq("message_type", "document")
    .order("created_at", { ascending: false })
    .limit(100);

  if (existingRowsError) {
    throw new Error(
      `CUSTOMER_CATALOG_DOCUMENT_DEDUPE_LOOKUP_FAILED: ${existingRowsError.message}`,
    );
  }

  const existingKeys = new Set(
    (Array.isArray(existingRows) ? existingRows : [])
      .map((row: { metadata?: unknown }) => {
        const metadata = isRecord(row?.metadata) ? row.metadata : null;
        return String(metadata?.["customer_catalog_action_key"] || "").trim();
      })
      .filter(Boolean),
  );

  let inserted = 0;
  let deduped = 0;

  for (const action of args.actions) {
    const actionKey = buildCustomerCatalogDocumentActionKey({
      anchorMessageId: args.anchorMessageId,
      importFileId: action.importFileId,
    });

    if (existingKeys.has(actionKey)) {
      deduped += 1;
      continue;
    }

    const metadata: Record<string, unknown> = {
      source: "ai_sales_customer_catalog",
      media_purpose: "customer_catalog_document",
      customer_catalog_document_action: true,
      customer_catalog_action_key: actionKey,
      customer_catalog_import_file_id: action.importFileId,
      catalog_sort_order: action.sortOrder,
      storage_bucket: action.storageBucket,
      storage_path: action.storagePath,
      original_file_name: action.originalFileName,
      mime_type: action.mimeType,
      file_extension: action.extension,
      generated_by: "ai_sales",
      auto_sent: true,
      reason: action.reason,
      source_message_id: args.anchorMessageId,
      ...(args.sendExternal
        ? {
            channel: "whatsapp",
            external_channel: "whatsapp",
            send_external: true,
            outbound_origin: "ai_sales_customer_catalog_document",
            whatsapp_detected_from_conversation: true,
          }
        : {}),
    };

    const { error: insertError } = await args.supabase.rpc("insert_message", {
      p_conversation_id: args.conversationId,
      p_sender: "ai",
      p_direction: "outgoing",
      p_message_type: "document",
      p_content: action.caption,
      p_external_message_id: null,
      p_media_url: action.storagePath,
      p_metadata: metadata,
    });

    if (insertError) {
      throw new Error(
        `CUSTOMER_CATALOG_DOCUMENT_INSERT_FAILED: ${insertError.message}`,
      );
    }

    existingKeys.add(actionKey);
    inserted += 1;
  }

  return {
    inserted,
    deduped,
  };
}

async function insertAiWhatsappMessage(args: {
  supabase: any;
  conversationId: string;
  aiText: string;
  metadata: Record<string, unknown>;
}) {
  const metadata = {
    source: "ai_sales_reply",
    channel: "whatsapp",
    external_channel: "whatsapp",
    send_external: true,
    outbound_origin: "ai_sales_reply",
    whatsapp_detected_from_conversation: true,
    ...args.metadata,
  };

  const { data, error } = await args.supabase.rpc("insert_message", {
    p_conversation_id: args.conversationId,
    p_sender: "ai",
    p_direction: "outgoing",
    p_message_type: "text",
    p_content: args.aiText,
    p_external_message_id: null,
    p_media_url: null,
    p_metadata: metadata,
  });

  if (error) {
    throw new Error(error.message);
  }

  const row = Array.isArray(data) ? data[0] : data;
  return row?.id || null;
}

type SalesAiReplySetRow = {
  response_set_id: string;
  text_message_id: string;
  document_message_ids: string[];
  photo_message_id: string | null;
  request_fingerprint: string;
  replayed?: boolean;
  payload?: Record<string, unknown> | null;
  materialization_state?: string;
};

export async function materializeSalesAiReplySet(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string;
  anchorMessageId: string;
  commercialOpportunityId: string | null;
  aiText: string;
  outboundKind: "reactive_ai_reply" | "stop_contact_ack";
  externalAuthorized: boolean;
  documentActions: CustomerCatalogDocumentAction[];
  photoAction: CatalogPhotoAction | null;
  crossSellSuggestions?: CrossSellSuggestionIncluded[];
  operationalFollowUpDecision?: OperationalFollowUpDecision | null;
  lastCustomerMessageAt?: string | null;
  lastAiMessageAt?: string | null;
  postCommitRecoveryPayload?: Record<string, unknown> | null;
  workerClaim?: SalesAiWorkerClaimContext;
}) : Promise<SalesAiReplySetRow> {
  const workerClaim = args.workerClaim;
  if (
    workerClaim &&
    (!["inbox", "ai_run_queue"].includes(workerClaim.kind) ||
      !UUID_PATTERN.test(workerClaim.id) ||
      !UUID_PATTERN.test(workerClaim.token))
  ) {
    throw new Error("SALES_AI_WORKER_CLAIM_INVALID");
  }

  const { data, error } = await args.supabase.rpc(
    workerClaim
      ? "materialize_sales_ai_reply_set_by_worker_by_system"
      : "materialize_sales_ai_reply_set_by_system",
    {
      p_organization_id: args.organizationId,
      p_store_id: args.storeId,
      p_conversation_id: args.conversationId,
      p_lead_id: args.leadId,
      p_anchor_message_id: args.anchorMessageId,
      p_commercial_opportunity_id: args.commercialOpportunityId,
      p_ai_text: args.aiText,
      p_outbound_kind: args.outboundKind,
      p_external_authorized: args.externalAuthorized,
      ...(workerClaim
        ? {
            p_claim_kind: workerClaim.kind,
            p_claim_id: workerClaim.id,
            p_claim_token: workerClaim.token,
          }
        : {}),
      p_document_actions: args.documentActions.map((action) => ({
        import_file_id: action.importFileId,
        sort_order: action.sortOrder,
        caption: action.caption,
      })),
      p_photo_action: args.photoAction
        ? {
            target_type: args.photoAction.targetType,
            ...(args.photoAction.targetType === "pool"
              ? { pool_id: args.photoAction.poolId }
              : { catalog_item_id: args.photoAction.catalogItemId }),
            caption: args.photoAction.caption,
          }
        : null,
      p_payload: {
        source: "generate-and-save-ai-sales-reply",
        response_kind: "sales_ai_reply_set",
        cross_sell_suggestions: args.crossSellSuggestions || [],
        operational_follow_up_decision:
          args.operationalFollowUpDecision || { kind: "none", reason: "none" },
        last_customer_message_at: args.lastCustomerMessageAt || null,
        last_ai_message_at: args.lastAiMessageAt || null,
        post_commit_recovery: args.postCommitRecoveryPayload || null,
      },
    },
  );

  if (error) {
    throw new SalesAiPersistenceError(
      "SALES_AI_REPLY_SET_MATERIALIZATION_FAILED",
      createSalesAiErrorDiagnostic(
        "materialize_sales_ai_reply_set_by_system",
        error,
      ),
    );
  }

  if (Array.isArray(data) && data.length !== 1) {
    throw new Error("SALES_AI_REPLY_SET_MATERIALIZATION_NOT_CONFIRMED");
  }

  const row = (Array.isArray(data) ? data[0] : data) as SalesAiReplySetRow | null;
  if (
    !row ||
    typeof row.response_set_id !== "string" ||
    typeof row.text_message_id !== "string" ||
    !Array.isArray(row.document_message_ids) ||
    typeof row.request_fingerprint !== "string"
  ) {
    throw new Error("SALES_AI_REPLY_SET_MATERIALIZATION_NOT_CONFIRMED");
  }

  return row;
}

async function readSalesAiReplySetByAnchor(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  anchorMessageId: string;
}): Promise<SalesAiReplySetRow | null> {
  const { data, error } = await args.supabase.rpc(
    "read_sales_ai_reply_set_by_anchor",
    {
      p_organization_id: args.organizationId,
      p_store_id: args.storeId,
      p_conversation_id: args.conversationId,
      p_anchor_message_id: args.anchorMessageId,
    },
  );

  if (error) {
    throw new Error(`SALES_AI_REPLY_SET_READ_FAILED: ${error.message}`);
  }

  const row = (Array.isArray(data) ? data[0] : data) as SalesAiReplySetRow | null;
  return row && row.materialization_state === "confirmed" ? row : null;
}

function normalizePersistedOperationalFollowUpDecision(
  value: unknown,
): OperationalFollowUpDecision | null {
  if (!isRecord(value)) return null;

  const kind = value.kind;
  const reason = value.reason;
  if (
    kind !== "none" &&
    kind !== "schedule_resume" &&
    kind !== "soft_pause" &&
    kind !== "stop_contact"
  ) {
    return null;
  }
  if (
    reason !== "customer_requested_tomorrow" &&
    reason !== "customer_requested_next_week" &&
    reason !== "customer_requested_next_month" &&
    reason !== "customer_thinking" &&
    reason !== "customer_not_interested" &&
    reason !== "customer_hard_stop" &&
    reason !== "customer_requested_stop" &&
    reason !== "unclear_pause" &&
    reason !== "none"
  ) {
    return null;
  }

  return {
    kind,
    reason: reason === "customer_requested_stop" ? "customer_hard_stop" : reason,
    ...(typeof value.timingLabel === "string" || value.timingLabel === null
      ? { timingLabel: value.timingLabel }
      : {}),
    ...(typeof value.requestedTiming === "string" || value.requestedTiming === null
      ? { requestedTiming: value.requestedTiming }
      : {}),
  };
}

export async function reconcileConfirmedSalesAiReplySetPostCommitEffects(args: {
  supabase: any;
  canonicalScope: Awaited<
    ReturnType<typeof resolveConversationAiWindowStateScope>
  >;
  leadId: string | null;
  systemSupabase: any;
  row: SalesAiReplySetRow;
  organizationId: string;
  storeId: string;
  conversationId: string;
  anchorMessageId: string;
  expectedResponseSetId?: string;
  workerClaim?: SalesAiWorkerClaimContext;
}) {
  if (args.expectedResponseSetId && args.row.response_set_id !== args.expectedResponseSetId) {
    return { status: "stale" as const, complete: true };
  }
  const isRecovery = args.expectedResponseSetId !== undefined;

  if (isRecovery) {
    if (!args.expectedResponseSetId ||
        !UUID_PATTERN.test(args.expectedResponseSetId) ||
        args.workerClaim?.kind !== "ai_run_queue" ||
        !UUID_PATTERN.test(args.workerClaim.id) ||
        !UUID_PATTERN.test(args.workerClaim.token) ||
        !args.leadId ||
        !UUID_PATTERN.test(args.leadId)) {
      throw new Error("P9_RECOVERY_WORKER_BINDING_REQUIRED");
    }
  } else if (args.workerClaim) {
    throw new Error("P9_REPLAY_UNEXPECTED_WORKER_CLAIM");
  }

  const payload = isRecord(args.row.payload) ? args.row.payload : {};
  const callerPayload = isRecord(payload.caller_payload)
    ? payload.caller_payload
    : {};
  const suggestions = normalizeCrossSellSuggestionsActuallyIncluded(
    callerPayload.cross_sell_suggestions,
  );
  const persistedDecision = normalizePersistedOperationalFollowUpDecision(
    callerPayload.operational_follow_up_decision,
  );
  const persistedLastCustomerMessageAt =
    typeof callerPayload.last_customer_message_at === "string"
      ? callerPayload.last_customer_message_at
      : null;
  const persistedLastAiMessageAt =
    typeof callerPayload.last_ai_message_at === "string"
      ? callerPayload.last_ai_message_at
      : null;
  const operationalFollowUpDecisionRecovery = {
    attempted: false,
    recovered: false,
    failed: false,
  };
  let complete = true;

  if (persistedDecision && persistedDecision.kind !== "none") {
    operationalFollowUpDecisionRecovery.attempted = true;
    try {
      if (!(await recoveryWriteStillAuthorized({
        supabase: args.workerClaim ? args.systemSupabase : args.supabase,
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        workerClaim: args.workerClaim,
      }))) {
        return { status: "deferred" as const, complete: false };
      }
      await persistOperationalFollowUpDecision({
        supabase: args.workerClaim
          ? args.systemSupabase
          : args.supabase,
        canonicalScope: args.canonicalScope,
        leadId: args.leadId,
        decision: persistedDecision,
        anchorMessageId: args.anchorMessageId,
        lastCustomerMessageAt: persistedLastCustomerMessageAt,
        lastAiMessageAt: persistedLastAiMessageAt,
        ...(args.workerClaim
            ? {
              recoveryResponseSetId: args.row.response_set_id,
              recoveryBinding: {
                responseSetId: args.row.response_set_id,
                queueId: args.workerClaim.id,
                claimToken: args.workerClaim.token,
                anchorMessageId: args.anchorMessageId,
                leadId: args.leadId,
              },
            }
          : {}),
      });
      operationalFollowUpDecisionRecovery.recovered = true;
    } catch (error: unknown) {
      complete = false;
      operationalFollowUpDecisionRecovery.failed = true;
      console.warn("[zion-ai-sales-reply] Replay operational follow-up failed", {
        responseSetId: args.row.response_set_id,
        error: error instanceof Error ? error.message : String(error || ""),
      });
    }
  }

  try {
    if (!(await recoveryWriteStillAuthorized({
      supabase: args.workerClaim ? args.systemSupabase : args.supabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      workerClaim: args.workerClaim,
    }))) {
      return { status: "deferred" as const, complete: false };
    }
    const crossSellSuggestionLedger = await recordIncludedCrossSellSuggestionsBySystem({
      systemSupabase: args.systemSupabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      commercialOpportunityId:
        typeof payload.commercial_opportunity_id === "string"
          ? payload.commercial_opportunity_id
          : null,
      conversationId: args.conversationId,
      suggestionMessageId: args.row.text_message_id,
      sourceMessageId: args.anchorMessageId,
      suggestions,
      ...(args.workerClaim
          ? {
            recoveryResponseSetId: args.row.response_set_id,
            recoveryBinding: {
              responseSetId: args.row.response_set_id,
              queueId: args.workerClaim.id,
              claimToken: args.workerClaim.token,
              anchorMessageId: args.anchorMessageId,
              leadId: args.leadId,
            },
          }
        : {}),
    });
    if (crossSellSuggestionLedger.failed > 0) complete = false;

    const postCommitRecovery = isRecord(callerPayload.post_commit_recovery)
      ? callerPayload.post_commit_recovery
      : {};
    const hasDurablePostCommitRecovery = isRecord(
      callerPayload.post_commit_recovery,
    );
    const persistedCommercialMemoryPromotion = isRecord(
      postCommitRecovery.commercial_memory_promotion,
    )
      ? postCommitRecovery.commercial_memory_promotion
      : null;
    if (persistedCommercialMemoryPromotion) {
      const promotionOrganizationId = String(
        persistedCommercialMemoryPromotion.organization_id || "",
      ).trim();
      const promotionStoreId = String(
        persistedCommercialMemoryPromotion.store_id || "",
      ).trim();
      const promotionLeadId = String(
        persistedCommercialMemoryPromotion.lead_id || "",
      ).trim();
      const promotionConversationId = String(
        persistedCommercialMemoryPromotion.conversation_id || "",
      ).trim();
      const promotionSessionId = String(
        persistedCommercialMemoryPromotion.conversation_session_id || "",
      ).trim();
      const promotionOpportunityId = String(
        persistedCommercialMemoryPromotion.commercial_opportunity_id || "",
      ).trim();
      const promotionDecisionKind = String(
        persistedCommercialMemoryPromotion.decision_kind || "",
      ).trim();
      const promotionPayloadValid =
        promotionOrganizationId === args.organizationId &&
        promotionStoreId === args.storeId &&
        promotionLeadId === (args.leadId || "") &&
        promotionConversationId === args.conversationId &&
        Boolean(promotionSessionId) &&
        Boolean(promotionOpportunityId) &&
        shouldPromoteCommercialMemoryForDecision({
          enabled: true,
          decisionKind: promotionDecisionKind,
          resolvedCommercialOpportunityId: promotionOpportunityId,
        });

      if (!promotionPayloadValid) {
        complete = false;
        console.warn("[zion-commercial-memory] Durable promotion payload invalid", {
          responseSetId: args.row.response_set_id,
        });
      } else {
        try {
          if (!(await recoveryWriteStillAuthorized({
            supabase: args.workerClaim ? args.systemSupabase : args.supabase,
            organizationId: args.organizationId,
            storeId: args.storeId,
            conversationId: args.conversationId,
            workerClaim: args.workerClaim,
          }))) {
            return { status: "deferred" as const, complete: false };
          }
          const promotion = await promoteCommercialMemoryToOpportunity({
            supabase: args.systemSupabase,
            organizationId: promotionOrganizationId,
            storeId: promotionStoreId,
            leadId: promotionLeadId,
            conversationId: promotionConversationId,
            conversationSessionId: promotionSessionId,
            commercialOpportunityId: promotionOpportunityId,
            enabled: isCommercialMemoryCrmPromotionEnabled(),
            ...(args.workerClaim
              ? {
                  recoveryAuthority: {
                    responseSetId: args.row.response_set_id,
                    queueId: args.workerClaim.id,
                    claimToken: args.workerClaim.token,
                    anchorMessageId: args.anchorMessageId,
                    conversationId: args.conversationId,
                    leadId: promotionLeadId,
                    commercialOpportunityId: promotionOpportunityId,
                  },
                }
              : {}),
          });
          if (
            promotion.status === "failed" ||
            promotion.status === "partial" ||
            promotion.status === "disabled"
          ) {
            complete = false;
            console.warn("[zion-commercial-memory] Durable promotion recovery deferred", {
              responseSetId: args.row.response_set_id,
              status: promotion.status,
              errors: promotion.errors,
            });
          }
        } catch (error: unknown) {
          complete = false;
          console.warn("[zion-commercial-memory] Durable promotion recovery failed", {
            responseSetId: args.row.response_set_id,
            error: error instanceof Error ? error.message : String(error || ""),
          });
        }
      }
    }
    const persistedHandoff = isRecord(postCommitRecovery.commercial_handoff)
      ? (postCommitRecovery.commercial_handoff as CommercialHandoffContext)
      : null;

    if (hasDurablePostCommitRecovery && persistedHandoff?.shouldCreateTask === true) {
      try {
        if (!(await recoveryWriteStillAuthorized({
          supabase: args.workerClaim ? args.systemSupabase : args.supabase,
          organizationId: args.organizationId,
          storeId: args.storeId,
          conversationId: args.conversationId,
          workerClaim: args.workerClaim,
        }))) {
          return { status: "deferred" as const, complete: false };
        }
        const handoffResult = await createCommercialAssistantHandoff({
          supabase: args.supabase,
          systemSupabase: args.systemSupabase,
          organizationId: args.organizationId,
          storeId: args.storeId,
          conversationId: args.conversationId,
          leadId: args.leadId,
          handoff: persistedHandoff,
          generationAnchorMessageId: args.anchorMessageId,
          quotePreparationAnchorStillCurrent: await recoveryAnchorStillCurrent({
            supabase: args.systemSupabase,
            organizationId: args.organizationId,
            storeId: args.storeId,
            conversationId: args.conversationId,
            anchorMessageId: args.anchorMessageId,
          }),
          ...(args.workerClaim
              ? {
                recoveryResponseSetId: args.row.response_set_id,
                recoveryBinding: {
                  responseSetId: args.row.response_set_id,
                  queueId: args.workerClaim.id,
                  claimToken: args.workerClaim.token,
                  anchorMessageId: args.anchorMessageId,
                  leadId: args.leadId,
                },
              }
            : {}),
        });
        if (
          handoffResult.error ||
          handoffResult.notificationError ||
          handoffResult.crmAutoProgressError ||
          handoffResult.quotePreparationQueue?.outcome === "uncertain" ||
          handoffResult.quotePreparationQueue?.outcome === "rejected" ||
          handoffResult.quotePreparationAuthorization?.outcome === "uncertain" ||
          handoffResult.quotePreparationAuthorization?.outcome === "rejected"
        ) {
          complete = false;
        }
      } catch (error: unknown) {
        complete = false;
        console.warn("[zion-ai-sales-reply] Replay commercial handoff failed", {
          responseSetId: args.row.response_set_id,
          error: error instanceof Error ? error.message : String(error || ""),
        });
      }
    }

    const persistedPreContract = isRecord(postCommitRecovery.pre_contract)
      ? postCommitRecovery.pre_contract
      : {};
    try {
      if (!hasDurablePostCommitRecovery) return {
        crossSellSuggestionLedger,
        operationalFollowUpDecisionRecovery,
        complete,
      };
      if (!(await recoveryWriteStillAuthorized({
        supabase: args.workerClaim ? args.systemSupabase : args.supabase,
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        workerClaim: args.workerClaim,
      }))) {
        return { status: "deferred" as const, complete: false };
      }
      const preContractResult = await maybeCreateAssistantPreContractCardFromCustomerSignal({
        supabase: args.supabase,
        systemSupabase: args.systemSupabase,
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        leadId: args.leadId,
        commercialOpportunityId:
          typeof persistedPreContract.commercial_opportunity_id === "string"
            ? persistedPreContract.commercial_opportunity_id
            : null,
        sourceMessageId:
          typeof persistedPreContract.source_message_id === "string"
            ? persistedPreContract.source_message_id
            : args.anchorMessageId,
        ...(args.workerClaim
            ? {
              recoveryResponseSetId: args.row.response_set_id,
              recoveryBinding: {
                responseSetId: args.row.response_set_id,
                queueId: args.workerClaim.id,
                claimToken: args.workerClaim.token,
                anchorMessageId: args.anchorMessageId,
                leadId: args.leadId,
              },
            }
          : {}),
        customerName:
          typeof persistedPreContract.customer_name === "string"
            ? persistedPreContract.customer_name
            : null,
        lastCustomerMessage:
          typeof persistedPreContract.last_customer_message === "string"
            ? persistedPreContract.last_customer_message
            : null,
      });
      if (preContractResult.error) complete = false;
    } catch (error: unknown) {
      complete = false;
      console.warn("[zion-ai-sales-reply] Replay pre-contract card failed", {
        responseSetId: args.row.response_set_id,
        error: error instanceof Error ? error.message : String(error || ""),
      });
    }

    const persistedQualification = isRecord(postCommitRecovery.qualification)
      ? postCommitRecovery.qualification
      : {};
    try {
      if (!(await recoveryWriteStillAuthorized({
        supabase: args.workerClaim ? args.systemSupabase : args.supabase,
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        workerClaim: args.workerClaim,
      }))) {
        return { status: "deferred" as const, complete: false };
      }
      const qualificationResult =
        await maybeAutoProgressCrmToQualificationFromSalesSignalCanonical({
        supabase: args.supabase,
        systemSupabase: args.systemSupabase,
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        leadId: args.leadId,
        commercialOpportunityId:
          typeof persistedQualification.commercial_opportunity_id === "string"
            ? persistedQualification.commercial_opportunity_id
            : null,
        generationAnchorMessageId: args.anchorMessageId,
        lastCustomerMessage:
          typeof persistedQualification.last_customer_message === "string"
            ? persistedQualification.last_customer_message
            : null,
        ...(args.workerClaim
          ? {
              recoveryAuthority: {
                responseSetId: args.row.response_set_id,
                queueId: args.workerClaim.id,
                claimToken: args.workerClaim.token,
                leadId: args.leadId || "",
                commercialOpportunityId:
                  typeof persistedQualification.commercial_opportunity_id === "string"
                    ? persistedQualification.commercial_opportunity_id
                    : "",
              },
            }
          : {}),
        });
      if (qualificationResult.error) complete = false;
    } catch (error: unknown) {
      complete = false;
      console.warn("[zion-ai-sales-reply] Replay CRM qualification failed", {
        responseSetId: args.row.response_set_id,
        error: error instanceof Error ? error.message : String(error || ""),
      });
    }

    return { crossSellSuggestionLedger, operationalFollowUpDecisionRecovery, complete };
  } catch (error: unknown) {
    complete = false;
    console.warn("[zion-ai-sales-reply] Replay post-commit effect failed", {
      responseSetId: args.row.response_set_id,
      error: error instanceof Error ? error.message : String(error || ""),
    });
    return {
      crossSellSuggestionLedger: {
        attempted: suggestions.length,
        registered: 0,
        failed: suggestions.length,
      },
      operationalFollowUpDecisionRecovery,
      complete,
    };
  }
}

export async function recoverConfirmedSalesAiReplySetPostCommitEffects(args: {
  supabase: any;
  systemSupabase?: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  anchorMessageId: string;
  responseSetId?: string;
  workerClaim?: SalesAiWorkerClaimContext;
}) {
  if (
    !args.responseSetId ||
    !UUID_PATTERN.test(args.responseSetId) ||
    args.workerClaim?.kind !== "ai_run_queue" ||
    !UUID_PATTERN.test(args.workerClaim.id) ||
    !UUID_PATTERN.test(args.workerClaim.token)
  ) {
    throw new Error("P9_RECOVERY_WORKER_BINDING_REQUIRED");
  }

  const systemSupabase = args.systemSupabase || args.supabase;
  const row = await readSalesAiReplySetByAnchor({
    supabase: systemSupabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    anchorMessageId: args.anchorMessageId,
  });
  if (!row) {
    return { status: "missing" as const, complete: false };
  }
  if (args.responseSetId && row.response_set_id !== args.responseSetId) {
    return { status: "stale" as const, complete: true };
  }

  const scope = await resolveConversationAiWindowStateScope({
    supabase: args.supabase,
    conversationId: args.conversationId,
    expectedOrganizationId: args.organizationId,
    expectedStoreId: args.storeId,
  });
  if (
    scope.isHumanActive === true ||
    scope.conversationStatus === "humano_assumiu"
  ) return { status: "deferred" as const, complete: false };

  const { data: lease, error: leaseError } = await args.supabase
    .from("conversation_human_takeover_leases")
    .select("organization_id, store_id, conversation_id, hard_hold, released_at")
    .eq("conversation_id", args.conversationId)
    .maybeSingle();
  if (leaseError) throw new Error(`HUMAN_CONTROL_STATE_READ_FAILED: ${leaseError.message}`);
  if (
    lease &&
    (lease.organization_id !== args.organizationId ||
      lease.store_id !== args.storeId ||
      lease.conversation_id !== args.conversationId ||
      lease.hard_hold === true ||
      !lease.released_at)
  ) {
    return { status: "deferred" as const, complete: false };
  }

  if (!(await recoveryAnchorStillCurrent({
    supabase: systemSupabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    anchorMessageId: args.anchorMessageId,
  }))) {
    return { status: "stale" as const, complete: true };
  }

  const result = await reconcileConfirmedSalesAiReplySetPostCommitEffects({
    supabase: args.supabase,
    canonicalScope: scope,
    leadId: scope.leadId,
    systemSupabase,
    row,
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    anchorMessageId: args.anchorMessageId,
    expectedResponseSetId: args.responseSetId,
    workerClaim: args.workerClaim,
  });
  return { status: "reconciled" as const, ...result };
}

export async function readSalesAiHumanControlState(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
}) {
  const { data, error } = await args.supabase
    .from("conversation_human_takeover_leases")
    .select("organization_id, store_id, hard_hold, released_at")
    .eq("conversation_id", args.conversationId)
    .maybeSingle();
  if (error) throw new Error(`HUMAN_CONTROL_STATE_READ_FAILED: ${error.message}`);
  if (!data) return { blocked: false, hardHold: false, takeoverActive: false };
  if (data.organization_id != null && data.organization_id !== args.organizationId) {
    throw new Error("HUMAN_CONTROL_SCOPE_MISMATCH");
  }
  if (data.store_id != null && data.store_id !== args.storeId) {
    throw new Error("HUMAN_CONTROL_SCOPE_MISMATCH");
  }
  const hardHold = data.hard_hold === true;
  const takeoverActive = !data.released_at;
  return { blocked: hardHold || takeoverActive, hardHold, takeoverActive };
}

async function isSalesAiHumanControlActive(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
}) {
  const state = await readSalesAiHumanControlState(args);
  return state.blocked;
}

async function recoveryWriteStillAuthorized(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  workerClaim?: SalesAiWorkerClaimContext;
}) {
  if (args.workerClaim) {
    const { data: claim, error: claimError } = await args.supabase.rpc(
      "assert_ai_run_queue_task_claim_by_system",
      {
        p_organization_id: args.organizationId,
        p_store_id: args.storeId,
        p_queue_id: args.workerClaim.id,
        p_claim_token: args.workerClaim.token,
      },
    );
    if (claimError) {
      throw new Error(`RECOVERY_CLAIM_AUTHORITY_UNAVAILABLE:${claimError.message || "unknown"}`);
    }
    if (!Array.isArray(claim) || claim[0]?.ok !== true) {
      throw new Error("RECOVERY_CLAIM_INVALID_OR_EXPIRED");
    }
  }
  const scope = await resolveConversationAiWindowStateScope({
    supabase: args.supabase,
    conversationId: args.conversationId,
    expectedOrganizationId: args.organizationId,
    expectedStoreId: args.storeId,
  });
  if (
    scope.isHumanActive === true ||
    scope.conversationStatus === "humano_assumiu"
  ) {
    return false;
  }

  const { data: lease, error } = await args.supabase
    .from("conversation_human_takeover_leases")
    .select("organization_id, store_id, conversation_id, hard_hold, released_at")
    .eq("conversation_id", args.conversationId)
    .maybeSingle();
  if (error) throw new Error(`HUMAN_CONTROL_STATE_READ_FAILED: ${error.message}`);
  if (!lease) return true;
  if (
    lease.organization_id !== args.organizationId ||
    lease.store_id !== args.storeId ||
    lease.conversation_id !== args.conversationId
  ) {
    throw new Error("HUMAN_CONTROL_SCOPE_MISMATCH");
  }
  return lease.hard_hold !== true && Boolean(lease.released_at);
}

async function recoveryAnchorStillCurrent(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  anchorMessageId: string;
}) {
  const { data, error } = await args.supabase
    .from("messages")
    .select("id, organization_id, store_id, conversation_id, sender, direction, deleted_at")
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .eq("conversation_id", args.conversationId)
    .eq("sender", "user")
    .eq("direction", "incoming")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(`RECOVERY_ANCHOR_READ_FAILED: ${error.message}`);
  }

  return Boolean(
    data &&
      data.id === args.anchorMessageId &&
      data.organization_id === args.organizationId &&
      data.store_id === args.storeId &&
      data.conversation_id === args.conversationId &&
      data.sender === "user" &&
      data.direction === "incoming" &&
      data.deleted_at === null
  );
}

function buildSalesAiReplySetReplayResult(
  row: SalesAiReplySetRow,
): GenerateAndSaveAiSalesReplyResult {
  const payload = row.payload;
  return {
    ok: true,
    aiText: String(payload?.ai_text || ""),
    context: {
      salesAiReplySet: {
        responseSetId: row.response_set_id,
        requestFingerprint: row.request_fingerprint,
        replayed: true,
        documentMessageIds: row.document_message_ids,
        photoMessageId: row.photo_message_id,
      },
    },
    usage: null,
    persisted: true,
    messageId: row.text_message_id,
  };
}

async function sendAiPanelMessage(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  aiText: string;
  salesAiExternalMetadata?: Record<string, unknown> | null;
}) {
  let whatsappConversation = false;

  try {
    whatsappConversation = await isRealWhatsappConversation({
      supabase: args.supabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
    });
  } catch (whatsappDetectionError: any) {
    console.warn("[zion-ai-sales-reply] Falha ao detectar conversa WhatsApp real", {
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      error:
        whatsappDetectionError instanceof Error
          ? whatsappDetectionError.message
          : String(whatsappDetectionError || ""),
    });
  }

  if (whatsappConversation) {
    if (!args.salesAiExternalMetadata) {
      throw new Error("SALES_AI_EXTERNAL_WHATSAPP_METADATA_REQUIRED");
    }
    return await insertAiWhatsappMessage({
      supabase: args.supabase,
      conversationId: args.conversationId,
      aiText: args.aiText,
      metadata: args.salesAiExternalMetadata,
    });
  }

  const { data: messageId, error: sendError } = await args.supabase.rpc(
    "panel_send_message",
    {
      p_conversation_id: args.conversationId,
      p_text: args.aiText,
      p_sender: "ai",
      p_external_message_id: null,
    }
  );

  if (sendError) {
    throw new Error(sendError.message);
  }

  return messageId ?? null;
}

function isValidTimeZone(timeZone: string | null | undefined): boolean {
  try {
    new Intl.DateTimeFormat("en-US", {
      timeZone: String(timeZone || "").trim() || "America/Sao_Paulo",
    }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function safeTimeZone(timeZone: string | null | undefined): string {
  return isValidTimeZone(timeZone) ? String(timeZone).trim() : "America/Sao_Paulo";
}

function getTimeZoneOffsetMinutes(timeZone: string, date: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: safeTimeZone(timeZone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const values: Record<string, number> = {};

  for (const part of parts) {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  }

  const localAsUtc = Date.UTC(
    values.year || date.getUTCFullYear(),
    (values.month || 1) - 1,
    values.day || 1,
    values.hour || 0,
    values.minute || 0,
    values.second || 0
  );

  return Math.round((localAsUtc - date.getTime()) / 60000);
}

function getLocalDateParts(value: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTimeZone(timeZone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);

  const values: Record<string, number> = {};

  for (const part of parts) {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  }

  return {
    year: values.year || value.getUTCFullYear(),
    month: values.month || value.getUTCMonth() + 1,
    day: values.day || value.getUTCDate(),
  };
}

function localDateTimePartsToUtcIso(args: {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  timeZone: string;
}) {
  const approximateUtc = new Date(
    Date.UTC(args.year, args.month - 1, args.day, args.hour, args.minute, 0)
  );
  const offsetMinutes = getTimeZoneOffsetMinutes(args.timeZone, approximateUtc);
  return new Date(approximateUtc.getTime() - offsetMinutes * 60000).toISOString();
}

function addDaysToLocalDateParts(parts: {
  year: number;
  month: number;
  day: number;
}, days: number) {
  const utcDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12, 0, 0));
  utcDate.setUTCDate(utcDate.getUTCDate() + days);
  return {
    year: utcDate.getUTCFullYear(),
    month: utcDate.getUTCMonth() + 1,
    day: utcDate.getUTCDate(),
  };
}

function formatQueueTimestamp(value: string, timeZone: string): string {
  const date = new Date(value);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTimeZone(timeZone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const values: Record<string, string> = {};

  for (const part of parts) {
    if (part.type !== "literal") values[part.type] = part.value;
  }

  return `${values.year || "0000"}${values.month || "00"}${values.day || "00"}${values.hour || "00"}${values.minute || "00"}`;
}

function formatLocalAuditStamp(value: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: safeTimeZone(timeZone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(value);
}

function isFutureIso(value: string | null | undefined, now = new Date()): boolean {
  if (!value) return false;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return false;
  return parsed > now.getTime();
}

function resolveResumeAtFromDecision(args: {
  decision: OperationalFollowUpDecision;
  timeZone: string;
  now?: Date;
}): string | null {
  if (args.decision.kind !== "schedule_resume") {
    return null;
  }

  const baseDateParts = getLocalDateParts(args.now || new Date(), args.timeZone);

  if (args.decision.reason === "customer_requested_tomorrow") {
    const target = addDaysToLocalDateParts(baseDateParts, 1);
    return localDateTimePartsToUtcIso({
      ...target,
      hour: 9,
      minute: 0,
      timeZone: args.timeZone,
    });
  }

  if (args.decision.reason === "customer_requested_next_week") {
    const target = addDaysToLocalDateParts(baseDateParts, 7);
    return localDateTimePartsToUtcIso({
      ...target,
      hour: 9,
      minute: 0,
      timeZone: args.timeZone,
    });
  }

  if (args.decision.reason === "customer_requested_next_month") {
    const target = addDaysToLocalDateParts(baseDateParts, 30);
    return localDateTimePartsToUtcIso({
      ...target,
      hour: 9,
      minute: 0,
      timeZone: args.timeZone,
    });
  }

  return null;
}

async function loadStoreTimeZone(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
}): Promise<string> {
  const { data, error } = await args.supabase
    .from("store_schedule_settings")
    .select("timezone_name")
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .maybeSingle();

  if (error) {
    console.warn("[ai-sales-followup] Falha ao carregar timezone da loja", {
      organizationId: args.organizationId,
      storeId: args.storeId,
      error: error.message,
    });
    return "America/Sao_Paulo";
  }

  return safeTimeZone((data as StoreScheduleSettingsRow | null)?.timezone_name);
}

async function clearPendingResumeArtifacts(args: {
  supabase: any;
  canonicalScope: Awaited<
    ReturnType<typeof resolveConversationAiWindowStateScope>
  >;
  customerMessageAt?: string | null;
  preserveReason?: boolean;
  nextResumeReason?: string | null;
  queueCancelReason: string;
}) {
  const {
    supabase,
    canonicalScope,
    customerMessageAt,
    preserveReason,
    nextResumeReason,
    queueCancelReason,
  } = args;
  const nowIso = new Date().toISOString();

  const windowPatch: Record<string, unknown> = {
    conversation_id: canonicalScope.conversationId,
    organization_id: canonicalScope.organizationId,
    store_id: canonicalScope.storeId,
    waiting_next_day: false,
    next_resume_at: null,
    updated_at: nowIso,
  };

  if (customerMessageAt) {
    windowPatch.last_customer_message_at = customerMessageAt;
  }

  if (preserveReason) {
    windowPatch.resume_reason = nextResumeReason || NO_RESUME_REASON;
  } else {
    windowPatch.resume_reason = NO_RESUME_REASON;
  }

  const { error: windowError } = await supabase
    .from("conversation_ai_window_state")
    .upsert(windowPatch, { onConflict: "conversation_id" });

  if (windowError) {
    throw new Error(
      `Falha ao limpar estado pendente de retomada: ${windowError.message}`
    );
  }

  const queuePrefix = `resume:${canonicalScope.conversationId}:`;
  const { error: queueError } = await supabase
    .from("ai_run_queue")
    .update({
      processed_at: nowIso,
      processing_error: queueCancelReason,
    })
    .eq("organization_id", canonicalScope.organizationId)
    .eq("store_id", canonicalScope.storeId)
    .eq("conversation_id", canonicalScope.conversationId)
    .is("processed_at", null)
    .like("queue_key", `${queuePrefix}%`);

  if (queueError) {
    throw new Error(
      `Falha ao invalidar retomadas pendentes: ${queueError.message}`
    );
  }
}

async function writeRecoveryWindowState(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string;
  responseSetId: string;
  queueId: string;
  claimToken: string;
  anchorMessageId: string;
  patch: Record<string, unknown>;
}) {
  const { error } = await args.supabase.rpc(
    "p9_10_4_d_write_recovery_window_state_by_system",
    {
      p_response_set_id: args.responseSetId,
      p_queue_id: args.queueId,
      p_claim_token: args.claimToken,
      p_organization_id: args.organizationId,
      p_store_id: args.storeId,
      p_conversation_id: args.conversationId,
      p_anchor_message_id: args.anchorMessageId,
      p_lead_id: args.leadId,
      p_patch: args.patch,
    },
  );
  if (error) throw new Error(`Falha ao persistir janela recovery: ${error.message}`);
}

async function persistOperationalFollowUpDecision(args: {
  supabase: any;
  canonicalScope: Awaited<
    ReturnType<typeof resolveConversationAiWindowStateScope>
  >;
  leadId: string | null;
  decision: OperationalFollowUpDecision;
  anchorMessageId: string;
  lastCustomerMessageAt: string | null;
  lastAiMessageAt: string | null;
  recoveryResponseSetId?: string | null;
  recoveryBinding?: RecoveryWriteBinding;
}) {
  const {
    supabase,
    canonicalScope,
    leadId,
    decision,
    anchorMessageId,
    lastCustomerMessageAt,
    lastAiMessageAt,
  } = args;

  if (!decision || decision.kind === "none") {
    return;
  }

  const timeZone = await loadStoreTimeZone({
    supabase,
    organizationId: canonicalScope.organizationId,
    storeId: canonicalScope.storeId,
  });


  if (args.recoveryResponseSetId || args.recoveryBinding) {
    const binding = args.recoveryBinding;

    if (!binding ||
        !args.recoveryResponseSetId ||
        binding.responseSetId !== args.recoveryResponseSetId ||
        !binding.queueId ||
        !binding.claimToken ||
        !leadId ||
        binding.leadId !== leadId ||
        canonicalScope.leadId !== leadId ||
        binding.anchorMessageId !== anchorMessageId) {
      throw new Error("P9_RECOVERY_FOLLOWUP_BINDING_INVALID");
    }

    const originalTime = Date.parse(
      lastAiMessageAt || lastCustomerMessageAt || ""
    );

    if (decision.kind === "schedule_resume" &&
        !Number.isFinite(originalTime)) {
      throw new Error("P9_RECOVERY_RESUME_ORIGINAL_TIME_MISSING");
    }

    const now = new Date();

    const resumeAt = resolveResumeAtFromDecision({
      decision,
      timeZone,
      now: Number.isFinite(originalTime)
        ? new Date(originalTime)
        : now,
    });

    if (decision.kind === "schedule_resume" && !resumeAt) {
      throw new Error("P9_RECOVERY_RESUME_TIME_INVALID");
    }

    const patch: Record<string, unknown> = {
      resume_reason: decision.reason,
      waiting_next_day:
        decision.kind === "schedule_resume" &&
        decision.reason === "customer_requested_tomorrow",
      pending_supervisor: false,
      last_ai_message_at: lastAiMessageAt,
      next_resume_at: resumeAt,
      updated_at: now.toISOString(),
    };

    if (lastCustomerMessageAt ||
        decision.kind !== "stop_contact") {
      patch.last_customer_message_at = lastCustomerMessageAt;
    }

    const queueKey = resumeAt
      ? `resume:${canonicalScope.conversationId}:${decision.reason}:${formatQueueTimestamp(resumeAt,timeZone)}`
      : null;

    const resumeInput = queueKey ? {
      type: "resume_sales_conversation",
      reason: decision.reason,
      resumeAt,
      anchorMessageId,
      system_event: "ai_window_resume",
      resume_mode: decision.reason,
      style_hint: "Retomar de forma natural, humana e sem pressao. Nao justificar atraso.",
      created_at_iso: now.toISOString(),
      created_at_local: formatLocalAuditStamp(now,timeZone),
      created_at_sp: formatLocalAuditStamp(now,"America/Sao_Paulo"),
      queue_key: queueKey,
      next_resume_at: resumeAt,
      timing_label: decision.timingLabel || null,
      requested_timing: decision.requestedTiming || null,
      timezone_name: timeZone,
    } : null;

    const { data,error } = await supabase.rpc(
      "p9_10_4_d_apply_recovery_followup_by_system",
      {
        p_response_set_id: binding.responseSetId,
        p_queue_id: binding.queueId,
        p_claim_token: binding.claimToken,
        p_organization_id: canonicalScope.organizationId,
        p_store_id: canonicalScope.storeId,
        p_conversation_id: canonicalScope.conversationId,
        p_anchor_message_id: anchorMessageId,
        p_lead_id: leadId,
        p_decision_kind: decision.kind,
        p_patch: patch,
        p_queue_key: queueKey,
        p_resume_input: resumeInput,
      }
    );

    if (error) {
      throw new Error(
        error.message || "P9_RECOVERY_FOLLOWUP_FAILED"
      );
    }

    if (!data ||
        !["applied","idempotent_replay"].includes(data.outcome)) {
      throw new Error("P9_RECOVERY_FOLLOWUP_RESULT_INVALID");
    }

    return;
  }

  if (decision.kind === "stop_contact") {
    await clearPendingResumeArtifacts({
      supabase,
      canonicalScope,
      customerMessageAt: lastCustomerMessageAt,
      preserveReason: true,
      nextResumeReason: decision.reason,
      queueCancelReason: "cancelled_by_stop_contact",
    });

    const stopPatch = {
      resume_reason: decision.reason,
      last_ai_message_at: lastAiMessageAt,
      pending_supervisor: false,
      waiting_next_day: false,
      updated_at: new Date().toISOString(),
    };
    let stopWindowError: { message: string } | null = null;
    {
      const result = await supabase
        .from("conversation_ai_window_state")
        .update(stopPatch)
        .eq("conversation_id", canonicalScope.conversationId)
        .eq("organization_id", canonicalScope.organizationId)
        .eq("store_id", canonicalScope.storeId);
      stopWindowError = result.error;
    }

    if (stopWindowError) {
      throw new Error(
        `Falha ao marcar bloqueio de retomada: ${stopWindowError.message}`
      );
    }

    return;
  }

  const nextResumeAt = resolveResumeAtFromDecision({
    decision,
    timeZone,
  });

  const windowPayload: Record<string, unknown> = {
    conversation_id: canonicalScope.conversationId,
    organization_id: canonicalScope.organizationId,
    store_id: canonicalScope.storeId,
    waiting_next_day: decision.reason === "customer_requested_tomorrow",
    pending_supervisor: false,
    last_ai_message_at: lastAiMessageAt,
    last_customer_message_at: lastCustomerMessageAt,
    next_resume_at: nextResumeAt,
    resume_reason: decision.reason,
    updated_at: new Date().toISOString(),
  };

  let upsertError: { message: string } | null = null;
  {
    const result = await supabase
      .from("conversation_ai_window_state")
      .upsert(windowPayload, { onConflict: "conversation_id" });
    upsertError = result.error;
  }

  if (upsertError) {
    throw new Error(
      `Falha ao persistir janela operacional da conversa: ${upsertError.message}`
    );
  }

  if (decision.kind !== "schedule_resume" || !nextResumeAt) {
    return;
  }

  await clearPendingResumeArtifacts({
    supabase,
    canonicalScope,
    customerMessageAt: lastCustomerMessageAt,
    preserveReason: true,
    nextResumeReason: decision.reason,
    queueCancelReason: "replaced_by_new_resume_schedule",
  });

  const refreshedWindowPayload = {
    ...windowPayload,
    updated_at: new Date().toISOString(),
  };

  const { error: refreshWindowError } = await supabase
    .from("conversation_ai_window_state")
    .upsert(refreshedWindowPayload, { onConflict: "conversation_id" });

  if (refreshWindowError) {
    throw new Error(
      `Falha ao restaurar janela operacional apos deduplicacao: ${refreshWindowError.message}`
    );
  }

  const now = new Date();
  const queueKey = `resume:${canonicalScope.conversationId}:${decision.reason}:${formatQueueTimestamp(nextResumeAt, timeZone)}`;
  const input = {
    type: "resume_sales_conversation",
    reason: decision.reason,
    resumeAt: nextResumeAt,
    anchorMessageId,
    system_event: "ai_window_resume",
    resume_mode: decision.reason,
    style_hint: "Retomar de forma natural, humana e sem pressão. Não justificar atraso.",
    created_at_iso: now.toISOString(),
    created_at_local: formatLocalAuditStamp(now, timeZone),
    created_at_sp: formatLocalAuditStamp(now, "America/Sao_Paulo"),
    queue_key: queueKey,
    next_resume_at: nextResumeAt,
    timing_label: decision.timingLabel || null,
    requested_timing: decision.requestedTiming || null,
    timezone_name: timeZone,
  };
  const { error: queueUpsertError } = await supabase
    .from("ai_run_queue")
    .upsert(
      {
      organization_id: canonicalScope.organizationId,
      store_id: canonicalScope.storeId,
      conversation_id: canonicalScope.conversationId,
      lead_id: canonicalScope.leadId || leadId,
      queue_key: queueKey,
      input,
      enqueued_at: now.toISOString(),
      processed_at: null,
      processing_error: null,
      },
      { onConflict: "queue_key" },
    );

  if (queueUpsertError) {
    throw new Error(
      `Falha ao enfileirar retomada operacional: ${queueUpsertError.message}`
    );
  }
}

async function persistAfterHoursResume(args: {
  supabase: any;
  canonicalScope: Awaited<
    ReturnType<typeof resolveConversationAiWindowStateScope>
  >;
  leadId: string | null;
  anchorMessageId: string;
  lastCustomerMessageAt: string | null;
  operatingWindowContext: Awaited<
    ReturnType<typeof loadSalesAiOperatingWindowAuthority>
  >;
}) {
  const nextResumeAt = args.operatingWindowContext.nextAiAllowedPeriod?.startIso || null;
  if (!nextResumeAt) return;

  const now = new Date();
  const timeZone = args.operatingWindowContext.timezoneName || "America/Sao_Paulo";
  const queueKey = `resume:${args.canonicalScope.conversationId}:sales_ai_after_hours:${formatQueueTimestamp(nextResumeAt, timeZone)}`;
  const input = {
    type: "resume_sales_conversation",
    reason: "sales_ai_after_hours_policy",
    resumeAt: nextResumeAt,
    anchorMessageId: args.anchorMessageId,
    system_event: "ai_window_resume",
    resume_mode: "sales_ai_after_hours_policy",
    created_at_iso: now.toISOString(),
    created_at_local: formatLocalAuditStamp(now, timeZone),
    created_at_sp: formatLocalAuditStamp(now, "America/Sao_Paulo"),
    queue_key: queueKey,
    next_resume_at: nextResumeAt,
    timezone_name: timeZone,
    sales_ai_operating_window_context: args.operatingWindowContext,
  };

  const { error: windowError } = await args.supabase
    .from("conversation_ai_window_state")
    .upsert(
      {
        conversation_id: args.canonicalScope.conversationId,
        organization_id: args.canonicalScope.organizationId,
        store_id: args.canonicalScope.storeId,
        waiting_next_day: false,
        pending_supervisor: false,
        last_customer_message_at: args.lastCustomerMessageAt,
        next_resume_at: nextResumeAt,
        resume_reason: "sales_ai_after_hours_policy",
        updated_at: now.toISOString(),
      },
      { onConflict: "conversation_id" },
    );

  if (windowError) {
    throw new Error(
      `Falha ao persistir retomada after-hours da IA comercial: ${windowError.message}`,
    );
  }

  const { error: queueError } = await args.supabase
    .from("ai_run_queue")
    .upsert(
      {
        organization_id: args.canonicalScope.organizationId,
        store_id: args.canonicalScope.storeId,
        conversation_id: args.canonicalScope.conversationId,
        lead_id: args.canonicalScope.leadId || args.leadId,
        queue_key: queueKey,
        input,
        enqueued_at: now.toISOString(),
        processed_at: null,
        processing_error: null,
      },
      { onConflict: "queue_key" },
    );

  if (queueError) {
    throw new Error(
      `Falha ao enfileirar retomada after-hours da IA comercial: ${queueError.message}`,
    );
  }
}


function cleanIntegerOrNull(value: unknown): number | null {
  if (value == null) return null;

  const parsed = Number(value);

  if (!Number.isFinite(parsed)) return null;

  return Math.max(0, Math.round(parsed));
}

function cleanCostOrNull(value: unknown): number | null {
  if (value == null) return null;

  const parsed = Number(value);

  if (!Number.isFinite(parsed)) return null;

  return Number(parsed.toFixed(8));
}

async function updateLatestRunningAiRunUsage(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  usage?: AiSalesReplyUsage | null;
}) {
  const { supabase, organizationId, storeId, conversationId, usage } = args;

  if (!usage) {
    return;
  }

  const updatePayload: Record<string, unknown> = {
    provider: usage.provider || "openai",
    model: usage.model || null,
    tokens_prompt: cleanIntegerOrNull(usage.tokensPrompt),
    tokens_completion: cleanIntegerOrNull(usage.tokensCompletion),
    cost_usd: cleanCostOrNull(usage.costUsd),
  };

  const metadataPayload = {
    usage_capture_source: "generate-and-save-ai-sales-reply",
    total_tokens: cleanIntegerOrNull(usage.totalTokens),
    input_token_price_usd_per_1m: cleanCostOrNull(
      usage.inputTokenPriceUsdPer1M
    ),
    output_token_price_usd_per_1m: cleanCostOrNull(
      usage.outputTokenPriceUsdPer1M
    ),
    pricing_source: usage.pricingSource || null,
    captured_at: new Date().toISOString(),
  };

  const { data: activeRun, error: activeRunError } = await supabase
    .from("ai_runs")
    .select("id, input")
    .eq("organization_id", organizationId)
    .eq("store_id", storeId)
    .eq("conversation_id", conversationId)
    .in("status", ["running", "queued"])
    .order("started_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (activeRunError) {
    throw new Error(
      `Falha ao localizar ai_run ativo para registrar uso: ${activeRunError.message}`
    );
  }

  if (!activeRun?.id) {
    return;
  }

  const currentInput =
    activeRun.input && typeof activeRun.input === "object"
      ? activeRun.input
      : {};

  const { error: updateError } = await supabase
    .from("ai_runs")
    .update({
      ...updatePayload,
      input: {
        ...currentInput,
        usage_metadata: metadataPayload,
      },
    })
    .eq("id", activeRun.id);

  if (updateError) {
    throw new Error(
      `Falha ao registrar uso/custo no ai_run: ${updateError.message}`
    );
  }
}

async function optOutCommercialOpportunityFollowUpForStopContact(args: {
  systemSupabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  commercialOpportunityId: string;
  sourceMessageId: string;
}) {
  const operationKey = `sales_ai_stop_contact:${args.commercialOpportunityId}:${args.sourceMessageId}`;
  const { error } = await args.systemSupabase.rpc(
    "opt_out_commercial_opportunity_followup_by_system",
    {
      p_organization_id: args.organizationId,
      p_store_id: args.storeId,
      p_commercial_opportunity_id: args.commercialOpportunityId,
      p_source_conversation_id: args.conversationId,
      p_source_message_id: args.sourceMessageId,
      p_operation_key: operationKey,
      p_reason_code: "customer_stop_contact",
      p_reason_details: "sales_ai_operational_followup_decision_stop_contact",
    },
  );

  if (error) {
    throw new Error(error.message || "Falha ao registrar opt-out comercial.");
  }

  return operationKey;
}

async function restoreCommercialOpportunityContactConsentForExplicitCustomerRequest(args: {
  systemSupabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  commercialOpportunityId: string;
  sourceMessageId: string;
}) {
  const operationKey = `sales_ai_restore_contact:${args.commercialOpportunityId}:${args.sourceMessageId}`;
  const { error } = await args.systemSupabase.rpc(
    "restore_commercial_opportunity_contact_consent_by_system",
    {
      p_organization_id: args.organizationId,
      p_store_id: args.storeId,
      p_commercial_opportunity_id: args.commercialOpportunityId,
      p_source_conversation_id: args.conversationId,
      p_source_message_id: args.sourceMessageId,
      p_operation_key: operationKey,
      p_reason_code: "customer_restore_contact",
      p_reason_details: "sales_ai_operational_followup_decision_restore_contact",
    },
  );

  if (error) {
    throw new Error(error.message || "Falha ao restaurar consentimento comercial.");
  }

  return operationKey;
}

function readCommercialOpportunityIdFromHandoff(
  handoff: CommercialHandoffContext | null | undefined,
) {
  return cleanText(handoff?.commercialOpportunityId) || null;
}

function getRequiredCommercialOpportunityIdFromHandoff(
  handoff: CommercialHandoffContext,
) {
  if (!handoff.shouldCreateTask) {
    throw new Error("COMMERCIAL_HANDOFF_MISSING_OPPORTUNITY_CONTEXT");
  }

  const commercialOpportunityId = readCommercialOpportunityIdFromHandoff(handoff);

  if (!commercialOpportunityId) {
    throw new Error("COMMERCIAL_HANDOFF_MISSING_OPPORTUNITY_CONTEXT");
  }

  return commercialOpportunityId;
}

type CommercialHandoffOpportunityResolution =
  | {
      ok: true;
      commercialOpportunityId: string;
      handoff: CommercialHandoffContext;
    }
  | {
      ok: false;
      error: string;
      message: string;
    };

function commercialHandoffFailClosedMessage(reason: string) {
  if (reason === "ambiguous_commercial_opportunity_context") {
    return "A IA identificou uma tratativa comercial, mas ha mais de uma oportunidade compativel com esta conversa. Para evitar registrar a acao no atendimento errado, a resposta automatica foi bloqueada.";
  }

  return "A IA identificou uma tratativa comercial, mas nao encontrou uma oportunidade comercial canonica inequivoca para esta conversa. Para evitar registrar a acao no atendimento errado, a resposta automatica foi bloqueada.";
}

function isCommercialOpportunityCompatibleWithConversation(args: {
  row: Record<string, any>;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
  requireExactRelationship?: boolean;
}) {
  if (String(args.row.organization_id || "") !== args.organizationId) return false;
  if (String(args.row.store_id || "") !== args.storeId) return false;

  const rowConversationId = cleanText(args.row.primary_conversation_id);
  if (rowConversationId && rowConversationId !== args.conversationId) return false;

  const rowLeadId = cleanText(args.row.origin_lead_id);
  if (args.leadId && rowLeadId && rowLeadId !== args.leadId) return false;
  if (
    args.requireExactRelationship &&
    ((!rowConversationId || rowConversationId !== args.conversationId) ||
      (args.leadId && (!rowLeadId || rowLeadId !== args.leadId)))
  ) {
    return false;
  }
  if (!args.leadId && !rowConversationId) return false;

  return true;
}

async function resolveCommercialOpportunityForCommercialHandoff(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
  handoff: CommercialHandoffContext;
  resolvedCommercialOpportunityId?: string | null;
}): Promise<CommercialHandoffOpportunityResolution> {
  const requestedCommercialOpportunityId =
    cleanText(args.resolvedCommercialOpportunityId) ||
    readCommercialOpportunityIdFromHandoff(args.handoff);

  if (requestedCommercialOpportunityId) {
    const { data, error } = await args.supabase
      .from("commercial_opportunities")
      .select(
        "id, organization_id, store_id, origin_lead_id, primary_conversation_id",
      )
      .eq("id", requestedCommercialOpportunityId)
      .eq("organization_id", args.organizationId)
      .eq("store_id", args.storeId)
      .maybeSingle();

    if (error) {
      return {
        ok: false,
        error: "COMMERCIAL_HANDOFF_OPPORTUNITY_LOOKUP_FAILED",
        message: error.message,
      };
    }

    if (
      !data ||
      !isCommercialOpportunityCompatibleWithConversation({
        row: data,
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        leadId: args.leadId,
        requireExactRelationship: true,
      })
    ) {
      return {
        ok: false,
        error: "COMMERCIAL_HANDOFF_OPPORTUNITY_SCOPE_MISMATCH",
        message: commercialHandoffFailClosedMessage("opportunity_scope_mismatch"),
      };
    }

    return {
      ok: true,
      commercialOpportunityId: requestedCommercialOpportunityId,
      handoff: {
        ...args.handoff,
        commercialOpportunityId: requestedCommercialOpportunityId,
      },
    };
  }

  const opportunityQuery = args.supabase
    .from("commercial_opportunities")
    .select(
      "id, organization_id, store_id, origin_lead_id, primary_conversation_id",
    )
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId);

  const scopedOpportunityQuery = args.leadId
    ? opportunityQuery.eq("origin_lead_id", args.leadId)
    : opportunityQuery.eq("primary_conversation_id", args.conversationId);

  const { data, error } = await scopedOpportunityQuery.limit(3);

  if (error) {
    return {
      ok: false,
      error: "COMMERCIAL_HANDOFF_OPPORTUNITY_LOOKUP_FAILED",
      message: error.message,
    };
  }

  const compatibleRows = ((data || []) as Array<Record<string, any>>).filter((row) =>
    isCommercialOpportunityCompatibleWithConversation({
      row,
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      leadId: args.leadId,
    })
  );

  if (compatibleRows.length !== 1) {
    const reason = compatibleRows.length > 1
      ? "ambiguous_commercial_opportunity_context"
      : "missing_commercial_opportunity_context";
    return {
      ok: false,
      error: reason.toUpperCase(),
      message: commercialHandoffFailClosedMessage(reason),
    };
  }

  const commercialOpportunityId = cleanText(compatibleRows[0]?.id);
  if (!commercialOpportunityId) {
    return {
      ok: false,
      error: "COMMERCIAL_HANDOFF_OPPORTUNITY_ID_MISSING",
      message: commercialHandoffFailClosedMessage("missing_commercial_opportunity_context"),
    };
  }

  return {
    ok: true,
    commercialOpportunityId,
    handoff: {
      ...args.handoff,
      commercialOpportunityId,
    },
  };
}

export type HumanAssistantHandoffDeps = {
  findExistingTask: (args: {
    supabase: any;
    organizationId: string;
    storeId: string;
    conversationId: string;
    taskType: "customer_human_handoff_request";
  }) => Promise<{ id?: string | null } | null>;
  enqueueNotification: (args: {
    supabase: any;
    organizationId: string;
    storeId: string;
    conversationId: string;
    leadId: string | null;
    taskId: string;
    humanHandoff: HumanHandoffContext;
  }) => Promise<{
    created: boolean;
    error?: string | null;
    reason?: string | null;
  }>;
};

export type HumanHandoffCreationResult = {
  created: boolean;
  skipped: boolean;
  reason:
    | "handoff_not_requested"
    | "human_handoff_not_enabled"
    | "similar_open_human_handoff_already_exists"
    | "same_handoff_operation_already_exists"
    | "created";
  taskId?: string | null;
  notificationResult?: {
    created: boolean;
    error?: string | null;
    reason?: string | null;
  };
};

export async function createHumanAssistantHandoff(
  args: {
    supabase: any;
    organizationId: string;
    storeId: string;
    conversationId: string;
    leadId: string | null;
    humanHandoff: HumanHandoffContext | null | undefined;
    sourceMessageId?: string | null;
    timezoneName?: string | null;
  },
  deps: HumanAssistantHandoffDeps = {
    findExistingTask: findExistingHumanHandoffTask,
    enqueueNotification: enqueueHumanHandoffNotification,
  },
): Promise<HumanHandoffCreationResult> {
  const humanHandoff = args.humanHandoff;

  if (!humanHandoff || !humanHandoff.requested || !humanHandoff.shouldCreateTask) {
    return {
      created: false,
      skipped: true,
      reason: "handoff_not_requested",
    };
  }

  if (
    !humanHandoff.enabled ||
    humanHandoff.reason !== "explicit_customer_request" ||
    humanHandoff.taskType !== "customer_human_handoff_request"
  ) {
    return {
      created: false,
      skipped: true,
      reason: "human_handoff_not_enabled",
    };
  }

  const operationKey = buildCommercialHandoffOperationKey({
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    leadId: args.leadId,
    commercialOpportunityId: null,
    taskType: "customer_human_handoff_request",
    sourceObjectId: args.sourceMessageId,
    fallbackParts: [
      humanHandoff.lastCustomerMessage,
      humanHandoff.reason,
    ],
  });

  const exactTask = await findHandoffTaskByOperationKey({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    leadId: args.leadId,
    commercialOpportunityId: null,
    taskType: "customer_human_handoff_request",
    operationKey,
  });

  if (exactTask) {
    const notificationResult = await deps.enqueueNotification({
      supabase: args.supabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      leadId: args.leadId || null,
      taskId: String(exactTask.id),
      humanHandoff,
    });
    return {
      created: false,
      skipped: true,
      reason: "same_handoff_operation_already_exists",
      taskId: exactTask.id || null,
      notificationResult,
    };
  }

  const similarTask = await deps.findExistingTask({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    taskType: "customer_human_handoff_request",
  });

  if (similarTask) {
    return {
      created: false,
      skipped: true,
      reason: "similar_open_human_handoff_already_exists",
      taskId: similarTask.id || null,
    };
  }

  const payload = {
    needs_human_action: true,
    handoff_created: true,
    handoff_type: "customer_human_handoff_request",
    operation_key: operationKey,
    reason: "explicit_customer_request",
    last_customer_message: humanHandoff.lastCustomerMessage,
    created_by: "generate-and-save-ai-sales-reply",
  };

  const { data, error } = await args.supabase
    .from("store_assistant_operational_tasks")
    .insert({
      organization_id: args.organizationId,
      store_id: args.storeId,
      thread_id: null,
      task_type: "customer_human_handoff_request",
      status: "open",
      priority: "high",
      title: "Cliente solicitou atendimento humano",
      description:
        humanHandoff.lastCustomerMessage ||
        "Cliente solicitou atendimento de uma pessoa da loja.",
      related_lead_id: args.leadId || null,
      related_conversation_id: args.conversationId,
      commercial_opportunity_id: null,
      related_appointment_id: null,
      customer_name: null,
      customer_phone: null,
      target_date: null,
      target_time: null,
      target_start_at: null,
      target_end_at: null,
      timezone_name: args.timezoneName || null,
      task_payload: payload,
      last_action_at: new Date().toISOString(),
    })
    .select("id")
    .maybeSingle();

  if (error && isUniqueViolation(error)) {
    const racedTask = await findHandoffTaskByOperationKey({
      supabase: args.supabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      leadId: args.leadId,
      commercialOpportunityId: null,
      taskType: "customer_human_handoff_request",
      operationKey,
    });
    if (racedTask) {
      const notificationResult = await deps.enqueueNotification({
        supabase: args.supabase,
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        leadId: args.leadId || null,
        taskId: String(racedTask.id),
        humanHandoff,
      });
      return {
        created: false,
        skipped: true,
        reason: "same_handoff_operation_already_exists",
        taskId: racedTask.id || null,
        notificationResult,
      };
    }
  }

  if (error || !data?.id) {
    throw new Error(
      error?.message ||
        "TASK_INSERT_NOT_CONFIRMED_FOR_HUMAN_HANDOFF",
    );
  }

  const notificationResult = await deps.enqueueNotification({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    leadId: args.leadId || null,
    taskId: String(data.id),
    humanHandoff,
  });

  return {
    created: true,
    skipped: false,
    reason: "created",
    taskId: String(data.id),
    notificationResult,
  };
}
export async function createCommercialAssistantHandoff(
  args: {
  supabase: any;
  systemSupabase?: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
  handoff: CommercialHandoffContext | null | undefined;
  generationAnchorMessageId?: string | null;
  quotePreparationAnchorStillCurrent?: boolean;
  recoveryResponseSetId?: string | null;
  recoveryBinding?: RecoveryWriteBinding;
},
  deps: CommercialAssistantHandoffDeps = {
    findExistingTask: findExistingCommercialHandoffTask,
    enqueueNotification: enqueueCommercialHandoffNotification,
    autoProgressBudgetFromQuote: maybeAutoProgressCrmToBudgetFromQuoteHandoffCanonical,
  },
): Promise<CommercialHandoffCreationResult> {
  if (
    Boolean(args.recoveryResponseSetId) !==
    Boolean(args.recoveryBinding)
  ) {
    throw new Error("P9_RECOVERY_COMMERCIAL_TASK_BINDING_REQUIRED");
  }

  const handoff = args.handoff;

  if (!handoff || !handoff.shouldCreateTask) {
    return { created: false, skipped: true, reason: "handoff_not_requested" };
  }

  const commercialOpportunityId =
    getRequiredCommercialOpportunityIdFromHandoff(handoff);

  const operationKey = buildCommercialHandoffOperationKey({
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    leadId: args.leadId,
    commercialOpportunityId,
    taskType: handoff.taskType,
    sourceObjectId: args.generationAnchorMessageId,
    fallbackParts: [
      handoff.intent,
      handoff.lastCustomerMessage,
      handoff.locationText,
      handoff.preferredPeriodText,
      handoff.requestedAreaM2,
      handoff.recommendedModel,
    ],
  });

  const exactTask = await findHandoffTaskByOperationKey({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    leadId: args.leadId,
    commercialOpportunityId,
    taskType: handoff.taskType,
    operationKey,
  });

  const exactTaskNotification = exactTask
    ? await deps.enqueueNotification({
        supabase: args.systemSupabase || args.supabase,
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        leadId: args.leadId || null,
        taskId: String(exactTask.id),
        handoff,
        recoveryResponseSetId: args.recoveryResponseSetId,
        recoveryBinding: args.recoveryBinding,
      })
    : null;

  if (
    exactTask &&
    !getOpenCommercialHandoffStatuses().some(
      (status) => status === String(exactTask.status),
    )
  ) {
    return {
      created: false,
      skipped: true,
      reason: "same_handoff_operation_already_exists",
      taskId: exactTask.id || null,
      ...(exactTaskNotification
        ? {
            notificationCreated: exactTaskNotification.created,
            notificationError: exactTaskNotification.error,
          }
        : {}),
    };
  }

  const similarTask = exactTask || await deps.findExistingTask({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    taskType: handoff.taskType,
    commercialOpportunityId,
  });

  if (similarTask) {
    const recoveredCrm =
      args.recoveryBinding &&
      similarTask.id &&
      handoff.taskType === "commercial_quote_request"
        ? await deps.autoProgressBudgetFromQuote({
            supabase: args.supabase,
            systemSupabase: args.systemSupabase || args.supabase,
            organizationId: args.organizationId,
            storeId: args.storeId,
            conversationId: args.conversationId,
            leadId: args.leadId || null,
            taskId: String(similarTask.id),
            handoff,
            generationAnchorMessageId: args.generationAnchorMessageId || null,
            recoveryBinding: args.recoveryBinding,
          })
        : null;

    const recoveredNotification = exactTaskNotification ||
      (args.recoveryBinding && similarTask.id
        ? await deps.enqueueNotification({
            supabase: args.systemSupabase || args.supabase,
            organizationId: args.organizationId,
            storeId: args.storeId,
            conversationId: args.conversationId,
            leadId: args.leadId || null,
            taskId: String(similarTask.id),
            handoff,
            recoveryResponseSetId: args.recoveryResponseSetId,
            recoveryBinding: args.recoveryBinding,
          })
        : null);
    if (handoff.taskType === "commercial_quote_request" && isQuotePreparationTaskAuthorizationEnabled()) {
      const recovery = await reconcileExistingQuotePreparationTask({
        supabase: args.systemSupabase || args.supabase,
        task: similarTask,
        organizationId: args.organizationId,
        storeId: args.storeId,
        deps,
        ...(args.recoveryResponseSetId
          ? { recoveryResponseSetId: args.recoveryResponseSetId }
          : {}),
        ...(args.recoveryBinding
          ? { recoveryBinding: args.recoveryBinding }
          : {}),
      });
      return {
        created: false,
        skipped: true,
        reason: "similar_open_handoff_already_exists",
        taskId: similarTask.id || null,
        ...(recoveredCrm
          ? {
              crmAutoProgressAttempted: recoveredCrm.attempted,
              crmAutoProgressed: recoveredCrm.progressed,
              crmAutoProgressReason: recoveredCrm.reason,
              crmAutoProgressError: recoveredCrm.error || null,
              crmAutoProgressResult: recoveredCrm,
            }
          : {}),
        ...(recoveredNotification
          ? {
              notificationCreated: recoveredNotification.created,
              notificationError: recoveredNotification.error,
            }
          : {}),
        quotePreparationAuthorization: recovery.authorization,
        quotePreparationQueue: recovery.queue,
      };
    }

    return {
      created: false,
      skipped: true,
      reason: "similar_open_handoff_already_exists",
      taskId: similarTask.id || null,
        ...(recoveredCrm
          ? {
              crmAutoProgressAttempted: recoveredCrm.attempted,
              crmAutoProgressed: recoveredCrm.progressed,
              crmAutoProgressReason: recoveredCrm.reason,
              crmAutoProgressError: recoveredCrm.error || null,
              crmAutoProgressResult: recoveredCrm,
            }
          : {}),
        ...(recoveredNotification
          ? {
              notificationCreated: recoveredNotification.created,
              notificationError: recoveredNotification.error,
            }
          : {}),
    };
  }

  const title =
    handoff.taskType === "commercial_quote_request"
      ? `Orçamento comercial pendente${handoff.customerName ? `: ${handoff.customerName}` : ""}`
      : `Visita comercial pendente${handoff.customerName ? `: ${handoff.customerName}` : ""}`;

  const payload: Record<string, unknown> = {
    handoff_origin: "ai_sales",
    allow_sales_ai_while_pending: true,
    intent: handoff.intent,
    needs_human_action: true,
    handoff_created: true,
    handoff_type: handoff.taskType,
    operation_key: operationKey,
    space_text: handoff.spaceText,
    requested_area_m2: handoff.requestedAreaM2,
    location_text: handoff.locationText,
    preferred_period_text: handoff.preferredPeriodText,
    recommended_model: handoff.recommendedModel,
    relevant_objection: handoff.relevantObjection,
    customer_preferences: handoff.customerPreferences,
    ad_model_or_requested_model: handoff.adModelOrRequestedModel,
    last_customer_message: handoff.lastCustomerMessage,
    conversation_summary: handoff.conversationSummary,
    next_step: handoff.nextStep,
    created_by: "generate-and-save-ai-sales-reply",
    ...(args.recoveryResponseSetId
      ? { p9_recovery_response_set_id: args.recoveryResponseSetId }
      : {}),
    ...(args.recoveryBinding
      ? {
          p9_recovery_queue_id: args.recoveryBinding.queueId,
          p9_recovery_claim_token: args.recoveryBinding.claimToken,
          p9_recovery_anchor_message_id: args.recoveryBinding.anchorMessageId,
        }
      : {}),
  };

  if (handoff.taskType === "commercial_quote_request") {
    const requestMessageId = String(args.generationAnchorMessageId || "").trim();
    if (requestMessageId) {
      payload.quote_preparation = {
        request_message_id: requestMessageId,
      };
    }
  }

  const { data, error } = await (
    args.recoveryBinding
      ? (args.systemSupabase || args.supabase)
      : args.supabase
  )
    .from("store_assistant_operational_tasks")
    .insert({
      organization_id: args.organizationId,
      store_id: args.storeId,
      thread_id: null,
      task_type: handoff.taskType,
      status: "open",
      priority: handoff.taskType === "commercial_visit_request" ? "high" : "normal",
      title,
      description: handoff.conversationSummary || handoff.nextStep,
      related_lead_id: args.leadId || null,
      related_conversation_id: args.conversationId,
      commercial_opportunity_id: commercialOpportunityId,
      related_appointment_id: null,
      customer_name: handoff.customerName || null,
      customer_phone: handoff.customerPhone || null,
      target_date: null,
      target_time: null,
      target_start_at: null,
      target_end_at: null,
      timezone_name: "America/Sao_Paulo",
      task_payload: payload,
      last_action_at: new Date().toISOString(),
    })
    .select("id")
    .maybeSingle();

  if (error && isUniqueViolation(error)) {
    const racedTask = await findHandoffTaskByOperationKey({
      supabase: args.recoveryBinding
        ? args.systemSupabase || args.supabase
        : args.supabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      leadId: args.leadId,
      commercialOpportunityId,
      taskType: handoff.taskType,
      operationKey,
    });
    if (racedTask) {
      const racedNotification = await deps.enqueueNotification({
        supabase: args.systemSupabase || args.supabase,
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        leadId: args.leadId || null,
        taskId: String(racedTask.id),
        handoff,
        recoveryResponseSetId: args.recoveryResponseSetId,
        recoveryBinding: args.recoveryBinding,
      });
      return {
        created: false,
        skipped: true,
        reason: "same_handoff_operation_already_exists",
        taskId: racedTask.id || null,
        notificationCreated: racedNotification.created,
        notificationError: racedNotification.error,
      };
    }
  }

  if (error || !data?.id) {
    throw new Error(
      error?.message || "TASK_INSERT_NOT_CONFIRMED_FOR_COMMERCIAL_HANDOFF"
    );
  }

  let quotePreparationAuthorization: QuotePreparationAuthorizationAttempt = {
    attempted: false,
    outcome:
      handoff.taskType === "commercial_quote_request"
        ? "task_not_persisted"
        : "not_applicable",
  };
  let quotePreparationQueue: QuotePreparationQueueAttempt = {
    attempted: false,
    outcome: handoff.taskType === "commercial_quote_request" ? "authorization_not_confirmed" : "not_applicable",
  };

  if (handoff.taskType === "commercial_quote_request") {
    const requestMessageId = String(args.generationAnchorMessageId || "").trim() || null;
    if (!isQuotePreparationTaskAuthorizationEnabled()) {
      quotePreparationAuthorization = { attempted: false, outcome: "gate_off" };
    } else if (!requestMessageId) {
      quotePreparationAuthorization = {
        attempted: false,
        outcome: "request_message_missing",
      };
    } else if (
      !UUID_PATTERN.test(String(data.id)) ||
      !UUID_PATTERN.test(requestMessageId)
    ) {
      quotePreparationAuthorization = {
        attempted: false,
        outcome: "task_identity_invalid",
      };
    } else if (
      !canIssueQuotePreparationTaskAuthorization({
        taskType: handoff.taskType,
        taskPersisted: Boolean(data.id),
        taskId: String(data.id),
        requestMessageId,
        anchorStillCurrent: args.quotePreparationAnchorStillCurrent === true,
      })
    ) {
      quotePreparationAuthorization = {
        attempted: false,
        outcome: "anchor_not_current",
      };
    } else {
      try {
        const authorization: QuotePreparationTaskAuthorizationResult =
          await (deps.issueQuotePreparationTaskAuthorization ||
            issueQuotePreparationTaskAuthorizationBySystem)({
            organizationId: args.organizationId,
            storeId: args.storeId,
            taskId: String(data.id),
            requestMessageId,
            ...(args.recoveryResponseSetId
              ? { recoveryResponseSetId: args.recoveryResponseSetId }
              : {}),
            ...(args.recoveryBinding
              ? { recoveryBinding: args.recoveryBinding }
              : {}),
            supabase: args.systemSupabase || args.supabase,
          });
        quotePreparationAuthorization = {
          attempted: true,
          outcome: authorization.outcome,
          authorizationId: authorization.authorizationId,
        };
      } catch (authorizationError: unknown) {
        const typedError =
          authorizationError instanceof QuotePreparationTaskAuthorizationError
            ? authorizationError
            : null;
        quotePreparationAuthorization = {
          attempted: true,
          outcome: typedError?.kind === "rejected" ? "rejected" : "uncertain",
          errorCode: typedError?.code || "P19A_QUOTE_PREP_AUTH_UNCERTAIN",
          error:
            typedError?.message ||
            (authorizationError instanceof Error
              ? authorizationError.message
              : String(authorizationError || "")),
        };
        console.warn("[zion-ai-sales-quote-preparation] autorizacao nao confirmada", {
          organizationId: args.organizationId,
          storeId: args.storeId,
          taskId: String(data.id),
          requestMessageId,
          outcome: quotePreparationAuthorization.outcome,
          errorCode: quotePreparationAuthorization.errorCode,
        });
      }
    }
  }

  if (
    handoff.taskType === "commercial_quote_request" &&
    quotePreparationAuthorization.attempted === true &&
    (quotePreparationAuthorization.outcome === "created" ||
      quotePreparationAuthorization.outcome === "idempotent_replay") &&
    quotePreparationAuthorization.authorizationId
  ) {
    try {
      const queue: QuotePreparationQueueResult = await (
        deps.enqueueQuotePreparationTask || enqueueQuotePreparationTaskBySystem
      )({
        organizationId: args.organizationId,
        storeId: args.storeId,
        taskId: String(data.id),
        conversationId: args.conversationId,
        requestMessageId: String(args.generationAnchorMessageId || "").trim(),
        leadId: String(args.leadId || "").trim(),
        commercialOpportunityId,
        authorizationId: quotePreparationAuthorization.authorizationId,
        ...(args.recoveryResponseSetId
          ? { recoveryResponseSetId: args.recoveryResponseSetId }
          : {}),
        ...(args.recoveryBinding ? { recoveryBinding: args.recoveryBinding } : {}),
        supabase: args.systemSupabase || args.supabase,
      });
      quotePreparationQueue = {
        attempted: true,
        outcome: queue.outcome,
        queueId: queue.queueId,
      };
    } catch (queueError: unknown) {
      const typedError = queueError instanceof Error ? queueError : null;
      const errorCode =
        typeof (queueError as { code?: unknown })?.code === "string"
          ? String((queueError as { code: string }).code)
          : "P19A_QUOTE_PREP_QUEUE_UNCERTAIN";
      quotePreparationQueue = {
        attempted: true,
        outcome:
          (queueError as { kind?: unknown })?.kind === "rejected"
            ? "rejected"
            : "uncertain",
        errorCode,
        error: typedError?.message || String(queueError || ""),
      };
      console.warn("[zion-ai-sales-quote-preparation] fila nao confirmada", {
        organizationId: args.organizationId,
        storeId: args.storeId,
        taskId: String(data.id),
        requestMessageId: String(args.generationAnchorMessageId || "").trim(),
        outcome: quotePreparationQueue.outcome,
        errorCode,
      });
    }
  } else if (handoff.taskType === "commercial_quote_request") {
    quotePreparationQueue = {
      attempted: false,
      outcome: "authorization_not_confirmed",
    };
  }

  const notificationResult = await deps.enqueueNotification({
    supabase: args.recoveryBinding
      ? (args.systemSupabase || args.supabase)
      : args.supabase,
    ...(args.recoveryBinding
      ? { recoveryBinding: args.recoveryBinding }
      : {}),
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    leadId: args.leadId || null,
    taskId: String(data.id),
    handoff,
    ...(args.recoveryResponseSetId
      ? { recoveryResponseSetId: args.recoveryResponseSetId }
      : {}),
  });

  let crmAutoProgressResult: CrmAutoProgressResult | undefined;

  try {
    crmAutoProgressResult = await deps.autoProgressBudgetFromQuote({
      supabase: args.supabase,
      systemSupabase: args.systemSupabase || args.supabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      leadId: args.leadId || null,
      taskId: String(data.id),
      handoff,
      generationAnchorMessageId: args.generationAnchorMessageId || null,
      ...(args.recoveryBinding
        ? { recoveryBinding: args.recoveryBinding }
        : {}),
    });
  } catch (error: any) {
    console.warn("[zion-ai-sales-handoff] falha inesperada no autoavanço do CRM", {
      taskId: String(data.id),
      taskType: handoff.taskType,
      conversationId: args.conversationId,
      error: error?.message || String(error),
    });
    crmAutoProgressResult = {
      attempted: true,
      progressed: false,
      reason: "crm_auto_progress_unexpected_failure",
      error: error?.message || String(error),
    };
  }

  return {
    created: true,
    skipped: false,
    reason: "handoff_created",
    taskId: String(data.id),
    taskType: handoff.taskType,
    notificationCreated: notificationResult.created,
    notificationError: notificationResult.error,
    crmAutoProgressAttempted: crmAutoProgressResult?.attempted === true,
    crmAutoProgressed: crmAutoProgressResult?.progressed === true,
    crmAutoProgressReason: crmAutoProgressResult?.reason || null,
    crmAutoProgressSkippedReason: crmAutoProgressResult?.skippedReason || null,
    crmAutoProgressError: crmAutoProgressResult?.error || null,
    crmAutoProgressResult: crmAutoProgressResult || null,
    quotePreparationAuthorization,
    quotePreparationQueue,
  };
}

async function loadCurrentCommercialProposalBySystem(args: {
  systemSupabase: any;
  organizationId: string;
  storeId: string;
  commercialOpportunityId: string;
}): Promise<CurrentCommercialProposalLoadResult> {
  const { data, error } = await args.systemSupabase.rpc(
    "read_current_commercial_proposal_by_system",
    {
      p_organization_id: args.organizationId,
      p_store_id: args.storeId,
      p_commercial_opportunity_id: args.commercialOpportunityId,
    },
  );

  if (error) {
    throw new Error(
      `Falha ao carregar proposta comercial vigente: ${error.message}`,
    );
  }

  const rows = Array.isArray(data) ? data : data ? [data] : [];
  if (rows.length !== 1) {
    return {
      proposal: null,
      reason: rows.length === 0
        ? "current_commercial_proposal_not_found"
        : "current_commercial_proposal_not_unequivocal",
    };
  }

  return {
    proposal: rows[0] as CurrentCommercialProposalRow,
    reason: null,
  };
}

function mapCurrentCommercialProposalToQuote(
  proposal: CurrentCommercialProposalRow,
): CurrentCommercialProposalQuote | null {
  const quoteId = cleanText(proposal.current_quote_id);
  const quoteVersionId = cleanText(proposal.current_quote_version_id);
  const organizationId = cleanText(proposal.organization_id);
  const storeId = cleanText(proposal.store_id);

  if (!quoteId || !quoteVersionId || !organizationId || !storeId) return null;

  return {
    id: quoteId,
    organization_id: organizationId,
    store_id: storeId,
    lead_id: cleanText(proposal.lead_id),
    conversation_id: cleanText(proposal.conversation_id),
    quote_number: cleanText(proposal.quote_number),
    current_version_id: quoteVersionId,
  };
}

async function loadExistingContractsForQuote(args: {
  supabase: any;
  organizationId: string;
  storeId: string;
  quoteId: string;
}) {
  const { data, error } = await args.supabase
    .from("sales_contracts")
    .select("id, status")
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .eq("quote_id", args.quoteId);

  if (error) {
    throw new Error(`Falha ao carregar contratos do orcamento: ${error.message}`);
  }

  return (data || []) as ExistingContractStateRow[];
}

async function maybeCreateAssistantPreContractCardFromCustomerSignal(args: {
  supabase: any;
  systemSupabase: any;
  organizationId: string;
  storeId: string;
  conversationId: string;
  leadId: string | null;
  commercialOpportunityId?: string | null;
  sourceMessageId?: string | null;
  recoveryResponseSetId?: string | null;
  recoveryBinding?: RecoveryWriteBinding;
  customerName: string | null;
  lastCustomerMessage: string | null | undefined;
}) : Promise<ContractWorkflowCardCreationResult> {
  const inferredTrigger = inferPreContractCustomerSignalTrigger(args.lastCustomerMessage);
  if (!inferredTrigger) {
    return {
      attempted: false,
      created: false,
      reason: "no_clear_pre_contract_signal",
    };
  }

  let trigger: ContractWorkflowDecisionTrigger = inferredTrigger;
  const sourceMessageId = cleanText(args.sourceMessageId);

  if (inferredTrigger === "customer_accepted_quote") {
    if (!sourceMessageId) {
      return {
        attempted: true,
        created: false,
        reason: "customer_acceptance_source_message_missing",
      };
    }

    const { data: sourceMessageData, error: sourceMessageError } = await args.systemSupabase
      .from("messages")
      .select("id, organization_id, store_id, conversation_id, sender, direction, content")
      .eq("id", sourceMessageId)
      .eq("organization_id", args.organizationId)
      .eq("store_id", args.storeId)
      .eq("conversation_id", args.conversationId)
      .maybeSingle();
    const sourceMessage = sourceMessageData as CustomerIncomingMessageRow | null;

    if (
      sourceMessageError ||
      !sourceMessage ||
      !isCustomerIncomingMessage(sourceMessage) ||
      sourceMessage.organization_id !== args.organizationId ||
      sourceMessage.store_id !== args.storeId ||
      sourceMessage.conversation_id !== args.conversationId
    ) {
      return {
        attempted: true,
        created: false,
        reason: "customer_acceptance_source_message_invalid",
      };
    }

    const sourceTrigger = inferPreContractCustomerSignalTrigger(sourceMessage.content);
    if (sourceTrigger !== "customer_accepted_quote") {
      return {
        attempted: false,
        created: false,
        reason: "no_clear_pre_contract_signal",
      };
    }
    trigger = sourceTrigger;
  }

  const commercialOpportunityId = cleanText(args.commercialOpportunityId);
  if (!commercialOpportunityId) {
    return {
      attempted: true,
      created: false,
      reason: "current_commercial_opportunity_missing",
      trigger,
    };
  }

  const proposalResult = await loadCurrentCommercialProposalBySystem({
    systemSupabase: args.systemSupabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    commercialOpportunityId,
  });
  const proposal = proposalResult.proposal;
  if (!proposal) {
    return {
      attempted: true,
      created: false,
      reason: proposalResult.reason || "current_commercial_proposal_not_found",
      trigger,
    };
  }

  if (
    proposal.organization_id !== args.organizationId ||
    proposal.store_id !== args.storeId ||
    proposal.commercial_opportunity_id !== commercialOpportunityId
  ) {
    return {
      attempted: true,
      created: false,
      reason: "current_commercial_proposal_scope_mismatch",
      trigger,
    };
  }

  const proposalState = cleanText(proposal.proposal_state);
  if (proposalState !== "available") {
    return {
      attempted: true,
      created: false,
      reason: `current_commercial_proposal_${proposalState || "unknown"}`,
      trigger,
    };
  }

  const selectedQuote = mapCurrentCommercialProposalToQuote(proposal);
  if (!selectedQuote) {
    return {
      attempted: true,
      created: false,
      reason: "current_commercial_proposal_incomplete",
      trigger,
    };
  }

  if (
    selectedQuote.conversation_id !== args.conversationId ||
    (selectedQuote.lead_id && args.leadId && selectedQuote.lead_id !== args.leadId)
  ) {
    return {
      attempted: true,
      created: false,
      reason: "current_commercial_proposal_message_scope_mismatch",
      quoteId: selectedQuote.id,
      quoteNumber: cleanText(selectedQuote.quote_number),
      trigger,
    };
  }

  const existingContracts = await loadExistingContractsForQuote({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    quoteId: selectedQuote.id,
  });

  const decision = evaluateContractWorkflowDecision({
    quote: {
      id: selectedQuote.id,
      status: "sent",
      lead_id: selectedQuote.lead_id,
      conversation_id: selectedQuote.conversation_id,
      store_id: selectedQuote.store_id,
      organization_id: selectedQuote.organization_id,
      current_version_id: selectedQuote.current_version_id,
    },
    trigger,
    hasHumanConfirmation: false,
    existingContracts,
  });

  if (!decision.needsHumanConfirmation || decision.allowed) {
    return {
      attempted: true,
      created: false,
      reason: "decision_did_not_require_human_card",
      quoteId: selectedQuote.id,
      quoteNumber: cleanText(selectedQuote.quote_number),
      trigger,
    };
  }

  if (
    decision.reasonCode !== "CUSTOMER_SIGNAL_REQUIRES_HUMAN_CONFIRMATION" &&
    decision.reasonCode !== "TECHNICAL_VISIT_REQUIRED_BEFORE_CONTRACT"
  ) {
    return {
      attempted: true,
      created: false,
      reason: decision.reasonCode,
      quoteId: selectedQuote.id,
      quoteNumber: cleanText(selectedQuote.quote_number),
      trigger,
    };
  }

  const summary =
    trigger === "customer_requested_contract"
      ? "O cliente pediu contrato na conversa comercial."
      : "O cliente deu sinal de aceite/fechamento na conversa comercial.";

  const pushResult = await pushAssistantContractWorkflowDecisionMessage({
    supabase: args.recoveryBinding
      ? args.systemSupabase
      : args.supabase,
    ...(args.recoveryBinding
      ? { recoveryBinding: args.recoveryBinding }
      : {}),
    organizationId: args.organizationId,
    storeId: args.storeId,
    leadId: selectedQuote.lead_id || args.leadId,
    conversationId: selectedQuote.conversation_id || args.conversationId,
    quoteId: selectedQuote.id,
    quoteVersionId: selectedQuote.current_version_id,
    commercialOpportunityId: proposal.commercial_opportunity_id,
    lifecycleCycle: proposal.lifecycle_cycle,
    sourceMessageId: args.sourceMessageId,
    quoteNumber: cleanText(selectedQuote.quote_number),
    customerName: cleanText(args.customerName),
    trigger,
    decision,
    summary,
    sourceOverride: "sales_ai_customer_signal_v1",
    ...(args.recoveryResponseSetId
      ? { recoveryResponseSetId: args.recoveryResponseSetId }
      : {}),
  });

  return {
    attempted: true,
    created: pushResult.created === true,
    deduped: pushResult.deduped === true,
    reason: pushResult.deduped ? "assistant_card_deduped" : "assistant_card_created",
    quoteId: selectedQuote.id,
    quoteNumber: cleanText(selectedQuote.quote_number),
    trigger,
  };
}


export async function generateAndSaveAiSalesReply(
  params: GenerateAndSaveAiSalesReplyParams,
  deps?: Partial<GenerateAndSaveAiSalesReplyDeps>,
): Promise<GenerateAndSaveAiSalesReplyResult> {
  try {
    const resolvedDeps: GenerateAndSaveAiSalesReplyDeps = {
      createSupabaseClient: createClient,
      detectOpenAssistantOperationalFlow,
      loadConversationMessageBoundaryState,
      tryHandleCustomerContractAcceptance,
      generateAiSalesReply,
      updateLatestRunningAiRunUsage,
      sendAiPanelMessage,
      materializeSalesAiReplySet,
      readSalesAiReplySetByAnchor,
      createHumanAssistantHandoff,
      createCommercialAssistantHandoff,
      loadSalesAiOperatingWindowAuthority,
      recordPhysicalSignaturePreference: recordDetectedPhysicalSignaturePreference,
      ...deps,
    };
    const organizationId = String(params.organizationId || "").trim();
    const storeId = String(params.storeId || "").trim();
    const conversationId = String(params.conversationId || "").trim();
    const scheduledResumeContext = params.executionContext
      ? resolveScheduledSalesResumeExecutionContext(params.executionContext)
      : null;

    if (params.executionContext && !scheduledResumeContext) {
      return {
        ok: false,
        error: "INVALID_SCHEDULED_RESUME_CONTEXT",
        message:
          "A retomada programada nao possui contexto valido, vencido e ancorado para execucao.",
      };
    }

    if (!organizationId || !storeId || !conversationId) {
      return {
        ok: false,
        error: "MISSING_REQUIRED_FIELDS",
        message: "organizationId, storeId e conversationId são obrigatórios.",
      };
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !supabaseServiceKey) {
      return {
        ok: false,
        error: "SUPABASE_ENV_MISSING",
        message:
          "Verifique NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY.",
      };
    }

    const supabase = resolvedDeps.createSupabaseClient(
      supabaseUrl,
      supabaseServiceKey,
    );
    const systemSupabase = resolvedDeps.createSupabaseClient(
      supabaseUrl,
      supabaseServiceKey,
    );

    let canonicalScope: Awaited<
      ReturnType<typeof resolveConversationAiWindowStateScope>
    >;
    try {
      canonicalScope = await resolveConversationAiWindowStateScope({
        supabase,
        conversationId,
        expectedOrganizationId: organizationId,
        expectedStoreId: storeId,
      });
    } catch (scopeError) {
      const mappedScopeError = mapConversationScopeResolutionError(scopeError);

      if (!mappedScopeError.ok) {
        return mappedScopeError.result;
      }

      throw scopeError;
    }

    const canonicalOrganizationId = canonicalScope.organizationId;
    const canonicalStoreId = canonicalScope.storeId;
    const canonicalConversationId = canonicalScope.conversationId;
    const conversation: ConversationRow = {
      id: canonicalConversationId,
      organization_id: canonicalOrganizationId,
      lead_id: canonicalScope.leadId,
      is_human_active: canonicalScope.isHumanActive,
    };

    if (!conversation) {
      return {
        ok: false,
        error: "CONVERSATION_NOT_FOUND",
        message: "Conversa não encontrada para a organização informada.",
      };
    }

    const normalizedConversation = conversation as ConversationRow;

    if (normalizedConversation.is_human_active) {
      return {
        ok: false,
        error: "HUMAN_HANDOFF_ACTIVE",
        message:
          "A conversa está com humano ativo. A IA não deve responder automaticamente.",
      };
    }

    try {
      const humanControl = await readSalesAiHumanControlState({
        supabase,
        organizationId: canonicalOrganizationId,
        storeId: canonicalStoreId,
        conversationId: canonicalConversationId,
      });
      if (humanControl.blocked) {
        return {
          ok: false,
          error: humanControl.hardHold ? "HARD_HOLD_ACTIVE" : "HUMAN_HANDOFF_ACTIVE",
          message: "A autoridade humana ativa bloqueia a resposta automática.",
        };
      }
    } catch (humanControlError: any) {
      return {
        ok: false,
        error: "HUMAN_CONTROL_STATE_UNAVAILABLE",
        message:
          humanControlError?.message ||
          "Não foi possível determinar a autoridade humana da conversa.",
      };
    }

    const operationalGuard = await resolvedDeps.detectOpenAssistantOperationalFlow({
      supabase,
      organizationId: canonicalOrganizationId,
      storeId: canonicalStoreId,
      conversationId: canonicalConversationId,
    });

    if (operationalGuard.blocked) {
      return {
        ok: false,
        error: "OPERATIONAL_TASK_ACTIVE_FOR_CONVERSATION",
        message:
          "Existe uma tarefa operacional da assistente ativa para esta conversa. A IA vendedora não deve responder automaticamente enquanto a assistente operacional conduz essa tratativa.",
        context: {
          guard: operationalGuard,
        },
      };
    }

    const boundaryBeforeGeneration = await resolvedDeps.loadConversationMessageBoundaryState({
      supabase,
      conversationId: canonicalConversationId,
    });

    if (!boundaryBeforeGeneration.lastIncomingCustomerMessageId) {
      return {
        ok: false,
        error: "NO_RECENT_CUSTOMER_MESSAGE_FOR_AI_REPLY",
        message:
          "Nao encontrei mensagem recente do cliente para gerar resposta comercial.",
      };
    }

    if (
      scheduledResumeContext &&
      boundaryBeforeGeneration.lastIncomingCustomerMessageId !==
        scheduledResumeContext.anchorMessageId
    ) {
      return buildAiReplySupersededResult();
    }

    if (
      !scheduledResumeContext &&
      hasAiReplyAfterLatestCustomerMessage(boundaryBeforeGeneration)
    ) {
      if (!deps?.sendAiPanelMessage || deps?.materializeSalesAiReplySet) {
        const confirmedSet = await resolvedDeps.readSalesAiReplySetByAnchor!({
          supabase: systemSupabase,
          organizationId: canonicalOrganizationId,
          storeId: canonicalStoreId,
          conversationId: canonicalConversationId,
          anchorMessageId: boundaryBeforeGeneration.lastIncomingCustomerMessageId,
        });
        if (confirmedSet) {
          const replay = buildSalesAiReplySetReplayResult(confirmedSet);
          const humanControlActive = await isSalesAiHumanControlActive({
            supabase,
            organizationId: canonicalOrganizationId,
            storeId: canonicalStoreId,
            conversationId: canonicalConversationId,
          });
          if (humanControlActive) return replay;
          const postCommitEffects =
            await reconcileConfirmedSalesAiReplySetPostCommitEffects({
              supabase,
              canonicalScope,
              leadId: normalizedConversation.lead_id || null,
              systemSupabase,
              row: confirmedSet,
              organizationId: canonicalOrganizationId,
              storeId: canonicalStoreId,
              conversationId: canonicalConversationId,
              anchorMessageId:
                boundaryBeforeGeneration.lastIncomingCustomerMessageId,
            });
          return {
            ...replay,
            context: {
              ...replay.context,
              crossSellSuggestionLedger:
                postCommitEffects.crossSellSuggestionLedger,
              operationalFollowUpDecisionRecovery:
                postCommitEffects.operationalFollowUpDecisionRecovery,
            },
          };
        }
      }
      return {
        ok: false,
        error: "AI_REPLY_ALREADY_EXISTS_FOR_LATEST_CUSTOMER_MESSAGE",
        message:
          "Ja existe resposta da IA depois da ultima mensagem do cliente. Ignorando execucao duplicada.",
      };
    }

    const salesAiOperatingWindowContext =
      await resolvedDeps.loadSalesAiOperatingWindowAuthority({
        supabase,
        organizationId: canonicalOrganizationId,
        storeId: canonicalStoreId,
      });

    if (salesAiOperatingWindowContext.decision === "AI_NOT_ALLOWED_NOW") {
      await persistAfterHoursResume({
        supabase,
        canonicalScope,
        leadId: normalizedConversation.lead_id || null,
        anchorMessageId: boundaryBeforeGeneration.lastIncomingCustomerMessageId,
        lastCustomerMessageAt: boundaryBeforeGeneration.lastIncomingCustomerMessageAt,
        operatingWindowContext: salesAiOperatingWindowContext,
      });

      return {
        ok: false,
        error: "SALES_AI_NOT_ALLOWED_NOW",
        message:
          "A politica operacional canonica nao permite resposta automatica da IA comercial neste momento.",
        context: {
          salesAiOperatingWindowContext,
        },
      };
    }

    if (!scheduledResumeContext) {
      await clearPendingResumeArtifacts({
        supabase,
        canonicalScope,
        customerMessageAt: boundaryBeforeGeneration.lastIncomingCustomerMessageAt,
        preserveReason: false,
        nextResumeReason: null,
        queueCancelReason: "cancelled_by_new_customer_message",
      });
    }

    if (!scheduledResumeContext) {
      if (boundaryBeforeGeneration.lastIncomingCustomerMessageContent) {
        await resolvedDeps.recordPhysicalSignaturePreference({
          supabase: supabase as unknown as PhysicalSignatureSupabase,
          organizationId: canonicalOrganizationId,
          storeId: canonicalStoreId,
          conversationId: canonicalConversationId,
          leadId: normalizedConversation.lead_id || null,
          sourceMessageId: boundaryBeforeGeneration.lastIncomingCustomerMessageId,
          message: boundaryBeforeGeneration.lastIncomingCustomerMessageContent,
        });
      }

      const contractAcceptanceResult =
        await resolvedDeps.tryHandleCustomerContractAcceptance({
          supabase,
          organizationId: canonicalOrganizationId,
          storeId: canonicalStoreId,
          conversationId: canonicalConversationId,
          leadId: normalizedConversation.lead_id || null,
          anchorMessageId: boundaryBeforeGeneration.lastIncomingCustomerMessageId,
        });

      if (contractAcceptanceResult) {
        return contractAcceptanceResult;
      }
    }

    const generationResult = await resolvedDeps.generateAiSalesReply({
      organizationId: canonicalOrganizationId,
      storeId: canonicalStoreId,
      conversationId: canonicalConversationId,
      anchorMessageId: boundaryBeforeGeneration.lastIncomingCustomerMessageId,
      salesAiOperatingWindowContext,
      ...(scheduledResumeContext
        ? {
            scheduledResumeContext: {
              reason: scheduledResumeContext.reason,
              resumeAt: scheduledResumeContext.resumeAt,
              styleHint: scheduledResumeContext.styleHint,
            },
          }
        : {}),
    });

    if (generationResult.ok === false) {
      return {
        ok: false,
        error: generationResult.error,
        message: generationResult.message,
        diagnostic: generationResult.diagnostic,
      };
    }

    let aiText = String(generationResult.aiText || "").trim();
    const generationAnchorMessageId = String(generationResult.anchorMessageId || "").trim();
    const simulationAnchorMessageId =
      String(params.simulationAnchorMessageId || "").trim() || null;
    const generationResponseAnchorCommercialContext =
      (generationResult.context?.responseAnchorCommercialContext ||
        null) as ResponseAnchorCommercialContext | null;
    const generationResolvedCommercialOpportunityId =
      String(
        generationResult.context?.resolvedCommercialOpportunityId || "",
      ).trim() || null;
    const generationEffectiveReplyCommercialOpportunityId =
      String(
        generationResult.context?.effectiveReplyCommercialOpportunityId ||
          generationResolvedCommercialOpportunityId ||
          "",
      ).trim() || null;
    const rawCustomerCatalogDocumentActions =
      generationResult.context?.customerCatalogDocumentActions;
    const customerCatalogDocumentActions =
      normalizeCustomerCatalogDocumentActions(
        rawCustomerCatalogDocumentActions,
      );
    const crossSellSuggestionsActuallyIncluded =
      normalizeCrossSellSuggestionsActuallyIncluded(
        generationResult.context?.crossSellSuggestionsActuallyIncluded,
      );
    const generationOperationalFollowUpKind = String(
      (generationResult.context?.operationalFollowUpDecision as
        | { kind?: unknown }
        | null
        | undefined)?.kind || "none",
    );

    if (
      Array.isArray(rawCustomerCatalogDocumentActions) &&
      rawCustomerCatalogDocumentActions.length !==
        customerCatalogDocumentActions.length &&
      generationOperationalFollowUpKind !== "stop_contact"
    ) {
      return {
        ok: false,
        error: "CUSTOMER_CATALOG_DOCUMENT_ACTION_INVALID",
        message:
          "A geração retornou uma ação de catálogo inválida e o envio foi bloqueado com segurança.",
        aiText,
      };
    }

    if (
      !generationAnchorMessageId ||
      generationAnchorMessageId !== boundaryBeforeGeneration.lastIncomingCustomerMessageId
    ) {
      return {
        ok: false,
        error: AI_REPLY_GENERATION_ANCHOR_MISMATCH,
        message:
          "A geracao nao preservou a mensagem-ancora capturada antes da execucao. A resposta foi descartada com seguranca.",
      };
    }

    if (
      simulationAnchorMessageId &&
      simulationAnchorMessageId !== generationAnchorMessageId
    ) {
      return {
        ok: false,
        error: "SIMULATION_ANCHOR_MISMATCH",
        message:
          "A simulacao nao preservou a mensagem-ancora criada pelo simulador. A resposta foi descartada com seguranca.",
      };
    }

    if (!aiText) {
      return {
        ok: false,
        error: "EMPTY_AI_TEXT",
        message: "A IA não retornou texto para salvar.",
      };
    }

    try {
      await resolvedDeps.updateLatestRunningAiRunUsage({
        supabase,
        organizationId: canonicalOrganizationId,
        storeId: canonicalStoreId,
        conversationId: canonicalConversationId,
        usage: generationResult.usage,
      });
    } catch (usageError: any) {
      console.warn("[zion-ai-usage] Falha ao registrar uso/custo do ai_run", {
        organizationId,
        storeId,
        conversationId,
        error: usageError?.message || usageError,
      });
    }

    const boundaryBeforeSave = await resolvedDeps.loadConversationMessageBoundaryState({
      supabase,
      conversationId: canonicalConversationId,
    });

    if (
      boundaryBeforeSave.lastIncomingCustomerMessageId !==
      boundaryBeforeGeneration.lastIncomingCustomerMessageId
    ) {
      return buildAiReplySupersededResult(aiText);
    }

    // A takeover can arrive while generation is in flight. Re-read the
    // canonical human authority before materialization or any outbound
    // effect; the earlier pre-generation check is not sufficient.
    try {
      const humanControlBeforeSave = await readSalesAiHumanControlState({
        supabase,
        organizationId: canonicalOrganizationId,
        storeId: canonicalStoreId,
        conversationId: canonicalConversationId,
      });
      if (humanControlBeforeSave.blocked) {
        return {
          ok: false,
          error: humanControlBeforeSave.hardHold
            ? "HARD_HOLD_ACTIVE"
            : "HUMAN_HANDOFF_ACTIVE",
          message:
            "A autoridade humana foi ativada durante a geração; a resposta automática foi descartada.",
          aiText,
        };
      }
    } catch (humanControlError: any) {
      return {
        ok: false,
        error: "HUMAN_CONTROL_STATE_UNAVAILABLE",
        message:
          humanControlError?.message ||
          "Não foi possível revalidar a autoridade humana antes de salvar a resposta.",
        aiText,
      };
    }

    const aiBoundaryChangedDuringGeneration =
      boundaryBeforeSave.lastAiMessageId !==
        boundaryBeforeGeneration.lastAiMessageId ||
      boundaryBeforeSave.lastAiMessageAt !==
        boundaryBeforeGeneration.lastAiMessageAt;

    if (
      scheduledResumeContext
        ? aiBoundaryChangedDuringGeneration
        : hasAiReplyAfterLatestCustomerMessage(boundaryBeforeSave)
    ) {
      if (!deps?.sendAiPanelMessage || deps?.materializeSalesAiReplySet) {
        const confirmedSet = await resolvedDeps.readSalesAiReplySetByAnchor!({
          supabase: systemSupabase,
          organizationId: canonicalOrganizationId,
          storeId: canonicalStoreId,
          conversationId: canonicalConversationId,
          anchorMessageId: generationAnchorMessageId,
        });
        if (confirmedSet) {
          const replay = buildSalesAiReplySetReplayResult(confirmedSet);
          const humanControlActive = await isSalesAiHumanControlActive({
            supabase,
            organizationId: canonicalOrganizationId,
            storeId: canonicalStoreId,
            conversationId: canonicalConversationId,
          });
          if (humanControlActive) return replay;
          const postCommitEffects =
            await reconcileConfirmedSalesAiReplySetPostCommitEffects({
              supabase,
              canonicalScope,
              leadId: normalizedConversation.lead_id || null,
              systemSupabase,
              row: confirmedSet,
              organizationId: canonicalOrganizationId,
              storeId: canonicalStoreId,
              conversationId: canonicalConversationId,
              anchorMessageId: generationAnchorMessageId,
            });
          return {
            ...replay,
            context: {
              ...replay.context,
              crossSellSuggestionLedger:
                postCommitEffects.crossSellSuggestionLedger,
              operationalFollowUpDecisionRecovery:
                postCommitEffects.operationalFollowUpDecisionRecovery,
            },
          };
        }
      }
      return {
        ok: false,
        error: "AI_REPLY_ALREADY_EXISTS_FOR_LATEST_CUSTOMER_MESSAGE",
        message:
          "Outra execucao ja respondeu a ultima mensagem do cliente. Ignorando duplicidade.",
        aiText,
      };
    }

    const requestedHumanHandoff =
      generationResult.context?.humanHandoff || null;
    const generationNeedsClarification =
      generationResult.context?.commercialMessageIntentResolution?.decisionKind ===
      "needs_clarification";

    const requestedCommercialHandoff =
      generationNeedsClarification || requestedHumanHandoff?.shouldCreateTask === true
        ? null
        : generationResult.context?.commercialHandoff || null;
    let validatedCommercialHandoff = requestedCommercialHandoff;
    let requestedCommercialOpportunityId: string | null = null;

    if (requestedCommercialHandoff?.shouldCreateTask) {
      const opportunityResolution =
        await resolveCommercialOpportunityForCommercialHandoff({
          supabase,
          organizationId: canonicalOrganizationId,
          storeId: canonicalStoreId,
          conversationId: canonicalConversationId,
          leadId: normalizedConversation.lead_id || null,
          handoff: requestedCommercialHandoff,
          resolvedCommercialOpportunityId: generationResolvedCommercialOpportunityId,
        });

      if (!opportunityResolution.ok) {
        console.info("[zion-ai-sales-handoff] commercial handoff blocked", {
          reason: opportunityResolution.error,
          organizationId: canonicalOrganizationId,
          storeId: canonicalStoreId,
          conversationId: canonicalConversationId,
        });

        return {
          ok: false,
          error: opportunityResolution.error,
          message: opportunityResolution.message,
          aiText: opportunityResolution.message,
          context: generationResult.context,
        };
      }

      validatedCommercialHandoff = opportunityResolution.handoff;
      requestedCommercialOpportunityId =
        opportunityResolution.commercialOpportunityId;

      if (validatedCommercialHandoff && requestedCommercialOpportunityId) {
        try {
          const similarOpenHandoff = await findExistingCommercialHandoffTask({
            supabase,
            organizationId: canonicalOrganizationId,
            storeId: canonicalStoreId,
            conversationId: canonicalConversationId,
            taskType: validatedCommercialHandoff.taskType,
            commercialOpportunityId: requestedCommercialOpportunityId,
          });

          if (similarOpenHandoff) {
            aiText =
              validatedCommercialHandoff.taskType === "commercial_quote_request"
                ? "Seu pedido de orcamento ja esta aberto por aqui. Se quiser, eu tambem posso organizar os detalhes do que voce procura para facilitar o retorno da loja."
                : "Essa solicitacao de visita ja esta aberta por aqui. Se quiser, me confirma sua cidade e um bom dia ou periodo que isso ajuda no retorno da loja.";
          }
        } catch (handoffLookupError) {
          console.warn("[zion-ai-sales-handoff] Falha ao verificar handoff comercial antes do envio", {
            organizationId,
            storeId,
            conversationId,
            error:
              handoffLookupError instanceof Error
                ? handoffLookupError.message
                : String(handoffLookupError || ""),
          });
        }
      }
    }

    let humanHandoffResult: HumanHandoffCreationResult | null =
      null;

    if (requestedHumanHandoff?.shouldCreateTask === true) {
      try {
        humanHandoffResult =
          await resolvedDeps.createHumanAssistantHandoff({
            supabase,
            organizationId: canonicalOrganizationId,
            storeId: canonicalStoreId,
            conversationId: canonicalConversationId,
            leadId: normalizedConversation.lead_id || null,
            humanHandoff: requestedHumanHandoff,
            sourceMessageId: generationAnchorMessageId,
          });
      } catch (humanHandoffError: any) {
        return {
          ok: false,
          error: "HUMAN_HANDOFF_CREATION_FAILED",
          message:
            humanHandoffError?.message ||
            "Nao foi possivel registrar o pedido de atendimento humano com seguranca.",
          aiText,
        };
      }

      const humanHandoffConfirmed =
        humanHandoffResult.created ||
        humanHandoffResult.reason ===
          "similar_open_human_handoff_already_exists" ||
        humanHandoffResult.reason === "same_handoff_operation_already_exists";

      if (!humanHandoffConfirmed) {
        return {
          ok: false,
          error: "HUMAN_HANDOFF_CREATION_FAILED",
          message:
            "O pedido de atendimento humano nao ficou confirmado como pendencia bloqueante.",
          aiText,
        };
      }
    }

    const operationalFollowUpDecision =
      generationResult.context?.operationalFollowUpDecision || {
        kind: "none",
        reason: "none",
      };
    const operationalFollowUpDecisionKind = String(
      (operationalFollowUpDecision as { kind?: unknown } | null | undefined)?.kind ||
        "none",
    );
    const effectiveOperationalFollowUpDecision: OperationalFollowUpDecision =
      scheduledResumeContext || operationalFollowUpDecisionKind === "restore_contact"
        ? { kind: "none", reason: "none" }
        : operationalFollowUpDecision;

    if (!scheduledResumeContext && operationalFollowUpDecisionKind === "stop_contact") {
      if (!generationResolvedCommercialOpportunityId) {
        return {
          ok: false,
          error: "STOP_CONTACT_COMMERCIAL_OPPORTUNITY_MISSING",
          message:
            "A IA identificou pedido para parar contato, mas nenhuma oportunidade comercial canônica exata foi resolvida.",
          aiText,
        };
      }

      try {
        await optOutCommercialOpportunityFollowUpForStopContact({
          systemSupabase,
          organizationId: canonicalOrganizationId,
          storeId: canonicalStoreId,
          conversationId: canonicalConversationId,
          commercialOpportunityId: generationResolvedCommercialOpportunityId,
          sourceMessageId: generationAnchorMessageId,
        });
      } catch (optOutError: any) {
        console.warn("[zion-ai-sales-followup] Falha ao registrar opt-out por stop_contact", {
          organizationId: canonicalOrganizationId,
          storeId: canonicalStoreId,
          conversationId: canonicalConversationId,
          commercialOpportunityId: generationResolvedCommercialOpportunityId,
          sourceMessageId: generationAnchorMessageId,
          error: optOutError?.message || optOutError,
        });

        return {
          ok: false,
          error: "FOLLOWUP_OPT_OUT_FAILED",
          message:
            optOutError?.message ||
            "Nao foi possivel registrar o opt-out canonico antes da resposta automatica.",
          aiText,
        };
      }
    }

    if (!scheduledResumeContext && operationalFollowUpDecisionKind === "restore_contact") {
      if (!generationResolvedCommercialOpportunityId) {
        return {
          ok: false,
          error: "RESTORE_CONTACT_COMMERCIAL_OPPORTUNITY_MISSING",
          message:
            "A IA identificou reconsentimento de contato, mas nenhuma oportunidade comercial canonica exata foi resolvida.",
          aiText,
        };
      }

      try {
        await restoreCommercialOpportunityContactConsentForExplicitCustomerRequest({
          systemSupabase,
          organizationId: canonicalOrganizationId,
          storeId: canonicalStoreId,
          conversationId: canonicalConversationId,
          commercialOpportunityId: generationResolvedCommercialOpportunityId,
          sourceMessageId: generationAnchorMessageId,
        });
      } catch (restoreError: any) {
        console.warn("[zion-ai-sales-followup] Falha ao restaurar consentimento por restore_contact", {
          organizationId: canonicalOrganizationId,
          storeId: canonicalStoreId,
          conversationId: canonicalConversationId,
          commercialOpportunityId: generationResolvedCommercialOpportunityId,
          sourceMessageId: generationAnchorMessageId,
          error: restoreError?.message || restoreError,
        });

        return {
          ok: false,
          error: "FOLLOWUP_CONTACT_RESTORE_FAILED",
          message:
            restoreError?.message ||
            "Nao foi possivel restaurar o consentimento canonico antes da resposta automatica.",
          aiText,
        };
      }
    }

    const salesAiExternalMetadata =
      generationEffectiveReplyCommercialOpportunityId
      ? {
          outbound_kind:
            operationalFollowUpDecisionKind === "stop_contact"
              ? "stop_contact_ack"
              : "reactive_ai_reply",
          source_message_id: generationAnchorMessageId,
          commercial_opportunity_id:
            generationEffectiveReplyCommercialOpportunityId,
        }
      : null;
    const outboundKind =
      salesAiExternalMetadata?.outbound_kind === "stop_contact_ack"
        ? "stop_contact_ack"
        : "reactive_ai_reply";
    const suppressCommercialMedia =
      outboundKind === "stop_contact_ack" ||
      operationalFollowUpDecisionKind === "stop_contact";

    const rawCatalogPhotoAction = generationResult.context?.catalogPhotoAction;
    const catalogPhotoAction = normalizeCatalogPhotoAction(rawCatalogPhotoAction);
    if (
      isRecord(rawCatalogPhotoAction) &&
      rawCatalogPhotoAction.shouldSend === true &&
      !suppressCommercialMedia &&
      !catalogPhotoAction
    ) {
      return {
        ok: false,
        error: "CUSTOMER_CATALOG_PHOTO_ACTION_INVALID",
        message:
          "A identidade canonica da foto de catalogo e invalida; nenhuma parte da resposta foi persistida.",
        aiText,
      };
    }

    const replyDocumentActions = suppressCommercialMedia || generationNeedsClarification
      ? []
      : customerCatalogDocumentActions;
    const replyPhotoAction =
      suppressCommercialMedia || generationNeedsClarification
        ? null
        : catalogPhotoAction;

    let customerCatalogDocumentSendExternal = false;

    if (
      replyDocumentActions.some(
        (action) =>
          action.organizationId !== canonicalOrganizationId ||
          action.storeId !== canonicalStoreId,
      )
    ) {
      return {
        ok: false,
        error: "CUSTOMER_CATALOG_DOCUMENT_SCOPE_MISMATCH",
        message:
          "A ação de catálogo não corresponde ao escopo canônico da conversa e foi bloqueada.",
        aiText,
      };
    }

    if (replyDocumentActions.length > 0) {
      try {
        customerCatalogDocumentSendExternal = await isRealWhatsappConversation({
          supabase,
          organizationId: canonicalOrganizationId,
          storeId: canonicalStoreId,
          conversationId: canonicalConversationId,
        });
      } catch (catalogChannelDetectionError: any) {
        return {
          ok: false,
          error: "CUSTOMER_CATALOG_CHANNEL_DETECTION_FAILED",
          message:
            catalogChannelDetectionError?.message ||
            "Falha ao validar o canal antes de enviar catálogo ao cliente.",
          aiText,
        };
      }
    }

    let messageId: string | null = null;
    let crossSellSuggestionLedger: CrossSellSuggestionLedgerResult | null = null;
    let materializedReplySet: SalesAiReplySetRow | null = null;
    const materializationAiMessageTimestamp = new Date().toISOString();

    try {
      const humanControl = await readSalesAiHumanControlState({
        supabase,
        organizationId: canonicalOrganizationId,
        storeId: canonicalStoreId,
        conversationId: canonicalConversationId,
      });
      if (humanControl.blocked) {
        return {
          ok: false,
          error: humanControl.hardHold ? "HARD_HOLD_ACTIVE" : "HUMAN_HANDOFF_ACTIVE",
          message: "A autoridade humana foi ativada durante a execução da IA.",
          aiText,
        };
      }
    } catch (humanControlError: any) {
      return {
        ok: false,
        error: "HUMAN_CONTROL_STATE_UNAVAILABLE",
        message:
          humanControlError?.message ||
          "Não foi possível revalidar a autoridade humana antes da saída.",
        aiText,
      };
    }

    if (deps?.sendAiPanelMessage && !deps?.materializeSalesAiReplySet) {
      try {
        messageId = await resolvedDeps.sendAiPanelMessage({
        supabase,
        organizationId: canonicalOrganizationId,
        storeId: canonicalStoreId,
        conversationId: canonicalConversationId,
        aiText,
        salesAiExternalMetadata,
      });
    } catch (sendError: any) {
      return {
        ok: false,
        error: "PANEL_SEND_MESSAGE_FAILED",
        message: sendError?.message || "Falha ao enviar resposta da IA.",
        aiText,
      };
    }

    crossSellSuggestionLedger =
      await recordIncludedCrossSellSuggestionsBySystem({
        systemSupabase,
        organizationId: canonicalOrganizationId,
        storeId: canonicalStoreId,
        commercialOpportunityId: generationResolvedCommercialOpportunityId,
        conversationId: canonicalConversationId,
        suggestionMessageId: messageId,
        sourceMessageId: generationAnchorMessageId,
        suggestions: crossSellSuggestionsActuallyIncluded,
      });

    if (replyDocumentActions.length > 0) {
      try {
        await persistCustomerCatalogDocumentActions({
          supabase,
          organizationId: canonicalOrganizationId,
          storeId: canonicalStoreId,
          conversationId: canonicalConversationId,
          anchorMessageId: generationAnchorMessageId,
          actions: replyDocumentActions,
          sendExternal: customerCatalogDocumentSendExternal,
        });
      } catch (catalogDocumentInsertError: any) {
        return {
          ok: false,
          error: "CUSTOMER_CATALOG_DOCUMENT_PERSIST_FAILED",
          message:
            catalogDocumentInsertError?.message ||
            "Falha ao persistir catálogo autorizado para o cliente.",
          aiText,
        };
      }
    }

    if (
      replyPhotoAction &&
      /^https?:\/\//i.test(replyPhotoAction.publicUrl) &&
      replyPhotoAction.organizationId === canonicalOrganizationId &&
      replyPhotoAction.storeId === canonicalStoreId
    ) {
      try {
        const imageMetadata: Record<string, unknown> = {
          media_purpose: "catalog_product_photo",
          catalog_photo_action: true,
          target_type: replyPhotoAction.targetType,
          source: replyPhotoAction.source,
          pool_id: replyPhotoAction.poolId,
          pool_name: replyPhotoAction.poolName,
          catalog_item_id: replyPhotoAction.catalogItemId,
          catalog_item_name: replyPhotoAction.catalogItemName,
          catalog_item_sku: replyPhotoAction.catalogItemSku,
          storage_bucket: replyPhotoAction.bucket,
          storage_path: replyPhotoAction.storagePath,
          generated_by: "ai_sales",
          auto_sent: true,
          reason: replyPhotoAction.reason,
        };

        const { error: imageInsertError } = await supabase.rpc("insert_message", {
          p_conversation_id: canonicalConversationId,
          p_sender: "ai",
          p_direction: "outgoing",
          p_message_type: "image",
          p_content: replyPhotoAction.caption,
          p_media_url: replyPhotoAction.publicUrl,
          p_external_message_id: null,
          p_metadata: imageMetadata,
        });

        if (imageInsertError) {
          console.warn("[zion-ai-sales-photo] Falha ao persistir imagem de catalogo", {
            organizationId,
            storeId,
            conversationId,
            targetType: replyPhotoAction.targetType,
            poolId: replyPhotoAction.poolId,
            catalogItemId: replyPhotoAction.catalogItemId,
            error: imageInsertError.message,
          });
        }
      } catch (catalogPhotoInsertError: any) {
        console.warn("[zion-ai-sales-photo] Erro inesperado ao persistir imagem de catalogo", {
          organizationId,
          storeId,
          conversationId,
          targetType: replyPhotoAction.targetType,
          poolId: replyPhotoAction.poolId,
          catalogItemId: replyPhotoAction.catalogItemId,
          error:
            catalogPhotoInsertError instanceof Error
              ? catalogPhotoInsertError.message
              : String(catalogPhotoInsertError || ""),
        });
      }
    }

    } else {
      if (
        replyPhotoAction &&
        (replyPhotoAction.organizationId !== canonicalOrganizationId ||
          replyPhotoAction.storeId !== canonicalStoreId)
      ) {
        return {
          ok: false,
          error: "CUSTOMER_CATALOG_PHOTO_SCOPE_MISMATCH",
          message:
            "A foto de catalogo nao corresponde ao escopo canonico da conversa e foi bloqueada.",
          aiText,
        };
      }

      const externalAuthorized = shouldAuthorizeExternalSalesAiReply({
        anchorOrigin: generationResult.context?.anchorMessageOrigin,
        hasExternalReplyMetadata: Boolean(
          salesAiExternalMetadata &&
            salesAiExternalMetadata.outbound_kind === outboundKind,
        ),
        simulationAnchorMessageId,
        generationAnchorMessageId,
      });
      const durableCommercialMemoryPromotion =
        buildDurableCommercialMemoryPromotionPayload({
          organizationId: canonicalOrganizationId,
          storeId: canonicalStoreId,
          leadId: normalizedConversation.lead_id || "",
          conversationId: canonicalConversationId,
          responseAnchorCommercialContext:
            generationResponseAnchorCommercialContext,
          commercialMessageIntentResolution:
            generationResult.context?.commercialMessageIntentResolution || null,
        });
      try {
        materializedReplySet = await resolvedDeps.materializeSalesAiReplySet!({
          supabase: systemSupabase,
          organizationId: canonicalOrganizationId,
          storeId: canonicalStoreId,
          conversationId: canonicalConversationId,
          leadId: normalizedConversation.lead_id || "",
          anchorMessageId: generationAnchorMessageId,
          commercialOpportunityId:
            generationEffectiveReplyCommercialOpportunityId,
          aiText,
          outboundKind,
          externalAuthorized,
          documentActions: replyDocumentActions,
          photoAction: replyPhotoAction,
          crossSellSuggestions: crossSellSuggestionsActuallyIncluded,
          operationalFollowUpDecision: effectiveOperationalFollowUpDecision,
          lastCustomerMessageAt:
            boundaryBeforeGeneration.lastIncomingCustomerMessageAt,
          lastAiMessageAt: materializationAiMessageTimestamp,
          postCommitRecoveryPayload: {
            commercial_handoff: validatedCommercialHandoff || null,
            pre_contract: {
              commercial_opportunity_id:
                generationResolvedCommercialOpportunityId,
              source_message_id: generationAnchorMessageId,
              customer_name: generationResult.context?.leadName || null,
              last_customer_message:
                generationResult.context?.lastCustomerMessage ||
                generationResult.context?.commercialHandoff?.lastCustomerMessage ||
                null,
            },
            qualification: {
              commercial_opportunity_id:
                generationResolvedCommercialOpportunityId,
              last_customer_message:
                generationResult.context?.lastCustomerMessage ||
                generationResult.context?.commercialHandoff?.lastCustomerMessage ||
                null,
            },
            commercial_memory_promotion: durableCommercialMemoryPromotion,
          },
          workerClaim: params.workerClaim,
        });
        messageId = materializedReplySet.text_message_id;
      } catch (materializationError: any) {
        return {
          ok: false,
          error: "SALES_AI_REPLY_SET_MATERIALIZATION_FAILED",
          message: "Falha ao materializar atomicamente a resposta da IA.",
          diagnostic:
            materializationError instanceof SalesAiPersistenceError
              ? materializationError.diagnostic
              : undefined,
          aiText,
        };
      }

      if (materializedReplySet.replayed === true) {
        return {
          ok: true,
          aiText,
          context: {
            ...generationResult.context,
            salesAiReplySet: {
              responseSetId: materializedReplySet.response_set_id,
              requestFingerprint: materializedReplySet.request_fingerprint,
              replayed: true,
              documentMessageIds: materializedReplySet.document_message_ids,
              photoMessageId: materializedReplySet.photo_message_id,
            },
          },
          usage: generationResult.usage,
          persisted: true,
          messageId,
        };
      }

      try {
        crossSellSuggestionLedger =
          await recordIncludedCrossSellSuggestionsBySystem({
            systemSupabase,
            organizationId: canonicalOrganizationId,
            storeId: canonicalStoreId,
            commercialOpportunityId: generationResolvedCommercialOpportunityId,
            conversationId: canonicalConversationId,
            suggestionMessageId: messageId,
            sourceMessageId: generationAnchorMessageId,
            suggestions: crossSellSuggestionsActuallyIncluded,
          });
      } catch (postCommitError: unknown) {
        console.warn("[zion-ai-sales-reply] Post-commit effect failed", {
          responseSetId: materializedReplySet.response_set_id,
          organizationId: canonicalOrganizationId,
          storeId: canonicalStoreId,
          conversationId: canonicalConversationId,
          error:
            postCommitError instanceof Error
              ? postCommitError.message
              : String(postCommitError || ""),
        });
        crossSellSuggestionLedger = {
          attempted: crossSellSuggestionsActuallyIncluded.length,
          registered: 0,
          failed: crossSellSuggestionsActuallyIncluded.length,
        };
      }
    }

    const aiMessageTimestamp = materializationAiMessageTimestamp;

    try {
      await persistOperationalFollowUpDecision({
        supabase,
        canonicalScope,
        leadId: normalizedConversation.lead_id || null,
        decision: effectiveOperationalFollowUpDecision,
        anchorMessageId: generationAnchorMessageId,
        lastCustomerMessageAt: boundaryBeforeGeneration.lastIncomingCustomerMessageAt,
        lastAiMessageAt: aiMessageTimestamp,
      });
    } catch (postCommitError: unknown) {
      if (!materializedReplySet) {
        throw postCommitError;
      }
      console.warn("[zion-ai-sales-reply] Operational follow-up effect failed after commit", {
        responseSetId: materializedReplySet.response_set_id,
        organizationId: canonicalOrganizationId,
        storeId: canonicalStoreId,
        conversationId: canonicalConversationId,
        error:
          postCommitError instanceof Error
            ? postCommitError.message
            : String(postCommitError || ""),
      });
    }

    let commercialHandoffResult: CommercialHandoffCreationResult | null = null;

    try {
      commercialHandoffResult = await resolvedDeps.createCommercialAssistantHandoff({
        supabase,
        systemSupabase,
        organizationId: canonicalOrganizationId,
        storeId: canonicalStoreId,
        conversationId: canonicalConversationId,
        leadId: normalizedConversation.lead_id || null,
        handoff: validatedCommercialHandoff,
        generationAnchorMessageId,
        quotePreparationAnchorStillCurrent:
          generationAnchorMessageId ===
          boundaryBeforeSave.lastIncomingCustomerMessageId,
      });
    } catch (handoffError: any) {
      commercialHandoffResult = {
        created: false,
        skipped: false,
        reason: "handoff_creation_failed",
        error: handoffError?.message || String(handoffError || ""),
      };
      console.warn("[zion-ai-sales-handoff] Falha ao criar pendência comercial", {
        organizationId,
        storeId,
        conversationId,
        error: handoffError?.message || handoffError,
      });
    }

    let preContractCardResult: ContractWorkflowCardCreationResult | null = null;

    try {
      preContractCardResult = await maybeCreateAssistantPreContractCardFromCustomerSignal({
        supabase,
        systemSupabase,
        organizationId: canonicalOrganizationId,
        storeId: canonicalStoreId,
        conversationId: canonicalConversationId,
        leadId: normalizedConversation.lead_id || null,
        commercialOpportunityId: generationResolvedCommercialOpportunityId,
        sourceMessageId: generationAnchorMessageId,
        customerName: generationResult.context?.leadName || null,
        lastCustomerMessage:
          generationResult.context?.lastCustomerMessage ||
          generationResult.context?.commercialHandoff?.lastCustomerMessage ||
          null,
      });
    } catch (preContractCardError: any) {
      preContractCardResult = {
        attempted: true,
        created: false,
        reason: "pre_contract_card_creation_failed",
        error: preContractCardError?.message || String(preContractCardError || ""),
      };
      console.warn(
        "[zion-ai-sales-pre-contract] Falha ao criar card pre-contrato da assistente",
        {
          organizationId,
          storeId,
          conversationId,
          error: preContractCardError?.message || preContractCardError,
        }
      );
    }

    const shouldSkipQualificationBecauseBudgetProgressed =
      validatedCommercialHandoff?.shouldCreateTask === true &&
      validatedCommercialHandoff?.taskType === "commercial_quote_request" &&
      commercialHandoffResult?.crmAutoProgressed === true;

    let qualificationAutoProgressResult: CrmAutoProgressResult | null = null;

    if (shouldSkipQualificationBecauseBudgetProgressed) {
      qualificationAutoProgressResult = {
        attempted: false,
        progressed: false,
        reason: "budget_auto_progress_already_completed",
        skippedReason: "budget_auto_progress_already_completed",
      };
      console.info("[zion-ai-sales-qualification] fallback ignorado", {
        reason: "budget_auto_progress_already_completed",
        conversationId,
        taskId: commercialHandoffResult?.taskId || null,
      });
    } else {
      try {
        qualificationAutoProgressResult =
          await maybeAutoProgressCrmToQualificationFromSalesSignalCanonical({
            supabase,
            systemSupabase,
            organizationId: canonicalOrganizationId,
            storeId: canonicalStoreId,
            conversationId: canonicalConversationId,
            leadId: normalizedConversation.lead_id || null,
            commercialOpportunityId: generationResolvedCommercialOpportunityId,

            generationAnchorMessageId,
            lastCustomerMessage:
              generationResult.context?.lastCustomerMessage ||
              generationResult.context?.commercialHandoff?.lastCustomerMessage ||
              null,
          });
      } catch (qualificationProgressError: any) {
        qualificationAutoProgressResult = {
          attempted: true,
          progressed: false,
          reason: "crm_auto_progress_unexpected_failure",
          error:
            qualificationProgressError?.message ||
            String(qualificationProgressError || ""),
        };
        console.warn(
          "[zion-ai-sales-qualification] falha inesperada no autoavanço para qualificação",
          {
            organizationId,
            storeId,
            conversationId,
            error:
              qualificationProgressError?.message || qualificationProgressError,
          }
        );
      }
    }

    return {
      ok: true,
      aiText,
      context: {
        ...generationResult.context,
        qualificationAutoProgressResult,
        humanHandoffResult,
        commercialHandoffResult,
        preContractCardResult,
        crossSellSuggestionLedger,
        ...(materializedReplySet
          ? {
              salesAiReplySet: {
                responseSetId: materializedReplySet.response_set_id,
                requestFingerprint: materializedReplySet.request_fingerprint,
                replayed: materializedReplySet.replayed === true,
                documentMessageIds: materializedReplySet.document_message_ids,
                photoMessageId: materializedReplySet.photo_message_id,
              },
            }
          : {}),
      },
      usage: generationResult.usage,
      persisted: true,
      messageId,
    };
  } catch (error: any) {
    return mapGenerateAndSaveAiSalesReplyError(error);
  }
}
