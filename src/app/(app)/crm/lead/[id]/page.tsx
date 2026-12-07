"use client";

import { useCallback, KeyboardEvent, useEffect, useRef, useState, type ChangeEvent } from "react";
import { useLayoutEffect } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { getCanonicalCrmStage } from "@/config/crm";
import {
  canEnableConcludeOpportunityAction,
  canEnableReopenForPostSaleAction,
  canRenderConcludeOpportunityAction,
  canRenderReopenForPostSaleAction,
} from "./conclude-opportunity-visibility";
import {
  resolveManualQuoteCreationContext,
  buildManualQuoteCreationSnapshot,
  buildManualQuoteCreationStorageKey,
} from "./quote-create-operation";
import QuoteEditorModal from "../../QuoteEditorModal";
import ManualQuoteSuccessPanel from "../../ManualQuoteSuccessPanel";
import {
  normalizeManualQuoteItems,
  submitManualQuotePdf,
  getQuotePdfOperationId,
  clearQuotePdfOperationId,
} from "../../manual-quote-pdf";
import {
  createQuoteFormItemId,
  createEmptyQuoteFormItem,
  parseQuoteMoneyValue,
  convertReaisToCents,
  parseQuoteQuantityValue,
  formatCurrencyBRL,
  type QuoteFormItem,
} from "../../quote-editor-model";
import {
  prepareHumanQuoteEditRequest,
  submitHumanQuoteEditRequest,
  HumanQuoteEditRequestError,
  type HumanQuoteEditBase,
  type HumanQuoteEditItem,
  type HumanQuoteEditRequest,
} from "./human-quote-edit-request";
import CatalogProductComposerPicker, {
  type CatalogComposerProduct,
} from "./CatalogProductComposerPicker";
import { buildCatalogCommercialMessage } from "./catalog-commercial-message";
import { useStoreContext } from "@/components/StoreProvider";
import {
  isQuoteTechnicalServicesPolicyAvailable,
  type QuoteCatalogPrefillValues,
  type QuoteTechnicalServicesPolicy,
} from "./quote-catalog-prefill";
import { supabase } from "@/lib/supabaseBrowser";
import {
  buildGoogleMapsDirectionsUrl,
  buildStoreAddressText,
  type StoreGeneralAddressLike,
} from "@/lib/google-maps-route";
import { chooseContractPreviewTarget } from "./contract-panel-preview";
import {
  confirmManualContractSendFlow,
  prepareManualContractSendFlow,
  type ManualPrepareStageResult,
} from "./contract-send-orchestration";
import {
  ContractTemplateTextEditor,
  type ContractDraftState,
} from "./contract-template-text-editor";

type Lead = {
  id: string;
  organization_id: string;
  store_id: string | null;
  name: string | null;
  phone: string | null;
  state: string;
};

type Conversation = {
  id: string;
  organization_id: string;
  lead_id: string;
  created_at: string | null;
  status: string | null;
  is_human_active: boolean | null;
  last_status_reason: string | null;
  last_status_metadata: Record<string, unknown> | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  last_message_direction: string | null;
  last_message_sender: string | null;
};

type MessageRow = {
  id: string;
  sender: string | null;
  content: string | null;
  direction: string | null;
  message_type: string | null;
  media_url: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string | null;
  conversation_session_id?: string | null;
};

type HumanResponseCommitment = {
  id: string;
  conversation_id: string;
  conversation_session_id: string | null;
  source_message_id: string;
  responsible_user_id: string;
  due_at: string;
  status: "active" | "fulfilled" | "cancelled" | "expired";
  revision: number;
};

const CATALOG_COMMERCIAL_CAPTION_LIMIT = 1024;

type SelectedCatalogProduct = CatalogComposerProduct & {
  operationId: string;
  scopeKey: string;
  caption: string;
  originalDraft: string;
};








type CommercialTaskPayload = {
  intent?: string | null;
  next_step?: string | null;
  space_text?: string | null;
  handoff_type?: string | null;
  location_text?: string | null;
  handoff_origin?: string | null;
  recommended_model?: string | null;
  requested_area_m2?: number | string | null;
  needs_human_action?: boolean | null;
  relevant_objection?: string | null;
  conversation_summary?: string | null;
  customer_preferences?: string | null;
  last_customer_message?: string | null;
  preferred_period_text?: string | null;
  ad_model_or_requested_model?: string | null;
  allow_sales_ai_while_pending?: boolean | null;
  quote_preparation_manual_required?: boolean | null;
  quote_preparation_manual_required_at?: string | null;
};

type CommercialTask = {
  id: string;
  commercial_opportunity_id?: string | null;
  task_type: string;
  status: string | null;
  priority: string | null;
  title: string | null;
  description: string | null;
  related_lead_id: string | null;
  related_conversation_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  task_payload: CommercialTaskPayload | null;
  created_at: string | null;
  updated_at: string | null;
};

type Appointment = {
  id: string;
  commercial_opportunity_id?: string | null;
  lead_id: string | null;
  conversation_id: string | null;
  appointment_type: string | null;
  status: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  address_text: string | null;
  notes: string | null;
  created_at: string | null;
  updated_at: string | null;
};

type LeadDetailsResponse = {
  ok: boolean;
  lead?: Lead;
  conversation?: Conversation | null;
  messages?: MessageRow[];
  commercialTasks?: CommercialTask[];
  appointments?: Appointment[];
  qualificationFacts?: QualificationFactsSnapshot | null;
  storeGeneralAddress?: StoreGeneralAddressLike | null;
  opportunities?: OpportunitySummary[];
  selectedOpportunityId?: string | null;
  requiresOpportunitySelection?: boolean;
  error?: string;
  message?: string;
};

type QualificationKnownFact = {
  factKey?: string | null;
  state?: string | null;
  valueKind?: string | null;
  value?: unknown;
  normalizedValueText?: string | null;
  updatedAt?: string | null;
  lastEventId?: string | null;
};

type QualificationConflictFact = {
  factKey?: string | null;
  valueKind?: string | null;
  candidates?: unknown;
  updatedAt?: string | null;
  lastEventId?: string | null;
};

type QualificationFactsSnapshot = {
  organization_id?: string | null;
  store_id?: string | null;
  commercial_opportunity_id?: string | null;
  known_facts?: QualificationKnownFact[] | null;
  missing_fact_groups?: unknown;
  conflicts?: QualificationConflictFact[] | null;
  provenance_summary?: unknown;
  can_ask_next_question?: boolean | null;
  known_fact_count?: number | null;
  missing_group_count?: number | null;
  conflict_count?: number | null;
};

type OpportunitySummary = {
  id: string;
  organizationId: string;
  storeId: string;
  leadId: string;
  conversationId: string | null;
  stage: string | null;
  lifecycleCycle?: number | null;
  stageChangedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

type CommercialPriorityBand = "urgent" | "high" | "normal" | "low";

type CommercialOpportunityPriorityRow = {
  commercial_opportunity_id: string;
  priority_band: string | null;
  priority_rank: number | null;
  reason_codes: string[] | null;
};

type CommercialPriorityVisual = {
  label: string;
  description: string;
  buttonClass: string;
  iconClass: string;
};

const COMMERCIAL_PRIORITY_VISUALS: Record<
  CommercialPriorityBand,
  CommercialPriorityVisual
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
    description:
      "Este lead merece atenção agora. Há sinais importantes para continuar a negociação.",
    buttonClass:
      "bg-orange-50 text-orange-500 ring-orange-200 hover:bg-orange-100",
    iconClass: "text-orange-500",
  },
  normal: {
    label: "Média",
    description:
      "Este lead está em acompanhamento. A negociação continua ativa, mas sem grande urgência.",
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

const COMMERCIAL_PRIORITY_ORDER: CommercialPriorityBand[] = [
  "urgent",
  "high",
  "normal",
  "low",
];

function normalizeCommercialPriorityBand(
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

function getCommercialPriorityVisual(
  value: string | null | undefined
): CommercialPriorityVisual | null {
  const band = normalizeCommercialPriorityBand(value);
  return band ? COMMERCIAL_PRIORITY_VISUALS[band] : null;
}

function PriorityFlameIcon({ className = "h-4 w-4" }: { className?: string }) {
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
type ConcludeOpportunityResponse = {
  ok: boolean;
  commercialOpportunityId?: string;
  stage?: string;
  lifecycleCycle?: number;
  lifecycleEventId?: string;
  eventType?: string;
  reasonCode?: string;
  stageChangedAt?: string;
  updatedAt?: string;
  idempotencyKey?: string;
  error?: string;
  message?: string;
};

type PaymentProgressState = {
  assessmentState: string;
  progressState: string;
  reasonCode: string;
  resolverKey: string;
  resolverVersion: number;
  authorityFingerprint: string;
  confirmedAmountCents: number;
  eventCount: number;
  obligationSatisfied: boolean;
  settlementEventCount: number;
};

type PaymentHistoryItem = {
  id: string;
  eventKind: "payment" | "settlement";
  eventType: "confirmation" | "reversal" | null;
  amountCents: number | null;
  paymentMethod: string | null;
  paymentKind: "entry" | "partial" | "full" | "other" | null;
  source: string | null;
  sourceType: string | null;
  reasonCode: string | null;
  notes: string | null;
  reversedPaymentEventId: string | null;
  settlementState: "satisfied" | "reopened" | null;
  createdAt: string;
};

type PaymentGetResponse = {
  ok: boolean;
  commercialOpportunityId?: string;
  lifecycleCycle?: number | null;
  payment?: PaymentProgressState;
  paymentHistory?: PaymentHistoryItem[];
  error?: string;
  message?: string;
};

type PaymentActionResponse = {
  ok: boolean;
  action?: "confirm_payment" | "settle" | "reopen";
  commercialOpportunityId?: string;
  lifecycleCycle?: number;
  operationKey?: string;
  result?: Record<string, unknown> | null;
  error?: string;
  message?: string;
};

type ReopenForPostSaleResponse = {
  ok: boolean;
  commercialOpportunityId?: string;
  stage?: string;
  lifecycleCycle?: number;
  lifecycleEventId?: string;
  eventType?: string;
  reasonCode?: string;
  stageChangedAt?: string;
  updatedAt?: string;
  idempotencyKey?: string;
  error?: string;
  message?: string;
};

type NewCommercialCycleResponse = {
  ok: boolean;
  conversationId?: string;
  opportunityId?: string;
  replayed?: boolean;
  error?: string;
  message?: string;
};

type SimulateCustomerResponse = {
  ok: boolean;
  error?: string;
  message?: string;
  aiErrorCode?: string;
  diagnosticCode?: string;
  customerMessageSaved?: boolean;
  aiReplySaved?: boolean;
  conversationId?: string;
  organizationId?: string;
  storeId?: string;
  customerText?: string;
  aiText?: string;
  persisted?: boolean;
  context?: {
    lastCustomerMessage?: string;
    leadName?: string;
    poolCountUsed?: number;
    storeDisplayName?: string;
    resolvedStoreId?: string;
    requestedStoreId?: string | null;
  };
  flow?: {
    mode?: string;
    message?: string;
  };
  debug?: Record<string, unknown>;
};

type SignedMediaUrlResponse = {
  ok: boolean;
  signedUrl?: string;
  mimeType?: string | null;
  attachmentKind?: string | null;
  fileName?: string | null;
  expiresInSeconds?: number;
  error?: string;
  message?: string;
};



type GenerateSalesQuotePdfResponse = {
  ok: boolean;
  error?: string;
  message?: string;
  quoteId?: string;
  versionId?: string;
  status?: string;
};

type GeneratedQuoteSummary = {
  id: string;
  quote_number: string | null;
  title: string | null;
  status: string | null;
  total_cents: number | null;
  created_at: string | null;
  current_version_id: string | null;
  human_edit_eligible?: boolean;
  is_unlinked?: boolean;
  current_version: {
    id: string;
    status: string | null;
    original_filename: string | null;
    mime_type: string | null;
    size_bytes: number | null;
    storage_bucket: string | null;
    storage_path: string | null;
  } | null;
};

type CurrentCommercialProposalSummary = {
  proposal_state: string | null;
  current_quote_id: string | null;
  current_quote_version_id: string | null;
  commercial_opportunity_id?: string | null;
  reason_code?: string | null;
};

type SalesQuoteListResponse = {
  ok: boolean;
  quotes?: GeneratedQuoteSummary[];
  currentCommercialProposal?: CurrentCommercialProposalSummary | null;
  currentCommercialProposalAcceptance?: {
    acceptance_state: string | null;
    reason_code: string | null;
    current_quote_id: string | null;
    current_quote_version_id: string | null;
    accepted_at: string | null;
  } | null;
  error?: string;
  message?: string;
};

type SalesQuoteDetailResponse = {
  ok: boolean;
  quote?: {
    id: string;
    quote_number: string | null;
    status: string | null;
    title: string | null;
    customer_name: string | null;
    customer_phone: string | null;
    customer_notes: string | null;
    payment_terms: string | null;
    delivery_terms: string | null;
    warranty_terms: string | null;
    validity_days?: string | null;
    valid_until: string | null;
    subtotal_cents: number | null;
    discount_cents: number | null;
    total_cents: number | null;
    current_version_id: string | null;
    updated_at?: string | null;
    human_edit_eligible?: boolean;
    lead_id: string | null;
    conversation_id: string | null;
    store_id: string;
    organization_id: string;
  };
  items?: Array<{
    id: string;
    item_type: string | null;
    name: string | null;
    description: string | null;
    quantity: number | null;
    unit_price_cents: number | null;
    discount_cents: number | null;
    total_cents: number | null;
    catalog_item_id: string | null;
    pool_model_id: string | null;
  }>;
  current_version?: {
    id: string;
    version_number: number | null;
    status: string | null;
    original_filename: string | null;
    mime_type: string | null;
    size_bytes: number | null;
    storage_bucket: string | null;
    storage_path: string | null;
    created_at: string | null;
  } | null;
  error?: string;
  message?: string;
};

type SignedQuotePdfUrlResponse = {
  ok: boolean;
  signedUrl?: string;
  originalFilename?: string | null;
  mimeType?: string | null;
  expiresIn?: number;
  error?: string;
  message?: string;
};

type SalesQuoteActionResponse = {
  ok: boolean;
  error?: string;
  message?: string;
  quoteId?: string;
  status?: string;
  versionId?: string;
  quoteNumber?: string | null;
  changeRequestId?: string;
  currentCommercialProposalWarning?: {
    code?: string;
    message?: string;
    commercialOpportunityId?: string;
    salesQuoteId?: string;
    salesQuoteVersionId?: string;
  } | null;
};

type AcceptedQuoteSummaryState = {
  status: "loading" | "accepted" | "none" | "error";
  quote: NonNullable<SalesQuoteDetailResponse["quote"]> | null;
  items: NonNullable<SalesQuoteDetailResponse["items"]>;
  acceptedAt: string | null;
  quoteId: string | null;
  quoteVersionId: string | null;
};

type GeneratedContractSummary = {
  id: string;
  contract_number: string | null;
  title: string | null;
  status: string | null;
  total_cents: number | null;
  current_version_id: string | null;
  quote_id: string | null;
  quote_version_id: string | null;
  sent_at: string | null;
  customer_signed_at: string | null;
  store_signed_at: string | null;
  completed_at: string | null;
  created_at: string | null;
  current_version?: {
    id: string;
    version_number: number | null;
    status: string | null;
    original_filename: string | null;
    created_at: string | null;
    approved_at: string | null;
    sent_at: string | null;
  } | null;
  manual_provenance?: {
    source: "responsible_text_draft";
    created_via: "create_sales_contract_manual_by_system";
    commercial_opportunity_id: string;
    customer_id: string | null;
    draft_id: string;
    template_version_id: string;
    created_by_user_id: string | null;
    commercial_amounts_authoritative: false;
    creation_draft_revision: number;
    creation_draft_sha256: string;
  } | null;
};

type SalesContractListResponse = {
  ok: boolean;
  contracts?: GeneratedContractSummary[];
  error?: string;
  message?: string;
};

type SalesContractActionResponse = {
  ok: boolean;
  contract?: GeneratedContractSummary | Record<string, unknown>;
  current_version?: {
    id: string;
    status: string | null;
  } | null;
  messageId?: string;
  error?: string;
  message?: string;
};

type ContractTextCorrectionResponse = {
  ok: boolean;
  contractId?: string;
  expectedSentVersionId?: string;
  text?: string;
  revision?: number;
  templateVersionId?: string;
  originalFilename?: string | null;
  error?: string;
  message?: string;
};

type ContractTextCorrectionState = {
  contractId: string;
  expectedSentVersionId: string;
  text: string;
  textSha256: string;
  revision: number;
  templateVersionId: string;
  originalFilename: string | null;
  operationId: string;
};

type SignedContractPdfUrlResponse = {
  ok: boolean;
  signedUrl?: string;
  contractVersionId?: string;
  pdfSha256?: string | null;
  isTextDraftVersion?: boolean;
  textProvenance?: {
    draftId?: string;
    revision?: number;
    textSha256?: string;
    templateVersionId?: string;
  } | null;
  textCorrection?: {
    kind: "full_text";
    previousVersionId: string;
    previousTextSha256: string;
    correctedTextSha256: string;
  } | null;
  originalFilename?: string | null;
  mimeType?: string | null;
  expiresIn?: number;
  error?: string;
  message?: string;
};

type ContractDetailResponse = {
  ok: boolean;
  recoverable_text_correction?: {
    sourceVersionId: string;
    versionNumber: number;
    correctedTextSha256: string;
  } | null;
  error?: string;
  message?: string;
};

type ContractTextDraftResponse = {
  ok: boolean;
  draftId?: string | null;
  draftSha256?: string | null;
  draft?: {
    draftId?: string | null;
    draftSha256?: string | null;
    revision?: number;
    templateVersionId?: string;
  } | null;
  message?: string;
};

type ManualContractCreateResponse = {
  ok: boolean;
  operation?: {
    outcome?: string;
    contract_id?: string;
    organization_id?: string;
    store_id?: string;
    commercial_opportunity_id?: string;
    draft_id?: string;
    draft_revision?: number;
    contract_status?: string;
  } | null;
  error?: string;
  message?: string;
};

type ContractVersionIdentity = {
  contractVersionId: string;
  pdfSha256: string | null;
  isTextDraftVersion: boolean;
  textProvenance: SignedContractPdfUrlResponse["textProvenance"];
};

type PreparedContractSend = {
  contractId: string;
  contractVersionId: string;
  pdfSha256: string;
  signedUrl: string;
  requiresApproval: boolean;
  textProvenance: NonNullable<ContractVersionIdentity["textProvenance"]>;
};

type ContractTemplateSourceResponse = {
  ok: boolean;
  available?: boolean;
  signedUrl?: string | null;
  originalFilename?: string | null;
  mimeType?: string | null;
  expiresIn?: number;
  error?: string;
  message?: string;
};

type SignedMediaState = {
  signedUrl: string;
  mimeType: string | null;
  attachmentKind: string | null;
  fileName: string | null;
  expiresAt: number | null;
};

type PendingCustomerAttachment = {
  file: File;
  kind: "document" | "media" | "audio";
  purpose: string;
  fileName: string;
  size: number;
  mimeType: string;
  previewUrl?: string | null;
};

const MANUAL_MEDIA_ACCEPT =
  "image/jpeg,image/png,image/webp,image/jpg,video/mp4,video/webm,video/quicktime";
const MANUAL_DOCUMENT_ACCEPT =
  "application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation";
const MANUAL_AUDIO_ACCEPT =
  "audio/mpeg,audio/mp4,audio/ogg,audio/webm,audio/wav,audio/x-wav";

type QuoteDraftPayload = {
  isQuoteModalOpen: boolean;
  quoteCreationOriginLeadId: string;
  quoteCreationLinkLead: boolean;
  quoteCreationCustomerName: string;
  quoteCreationCustomerPhone: string;
  quoteTitle: string;
  quoteCustomerNotes: string;
  quoteWarrantyTerms: string;
  quoteValidityDays: string;
  quoteItems: QuoteFormItem[];
};

type DetailTab =
  | "summary"
  | "appointments"
  | "pdfs";
type InformationSection = "summary" | "opportunity" | "context" | "tasks" | "financial";
type GeneratedPdfTab = "quotes" | "contracts";
const VALID_DETAIL_TABS: DetailTab[] = ["summary", "appointments", "pdfs"];

const EDITABLE_INFORMATION_FACTS = [
  { key: "interested_product_reference", label: "Produto citado", kind: "text" },
  { key: "requested_area_m2", label: "Área informada", kind: "number" },
  { key: "space_text", label: "Espaço informado", kind: "text" },
  { key: "location_text", label: "Localização mencionada", kind: "text" },
  { key: "customer_address_text", label: "Endereço de atendimento", kind: "text" },
  { key: "customer_city", label: "Cidade do cliente", kind: "text" },
  { key: "customer_state_code", label: "UF do cliente", kind: "text" },
  { key: "installation_interest", label: "Interesse em instalação", kind: "boolean" },
  { key: "technical_visit_interest", label: "Interesse em visita técnica", kind: "boolean" },
  { key: "payment_interest", label: "Pagamento/parcelamento mencionado", kind: "boolean" },
  { key: "on_site_measurement_required", label: "Medição no local necessária", kind: "boolean" },
  { key: "measurements_confirmation_required", label: "Confirmação das medidas necessária", kind: "boolean" },
  { key: "budget_text", label: "Orçamento ou faixa mencionada", kind: "text" },
  { key: "decision_context", label: "Contexto de decisão", kind: "text" },
  { key: "preferred_period_text", label: "Período preferido", kind: "text" },
  { key: "customer_preferences_text", label: "Preferências do cliente", kind: "text" },
  { key: "relevant_objection_text", label: "Objeção relevante", kind: "text" },
  { key: "need_summary", label: "Necessidade principal", kind: "text" },
] as const;

function formatSender(message: MessageRow) {
  const sender = String(message.sender || "").toLowerCase();
  const direction = String(message.direction || "").toLowerCase();

  if (sender.includes("assistant") || sender.includes("ai") || sender.includes("bot")) {
    return "IA";
  }

  if (sender.includes("human") || sender.includes("agent")) {
    return "Humano";
  }

  if (sender.includes("user") && direction === "incoming") {
    return "Cliente";
  }

  if (sender.includes("user") && direction === "outgoing") {
    return "Humano";
  }

  if (direction === "outgoing") {
    return "Saida";
  }

  return "Cliente";
}

function bubbleClass(message: MessageRow) {
  const sender = String(message.sender || "").toLowerCase();
  const direction = String(message.direction || "").toLowerCase();

  if (
    sender.includes("assistant") ||
    sender.includes("ai") ||
    sender.includes("bot") ||
    sender.includes("human") ||
    sender.includes("agent") ||
    (sender.includes("user") && direction === "outgoing") ||
    direction === "outgoing"
  ) {
    return "ml-auto bg-zion-primary text-white";
  }

  return "mr-auto bg-zion-surface text-zion-ink ring-1 ring-zion-border";
}

function formatDateTime(value: string | null) {
  if (!value) return "Sem data";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Data invalida";
  return date.toLocaleString("pt-BR");
}

function formatFileSize(sizeBytes: number) {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return "0 KB";
  }

  if (sizeBytes >= 1024 * 1024) {
    return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
}

function formatQuoteStatusLabel(value: string | null | undefined) {
  const normalized = String(value || "").trim().toLowerCase();

  switch (normalized) {
    case "pending_review":
      return "Aguardando revisao";
    case "approved":
      return "Aprovado";
    case "sent":
      return "Enviado";
    case "changes_requested":
      return "Alteracoes solicitadas";
    case "failed":
      return "Falhou";
    case "draft":
      return "Rascunho";
    case "cancelled":
      return "Cancelado";
    case "expired":
      return "Expirado";
    default:
      return "Sem status";
  }
}

function formatContractStatusLabel(value: string | null | undefined) {
  const normalized = String(value || "").trim().toLowerCase();

  switch (normalized) {
    case "pending_review":
      return "Aguardando revisao";
    case "approved":
      return "Aprovado";
    case "sent_to_customer":
      return "Enviado ao cliente";
    case "customer_signed":
      return "Aceito pelo cliente";
    case "completed":
      return "Concluido";
    case "cancelled":
      return "Cancelado";
    case "expired":
      return "Expirado";
    case "failed":
      return "Falhou";
    case "draft":
      return "Rascunho";
    case "sent":
      return "Enviado";
    case "store_signed":
      return "Confirmado pela loja";
    default:
      return "Sem status";
  }
}

function getQuoteSendErrorMessage(errorCode: string | null | undefined, fallback?: string | null) {
  switch (String(errorCode || "").trim().toUpperCase()) {
    case "QUOTE_SEND_DISABLED":
      return "O envio automatico de orcamento esta desativado nas configuracoes da loja.";
    case "QUOTE_REQUIRES_APPROVAL":
      return "Este orcamento precisa ser aprovado antes de ser enviado.";
    case "QUOTE_ALREADY_SENT":
    case "QUOTE_VERSION_ALREADY_SENT":
      return "Este orcamento ja foi enviado ao cliente.";
    default:
      return fallback || "Nao foi possivel enviar o orcamento ao cliente.";
  }
}

function appendQuoteSendWarning(
  baseMessage: string,
  warning: SalesQuoteActionResponse["currentCommercialProposalWarning"]
) {
  const warningMessage = String(warning?.message || "").trim();

  if (!warningMessage) {
    return baseMessage;
  }

  return `${baseMessage} Aviso: ${warningMessage}`;
}

function normalizeCurrentCommercialProposalSummary(
  value: SalesQuoteListResponse["currentCommercialProposal"]
): CurrentCommercialProposalSummary | null {
  if (!value || typeof value !== "object") return null;

  return {
    proposal_state: String(value.proposal_state || "").trim() || null,
    current_quote_id: String(value.current_quote_id || "").trim() || null,
    current_quote_version_id:
      String(value.current_quote_version_id || "").trim() || null,
    commercial_opportunity_id:
      String(value.commercial_opportunity_id || "").trim() || null,
    reason_code: String(value.reason_code || "").trim() || null,
  };
}

function buildContractQuoteVersionKey(
  quoteId: string | null | undefined,
  quoteVersionId: string | null | undefined
) {
  const safeQuoteId = String(quoteId || "").trim();
  const safeQuoteVersionId = String(quoteVersionId || "").trim();

  if (!safeQuoteId || !safeQuoteVersionId) return null;

  return `${safeQuoteId}:${safeQuoteVersionId}`;
}

function selectManualContractForOpportunity(
  contracts: GeneratedContractSummary[],
  commercialOpportunityId: string,
): { contract: GeneratedContractSummary | null; ambiguous: boolean } {
  const candidates = contracts.filter(
    (contract) =>
      contract.quote_id === null &&
      contract.quote_version_id === null &&
      contract.manual_provenance?.source === "responsible_text_draft" &&
      contract.manual_provenance.created_via === "create_sales_contract_manual_by_system" &&
      contract.manual_provenance.commercial_opportunity_id === commercialOpportunityId,
  );

  return {
    contract: candidates.length === 1 ? candidates[0] : null,
    ambiguous: candidates.length > 1,
  };
}

function formatPaymentKindLabel(value: PaymentHistoryItem["paymentKind"]) {
  if (value === "entry") return "Entrada";
  if (value === "partial") return "Parcial";
  if (value === "full") return "Total";
  if (value === "other") return "Outro";
  return "Nao informado";
}

function formatMoneyInputFromCents(cents: number | null | undefined) {
  const safeValue = typeof cents === "number" && Number.isFinite(cents) ? cents / 100 : 0;
  return safeValue.toFixed(2).replace(".", ",");
}

function convertQuoteValidUntilToDays(value: string | null | undefined) {
  const normalized = String(value || "").trim();

  if (!normalized) {
    return "";
  }

  if (/^\d+$/.test(normalized)) {
    return normalized;
  }

  return "";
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


function PaperclipComposerIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21.44 11.05 12.25 20.24a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.82-2.82l8.48-8.49" />
    </svg>
  );
}

function CatalogComposerIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m4 7 8-4 8 4-8 4-8-4Z" />
      <path d="m4 12 8 4 8-4" />
      <path d="m4 17 8 4 8-4" />
    </svg>
  );
}

function MicrophoneComposerIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <path d="M12 19v3" />
      <path d="M8 22h8" />
    </svg>
  );
}

function SendComposerIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="currentColor"
    >
      <path d="M3.4 20.4 21 12 3.4 3.6l2.05 7.05L14 12l-8.55 1.35L3.4 20.4Z" />
    </svg>
  );
}

function StopRecordingComposerIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="currentColor"
    >
      <path d="M7 7h10v10H7z" />
    </svg>
  );
}

function isCustomerLocationPhotoMessage(message: MessageRow) {
  if (String(message.message_type || "").trim().toLowerCase() !== "image") {
    return false;
  }

  const metadata =
    message.metadata && typeof message.metadata === "object"
      ? message.metadata
      : null;
  const mediaPurpose = String(metadata?.media_purpose || "")
    .trim()
    .toLowerCase();

  return mediaPurpose === "customer_location_photo";
}

function isCatalogProductPhotoMessage(message: MessageRow) {
  if (String(message.message_type || "").trim().toLowerCase() !== "image") {
    return false;
  }

  const metadata =
    message.metadata && typeof message.metadata === "object"
      ? message.metadata
      : null;
  const mediaPurpose = String(metadata?.media_purpose || "")
    .trim()
    .toLowerCase();
  return mediaPurpose === "catalog_product_photo";
}

function getMessageDisplayContent(message: MessageRow) {
  if (isCustomerLocationPhotoMessage(message)) {
    return "Foto do local recebida";
  }

  return message.content || "(mensagem sem conteudo textual)";
}

function getMessageSecondaryContent(message: MessageRow) {
  if (isCustomerLocationPhotoMessage(message)) {
    return "A imagem foi salva com seguranca para ajudar na recomendacao.";
  }

  return null;
}

function getMessageMetadata(message: MessageRow) {
  return message.metadata && typeof message.metadata === "object"
    ? message.metadata
    : null;
}

function getAttachmentKind(message: MessageRow) {
  const metadata = getMessageMetadata(message);
  return String(metadata?.attachment_kind || "").trim().toLowerCase();
}

function getNormalizedMessageType(message: MessageRow) {
  return String(message.message_type || "").trim().toLowerCase();
}

function isInlinePrivateMediaKind(
  value: string | null | undefined
): value is "image" | "audio" | "video" {
  return value === "image" || value === "audio" || value === "video";
}

function getInlinePrivateMediaKind(message: MessageRow) {
  if (isCatalogProductPhotoMessage(message)) {
    return null;
  }

  const attachmentKind = getAttachmentKind(message);
  if (isInlinePrivateMediaKind(attachmentKind)) {
    return attachmentKind;
  }

  const messageType = getNormalizedMessageType(message);
  const hasMediaUrl = Boolean(String(message.media_url || "").trim());

  if (hasMediaUrl && isInlinePrivateMediaKind(messageType)) {
    return messageType;
  }

  return null;
}

function getOriginalFileName(message: MessageRow) {
  const metadata = getMessageMetadata(message);
  return String(metadata?.original_file_name || "").trim();
}

function getMimeType(message: MessageRow) {
  const metadata = getMessageMetadata(message);
  return String(metadata?.mime_type || "").trim();
}

function getFriendlyMimeTypeLabel(mimeType: string | null | undefined) {
  const normalized = String(mimeType || "").trim().toLowerCase();

  if (!normalized) return "Arquivo";
  if (normalized === "application/pdf") return "Arquivo PDF";
  if (normalized.startsWith("image/")) return "Imagem";
  if (normalized.startsWith("video/")) return "Vídeo";
  if (normalized.startsWith("audio/")) return "Áudio";

  return "Arquivo";
}

function isStoredAttachmentMessage(message: MessageRow) {
  return Boolean(getAttachmentKind(message));
}

function getStoredAttachmentLabel(kind: string) {
  if (kind === "image") return "Imagem";
  if (kind === "audio") return "Audio";
  if (kind === "video") return "Video";
  if (kind === "file") return "Documento";
  return "Anexo";
}

const CRM_MESSAGE_DAY_FORMATTER = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "numeric",
  month: "long",
  year: "numeric",
});

function formatMessageDay(value: string | null) {
  if (!value) return "Data não informada";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Data não informada";
  return CRM_MESSAGE_DAY_FORMATTER.format(date);
}
function formatMessageTime(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  return date.toLocaleTimeString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatFriendlyLabel(value: string | null | undefined) {
  const normalized = String(value || "").trim();

  if (!normalized) {
    return "Sem informacao";
  }

  return normalized
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatLeadStage(value: string | null | undefined) {
  const normalized = String(value || "").trim().toLowerCase();

  const labels: Record<string, string> = {
    novo_lead: "Novo lead",
    qualificacao: "Qualificação",
    orcamento: "Orçamento",
    negociacao: "Negociação",
    fechamento_pagamento: "Fechamento / pagamento",
    pagamento_pendente_confirmacao: "Pagamento pendente",
    agendar_visita: "Agendar visita",
    agendar_instalacao: "Agendar instalação",
    pos_venda_nps: "Pós-venda / follow-up",
    perdido: "Perdido",
    humano_assumiu: "Humano assumiu",
  };

  return labels[normalized] || formatFriendlyLabel(value);
}

function formatOpportunityStage(value: string | null | undefined) {
  const canonicalStage = getCanonicalCrmStage(value);
  if (canonicalStage) {
    return canonicalStage.title;
  }

  return formatLeadStage(value);
}

function formatConversationStatus(value: string | null | undefined) {
  const normalized = String(value || "").trim().toLowerCase();

  const labels: Record<string, string> = {
    active: "Ativa",
    paused: "Pausada",
    humano_assumiu: "Humano assumiu",
    closed: "Encerrada",
    resolved: "Resolvida",
  };

  return labels[normalized] || formatFriendlyLabel(value);
}

function formatTaskTypeLabel(value: string | null | undefined) {
  const normalized = String(value || "").trim().toLowerCase();

  if (normalized === "commercial_visit_request") {
    return "Pedido de visita";
  }

  if (normalized === "commercial_quote_request") {
    return "Pedido de orçamento";
  }

  return formatFriendlyLabel(value);
}

function formatTaskStatusLabel(value: string | null | undefined) {
  const normalized = String(value || "").trim().toLowerCase();

  const labels: Record<string, string> = {
    open: "Aberto",
    cancelled: "Cancelado",
    canceled: "Cancelado",
    resolved: "Resolvido",
    in_progress: "Em andamento",
    ready_to_execute: "Pronto para seguir",
    waiting_user_choice: "Aguardando escolha",
    waiting_customer_response: "Aguardando cliente",
    error: "Com erro",
  };

  return labels[normalized] || formatFriendlyLabel(value);
}

function formatPriorityLabel(value: string | null | undefined) {
  const normalized = String(value || "").trim().toLowerCase();

  const labels: Record<string, string> = {
    urgent: "Urgente",
    high: "Alta",
    normal: "Normal",
    medium: "Media",
    low: "Baixa",
  };

  return labels[normalized] || formatFriendlyLabel(value);
}

function formatAppointmentTypeLabel(value: string | null | undefined) {
  const normalized = String(value || "").trim().toLowerCase();

  const labels: Record<string, string> = {
    technical_visit: "Visita técnica",
    site_visit: "Visita",
    installation: "Instalação",
    maintenance: "Manutenção",
    delivery: "Entrega",
  };

  return labels[normalized] || formatFriendlyLabel(value);
}

function formatAppointmentStatusLabel(value: string | null | undefined) {
  const normalized = String(value || "").trim().toLowerCase();

  const labels: Record<string, string> = {
    scheduled: "Agendado",
    confirmed: "Confirmado",
    pending: "Pendente",
    completed: "Concluido",
    cancelled: "Cancelado",
    canceled: "Cancelado",
    rescheduled: "Remarcado",
  };

  return labels[normalized] || formatFriendlyLabel(value);
}

function formatDirectionLabel(value: string | null | undefined) {
  const normalized = String(value || "").trim().toLowerCase();

  if (normalized === "incoming") return "Cliente";
  if (normalized === "outgoing") return "Loja";

  return formatFriendlyLabel(value);
}

function formatQualificationFactValue(fact: QualificationKnownFact | null) {
  if (!fact) return null;

  if (typeof fact.value === "string") {
    const originalValue = fact.value.trim();
    if (originalValue) return originalValue;
  }

  const normalizedValueText = String(fact.normalizedValueText || "").trim();
  if (normalizedValueText) return normalizedValueText;

  if (typeof fact.value === "number" && Number.isFinite(fact.value)) {
    return `${fact.value}`;
  }

  if (typeof fact.value === "boolean") {
    return fact.value ? "Sim" : "Não";
  }

  return null;
}

function findQualificationFact(
  snapshot: QualificationFactsSnapshot | null,
  factKey: string
) {
  const knownFacts = Array.isArray(snapshot?.known_facts)
    ? snapshot?.known_facts || []
    : [];
  const conflicts = Array.isArray(snapshot?.conflicts)
    ? snapshot?.conflicts || []
    : [];
  const conflict = conflicts.find((fact) => fact.factKey === factKey) || null;
  const knownFact =
    knownFacts.find(
      (fact) =>
        fact.factKey === factKey &&
        (fact.state === "confirmed" || fact.state === "inferred")
    ) || null;

  return { knownFact, conflict };
}

function getQualificationFactDisplay(
  snapshot: QualificationFactsSnapshot | null,
  factKey: string
) {
  const { knownFact, conflict } = findQualificationFact(snapshot, factKey);

  if (conflict) {
    return {
      value: "Precisa de confirmação",
      help: "Em conflito nos dados de qualificação.",
    };
  }

  const value = formatQualificationFactValue(knownFact);
  if (!value) {
    return {
      value: "Não informado",
      help: null,
    };
  }

  if (knownFact?.state === "inferred") {
    return {
      value,
      help: "Inferido a partir da conversa; ainda não confirmado.",
    };
  }

  return {
    value,
    help: null,
  };
}

function formatAreaFactValue(snapshot: QualificationFactsSnapshot | null) {
  const display = getQualificationFactDisplay(snapshot, "requested_area_m2");
  if (display.value === "Não informado" || display.value === "Precisa de confirmação") {
    return display;
  }

  return {
    ...display,
    value: `${display.value} m²`,
  };
}

function InfoCard({
  executiveIcon,
  label,
  value,
  help,
  onEdit,
}: {
  executiveIcon?: string;
  label: string;
  value: string;
  help?: string | null;
  onEdit?: () => void;
}) {
  if (executiveIcon) {
    return (
      <div className="min-w-0 rounded-xl border border-zion-border bg-zion-surface p-3 shadow-sm sm:p-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zion-selected text-zion-accent" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-[18px] w-[18px]">
              <path d={executiveIcon} />
            </svg>
          </span>
          <div className="min-w-0 break-words text-[13px] font-medium leading-5 text-zion-muted">{label}</div>
          {onEdit ? (
<button
            type="button"
            onClick={onEdit}
            className="ml-auto inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-zion-border bg-zion-surface px-2.5 py-1.5 text-xs font-semibold text-zion-primary transition hover:bg-zion-selected focus-visible:outline-2 focus-visible:outline-zion-accent sm:min-h-8"
          >
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-zion-accent"><path d="M12 20H4v-4L16 4l4 4-12 12 M14 6l4 4" /></svg>
<span>Editar</span>
</button>
          ) : null}
        </div>
        <div className="mt-2 min-w-0 break-words text-base font-bold leading-6 text-zion-ink">{value}</div>
        {help ? <div className="mt-1 break-words text-xs leading-5 text-zion-muted">{help}</div> : null}
      </div>
    );
  }

  return (
    <div className="rounded-xl bg-gray-50 p-4 ring-1 ring-black/5">
      <div className="flex items-start justify-between gap-2">
        <div className="text-sm text-gray-500">{label}</div>
        {onEdit ? (
          <button
            type="button"
            onClick={onEdit}
            className="shrink-0 rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-gray-700 ring-1 ring-black/10 hover:bg-gray-100"
          >
            Editar
          </button>
        ) : null}
      </div>
      <div className="mt-1 break-words font-semibold text-gray-900">{value}</div>
      {help ? <div className="mt-2 text-xs text-gray-500">{help}</div> : null}
    </div>
  );
}

function ContractCustomerInfoList({
  items,
}: {
  items: Array<{ label: string; value: string; help?: string | null }>;
}) {
  const displayValue = (value: string) => {
    const normalized = String(value || "").trim();
    if (!normalized || /^(nao informado|não informado|nao identificado|não identificado|ainda nao coletado|ainda não coletado)$/i.test(normalized)) {
      return "Ainda não coletado";
    }
    return normalized;
  };
  return (
    <dl className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
      {items.map((item) => (
        <div key={item.label} className="grid grid-cols-[minmax(98px,110px)_minmax(0,1fr)] items-start gap-3 px-3 py-2.5">
          <dt className="text-xs font-medium leading-5 text-slate-500">{item.label}</dt>
          <dd className="min-w-0 break-words text-xs font-semibold leading-5 text-slate-900">
            {displayValue(item.value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
function CompactInfoList({
  items,
}: {
  items: Array<{ label: string; value: string; help?: string | null }>;
}) {
  return (
    <dl className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white text-xs">
      {items.map((item) => (
        <div key={item.label} className="grid gap-1 px-3 py-2 sm:grid-cols-[minmax(7rem,auto)_minmax(0,1fr)] sm:items-start">
          <dt className="font-medium text-gray-500">{item.label}</dt>
          <dd className="min-w-0 break-words font-semibold text-gray-900">
            {item.value}
            {item.help ? <span className="mt-0.5 block font-normal text-gray-500">{item.help}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-2xl bg-gray-50 p-6 text-sm text-gray-600 ring-1 ring-black/5">
      {text}
    </div>
  );
}

export default function LeadPage() {
  const {
    organizationId: catalogOrganizationId,
    activeStoreId: catalogStoreId,
    error: catalogStoreError,
  } = useStoreContext();

  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const leadId = params.id as string;
  const requestedConversationId =
    String(searchParams.get("conversationId") || "").trim() || null;
  const requestedOpportunityId =
    String(searchParams.get("opportunityId") || "").trim() || null;
  const documentInputRef = useRef<HTMLInputElement | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const customerAttachmentInputRef = useRef<HTMLInputElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const commercialActionsRef = useRef<HTMLDivElement | null>(null);
  const priorityPopoverRef = useRef<HTMLDivElement | null>(null);
  const priorityRequestSeqRef = useRef(0);
  const hasScrolledMessagesInitiallyRef = useRef(false);
  const hasRestoredQuoteDraftRef = useRef(false);
  const latestQuoteDraftRef = useRef<QuoteDraftPayload | null>(null);
  const audioRecorderRef = useRef<MediaRecorder | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const simulatedAudioRecorderRef = useRef<MediaRecorder | null>(null);
  const simulatedAudioStreamRef = useRef<MediaStream | null>(null);
  const simulatedAudioChunksRef = useRef<BlobPart[]>([]);

  const [lead, setLead] = useState<Lead | null>(null);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [commercialTasks, setCommercialTasks] = useState<CommercialTask[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [qualificationFacts, setQualificationFacts] =
    useState<QualificationFactsSnapshot | null>(null);
  const [storeGeneralAddress, setStoreGeneralAddress] =
    useState<StoreGeneralAddressLike | null>(null);
  const [opportunities, setOpportunities] = useState<OpportunitySummary[]>([]);
  const [selectedOpportunityId, setSelectedOpportunityId] = useState<string | null>(null);
  const [selectedOpportunityPriority, setSelectedOpportunityPriority] =
    useState<CommercialOpportunityPriorityRow | null>(null);
  const [priorityPopoverOpen, setPriorityPopoverOpen] = useState(false);
  const [requiresOpportunitySelection, setRequiresOpportunitySelection] = useState(false);
  const [newMessage, setNewMessage] = useState("");
  const [humanResponseCommitments, setHumanResponseCommitments] = useState<HumanResponseCommitment[]>([]);
  const [commitmentModalOpen, setCommitmentModalOpen] = useState(false);
  const [commitmentDueAt, setCommitmentDueAt] = useState("");
  const [commitmentSourceMessageId, setCommitmentSourceMessageId] = useState("");
  const [commitmentEditingId, setCommitmentEditingId] = useState<string | null>(null);
  const [commitmentConfirmation, setCommitmentConfirmation] = useState(false);
  const [commitmentWorking, setCommitmentWorking] = useState(false);
  const [simulatedCustomerMessage, setSimulatedCustomerMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [simulatingCustomer, setSimulatingCustomer] = useState(false);
  const [attachmentMenuOpen, setAttachmentMenuOpen] = useState(false);
  const [catalogPickerOpen, setCatalogPickerOpen] = useState(false);
  const [selectedCatalogProduct, setSelectedCatalogProduct] =
    useState<SelectedCatalogProduct | null>(null);
  const [uploadingCustomerAttachment, setUploadingCustomerAttachment] = useState(false);
  const [uploadingManualAttachment, setUploadingManualAttachment] = useState(false);
  const [recordingAudio, setRecordingAudio] = useState(false);
  const [recordingAudioSeconds, setRecordingAudioSeconds] = useState(0);
  const [simulatedRecordingAudio, setSimulatedRecordingAudio] = useState(false);
  const [simulatedRecordingAudioSeconds, setSimulatedRecordingAudioSeconds] = useState(0);
  const [customerAttachmentPurpose, setCustomerAttachmentPurpose] =
    useState("customer_location_photo");
  const [simulatedPendingAttachment, setSimulatedPendingAttachment] =
    useState<PendingCustomerAttachment | null>(null);
  const [manualPendingAttachment, setManualPendingAttachment] =
    useState<PendingCustomerAttachment | null>(null);
  const [activeDetailsTab, setActiveDetailsTab] = useState<DetailTab | null>(null);
  const [activeInformationSection, setActiveInformationSection] =
    useState<InformationSection>("summary");
  const [editingFactKey, setEditingFactKey] = useState<string | null>(null);
  const [editingFactRevision, setEditingFactRevision] = useState<{
    leadId: string;
    opportunityId: string;
    lastEventId: string | null;
    resolvesConflict: boolean;
  } | null>(null);
  const [editingFactValue, setEditingFactValue] = useState<string | boolean>("");
  const [editingFactWorking, setEditingFactWorking] = useState(false);
  const [editingFactError, setEditingFactError] = useState<string | null>(null);
  const [commercialActionsOpen, setCommercialActionsOpen] = useState(false);
  const [activeGeneratedPdfTab, setActiveGeneratedPdfTab] =
    useState<GeneratedPdfTab>("quotes");
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paymentState, setPaymentState] = useState<PaymentProgressState | null>(null);
  const [paymentHistory, setPaymentHistory] = useState<PaymentHistoryItem[]>([]);
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);
  const [paymentAmountReais, setPaymentAmountReais] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("pix");
  const [paymentNotes, setPaymentNotes] = useState("");
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentSuccess, setPaymentSuccess] = useState<string | null>(null);
  const [isQuoteModalOpen, setIsQuoteModalOpen] = useState(false);
  const [quoteTitle, setQuoteTitle] = useState("");
  const [quoteCustomerNotes, setQuoteCustomerNotes] = useState("");
  const [quoteWarrantyTerms, setQuoteWarrantyTerms] = useState("");
  const [quoteValidityDays, setQuoteValidityDays] = useState("");
  const [quoteItems, setQuoteItems] = useState<QuoteFormItem[]>([createEmptyQuoteFormItem()]);
  const [isGeneratingManualQuote, setIsGeneratingManualQuote] = useState(false);
  const [quoteFormError, setQuoteFormError] = useState<string | null>(null);
  const [quoteFormSuccess, setQuoteFormSuccess] = useState<string | null>(null);

  const [manualQuoteSuccess, setManualQuoteSuccess] = useState<{
    contextKey: string;
    scope: {
      organizationId: string;
      storeId: string;
      userId: string;
    };
    quoteId: string;
    quoteVersionId: string;
  } | null>(null);

  const manualQuoteContextRef = useRef<{
    key: string;
    userId: string | null;
  } | null>(null);
  const [quoteTechnicalServicesPolicy, setQuoteTechnicalServicesPolicy] =
    useState<QuoteTechnicalServicesPolicy | null>(null);
  const [quoteTechnicalServicesConfigured, setQuoteTechnicalServicesConfigured] =
    useState(false);
  const [quoteFormMode, setQuoteFormMode] = useState<"create" | "edit">("create");
  const [quoteCreationState, setQuoteCreationState] = useState({
    originLeadId: leadId, linkLead: false, customerName: "", customerPhone: "",
  });
  const [editingQuoteId, setEditingQuoteId] = useState<string | null>(null);
  const [editingQuoteNumber, setEditingQuoteNumber] = useState<string | null>(null);
  const [editingQuoteStatus, setEditingQuoteStatus] = useState<string | null>(null);
  const [loadingQuoteForEdit, setLoadingQuoteForEdit] = useState<string | null>(null);
  const humanQuoteEditRef = useRef<{
    base: HumanQuoteEditBase;
    scopeKey: string;
    originalTypes: Map<string, HumanQuoteEditItem["item_type"]>;
    validity: string;
    pending: HumanQuoteEditRequest | null;
  } | null>(null);
  const humanQuoteSaveInFlightRef = useRef(false);
  const [humanQuoteEditView, setHumanQuoteEditView] = useState<Map<string, HumanQuoteEditItem["item_type"]> | null>(null);
  const [humanQuoteGlobalDiscountCents, setHumanQuoteGlobalDiscountCents] = useState(0);
  const [generatedQuotes, setGeneratedQuotes] = useState<GeneratedQuoteSummary[]>([]);
  const [currentCommercialProposal, setCurrentCommercialProposal] =
    useState<CurrentCommercialProposalSummary | null>(null);
  const [acceptedQuoteSummary, setAcceptedQuoteSummary] =
    useState<AcceptedQuoteSummaryState>({
      status: "loading",
      quote: null,
      items: [],
      acceptedAt: null,
      quoteId: null,
      quoteVersionId: null,
    });
  const [generatedQuotesLoading, setGeneratedQuotesLoading] = useState(false);
  const [generatedQuotesError, setGeneratedQuotesError] = useState<string | null>(null);
  const [openingGeneratedQuoteId, setOpeningGeneratedQuoteId] = useState<string | null>(null);
  const [quotePdfPreparationUncertainId, setQuotePdfPreparationUncertainId] = useState<string | null>(null);
  const [quoteActionLoadingId, setQuoteActionLoadingId] = useState<string | null>(null);
  const [quoteActionLoadingType, setQuoteActionLoadingType] = useState<
    "approve" | "send" | "generate_pdf" | null
  >(null);
  const [quoteActionError, setQuoteActionError] = useState<string | null>(null);
  const [quoteActionSuccess, setQuoteActionSuccess] = useState<string | null>(null);
  const [hasLoadedGeneratedQuotes, setHasLoadedGeneratedQuotes] = useState(false);
  const [generatedContracts, setGeneratedContracts] = useState<GeneratedContractSummary[]>([]);
  const [generatedContractsLoading, setGeneratedContractsLoading] = useState(false);
  const [generatedContractsError, setGeneratedContractsError] = useState<string | null>(null);
  const [blockedContractPdf, setBlockedContractPdf] = useState<{
    contractId: string;
    contractVersionId: string;
    signedUrl: string;
  } | null>(null);
  const [openingGeneratedContractId, setOpeningGeneratedContractId] = useState<string | null>(null);
  const [contractPreview, setContractPreview] = useState<{
    kind: "contract" | "template" | "correction";
    contractId: string;
    signedUrl: string;
    identity?: ContractVersionIdentity;
  } | null>(null);
  const [contractDraftState, setContractDraftState] = useState<ContractDraftState | null>(null);
  const [preparedContractSend, setPreparedContractSend] = useState<PreparedContractSend | null>(null);
  const [contractActionLoadingId, setContractActionLoadingId] = useState<string | null>(null);
  const [contractActionLoadingType, setContractActionLoadingType] = useState<
    "create" | "generate_pdf" | "prepare_send" | "approve" | "send" | "customer_sign" | "store_sign" | null
  >(null);
  const [contractActionError, setContractActionError] = useState<string | null>(null);
  const [contractActionSuccess, setContractActionSuccess] = useState<string | null>(null);
  const [hasLoadedGeneratedContracts, setHasLoadedGeneratedContracts] = useState(false);
  const [contractTemplateSource, setContractTemplateSource] =
    useState<ContractTemplateSourceResponse | null>(null);
  const [contractTemplateSourceLoading, setContractTemplateSourceLoading] = useState(false);
  const [contractTemplateSourceError, setContractTemplateSourceError] = useState<string | null>(null);
  const [contractTextCorrection, setContractTextCorrection] =
    useState<ContractTextCorrectionState | null>(null);
  const [contractTextCorrectionLoading, setContractTextCorrectionLoading] = useState(false);

  const handleContractDraftStateChange = useCallback((next: ContractDraftState) => {
    setContractDraftState(next);
    setPreparedContractSend((prepared) => {
      if (!prepared) return null;
      const provenance = prepared.textProvenance;
      const remainsExact =
        !next.changed &&
        !next.conflict &&
        next.draftId === provenance.draftId &&
        next.draftSha256 === provenance.textSha256 &&
        next.revision === provenance.revision &&
        next.templateVersionId === provenance.templateVersionId;
      if (remainsExact) return prepared;
      setContractActionError("A versao conferida foi invalidada porque o rascunho mudou. Gere e confira novamente.");
      return null;
    });
  }, []);

  const leadDetailsScopeRef = useRef<string | null>(null);
  const documentScopeRef = useRef<string | null>(null);
  const quoteListScopeRef = useRef<string | null>(null);
  const quoteListSequenceRef = useRef(0);
  const paymentScopeRef = useRef<string | null>(null);
  const quoteEditScopeRef = useRef<string | null>(null);
  const automaticContractPreviewRef = useRef<string | null>(null);
  const loadedContractDataScopeRef = useRef<string | null>(null);
  const manualSendInFlightRef = useRef(false);
  const catalogPickerScopeRef = useRef<string | null>(null);
  const currentCatalogScopeRef = useRef<string | null>(null);
  const contractSendInFlightRef = useRef(false);
  const manualContractCreateInFlightRef = useRef(false);
  const simulatedCustomerSubmitInFlightRef = useRef(false);
  const simulatedCustomerMutationInFlightRef = useRef(false);
  const takeoverMutationInFlightRef = useRef(false);
  const paymentSubmitInFlightRef = useRef(false);
  const [imagePreviewErrors, setImagePreviewErrors] = useState<Record<string, boolean>>(
    {}
  );
  const [signedMediaByMessageId, setSignedMediaByMessageId] = useState<
    Record<string, SignedMediaState>
  >({});
  const [signedMediaErrorByMessageId, setSignedMediaErrorByMessageId] = useState<
    Record<string, string>
  >({});
  const [loadingSignedMediaByMessageId, setLoadingSignedMediaByMessageId] = useState<
    Record<string, boolean>
  >({});
  const [errorText, setErrorText] = useState<string | null>(null);
  const [statusText, setStatusText] = useState<string | null>(null);

  const hasConversation = Boolean(conversation);
  const isHumanActive = conversation?.is_human_active === true;
  const storeRouteOriginAddress = buildStoreAddressText(storeGeneralAddress);
  const routeDestinationFromAppointment =
    appointments.find((appointment) => String(appointment.address_text || "").trim())?.address_text ||
    null;
  const selectedRouteDestinationAddress = routeDestinationFromAppointment;
  const selectedRouteUrl = buildGoogleMapsDirectionsUrl({
    origin: storeRouteOriginAddress,
    destination: selectedRouteDestinationAddress,
  });
  const selectedRouteDisabledReason = !storeRouteOriginAddress
    ? "Cadastre o endereco da loja para abrir a rota."
    : !selectedRouteDestinationAddress
      ? "Endereco do cliente ainda nao disponivel."
      : null;
  const loadSelectedOpportunityPriority = useCallback(async () => {
    const organizationId = String(lead?.organization_id || "").trim();
    const storeId = String(lead?.store_id || "").trim();
    const opportunityId = String(selectedOpportunityId || "").trim();

    const requestSeq = priorityRequestSeqRef.current + 1;
    priorityRequestSeqRef.current = requestSeq;

    if (!organizationId || !storeId || !opportunityId) {
      setSelectedOpportunityPriority(null);
      return;
    }

    const { data, error } = await supabase.rpc(
      "panel_list_commercial_opportunity_priority_scoped",
      {
        p_organization_id: organizationId,
        p_store_id: storeId,
        p_limit: 200,
        p_offset: 0,
        p_as_of: null,
      }
    );

    if (priorityRequestSeqRef.current !== requestSeq) {
      return;
    }

    if (error) {
      console.warn(
        "[LeadPage] panel_list_commercial_opportunity_priority_scoped error:",
        error
      );
      setSelectedOpportunityPriority(null);
      return;
    }

    const priority =
      ((data || []) as CommercialOpportunityPriorityRow[]).find(
        (row) =>
          String(row.commercial_opportunity_id || "").trim() === opportunityId
      ) || null;

    setSelectedOpportunityPriority(priority);
  }, [lead?.organization_id, lead?.store_id, selectedOpportunityId]);

  useEffect(() => {
    void loadSelectedOpportunityPriority();
  }, [
    loadSelectedOpportunityPriority,
    messages,
    commercialTasks,
    appointments,
  ]);

  useEffect(() => {
    setPriorityPopoverOpen(false);
  }, [selectedOpportunityId]);

  useEffect(() => {
    if (!priorityPopoverOpen) {
      return;
    }

    function handlePointerDown(event: PointerEvent) {
      const target = event.target;

      if (
        target instanceof Node &&
        priorityPopoverRef.current &&
        !priorityPopoverRef.current.contains(target)
      ) {
        setPriorityPopoverOpen(false);
      }
    }

    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setPriorityPopoverOpen(false);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [priorityPopoverOpen]);
  const selectedOpportunity =
    opportunities.find((opportunity) => opportunity.id === selectedOpportunityId) || null;
  const leadDetailsScopeKey = `${leadId}:${requestedConversationId || ""}:${
    requestedOpportunityId || ""
  }`;
  const selectedDocumentOpportunityId = selectedOpportunity?.id || null;
  const documentScopeKey =
    leadId && selectedDocumentOpportunityId
      ? `${leadId}:${selectedDocumentOpportunityId}`
      : null;
  const quoteDocumentScopeKey = leadId
    ? `${leadId}:${selectedDocumentOpportunityId || "unlinked"}`
    : null;
  const manualQuoteContextKey = JSON.stringify([
    leadDetailsScopeKey,
    quoteDocumentScopeKey,
    catalogOrganizationId,
    catalogStoreId,
    lead?.id,
    lead?.organization_id,
    lead?.store_id,
  ]);

  useLayoutEffect(() => {
    manualQuoteContextRef.current = {
      key: manualQuoteContextKey,
      userId: null,
    };

    setManualQuoteSuccess(null);

    const { data: { subscription } } =
      supabase.auth.onAuthStateChange((_event, session) => {
        const current = manualQuoteContextRef.current;

        if (
          current?.userId &&
          session?.user.id !== current.userId
        ) {
          manualQuoteContextRef.current = {
            key: manualQuoteContextKey,
            userId: null,
          };

          setManualQuoteSuccess(null);
        }
      });

    return () => {
      manualQuoteContextRef.current = null;
      subscription.unsubscribe();
    };
  }, [manualQuoteContextKey]);

  const activeOpportunities = opportunities.filter(
    (opportunity) => getCanonicalCrmStage(opportunity.stage)?.area === "pipeline"
  );
  const canConcludeSelectedOpportunity = canRenderConcludeOpportunityAction(
    selectedOpportunity?.stage,
    Boolean(selectedOpportunity),
  );
  const isConcludeSelectedOpportunityEnabled = canEnableConcludeOpportunityAction(
    selectedOpportunity?.stage,
  );
  const canRenderReopenSelectedOpportunity = canRenderReopenForPostSaleAction(
    selectedOpportunity?.stage,
    Boolean(selectedOpportunity),
  );
  const canEnableReopenSelectedOpportunity = canEnableReopenForPostSaleAction(
    selectedOpportunity?.stage,
  );
  const canStartNewCommercialCycle = Boolean(
    conversation &&
      selectedOpportunity &&
      selectedOpportunity.conversationId === conversation.id &&
      ["closed", "resolved"].includes(String(conversation.status || "").trim().toLowerCase()),
  );
  const selectedOpportunityStageLabel = selectedOpportunity
    ? formatOpportunityStage(selectedOpportunity.stage)
    : "Nenhuma oportunidade selecionada";
  const selectedPriorityVisual = getCommercialPriorityVisual(
    selectedOpportunityPriority?.priority_band
  );
  const needSummaryDisplay = getQualificationFactDisplay(
    qualificationFacts,
    "need_summary"
  );
  const productReferenceDisplay = getQualificationFactDisplay(
    qualificationFacts,
    "interested_product_reference"
  );
  const spaceTextDisplay = getQualificationFactDisplay(qualificationFacts, "space_text");
  const requestedAreaDisplay = formatAreaFactValue(qualificationFacts);
  const locationTextDisplay = getQualificationFactDisplay(qualificationFacts, "location_text");
  const customerAddressDisplay = getQualificationFactDisplay(qualificationFacts, "customer_address_text");
  const customerCityDisplay = getQualificationFactDisplay(qualificationFacts, "customer_city");
  const customerStateCodeDisplay = getQualificationFactDisplay(qualificationFacts, "customer_state_code");
  const installationInterestDisplay = getQualificationFactDisplay(
    qualificationFacts,
    "installation_interest"
  );
  const technicalVisitInterestDisplay = getQualificationFactDisplay(
    qualificationFacts,
    "technical_visit_interest"
  );
  const paymentInterestDisplay = getQualificationFactDisplay(
    qualificationFacts,
    "payment_interest"
  );
  const onSiteMeasurementRequiredDisplay = getQualificationFactDisplay(
    qualificationFacts,
    "on_site_measurement_required"
  );
  const measurementsConfirmationRequiredDisplay = getQualificationFactDisplay(
    qualificationFacts,
    "measurements_confirmation_required"
  );
  const budgetTextDisplay = getQualificationFactDisplay(qualificationFacts, "budget_text");
  const decisionContextDisplay = getQualificationFactDisplay(
    qualificationFacts,
    "decision_context"
  );
  const preferredPeriodDisplay = getQualificationFactDisplay(
    qualificationFacts,
    "preferred_period_text"
  );
  const customerPreferencesDisplay = getQualificationFactDisplay(
    qualificationFacts,
    "customer_preferences_text"
  );
  const relevantObjectionDisplay = getQualificationFactDisplay(
    qualificationFacts,
    "relevant_objection_text"
  );
  const editingFactConfig = EDITABLE_INFORMATION_FACTS.find(
    (fact) => fact.key === editingFactKey,
  ) || null;

  function beginEditingFact(factKey: string) {
    if (!selectedOpportunity || requiresOpportunitySelection) {
      setErrorText("Selecione uma única oportunidade antes de editar as informações.");
      return;
    }
    const { knownFact, conflict } = findQualificationFact(qualificationFacts, factKey);
    const source = conflict ? null : knownFact?.value;
    setEditingFactRevision({
      leadId: String(leadId),
      opportunityId: selectedOpportunity.id,
      lastEventId: conflict?.lastEventId || knownFact?.lastEventId || null,
      resolvesConflict: Boolean(conflict),
    });
    setEditingFactKey(factKey);
    setEditingFactError(null);
    setCatalogPickerOpen(false);
    setEditingFactValue(
      typeof source === "boolean"
        ? source
        : typeof source === "number"
          ? String(source)
        : typeof source === "string"
          ? source
          : "",
    );
  }

  function closeEditingFact() {
    setEditingFactRevision(null);
    setEditingFactKey(null);
    setEditingFactValue("");
    setEditingFactError(null);
    setCatalogPickerOpen(false);
  }

  async function saveEditingFact() {
    if (!editingFactKey || !editingFactConfig || !selectedOpportunity || requiresOpportunitySelection) {
      setEditingFactError("O contexto da oportunidade não está disponível.");
      return;
    }

    if (
      !editingFactRevision ||
      editingFactRevision.leadId !== String(leadId) ||
      editingFactRevision.opportunityId !== selectedOpportunity.id
    ) {
      setEditingFactError("O contexto da oportunidade mudou. Feche a edicao e tente novamente.");
      return;
    }

    const expectedLastEventId = editingFactRevision.lastEventId;
    let value: string | number | boolean = editingFactValue;

    if (editingFactConfig.kind === "boolean") {
      if (editingFactValue !== true && editingFactValue !== false) {
        setEditingFactError("Escolha Sim ou Não.");
        return;
      }
      value = editingFactValue;
    } else if (editingFactConfig.kind === "number") {
      if (!String(editingFactValue).trim()) {
        setEditingFactError("Informe um numero antes de salvar.");
        return;
      }
      const numericValue = Number(String(editingFactValue).replace(",", "."));
      if (!Number.isFinite(numericValue) || numericValue < 0) {
        setEditingFactError("Informe um número válido maior ou igual a zero.");
        return;
      }
      value = numericValue;
    } else {
      value = String(editingFactValue).trim();
      if (!value) {
        setEditingFactError("Informe um valor antes de salvar.");
        return;
      }
    }

    setEditingFactWorking(true);
    setEditingFactError(null);
    try {
      const response = await fetch("/api/crm/qualification-facts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leadId,
          commercialOpportunityId: selectedOpportunity.id,
          factKey: editingFactKey,
          value,
          expectedLastEventId,
          resolvesConflict: editingFactRevision.resolvesConflict,
          operationKey: `crm:qualification-fact:${selectedOpportunity.id}:${editingFactKey}:${expectedLastEventId || "empty"}:${window.crypto.randomUUID()}`,
        }),
      });
      const result = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        message?: string;
      } | null;
      if (!response.ok || !result?.ok) {
        if (result?.error === "QUALIFICATION_FACT_STALE") {
          throw new Error("Esta informação foi atualizada por outro processo. Recarregue e tente novamente.");
        }
        throw new Error(result?.message || result?.error || "Não foi possível salvar a informação.");
      }

      closeEditingFact();
      setStatusText("Informação comercial salva.");
      await fetchLeadConversationAndMessages({ silent: true });
    } catch (error) {
      setEditingFactError(error instanceof Error ? error.message : "Não foi possível salvar a informação.");
    } finally {
      setEditingFactWorking(false);
    }
  }

  const contractsByQuoteId = generatedContracts.reduce<Record<string, GeneratedContractSummary>>(
    (acc, contract) => {
      const quoteId = String(contract.quote_id || "").trim();
      if (quoteId && !acc[quoteId]) {
        acc[quoteId] = contract;
      }
      return acc;
    },
    {}
  );
  const contractsByQuoteVersionKey = generatedContracts.reduce<
    Record<string, GeneratedContractSummary>
  >((acc, contract) => {
    const key = buildContractQuoteVersionKey(contract.quote_id, contract.quote_version_id);
    if (key && !acc[key]) {
      acc[key] = contract;
    }
    return acc;
  }, {});
  const canTakeOver =
    hasConversation && !isHumanActive && !working && !simulatingCustomer;
  const canReleaseToAI =
    hasConversation && isHumanActive && !working && !simulatingCustomer;
  const catalogScopeKey =
    !catalogStoreError &&
    catalogOrganizationId &&
    catalogStoreId &&
    lead?.id === leadId &&
    lead.organization_id === catalogOrganizationId &&
    lead.store_id === catalogStoreId &&
    conversation?.id &&
    (!requestedConversationId ||
      requestedConversationId === conversation.id)
      ? JSON.stringify([
          catalogOrganizationId,
          catalogStoreId,
          leadId,
          conversation.id,
        ])
      : null;

  const catalogSelectionCurrent =
    selectedCatalogProduct !== null &&
    catalogScopeKey !== null &&
    selectedCatalogProduct.scopeKey === catalogScopeKey;

  useEffect(() => {
    currentCatalogScopeRef.current = catalogScopeKey;

    if (
      catalogPickerScopeRef.current !== null &&
      catalogPickerScopeRef.current !== catalogScopeKey
    ) {
      catalogPickerScopeRef.current = null;
      setCatalogPickerOpen(false);
    }

    if (
      selectedCatalogProduct &&
      selectedCatalogProduct.scopeKey !== catalogScopeKey
    ) {
      setSelectedCatalogProduct(null);
      setNewMessage("");
    }
  }, [catalogScopeKey, selectedCatalogProduct]);

  const canSendMessage =
    hasConversation &&
    !working &&
    !simulatingCustomer &&
    !uploadingManualAttachment &&
    (
      selectedCatalogProduct
        ? catalogSelectionCurrent &&
          !recordingAudio &&
          manualPendingAttachment === null &&
          selectedCatalogProduct.caption.trim().length > 0 &&
          selectedCatalogProduct.caption.length <= CATALOG_COMMERCIAL_CAPTION_LIMIT
        : (newMessage.trim().length > 0 || manualPendingAttachment !== null)
    );

  const canSimulateCustomerMessage =
    hasConversation &&
    !working &&
    !simulatingCustomer &&
    !simulatedRecordingAudio &&
    !uploadingCustomerAttachment &&
    (
      simulatedCustomerMessage.trim().length > 0 ||
      simulatedPendingAttachment !== null
    );

  const canSimulateCustomerAttachment =
    hasConversation &&
    !working &&
    !simulatingCustomer &&
    !simulatedRecordingAudio &&
    !uploadingCustomerAttachment;

  const quoteSubtotalReais = quoteItems.reduce((total, item) => {
    const quantity = parseQuoteQuantityValue(item.quantity);
    const unitPrice = parseQuoteMoneyValue(item.unitPriceReais);

    return total + quantity * unitPrice;
  }, 0);

  const quoteDiscountTotalReais = quoteItems.reduce((total, item) => {
    const discount = parseQuoteMoneyValue(item.discountReais);
    return total + discount;
  }, 0);

  const quoteGlobalDiscountReais = humanQuoteEditView ? humanQuoteGlobalDiscountCents / 100 : 0;
  const quoteTotalReais = Math.max(quoteSubtotalReais - quoteDiscountTotalReais - quoteGlobalDiscountReais, 0);
  const quoteDraftPrimaryStorageKey = lead?.id
    ? `zion:manual-quote-draft:${lead.id}`
    : null;
  const quoteDraftFallbackStorageKey = leadId
    ? `zion:manual-quote-draft:${leadId}`
    : null;
  const quoteDraftStorageKey =
    quoteDraftPrimaryStorageKey ?? quoteDraftFallbackStorageKey;
  const detailsTabStorageKey = leadId
    ? `zion:crm-lead-details-tab:${leadId}`
    : null;
  const quoteServiceOptionEnabled =
    quoteTechnicalServicesConfigured &&
    isQuoteTechnicalServicesPolicyAvailable(quoteTechnicalServicesPolicy);
  const quoteHasUnavailableService =
    quoteItems.some((item) => item.itemType === "service" && !humanQuoteEditView?.has(item.id)) &&
    !quoteServiceOptionEnabled;
  const quoteHasTitle = quoteTitle.trim().length > 0;
  const quoteHasAtLeastOneItem = quoteItems.length > 0;
  const quoteItemsAreValid = quoteItems.every((item) => {
    const hasName = item.name.trim().length > 0;
    const quantity = parseQuoteQuantityValue(item.quantity);
    const unitPrice = parseQuoteMoneyValue(item.unitPriceReais);

    return hasName && quantity > 0 && (humanQuoteEditView ? (item.unitPriceReais.trim() !== "" && Number.isFinite(Number(item.unitPriceReais.trim().replace(",", "."))) && Number(item.unitPriceReais.trim().replace(",", ".")) >= 0) : unitPrice > 0);
  });
  const canGenerateQuotePdf =
    quoteHasTitle &&
    quoteHasAtLeastOneItem &&
    quoteItemsAreValid &&
    !quoteHasUnavailableService &&
    (quoteGlobalDiscountReais === 0 || Math.round((quoteSubtotalReais - quoteDiscountTotalReais) * 100) >= humanQuoteGlobalDiscountCents);
  const isEditingQuote = quoteFormMode === "edit";
  const quoteValidationMessage = quoteHasUnavailableService
    ? "A loja não possui serviços técnicos configurados e disponíveis para este orçamento."
    : canGenerateQuotePdf
      ? null
      : "Preencha o t\u00edtulo, o nome do item, a quantidade e o pre\u00e7o para gerar o PDF.";
  const quoteDraftPayload: QuoteDraftPayload = {
    isQuoteModalOpen,
    quoteCreationOriginLeadId: quoteCreationState.originLeadId,
    quoteCreationLinkLead: quoteCreationState.linkLead,
    quoteCreationCustomerName: quoteCreationState.linkLead ? "" : quoteCreationState.customerName,
    quoteCreationCustomerPhone: quoteCreationState.linkLead ? "" : quoteCreationState.customerPhone,
    quoteTitle,
    quoteCustomerNotes,
    quoteWarrantyTerms,
    quoteValidityDays,
    quoteItems,
  };

  useEffect(() => {
    let cancelled = false;

    const organizationId = String(lead?.organization_id || "").trim();
    const storeId = String(lead?.store_id || "").trim();

    if (!organizationId || !storeId) {
      setQuoteTechnicalServicesPolicy(null);
      setQuoteTechnicalServicesConfigured(false);
      return;
    }

    void (async () => {
      const { data, error } = await supabase.rpc(
        "read_store_operation_execution_policies_scoped",
        {
          p_organization_id: organizationId,
          p_store_id: storeId,
        },
      );

      if (cancelled) {
        return;
      }

      if (error) {
        console.error(
          "[LeadPage] erro ao carregar serviços técnicos para orçamento:",
          error,
        );
        setQuoteTechnicalServicesPolicy(null);
        setQuoteTechnicalServicesConfigured(false);
        return;
      }

      const rawData = data as unknown;
      const row = (
        Array.isArray(rawData)
          ? rawData[0] ?? null
          : rawData ?? null
      ) as
        | {
            technical_services_policy?: QuoteTechnicalServicesPolicy | null;
            technical_services_configured_at?: string | null;
          }
        | null;

      const configured = Boolean(
        String(row?.technical_services_configured_at || "").trim(),
      );

      setQuoteTechnicalServicesConfigured(configured);
      setQuoteTechnicalServicesPolicy(
        configured && row?.technical_services_policy
          ? row.technical_services_policy
          : null,
      );
    })();

    return () => {
      cancelled = true;
    };
  }, [lead?.organization_id, lead?.store_id]);

  useEffect(() => {
    if (!commercialActionsOpen) {
      return;
    }

    function handleActionsOutsidePointer(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node)) {
        return;
      }

      if (!commercialActionsRef.current?.contains(target)) {
        setCommercialActionsOpen(false);
      }
    }

    function handleActionsEscape(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setCommercialActionsOpen(false);
      }
    }

    document.addEventListener("pointerdown", handleActionsOutsidePointer);
    document.addEventListener("keydown", handleActionsEscape);

    return () => {
      document.removeEventListener("pointerdown", handleActionsOutsidePointer);
      document.removeEventListener("keydown", handleActionsEscape);
    };
  }, [commercialActionsOpen]);

  useEffect(() => {
    return () => {
      if (simulatedPendingAttachment?.previewUrl) {
        URL.revokeObjectURL(simulatedPendingAttachment.previewUrl);
      }
    };
  }, [simulatedPendingAttachment]);

  useEffect(() => {
    return () => {
      if (manualPendingAttachment?.previewUrl) {
        URL.revokeObjectURL(manualPendingAttachment.previewUrl);
      }
    };
  }, [manualPendingAttachment]);

  useEffect(() => {
    if (!recordingAudio) {
      return;
    }

    const intervalId = window.setInterval(() => {
      setRecordingAudioSeconds((current) => current + 1);
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [recordingAudio]);

  useEffect(() => {
    if (!simulatedRecordingAudio) {
      return;
    }

    const intervalId = window.setInterval(() => {
      setSimulatedRecordingAudioSeconds((current) => current + 1);
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [simulatedRecordingAudio]);

  useEffect(() => {
    return () => {
      if (audioRecorderRef.current?.state === "recording") {
        audioRecorderRef.current.stop();
      }

      audioStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    return () => {
      if (simulatedAudioRecorderRef.current?.state === "recording") {
        simulatedAudioRecorderRef.current.stop();
      }

      simulatedAudioStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  function scrollMessagesToBottom(behavior: ScrollBehavior = "smooth") {
    window.requestAnimationFrame(() => {
      const container = messagesContainerRef.current;
      if (!container) return;

      const targetTop = messagesEndRef.current?.offsetTop ?? container.scrollHeight;
      container.scrollTo({
        top: targetTop,
        behavior,
      });
    });
  }

  function resetQuoteForm() {
    setQuoteCreationState({ originLeadId: leadId, linkLead: false, customerName: "", customerPhone: "" });
    setQuoteTitle("");
    setQuoteCustomerNotes("");
    setQuoteWarrantyTerms("");
    setQuoteValidityDays("");
    setQuoteItems([createEmptyQuoteFormItem()]);
    setQuoteFormError(null);
    setQuoteFormSuccess(null);
    setQuoteFormMode("create");
    setEditingQuoteId(null);
    setEditingQuoteNumber(null);
    setEditingQuoteStatus(null);
    humanQuoteEditRef.current = null;
    setHumanQuoteEditView(null);
    setHumanQuoteGlobalDiscountCents(0);
    quoteEditScopeRef.current = null;
    setLoadingQuoteForEdit(null);
  }

  function clearQuoteDraft() {
    if (typeof window === "undefined") {
      return;
    }

    if (quoteDraftPrimaryStorageKey) {
      window.localStorage.removeItem(quoteDraftPrimaryStorageKey);
    }

    if (
      quoteDraftFallbackStorageKey &&
      quoteDraftFallbackStorageKey !== quoteDraftPrimaryStorageKey
    ) {
      window.localStorage.removeItem(quoteDraftFallbackStorageKey);
    }
  }

  function closeQuoteModalAndReset() {
    if (quoteFormMode === "create") {
      clearQuoteDraft();
    }
    resetQuoteForm();
    setIsQuoteModalOpen(false);
  }

  function persistQuoteDraftToStorage(payload: QuoteDraftPayload = quoteDraftPayload) {
    if (typeof window === "undefined" || lead?.id !== leadId || payload.quoteCreationOriginLeadId !== leadId) {
      return;
    }

    if (quoteFormMode === "edit") {
      return;
    }

    if (quoteDraftPrimaryStorageKey) {
      window.localStorage.setItem(
        quoteDraftPrimaryStorageKey,
        JSON.stringify(payload)
      );
    }

    if (
      quoteDraftFallbackStorageKey &&
      quoteDraftFallbackStorageKey !== quoteDraftPrimaryStorageKey
    ) {
      window.localStorage.setItem(
        quoteDraftFallbackStorageKey,
        JSON.stringify(payload)
      );
    }
  }

  function addQuoteItem() {
    setQuoteItems((current) => [...current, createEmptyQuoteFormItem()]);
  }

  function openCreateQuoteModal() {
    resetQuoteForm();
    setQuoteFormError(null);
    setQuoteFormSuccess(null);
    setIsQuoteModalOpen(true);
  }

  function removeQuoteItem(itemId: string) {
    setQuoteItems((current) => {
      if (current.length <= 1) {
        return [createEmptyQuoteFormItem()];
      }

      return current.filter((item) => item.id !== itemId);
    });
  }

  function updateQuoteItem(
    itemId: string,
    field: keyof Omit<QuoteFormItem, "id">,
    value: string
  ) {
    setQuoteItems((current) =>
      current.map((item) =>
        item.id === itemId
          ? {
              ...item,
              [field]: value,
            }
          : item
      )
    );
  }

  function applyCatalogPrefillToQuoteItem(
    itemId: string,
    values: QuoteCatalogPrefillValues
  ) {
    setQuoteItems((current) =>
      current.map((item) =>
        item.id === itemId
          ? {
              ...item,
              name: values.name,
              description: values.description,
              unitPriceReais: values.unitPriceReais,
            }
          : item
      )
    );
  }

  function syncSelectedOpportunityInUrl(opportunityId: string | null) {
    if (typeof window === "undefined") {
      return;
    }

    const nextSearchParams = new URLSearchParams(window.location.search);

    if (opportunityId) {
      nextSearchParams.set("opportunityId", opportunityId);
    } else {
      nextSearchParams.delete("opportunityId");
    }

    const nextSearch = nextSearchParams.toString();
    const nextHref = nextSearch
      ? `${window.location.pathname}?${nextSearch}`
      : window.location.pathname;

    router.replace(nextHref, { scroll: false });
  }

  function applySelectedOpportunity(opportunityId: string) {
    if (selectedOpportunity?.id === opportunityId) {
      setRequiresOpportunitySelection(false);
      syncSelectedOpportunityInUrl(opportunityId);
      return;
    }

    setCommercialTasks([]);
    setAppointments([]);
    setQualificationFacts(null);
    documentScopeRef.current = null;
    quoteListScopeRef.current = null;
    quoteListSequenceRef.current += 1;
    paymentScopeRef.current = opportunityId;
    quoteEditScopeRef.current = null;
    setPaymentState(null);
    setPaymentHistory([]);
    setPaymentLoading(false);
    setPaymentError(null);
    setPaymentSuccess(null);
    setGeneratedQuotes([]);
    setCurrentCommercialProposal(null);
    setAcceptedQuoteSummary({
      status: "loading",
      quote: null,
      items: [],
      acceptedAt: null,
      quoteId: null,
      quoteVersionId: null,
    });
    setGeneratedQuotesError(null);
    setGeneratedQuotesLoading(false);
    setHasLoadedGeneratedQuotes(false);
    setGeneratedContracts([]);
    setGeneratedContractsError(null);
    setGeneratedContractsLoading(false);
    setHasLoadedGeneratedContracts(false);
    setSelectedOpportunityId(opportunityId);
    setRequiresOpportunitySelection(false);
    syncSelectedOpportunityInUrl(opportunityId);
  }

  async function loadSelectedOpportunityPayment(options?: { openModal?: boolean }) {
    if (!selectedOpportunity) {
      setErrorText("Selecione uma oportunidade comercial antes de acessar o pagamento.");
      setStatusText(null);
      return;
    }

    const scopedPaymentKey = selectedOpportunity.id;
    const lifecycleCycle = selectedOpportunity.lifecycleCycle;

    if (!Number.isInteger(lifecycleCycle)) {
      setErrorText("Recarregue a oportunidade antes de acessar o pagamento.");
      setStatusText(null);
      return;
    }

    paymentScopeRef.current = scopedPaymentKey;

    if (options?.openModal) {
      setIsPaymentModalOpen(true);
    }

    setPaymentLoading(true);
    setPaymentError(null);

    try {
      const response = await fetch(
        `/api/crm/opportunities/payment?commercialOpportunityId=${encodeURIComponent(
          selectedOpportunity.id,
        )}`,
        {
          method: "GET",
          cache: "no-store",
        },
      );

      const result =
        (await response.json().catch(() => null)) as PaymentGetResponse | null;

      if (paymentScopeRef.current !== scopedPaymentKey) {
        return;
      }

      if (!response.ok || !result?.ok || !result.payment) {
        throw new Error(
          result?.message ||
            result?.error ||
            "Nao foi possivel carregar o estado do pagamento.",
        );
      }

      if (
        String(result.commercialOpportunityId || "").trim() !== scopedPaymentKey
      ) {
        return;
      }

      setPaymentState(result.payment);
      setPaymentHistory(
        Array.isArray(result.paymentHistory) ? result.paymentHistory : [],
      );
    } catch (error: any) {
      if (paymentScopeRef.current !== scopedPaymentKey) {
        return;
      }

      setPaymentState(null);
      setPaymentHistory([]);
      setPaymentError(
        error?.message || "Nao foi possivel carregar o estado do pagamento.",
      );
    } finally {
      if (paymentScopeRef.current === scopedPaymentKey) {
        setPaymentLoading(false);
      }
    }
  }

  function openPaymentModal() {
    if (!selectedOpportunity) {
      setErrorText("Selecione uma oportunidade comercial antes de acessar o pagamento.");
      setStatusText(null);
      return;
    }

    setPaymentAmountReais("");
    setPaymentMethod("pix");
    setPaymentNotes("");
    setPaymentError(null);
    setPaymentSuccess(null);

    void loadSelectedOpportunityPayment({ openModal: true });
  }

  function openContractPanel() {
    setCommercialActionsOpen(false);
    setActiveGeneratedPdfTab("contracts");
    setActiveDetailsTab("pdfs");
  }

  function closePaymentModal() {
    if (paymentSubmitting) {
      return;
    }

    setIsPaymentModalOpen(false);
    setPaymentError(null);
    setPaymentSuccess(null);
  }

  async function submitSelectedOpportunityPaymentAction(
    action: "confirm_payment" | "settle" | "reopen",
  ) {
    if (paymentSubmitInFlightRef.current || paymentSubmitting) {
      return;
    }

    if (!selectedOpportunity) {
      setPaymentError("Selecione uma oportunidade comercial.");
      return;
    }

    const lifecycleCycle = selectedOpportunity.lifecycleCycle;

    if (!Number.isInteger(lifecycleCycle)) {
      setPaymentError("Recarregue a oportunidade antes de registrar o pagamento.");
      return;
    }

    let amountCents: number | null = null;

    if (action === "confirm_payment") {
      amountCents = convertReaisToCents(paymentAmountReais);

      if (!Number.isInteger(amountCents) || amountCents <= 0) {
        setPaymentError("Informe um valor de pagamento maior que zero.");
        setPaymentSuccess(null);
        return;
      }
    }

    if (
      action === "settle" &&
      !window.confirm(
        "Confirmar que a obrigacao de pagamento desta oportunidade foi quitada?",
      )
    ) {
      return;
    }

    if (
      action === "reopen" &&
      !window.confirm(
        "Reabrir a obrigacao de pagamento desta oportunidade?",
      )
    ) {
      return;
    }

    paymentSubmitInFlightRef.current = true;
    setPaymentSubmitting(true);
    setPaymentError(null);
    setPaymentSuccess(null);

    try {
      const requestId = `crm_${action}_${crypto.randomUUID()}`;

      const response = await fetch("/api/crm/opportunities/payment", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          commercialOpportunityId: selectedOpportunity.id,
          expectedLifecycleCycle: Number(lifecycleCycle),
          action,
          requestId,
          notes: paymentNotes.trim() || null,
          ...(action === "confirm_payment"
            ? {
                amountCents,
                paymentMethod: paymentMethod.trim() || null,
              }
            : {}),
        }),
      });

      const result =
        (await response.json().catch(() => null)) as PaymentActionResponse | null;

      if (!response.ok || !result?.ok) {
        throw new Error(
          result?.message ||
            result?.error ||
            "Nao foi possivel atualizar o pagamento.",
        );
      }

      if (action === "confirm_payment") {
        setPaymentSuccess("Pagamento confirmado registrado com sucesso.");
        setPaymentAmountReais("");
      } else if (action === "settle") {
        setPaymentSuccess("Quitacao confirmada pela loja.");
      } else {
        setPaymentSuccess("Obrigacao de pagamento reaberta.");
      }

      await loadSelectedOpportunityPayment();
      await fetchLeadConversationAndMessages({ silent: true });
    } catch (error: any) {
      setPaymentError(
        error?.message || "Nao foi possivel atualizar o pagamento.",
      );
    } finally {
      paymentSubmitInFlightRef.current = false;
      setPaymentSubmitting(false);
    }
  }

  async function concludeSelectedOpportunity() {
    if (!selectedOpportunity) {
      setErrorText("Selecione uma oportunidade comercial antes de concluir.");
      setStatusText(null);
      return;
    }

    if (!isConcludeSelectedOpportunityEnabled) {
      setErrorText("A oportunidade selecionada nao pode ser concluida neste estado.");
      setStatusText(null);
      return;
    }

    const confirmationText = [
      `Concluir a opportunity ${selectedOpportunity.id}?`,
      `Stage atual: ${selectedOpportunityStageLabel}.`,
      "A oportunidade saira do fluxo comercial normal.",
    ].join("\n");

    if (!window.confirm(confirmationText)) {
      return;
    }

    setWorking(true);
    setErrorText(null);
    setStatusText(null);

    try {
      const response = await fetch("/api/crm/opportunities/conclude", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          commercialOpportunityId: selectedOpportunity.id,
          expectedStage: selectedOpportunity.stage,
          expectedLifecycleCycle: selectedOpportunity.lifecycleCycle ?? null,
        }),
      });

      const result =
        (await response.json().catch(() => null)) as ConcludeOpportunityResponse | null;

      if (!response.ok || !result?.ok) {
        throw new Error(
          result?.message ||
            result?.error ||
            "Nao foi possivel concluir a oportunidade comercial agora."
        );
      }

      setStatusText("Oportunidade concluida com sucesso.");
      await fetchLeadConversationAndMessages({ silent: true });
    } catch (error: any) {
      setErrorText(
        error?.message || "Nao foi possivel concluir a oportunidade comercial agora."
      );
      setStatusText(null);
    } finally {
      setWorking(false);
    }
  }

  async function reopenSelectedOpportunityForPostSale() {
    if (!selectedOpportunity) {
      setErrorText("Selecione uma oportunidade comercial antes de reabrir.");
      setStatusText(null);
      return;
    }

    if (!canEnableReopenSelectedOpportunity) {
      setErrorText(
        "A oportunidade selecionada nao pode ser reaberta para Pos-venda neste estado."
      );
      setStatusText(null);
      return;
    }

    const confirmationText = [
      `Reabrir a opportunity ${selectedOpportunity.id}?`,
      `Stage atual: ${selectedOpportunityStageLabel}.`,
      "Ela retornara para Pos-venda usando a mesma opportunity selecionada.",
      "Nenhuma nova opportunity sera criada.",
    ].join("\n");

    if (!window.confirm(confirmationText)) {
      return;
    }

    setWorking(true);
    setErrorText(null);
    setStatusText(null);

    try {
      const response = await fetch("/api/crm/opportunities/reopen-for-post-sale", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          commercialOpportunityId: selectedOpportunity.id,
          expectedStage: selectedOpportunity.stage,
          expectedLifecycleCycle: selectedOpportunity.lifecycleCycle ?? null,
        }),
      });

      const result =
        (await response.json().catch(() => null)) as ReopenForPostSaleResponse | null;

      if (!response.ok || !result?.ok) {
        throw new Error(
          result?.message ||
            result?.error ||
            "Nao foi possivel reabrir a oportunidade comercial agora."
        );
      }

      setStatusText("Oportunidade reaberta com sucesso em Pos-venda.");
      await fetchLeadConversationAndMessages({ silent: true });
    } catch (error: any) {
      setErrorText(
        error?.message || "Nao foi possivel reabrir a oportunidade comercial agora."
      );
      setStatusText(null);
    } finally {
      setWorking(false);
    }
  }

  async function startNewCommercialCycle() {
    if (!lead || !conversation || !selectedOpportunity || !canStartNewCommercialCycle) {
      setErrorText("O novo ciclo exige uma conversa encerrada e uma oportunidade desta conversa.");
      setStatusText(null);
      return;
    }

    const confirmationText = [
      "Iniciar um novo ciclo comercial para este cliente?",
      "A conversa, oportunidade, contratos, versoes, mensagens e barreiras anteriores serao preservados.",
      "O novo ciclo sera criado em uma conversa e oportunidade separadas.",
    ].join("\n");

    if (!window.confirm(confirmationText)) return;

    setWorking(true);
    setErrorText(null);
    setStatusText(null);

    try {
      const response = await fetch("/api/crm/opportunities/new-cycle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leadId: lead.id,
          previousConversationId: conversation.id,
          previousOpportunityId: selectedOpportunity.id,
          operationId: globalThis.crypto.randomUUID(),
          reason: "Novo ciclo comercial autorizado pelo responsavel no CRM.",
        }),
      });
      const result =
        (await response.json().catch(() => null)) as NewCommercialCycleResponse | null;

      if (!response.ok || !result?.ok || !result.conversationId || !result.opportunityId) {
        throw new Error(
          result?.message || result?.error || "Nao foi possivel iniciar o novo ciclo comercial.",
        );
      }

      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set("conversationId", result.conversationId);
      nextUrl.searchParams.set("opportunityId", result.opportunityId);
      router.replace(`${nextUrl.pathname}?${nextUrl.searchParams.toString()}`, { scroll: false });
      setStatusText("Novo ciclo comercial iniciado com sucesso.");
    } catch (error: unknown) {
      setErrorText(
        error instanceof Error
          ? error.message
          : "Nao foi possivel iniciar o novo ciclo comercial.",
      );
      setStatusText(null);
    } finally {
      setWorking(false);
    }
  }

  async function generateManualQuotePdf() {
    if (isGeneratingManualQuote) {
      return;
    }

    if (quoteFormMode === "edit") {
      setQuoteFormError("Gerar nova versao em breve.");
      setQuoteFormSuccess(null);
      return;
    }

    if (!lead?.organization_id || !lead?.store_id) {
      setQuoteFormError("Nao foi possivel gerar o orcamento porque a loja do lead nao esta definida.");
      setQuoteFormSuccess(null);
      return;
    }

    if (!canGenerateQuotePdf) {
      setQuoteFormError(
        quoteValidationMessage ||
          "Preencha o titulo, o nome do item, a quantidade e o preco para gerar o PDF."
      );
      setQuoteFormSuccess(null);
      return;
    }

    const normalizedItems = normalizeManualQuoteItems(quoteItems);

    let creationContext: ReturnType<typeof resolveManualQuoteCreationContext>;
    try {
      if (lead.id !== leadId || quoteCreationState.originLeadId !== leadId) {
        throw new Error("O contexto do editor mudou. Feche e reabra o orcamento.");
      }
      creationContext = resolveManualQuoteCreationContext({
        organizationId: lead.organization_id,
        storeId: lead.store_id,
        linkLead: quoteCreationState.linkLead,
        currentLeadId: lead.id,
        currentConversationId: conversation?.id || null,
        currentOpportunityId: selectedOpportunity?.id || null,
        currentLeadName: lead.name || null,
        currentLeadPhone: lead.phone || null,
        manualCustomerName: quoteCreationState.customerName,
        manualCustomerPhone: quoteCreationState.customerPhone,
      });
    } catch (error) {
      setQuoteFormError(error instanceof Error ? error.message : "Contexto do orcamento invalido.");
      setQuoteFormSuccess(null);
      return;
    }
    const payload = {
      ...creationContext,
      title: quoteTitle.trim(),
      customer_notes: quoteCustomerNotes.trim() || null,
      internal_notes: null,
      warranty_terms: quoteWarrantyTerms.trim() || null,
      validity_days: quoteValidityDays.trim() || null,
      items: normalizedItems,
    };
    const pendingOperationStorageKey = buildManualQuoteCreationStorageKey({
      ...creationContext,
      draftOriginLeadId: leadId,
    });
    const requestSnapshot = buildManualQuoteCreationSnapshot({
      ...payload,
      discount_cents: 0,
    });

    setIsGeneratingManualQuote(true);
    setQuoteFormError(null);
    setQuoteFormSuccess(null);

    try {
      const contextToken = manualQuoteContextRef.current;

      if (
        !contextToken ||
        contextToken.key !== manualQuoteContextKey ||
        catalogStoreError ||
        catalogOrganizationId !== payload.organizationId ||
        catalogStoreId !== payload.storeId
      ) {
        throw new Error("A loja ou o contexto do orcamento mudou.");
      }

      const { data, error: authError } =
        await supabase.auth.getUser();

      const userId = data.user?.id;

      if (
        authError ||
        !userId ||
        manualQuoteContextRef.current !== contextToken
      ) {
        throw new Error("Sessao indisponivel. Reabra o editor.");
      }

      contextToken.userId = userId;

      const generated = await submitManualQuotePdf({
        payload,
        pendingOperationStorageKey,
        requestSnapshot,
        storage: window.sessionStorage,
        createUuid: () => crypto.randomUUID(),
      });

      if (manualQuoteContextRef.current !== contextToken) return;

      const verified = await supabase.auth.getUser();

      if (
        manualQuoteContextRef.current !== contextToken ||
        verified.error ||
        verified.data.user?.id !== userId
      ) {
        return;
      }

      closeQuoteModalAndReset();

      setManualQuoteSuccess({
        contextKey: manualQuoteContextKey,
        scope: {
          organizationId: payload.organizationId,
          storeId: payload.storeId,
          userId,
        },
        quoteId: generated.quoteId,
        quoteVersionId: generated.quoteVersionId,
      });

      setStatusText("Orcamento gerado com sucesso.");

      void fetchLeadConversationAndMessages({ silent: true })
        .catch(() => {});

      if (hasLoadedGeneratedQuotes || activeDetailsTab === "pdfs") {
        void fetchGeneratedQuotes({ silent: true });
      }
    } catch (error: any) {
      setQuoteFormError(
        error?.message || "Nao foi possivel gerar o orcamento agora."
      );
      setQuoteFormSuccess(null);
      setStatusText(null);
    } finally {
      setIsGeneratingManualQuote(false);
    }
  }

  async function generateEditedQuoteVersion() {
    const context = humanQuoteEditRef.current;
    if (!context) {
      if (!editingQuoteId || !quoteDocumentScopeKey || quoteEditScopeRef.current !== `${quoteDocumentScopeKey}:${editingQuoteId}`) {
        setQuoteFormError("Reabra o orcamento no contexto atual antes de salvar.");
        return;
      }
      await generateLegacyEditedQuoteVersion();
      return;
    }
    if (humanQuoteSaveInFlightRef.current || isGeneratingManualQuote) return;
    if (quoteFormMode !== "edit" || editingQuoteId !== context.base.id ||
        quoteEditScopeRef.current !== context.scopeKey ||
        `${quoteDocumentScopeKey}:${editingQuoteId}` !== context.scopeKey) {
      setQuoteFormError("Reabra o orcamento no contexto atual antes de salvar.");
      return;
    }
    if (!canGenerateQuotePdf) {
      setQuoteFormError(quoteValidationMessage || "Revise os dados do orcamento.");
      return;
    }
    humanQuoteSaveInFlightRef.current = true;
    setIsGeneratingManualQuote(true);
    setQuoteFormError(null);
    setQuoteFormSuccess(null);
    try {
      if (quoteItems.some((item) => {
        const raw = item.discountReais.trim().replace(",", ".");
        return raw !== "" && (!Number.isFinite(Number(raw)) || Number(raw) < 0);
      })) throw new Error("Informe um desconto valido.");
      const items: HumanQuoteEditItem[] = quoteItems.map((item) => ({
        id: context.originalTypes.has(item.id) ? item.id : null,
        item_type: context.originalTypes.get(item.id) ?? (item.itemType === "service" ? "service" : "custom"),
        name: item.name.trim(),
        description: item.description.trim() || null,
        quantity: parseQuoteQuantityValue(item.quantity),
        unit_price_cents: convertReaisToCents(item.unitPriceReais),
        discount_cents: convertReaisToCents(item.discountReais),
      }));
      const request = prepareHumanQuoteEditRequest(context.base, {
        title: quoteTitle.trim(),
        customer_notes: quoteCustomerNotes.trim() || null,
        warranty_terms: quoteWarrantyTerms.trim() || null,
        validity_days: quoteValidityDays.trim() === context.validity ? undefined : quoteValidityDays.trim() || null,
        items,
      }, context.pending);
      const wasPending = context.pending !== null;
      context.pending = request;
      try {
        await submitHumanQuoteEditRequest(request);
      } catch (error) {
        if (!wasPending && error instanceof HumanQuoteEditRequestError && [400, 403, 422].includes(error.status)) {
          context.pending = null;
        }
        throw error;
      }
      context.pending = null;
      if (humanQuoteEditRef.current !== context || quoteEditScopeRef.current !== context.scopeKey) return;
      closeQuoteModalAndReset();
      setStatusText("Orcamento salvo com sucesso.");
      void fetchGeneratedQuotes({ silent: true });
      void fetchLeadConversationAndMessages({ silent: true });
    } catch (error) {
      if (humanQuoteEditRef.current !== context || quoteEditScopeRef.current !== context.scopeKey) return;
      setQuoteFormError(error instanceof Error ? error.message : "Nao foi possivel confirmar o salvamento.");
    } finally {
      humanQuoteSaveInFlightRef.current = false;
      setIsGeneratingManualQuote(false);
    }
  }

  async function generateLegacyEditedQuoteVersion() {
    const safeQuoteId = String(editingQuoteId || "").trim();
    const normalizedStatus = String(editingQuoteStatus || "").trim().toLowerCase();

    if (isGeneratingManualQuote) {
      return;
    }

    if (quoteFormMode !== "edit" || !safeQuoteId) {
      setQuoteFormError("Nenhum orcamento em edicao foi encontrado.");
      setQuoteFormSuccess(null);
      return;
    }

    if (
      normalizedStatus === "sent" ||
      normalizedStatus === "cancelled" ||
      normalizedStatus === "expired" ||
      normalizedStatus === "failed"
    ) {
      setQuoteFormError("Este orcamento nao pode gerar nova versao.");
      setQuoteFormSuccess(null);
      return;
    }

    if (!canGenerateQuotePdf) {
      setQuoteFormError(
        quoteValidationMessage ||
          "Preencha o titulo, o nome do item, a quantidade e o preco para gerar a nova versao."
      );
      setQuoteFormSuccess(null);
      return;
    }

    const normalizedItems = quoteItems.map((item) => {
      const normalizedItemType = item.itemType === "service" ? "service" : "custom";

      return {
        id: item.id,
        item_type: normalizedItemType,
        name: item.name.trim(),
        description: item.description.trim() || null,
        quantity: parseQuoteQuantityValue(item.quantity),
        unit_price_cents: convertReaisToCents(item.unitPriceReais),
        discount_cents: convertReaisToCents(item.discountReais),
      };
    });

    setIsGeneratingManualQuote(true);
    setQuoteFormError(null);
    setQuoteFormSuccess(null);

    try {
      const requestChangeResponse = await fetch(
        `/api/sales-quotes/${encodeURIComponent(safeQuoteId)}/request-change`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            request_text:
              "Alteracao manual feita pelo responsavel pela tela de edicao do orcamento.",
          }),
        }
      );
      const requestChangeResult =
        (await requestChangeResponse.json().catch(() => null)) as SalesQuoteActionResponse | null;

      if (!requestChangeResponse.ok || !requestChangeResult?.ok || !requestChangeResult.changeRequestId) {
        throw new Error(
          requestChangeResult?.message ||
            requestChangeResult?.error ||
            "Nao foi possivel registrar a alteracao do orcamento."
        );
      }

      const applyChangeResponse = await fetch(
        `/api/sales-quotes/${encodeURIComponent(safeQuoteId)}/apply-change`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            changeRequestId: requestChangeResult.changeRequestId,
            title: quoteTitle.trim() || null,
            customer_notes: quoteCustomerNotes.trim() || null,
            warranty_terms: quoteWarrantyTerms.trim() || null,
            validity_days: quoteValidityDays.trim() || null,
            items: normalizedItems,
          }),
        }
      );
      const applyChangeResult =
        (await applyChangeResponse.json().catch(() => null)) as SalesQuoteActionResponse | null;

      if (!applyChangeResponse.ok || !applyChangeResult?.ok) {
        throw new Error(
          applyChangeResult?.message ||
            applyChangeResult?.error ||
            "Nao foi possivel gerar a nova versao do orcamento."
        );
      }

      await fetchGeneratedQuotes({ silent: true });
      await fetchLeadConversationAndMessages({ silent: true });
      setStatusText("Nova versao do orcamento gerada com sucesso.");
      setQuoteFormSuccess("Nova versao do orcamento gerada com sucesso.");
      closeQuoteModalAndReset();
    } catch (error: any) {
      setQuoteFormError(
        error?.message || "Nao foi possivel gerar a nova versao do orcamento."
      );
      setQuoteFormSuccess(null);
    } finally {
      setIsGeneratingManualQuote(false);
    }
  }

  async function fetchLeadConversationAndMessages(options?: { silent?: boolean }) {
    const silent = options?.silent ?? false;
    const scopedLeadDetailsKey = leadDetailsScopeKey;

    leadDetailsScopeRef.current = scopedLeadDetailsKey;

    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    setErrorText(null);
    setStatusText(null);

    try {
      const apiUrl = new URL(
        `/api/crm/lead-details/${encodeURIComponent(leadId)}`,
        window.location.origin
      );

      if (requestedConversationId) {
        apiUrl.searchParams.set("conversationId", requestedConversationId);
      }

      if (requestedOpportunityId) {
        apiUrl.searchParams.set("opportunityId", requestedOpportunityId);
      }

      const response = await fetch(apiUrl.toString(), {
        method: "GET",
        cache: "no-store",
      });

      const result = (await response.json()) as LeadDetailsResponse;

      if (leadDetailsScopeRef.current !== scopedLeadDetailsKey) {
        return;
      }

      if (!response.ok || !result?.ok) {
        setErrorText(
          result?.message || result?.error || "Erro ao carregar dados do lead."
        );

        if (silent) {
          setRefreshing(false);
        } else {
          setLoading(false);
        }
        return;
      }

      setLead((result.lead ?? null) as Lead | null);
      setConversation((result.conversation ?? null) as Conversation | null);
      setMessages(Array.isArray(result.messages) ? result.messages : []);
      if (result.conversation?.id) {
        void fetchHumanResponseCommitments(result.conversation.id);
      } else {
        setHumanResponseCommitments([]);
      }
      setCommercialTasks(
        Array.isArray(result.commercialTasks) ? result.commercialTasks : []
      );
      setAppointments(Array.isArray(result.appointments) ? result.appointments : []);
      setQualificationFacts(result.qualificationFacts ?? null);
      setStoreGeneralAddress(result.storeGeneralAddress ?? null);
      setOpportunities(Array.isArray(result.opportunities) ? result.opportunities : []);
      setSelectedOpportunityId(
        String(result.selectedOpportunityId || "").trim() || null
      );
      setRequiresOpportunitySelection(result.requiresOpportunitySelection === true);

      if (silent) {
        setRefreshing(false);
      } else {
        setLoading(false);
      }
    } catch (error: any) {
      console.error("[LeadPage] erro ao carregar dados via API:", error);

      setErrorText(
        error?.message || "Erro inesperado ao carregar dados do lead."
      );

      if (silent) {
        setRefreshing(false);
      } else {
        setLoading(false);
      }
    }
  }

  async function fetchHumanResponseCommitments(conversationId: string) {
    try {
      const response = await fetch(`/api/crm/human-response-commitments?conversationId=${encodeURIComponent(conversationId)}`, { cache: "no-store" });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; commitments?: HumanResponseCommitment[] } | null;
      if (response.ok && result?.ok) setHumanResponseCommitments(Array.isArray(result.commitments) ? result.commitments : []);
    } catch {
      setHumanResponseCommitments([]);
    }
  }

  async function fetchGeneratedQuotes(options?: { silent?: boolean }) {
    const scopedLeadId = leadId;
    const scopedOpportunityId = selectedDocumentOpportunityId;
    const scopedQuoteKey = quoteDocumentScopeKey;
    if (!scopedLeadId || !scopedQuoteKey || quoteListScopeRef.current !== scopedQuoteKey) return;
    const sequence = ++quoteListSequenceRef.current;
    const isCurrent = () => quoteListScopeRef.current === scopedQuoteKey && quoteListSequenceRef.current === sequence;
    if (!options?.silent) setGeneratedQuotesLoading(true);
    setGeneratedQuotesError(null);

    async function readQuotes(opportunityId: string | null): Promise<SalesQuoteListResponse> {
      const params = new URLSearchParams({ leadId: scopedLeadId });
      if (opportunityId) params.set("commercialOpportunityId", opportunityId);
      const response = await fetch(`/api/sales-quotes?${params.toString()}`, { method: "GET", cache: "no-store" });
      const result = (await response.json()) as SalesQuoteListResponse;
      if (!response.ok || !result?.ok || !Array.isArray(result.quotes)) {
        throw new Error(result?.message || "Nao foi possivel carregar os orcamentos.");
      }
      return result;
    }

    try {
      const [linked, free] = await Promise.allSettled([
        scopedOpportunityId ? readQuotes(scopedOpportunityId) : Promise.resolve(null),
        readQuotes(null),
      ]);
      if (!isCurrent()) return;
      const linkedResult = linked.status === "fulfilled" ? linked.value : null;
      const freeResult = free.status === "fulfilled" ? free.value : null;
      const combined = new Map<string, GeneratedQuoteSummary>();
      for (const quote of linkedResult?.quotes ?? []) combined.set(quote.id, { ...quote, is_unlinked: false });
      for (const quote of freeResult?.quotes ?? []) {
        if (!combined.has(quote.id)) combined.set(quote.id, { ...quote, is_unlinked: true });
      }
      setGeneratedQuotes([...combined.values()].sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))));
      setCurrentCommercialProposal(linkedResult ? normalizeCurrentCommercialProposalSummary(linkedResult.currentCommercialProposal) : null);
      if (linked.status === "rejected" || free.status === "rejected") {
        setGeneratedQuotesError(linked.status === "rejected" && free.status === "rejected"
          ? "Nao foi possivel carregar os orcamentos. Atualize a tela."
          : linked.status === "rejected" ? "Nao foi possivel carregar os orcamentos da oportunidade."
          : "Nao foi possivel carregar os orcamentos livres.");
      }
      setHasLoadedGeneratedQuotes(true);
    } finally {
      if (isCurrent()) setGeneratedQuotesLoading(false);
    }
  }

  async function fetchAcceptedQuoteSummary() {
    const scopedLeadId = leadId;
    const scopedOpportunityId = selectedDocumentOpportunityId;
    const scopedDocumentKey = documentScopeKey;

    if (!scopedLeadId || !scopedOpportunityId || !scopedDocumentKey) {
      setAcceptedQuoteSummary({
        status: "none",
        quote: null,
        items: [],
        acceptedAt: null,
        quoteId: null,
        quoteVersionId: null,
      });
      return;
    }

    documentScopeRef.current = scopedDocumentKey;
    setAcceptedQuoteSummary((current) => ({
      ...current,
      status: "loading",
      quote: null,
      items: [],
    }));

    try {
      const params = new URLSearchParams({
        leadId: scopedLeadId,
        commercialOpportunityId: scopedOpportunityId,
      });
      const listResponse = await fetch(`/api/sales-quotes?${params.toString()}`, {
        method: "GET",
        cache: "no-store",
      });
      const listResult = (await listResponse.json()) as SalesQuoteListResponse;

      if (documentScopeRef.current !== scopedDocumentKey) return;
      if (!listResponse.ok || !listResult?.ok) {
        throw new Error(listResult?.message || "Nao foi possivel verificar o orcamento aceito.");
      }

      const acceptance = listResult.currentCommercialProposalAcceptance;
      const acceptedQuoteId = String(acceptance?.current_quote_id || "").trim();
      const acceptedQuoteVersionId = String(acceptance?.current_quote_version_id || "").trim();

      if (
        acceptance?.acceptance_state !== "accepted" ||
        !acceptedQuoteId ||
        !acceptedQuoteVersionId
      ) {
        setAcceptedQuoteSummary({
          status: acceptance?.acceptance_state === "error" ? "error" : "none",
          quote: null,
          items: [],
          acceptedAt: null,
          quoteId: null,
          quoteVersionId: null,
        });
        return;
      }

      const detailResponse = await fetch(
        `/api/sales-quotes/${encodeURIComponent(acceptedQuoteId)}`,
        { method: "GET", cache: "no-store" },
      );
      const detailResult = (await detailResponse.json()) as SalesQuoteDetailResponse;

      if (documentScopeRef.current !== scopedDocumentKey) return;
      if (
        !detailResponse.ok ||
        !detailResult?.ok ||
        !detailResult.quote ||
        detailResult.quote.id !== acceptedQuoteId ||
        detailResult.quote.current_version_id !== acceptedQuoteVersionId ||
        detailResult.current_version?.id !== acceptedQuoteVersionId
      ) {
        throw new Error("A versao aceita nao corresponde ao detalhe comercial consultado.");
      }

      setAcceptedQuoteSummary({
        status: "accepted",
        quote: detailResult.quote,
        items: Array.isArray(detailResult.items) ? detailResult.items : [],
        acceptedAt: acceptance.accepted_at,
        quoteId: acceptedQuoteId,
        quoteVersionId: acceptedQuoteVersionId,
      });
    } catch {
      if (documentScopeRef.current !== scopedDocumentKey) return;
      setAcceptedQuoteSummary({
        status: "error",
        quote: null,
        items: [],
        acceptedAt: null,
        quoteId: null,
        quoteVersionId: null,
      });
    }
  }

  async function fetchGeneratedContracts(options?: { silent?: boolean }): Promise<GeneratedContractSummary[]> {
    const scopedLeadId = leadId;
    const scopedOpportunityId = selectedDocumentOpportunityId;
    const scopedDocumentKey = documentScopeKey;

    if (!scopedLeadId || !scopedOpportunityId || !scopedDocumentKey) {
      setGeneratedContracts([]);
      setGeneratedContractsError(null);
      setGeneratedContractsLoading(false);
      setHasLoadedGeneratedContracts(true);
      return [];
    }

    documentScopeRef.current = scopedDocumentKey;

    if (!options?.silent) {
      setGeneratedContractsLoading(true);
    }

    setGeneratedContractsError(null);

    try {
      const params = new URLSearchParams({
        leadId: scopedLeadId,
        commercialOpportunityId: scopedOpportunityId,
      });
      const response = await fetch(
        `/api/sales-contracts?${params.toString()}`,
        {
          method: "GET",
          cache: "no-store",
        }
      );
      const result = (await response.json()) as SalesContractListResponse;

      if (documentScopeRef.current !== scopedDocumentKey) {
        return [];
      }

      if (!response.ok || !result?.ok) {
        throw new Error(result?.message || "Nao foi possivel carregar os contratos.");
      }

      const contracts = Array.isArray(result.contracts) ? result.contracts : [];
      setGeneratedContracts(contracts);
      loadedContractDataScopeRef.current = scopedDocumentKey;
      setHasLoadedGeneratedContracts(true);
      return contracts;
    } catch (error: any) {
      if (documentScopeRef.current !== scopedDocumentKey) {
        return [];
      }

      setGeneratedContractsError(
        error?.message || "Nao foi possivel carregar os contratos."
      );
      return [];
    } finally {
      if (!options?.silent && documentScopeRef.current === scopedDocumentKey) {
        setGeneratedContractsLoading(false);
      }
    }
  }

  async function fetchContractTemplateSource(
    options?: { silent?: boolean },
  ): Promise<ContractTemplateSourceResponse | null> {
    const scopedLeadId = leadId;
    const scopedOpportunityId = selectedDocumentOpportunityId;
    const scopedDocumentKey = documentScopeKey;

    if (!scopedLeadId || !scopedOpportunityId || !scopedDocumentKey) {
      setContractTemplateSource(null);
      setContractTemplateSourceError(null);
      setContractTemplateSourceLoading(false);
      return null;
    }

    documentScopeRef.current = scopedDocumentKey;

    if (!options?.silent) {
      setContractTemplateSourceLoading(true);
    }
    setContractTemplateSourceError(null);

    try {
      const params = new URLSearchParams({
        leadId: scopedLeadId,
        commercialOpportunityId: scopedOpportunityId,
      });
      const response = await fetch(
        `/api/sales-contracts/template-source?${params.toString()}`,
        { method: "GET", cache: "no-store" },
      );
      const result = (await response.json()) as ContractTemplateSourceResponse;

      if (documentScopeRef.current !== scopedDocumentKey) {
        return null;
      }

      if (!response.ok || !result?.ok) {
        throw new Error(result?.message || "Nao foi possivel carregar o modelo de contrato.");
      }

      setContractTemplateSource(result);
      loadedContractDataScopeRef.current = scopedDocumentKey;
      return result;
    } catch (error: any) {
      if (documentScopeRef.current !== scopedDocumentKey) {
        return null;
      }

      setContractTemplateSource(null);
      setContractTemplateSourceError(
        error?.message || "Nao foi possivel carregar o modelo de contrato.",
      );
      return null;
    } finally {
      if (documentScopeRef.current === scopedDocumentKey) {
        setContractTemplateSourceLoading(false);
      }
    }
  }

  async function fetchContractDraftState(options?: { silent?: boolean }) {
    const scopedLeadId = leadId;
    const scopedOpportunityId = selectedDocumentOpportunityId;
    const scopedDocumentKey = documentScopeKey;

    if (!scopedLeadId || !scopedOpportunityId || !scopedDocumentKey) {
      setContractDraftState(null);
      return null;
    }

    try {
      const params = new URLSearchParams({
        leadId: scopedLeadId,
        commercialOpportunityId: scopedOpportunityId,
      });
      const response = await fetch(
        `/api/sales-contracts/text-draft?${params.toString()}`,
        { method: "GET", cache: "no-store" },
      );
      const result = (await response.json()) as ContractTextDraftResponse;
      if (documentScopeRef.current !== scopedDocumentKey) return null;
      if (!response.ok || !result.ok) {
        throw new Error(result.message || "Nao foi possivel verificar o rascunho salvo.");
      }

      const revision = result.draft?.revision;
      const draftId = String(result.draft?.draftId || result.draftId || "").trim();
      const draftSha256 = String(result.draft?.draftSha256 || result.draftSha256 || "").trim().toLowerCase();
      if (
        !result.draft ||
        !Number.isSafeInteger(revision) ||
        Number(revision) < 1 ||
        !draftId ||
        !/^[0-9a-f]{64}$/u.test(draftSha256)
      ) {
        setContractDraftState(null);
        return null;
      }

      const state: ContractDraftState = {
        ready: true,
        draftId,
        draftSha256,
        revision: Number(revision),
        changed: false,
        conflict: false,
        templateVersionId: result.draft.templateVersionId || null,
      };
      setContractDraftState(state);
      return state;
    } catch (error: unknown) {
      if (documentScopeRef.current === scopedDocumentKey) {
        setContractDraftState(null);
        if (!options?.silent) {
          setGeneratedContractsError(
            error instanceof Error ? error.message : "Nao foi possivel verificar o rascunho salvo.",
          );
        }
      }
      return null;
    }
  }

  async function refreshCurrentScreenSnapshot() {
    await fetchLeadConversationAndMessages({ silent: true });

    if (activeDetailsTab === "pdfs" && quoteDocumentScopeKey) {
      await Promise.all([
        fetchGeneratedQuotes({ silent: true }),
        fetchGeneratedContracts({ silent: true }),
        fetchContractTemplateSource({ silent: true }),
        fetchContractDraftState({ silent: true }),
      ]);
    }
  }

  async function openGeneratedQuotePdf(quoteId: string) {
    const safeQuoteId = String(quoteId || "").trim();

    if (!safeQuoteId) {
      return;
    }

    setOpeningGeneratedQuoteId(safeQuoteId);
    setGeneratedQuotesError(null);

    try {
      const response = await fetch(
        `/api/sales-quotes/${encodeURIComponent(safeQuoteId)}/signed-pdf-url`,
        {
          method: "GET",
          cache: "no-store",
        }
      );
      const result = (await response.json()) as SignedQuotePdfUrlResponse;

      if (!response.ok || !result?.ok || !result.signedUrl) {
        throw new Error(result?.message || "Nao foi possivel abrir o PDF deste orcamento.");
      }

      window.open(result.signedUrl, "_blank", "noopener,noreferrer");
    } catch (error: any) {
      setGeneratedQuotesError(
        error?.message || "Nao foi possivel abrir o PDF deste orcamento."
      );
    } finally {
      setOpeningGeneratedQuoteId(null);
    }
  }

  async function prepareDraftQuoteForReview(
    quoteId: string,
    currentStatus: string | null | undefined,
  ) {
    const safeQuoteId = String(quoteId || "").trim();
    const normalizedStatus = String(currentStatus || "").trim().toLowerCase();
    const quoteBelongsToCurrentScope = generatedQuotes.some(
      (quote) => quote.id === safeQuoteId,
    );

    if (!safeQuoteId || !quoteBelongsToCurrentScope || normalizedStatus !== "draft") {
      setGeneratedQuotesError("Este rascunho nao esta disponivel para preparacao humana.");
      return;
    }

    if (quoteActionLoadingId === safeQuoteId) {
      return;
    }

    setQuoteActionLoadingId(safeQuoteId);
    setQuoteActionLoadingType("generate_pdf");
    setGeneratedQuotesError(null);
    setQuoteActionError(null);
    setQuoteActionSuccess(null);

    try {
      const response = await fetch(
        `/api/sales-quotes/${encodeURIComponent(safeQuoteId)}/generate-pdf`,
        {
          method: "POST",
          cache: "no-store",
          headers: {
            "x-zion-quote-operation-id": getQuotePdfOperationId(safeQuoteId),
          },
        },
      );
      const result = (await response.json().catch(() => null)) as GenerateSalesQuotePdfResponse | null;

      if (!response.ok || !result?.ok || result.quoteId !== safeQuoteId) {
        throw new Error(
          result?.message ||
            result?.error ||
            "Nao foi possivel preparar o PDF deste rascunho para revisao.",
        );
      }

      clearQuotePdfOperationId(safeQuoteId);

      await fetchGeneratedQuotes({ silent: true });
      await fetchLeadConversationAndMessages({ silent: true });
      setQuoteActionSuccess("PDF preparado e aguardando revisao humana.");
      setStatusText("PDF preparado e aguardando revisao humana.");
    } catch (error: any) {
      await fetchGeneratedQuotes({ silent: true });
      setQuotePdfPreparationUncertainId(safeQuoteId);
      setGeneratedQuotesError(
        error?.message ||
          "Nao foi possivel confirmar a preparacao deste PDF. Atualize a tela antes de tentar novamente.",
      );
      setQuoteActionSuccess(null);
    } finally {
      setQuoteActionLoadingId(null);
      setQuoteActionLoadingType(null);
    }
  }

  async function createContractFromQuote(quoteId: string, quoteVersionId: string | null) {
    const safeQuoteId = String(quoteId || "").trim();
    const safeQuoteVersionId = String(quoteVersionId || "").trim();
    const contractKey = buildContractQuoteVersionKey(safeQuoteId, safeQuoteVersionId);

    if (!safeQuoteId || !safeQuoteVersionId || !contractKey) {
      setContractActionError(
        "Nao foi possivel confirmar a versao vigente deste orcamento para gerar contrato."
      );
      setContractActionSuccess(null);
      return;
    }

    if (contractsByQuoteVersionKey[contractKey]) {
      return;
    }

    setContractActionLoadingId(safeQuoteId);
    setContractActionLoadingType("create");
    setContractActionError(null);
    setContractActionSuccess(null);

    try {
      const response = await fetch("/api/sales-contracts/create-from-quote", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          quoteId: safeQuoteId,
          quoteVersionId: safeQuoteVersionId,
        }),
      });
      const result =
        (await response.json().catch(() => null)) as SalesContractActionResponse | null;

      if (!response.ok || !result?.ok) {
        throw new Error(result?.message || "Nao foi possivel criar o contrato.");
      }

      await fetchGeneratedContracts({ silent: true });
      setContractActionSuccess("Contrato criado com sucesso.");
    } catch (error: any) {
      setContractActionError(
        error?.message || "Nao foi possivel criar o contrato."
      );
      setContractActionSuccess(null);
    } finally {
      setContractActionLoadingId(null);
      setContractActionLoadingType(null);
    }
  }

  async function generateContractPdf(contractId: string) {
    const safeContractId = String(contractId || "").trim();

    if (!safeContractId) {
      return;
    }

    setContractActionLoadingId(safeContractId);
    setContractActionLoadingType("generate_pdf");
    setContractActionError(null);
    setContractActionSuccess(null);

    try {
      const operationId = crypto.randomUUID();
      const response = await fetch(
        `/api/sales-contracts/${encodeURIComponent(safeContractId)}/generate-pdf`,
        {
          method: "POST",
          cache: "no-store",
          headers: {
            "x-zion-contract-operation-id": operationId,
          },
        }
      );
      const result =
        (await response.json().catch(() => null)) as SalesContractActionResponse | null;

      if (!response.ok || !result?.ok) {
        throw new Error(result?.message || "Nao foi possivel gerar o PDF do contrato.");
      }

      await fetchGeneratedContracts({ silent: true });
      setContractActionSuccess("PDF do contrato gerado com sucesso.");
    } catch (error: any) {
      setContractActionError(
        error?.message || "Nao foi possivel gerar o PDF do contrato."
      );
      setContractActionSuccess(null);
    } finally {
      setContractActionLoadingId(null);
      setContractActionLoadingType(null);
    }
  }

  function formatContractCorrectionError(code?: string, fallback?: string) {
    switch (code) {
      case "CONTRACT_VERSION_CHANGED":
        return "O contrato mudou desde a abertura desta tela. Atualize os contratos e tente novamente.";
      case "HISTORICAL_TEXT_NOT_FOUND":
      case "HISTORICAL_TEXT_REVISION_MISMATCH":
      case "HISTORICAL_TEXT_SCOPE_MISMATCH":
      case "HISTORICAL_TEXT_HASH_MISMATCH":
      case "HISTORICAL_TEXT_PROVENANCE_INVALID":
        return "O texto histórico deste contrato está indisponível ou foi alterado. A correção não foi gerada.";
      case "CONTRACT_NOT_CORRECTABLE":
        return "Este contrato não pode mais ser corrigido porque não está em estado enviado ao cliente.";
      default:
        return fallback || "Não foi possível carregar os dados históricos do contrato.";
    }
  }

  async function openFullTextContractCorrection(contract: GeneratedContractSummary) {
    const contractId = String(contract.id || "").trim();
    if (!contractId || String(contract.status || "").trim().toLowerCase() !== "sent_to_customer" ||
        !contract.manual_provenance || !contract.current_version_id) {
      setContractActionError("Somente contratos manuais enviados ao cliente podem ser corrigidos.");
      return;
    }
    setContractTextCorrectionLoading(true);
    setContractActionError(null);
    try {
      const response = await fetch(`/api/sales-contracts/${encodeURIComponent(contractId)}/correct-text`, { method: "GET", cache: "no-store" });
      const result = (await response.json()) as ContractTextCorrectionResponse;
      if (!response.ok || !result.ok || result.contractId !== contractId ||
          result.expectedSentVersionId !== contract.current_version_id ||
          typeof result.text !== "string" || !result.text.trim() ||
          typeof result.revision !== "number" || !Number.isSafeInteger(result.revision) || result.revision < 1 ||
          typeof result.templateVersionId !== "string") {
        throw new Error(formatContractCorrectionError(result.error, result.message));
      }
      const revision = result.revision as number;
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(result.text));
      const textSha256 = Array.from(new Uint8Array(digest)).map((value) => value.toString(16).padStart(2, "0")).join("");
      setContractTextCorrection({
        contractId,
        expectedSentVersionId: contract.current_version_id,
        text: result.text,
        textSha256,
        revision,
        templateVersionId: result.templateVersionId,
        originalFilename: result.originalFilename || null,
        operationId: crypto.randomUUID(),
      });
      setContractPreview({ kind: "correction", contractId, signedUrl: "" });
    } catch (error: unknown) {
      setContractActionError(error instanceof Error ? error.message : "Nao foi possivel carregar o texto historico do contrato.");
    } finally {
      setContractTextCorrectionLoading(false);
    }
  }

  async function saveFullTextContractCorrection(text: string) {
    if (!contractTextCorrection) return;
    const response = await fetch(`/api/sales-contracts/${encodeURIComponent(contractTextCorrection.contractId)}/correct-text`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-zion-contract-operation-id": contractTextCorrection.operationId,
      },
      body: JSON.stringify({
        expectedSentVersionId: contractTextCorrection.expectedSentVersionId,
        expectedHistoricalTextSha256: contractTextCorrection.textSha256,
        text,
      }),
    });
    const result = (await response.json()) as SalesContractActionResponse & { versionId?: string };
    if (!response.ok || !result.ok || !result.versionId) {
      throw new Error(formatContractCorrectionError(result.error, result.message));
    }
    const refreshedContracts = await fetchGeneratedContracts({ silent: true });
    if (refreshedContracts.find((contract) => contract.id === contractTextCorrection.contractId)?.current_version_id !== result.versionId) {
      throw new Error("A nova versao foi criada, mas o CRM nao confirmou sua identidade atual.");
    }
    const correctedContractId = contractTextCorrection.contractId;
    setContractTextCorrection(null);
    const opened = await openGeneratedContractPdf(correctedContractId, refreshedContracts);
    if (!opened) throw new Error("A nova versao foi criada, mas o PDF nao pode ser aberto para conferencia.");
    setContractActionSuccess("Correcao salva. A nova versao esta pendente de aprovacao humana.");
  }

  function cancelFullTextContractCorrection() {
    setContractTextCorrection(null);
    setContractPreview(null);
    setContractTextCorrectionLoading(false);
  }

  async function openGeneratedContractPdf(
    contractId: string,
    contractsSource: GeneratedContractSummary[] = generatedContracts,
    expectedContractVersionId?: string | null,
    openInNewTab = true,
  ): Promise<boolean> {
    const safeContractId = String(contractId || "").trim();
    const expectedVersionId = String(
      expectedContractVersionId ||
        contractsSource.find((contract) => contract.id === safeContractId)?.current_version_id ||
        "",
    ).trim();

    if (!safeContractId || !expectedVersionId) {
      setGeneratedContractsError("Este contrato ainda nao possui uma versao PDF atual para abrir.");
      return false;
    }

    setOpeningGeneratedContractId(safeContractId);
    setGeneratedContractsError(null);
    setBlockedContractPdf(null);
    const pdfWindow = openInNewTab ? window.open("about:blank", "_blank") : null;
    if (pdfWindow) {
      try {
        pdfWindow.opener = null;
      } catch {
        // Alguns navegadores expõem opener como somente leitura.
      }
    }

    try {
      const response = await fetch(
        `/api/sales-contracts/${encodeURIComponent(safeContractId)}/signed-pdf-url?expectedContractVersionId=${encodeURIComponent(expectedVersionId)}`,
        {
          method: "GET",
          cache: "no-store",
        }
      );
      const result = (await response.json()) as SignedContractPdfUrlResponse;

      if (!response.ok || !result?.ok || !result.signedUrl) {
        throw new Error(result?.message || "Nao foi possivel abrir o PDF deste contrato.");
      }

      if (
        !result.contractVersionId ||
        result.contractVersionId.toLowerCase() !== expectedVersionId.toLowerCase()
      ) {
        throw new Error("A identidade da versao aberta nao corresponde a versao atual carregada.");
      }
      let signedUrl: URL;
      try {
        signedUrl = new URL(result.signedUrl);
      } catch {
        throw new Error("A URL autorizada do PDF e invalida.");
      }
      if (signedUrl.protocol !== "https:" && signedUrl.protocol !== "http:") {
        throw new Error("A URL autorizada do PDF e invalida.");
      }

      setContractPreview({
        kind: "contract",
        contractId: safeContractId,
        signedUrl: signedUrl.toString(),
        identity: {
          contractVersionId: result.contractVersionId,
          pdfSha256: result.pdfSha256 || null,
          isTextDraftVersion: result.isTextDraftVersion === true,
          textProvenance: result.textProvenance || null,
        },
      });

      if (!openInNewTab) {
        return true;
      }

      if (pdfWindow) {
        pdfWindow.location.replace(signedUrl.toString());
      } else {
        setBlockedContractPdf({
          contractId: safeContractId,
          contractVersionId: result.contractVersionId,
          signedUrl: signedUrl.toString(),
        });
        setGeneratedContractsError(
          "O navegador bloqueou a nova aba. Use o link abaixo para abrir o PDF.",
        );
      }
      return true;
    } catch (error: unknown) {
      if (pdfWindow && !pdfWindow.closed) pdfWindow.close();
      const message =
        error instanceof Error ? error.message : "Nao foi possivel abrir o PDF deste contrato.";
      setGeneratedContractsError(message);
      setContractActionError(message);
      setContractActionSuccess(null);
      return false;
    } finally {
      setOpeningGeneratedContractId(null);
    }
  }

  function openContractTextEditor(contractId: string) {
    const safeContractId = String(contractId || "").trim();
    if (!safeContractId || !contractTemplateSource) return;
    setContractPreview({
      kind: "template",
      contractId: safeContractId,
      signedUrl: contractTemplateSource.signedUrl || "",
    });
    setContractActionError(null);
    setContractActionSuccess(null);
  }

  async function createOrRecoverManualContract(): Promise<GeneratedContractSummary | null> {
    const opportunityId = String(selectedDocumentOpportunityId || "").trim();
    const manualActionId = `manual:${opportunityId}`;
    if (!opportunityId || manualContractCreateInFlightRef.current) return null;
    const selection = selectManualContractForOpportunity(
      generatedContracts,
      opportunityId,
    );
    if (selection.ambiguous) {
      setContractActionError(
        "Foram encontrados varios contratos manuais para esta oportunidade. Recupere a identidade explicita antes de continuar.",
      );
      setContractActionSuccess(null);
      return null;
    }
    if (selection.contract) {
      setContractActionSuccess("Contrato canonico ja existente. Nenhuma substituicao foi realizada.");
      return selection.contract;
    }

    const draftState = contractDraftState?.changed
      ? contractDraftState
      : contractDraftState?.revision
        ? contractDraftState
        : await fetchContractDraftState({ silent: true });
    if (
      !draftState?.ready ||
      draftState.changed ||
      draftState.conflict ||
      !draftState.draftId ||
      !draftState.draftSha256 ||
      !draftState.revision ||
      !draftState.templateVersionId ||
      !/^[0-9a-f]{64}$/u.test(draftState.draftSha256)
    ) {
      setContractActionError(
        draftState?.changed
          ? "Salve a edicao do contrato antes de criar o contrato manual."
          : "Salve um rascunho textual valido antes de criar o contrato manual.",
      );
      setContractActionSuccess(null);
      return null;
    }

    manualContractCreateInFlightRef.current = true;
    setContractActionLoadingId(manualActionId);
    setContractActionLoadingType("create");
    setContractActionError(null);
    setContractActionSuccess(null);

    try {
      const response = await fetch("/api/sales-contracts/create-manual", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          commercialOpportunityId: opportunityId,
          draftId: draftState.draftId,
          templateVersionId: draftState.templateVersionId,
          draftRevision: draftState.revision,
          draftSha256: draftState.draftSha256,
        }),
      });
      const result = (await response.json().catch(() => null)) as ManualContractCreateResponse | null;
      const operation = result?.operation;
      const contractId = String(operation?.contract_id || "").trim();
      const outcome = String(operation?.outcome || "").trim();
      const expectedOrganizationId = String(lead?.organization_id || "").trim();
      const expectedStoreId = String(lead?.store_id || "").trim();
      if (
        !response.ok ||
        !result?.ok ||
        !operation ||
        !["created", "already_exists"].includes(outcome) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(contractId) ||
        operation.organization_id !== expectedOrganizationId ||
        operation.store_id !== expectedStoreId ||
        operation.commercial_opportunity_id !== opportunityId ||
        operation.draft_id !== draftState.draftId ||
        operation.draft_revision !== draftState.revision
      ) {
        throw new Error(result?.message || "A criacao manual retornou uma identidade invalida.");
      }

      const contracts = await fetchGeneratedContracts({ silent: true });
      const recoveredContract = contracts.find((contract) => contract.id === contractId) || null;
      if (!recoveredContract) {
        throw new Error("O contrato foi criado, mas nao foi possivel recuperar sua identidade atual.");
      }
      setContractActionSuccess(
        outcome === "created"
          ? "Contrato manual criado. A geracao do PDF e a aprovacao continuam pendentes."
          : "Contrato manual ja existente recuperado. A geracao do PDF e a aprovacao continuam pendentes.",
      );
      return recoveredContract;
    } catch (error: unknown) {
      setContractActionError(
        error instanceof Error ? error.message : "Nao foi possivel criar o contrato manual.",
      );
      setContractActionSuccess(null);
      return null;
    } finally {
      manualContractCreateInFlightRef.current = false;
      setContractActionLoadingId(null);
      setContractActionLoadingType(null);
    }
  }

  async function prepareTextContractSend(
    contract: GeneratedContractSummary,
  ): Promise<ManualPrepareStageResult<PreparedContractSend>> {
    const safeContractId = String(contract.id || "").trim();
    const normalizedStatus = String(contract.status || "").trim().toLowerCase();
    if (!safeContractId || !selectedDocumentOpportunityId || !leadId) {
      return { handled: false, prepared: null };
    }
    if (!["draft", "pending_review", "generated", "approved"].includes(normalizedStatus)) {
      setContractActionError("Este contrato nao esta em um estado que permita preparar o envio.");
      setContractActionSuccess(null);
      return { handled: true, prepared: null };
    }

    const draftState = contractDraftState?.changed
      ? contractDraftState
      : contractDraftState?.revision
        ? contractDraftState
        : await fetchContractDraftState({ silent: true });
    if (
      draftState &&
      !draftState?.ready ||
      !draftState?.draftId ||
      !draftState?.draftSha256 ||
      !/^[0-9a-f]{64}$/u.test(draftState?.draftSha256 || "") ||
      !draftState?.revision ||
      draftState?.changed ||
      draftState?.conflict
    ) {
      setContractActionError(
        draftState?.changed
          ? "Salve a edicao do contrato antes de iniciar o envio."
          : "Nao existe uma revisao textual salva e valida para este contrato.",
      );
      setContractActionSuccess(null);
      return { handled: true, prepared: null };
    }

    if (
      draftState &&
      ["pending_review", "generated", "approved"].includes(normalizedStatus) &&
      contract.current_version_id
    ) {
      try {
        const currentVersionId = String(contract.current_version_id).trim();
        const url = new URL(
          `/api/sales-contracts/${encodeURIComponent(safeContractId)}/signed-pdf-url`,
          window.location.origin,
        );
        url.searchParams.set("expectedContractVersionId", currentVersionId);
        const currentSignedResponse = await fetch(url.toString(), { method: "GET", cache: "no-store" });
        const currentSigned = (await currentSignedResponse.json().catch(() => null)) as SignedContractPdfUrlResponse | null;
        if (
          !currentSignedResponse.ok &&
          currentSigned?.error === "CONTRACT_TEXT_PROVENANCE_INVALID"
        ) {
          throw new Error(
            "A versao textual atual possui proveniencia inconsistente. O envio foi bloqueado; nenhuma versao anterior sera reutilizada.",
          );
        }
        const currentProvenance = currentSigned?.textProvenance;
        const currentPdfSha256 = String(currentSigned?.pdfSha256 || "").trim().toLowerCase();
        const currentVersionMatchesDraft =
          currentSignedResponse.ok &&
          currentSigned?.ok === true &&
          Boolean(currentSigned.signedUrl) &&
          currentSigned.contractVersionId === currentVersionId &&
          /^[0-9a-f]{64}$/u.test(currentPdfSha256) &&
          currentSigned.isTextDraftVersion === true &&
        currentProvenance !== null &&
        currentProvenance !== undefined &&
          currentProvenance.draftId === draftState.draftId &&
          currentProvenance.revision === draftState.revision &&
          currentProvenance.textSha256 === draftState.draftSha256 &&
          currentProvenance.templateVersionId === draftState.templateVersionId;

        const currentVersionMatchesApprovedCorrection =
          currentSignedResponse.ok &&
          currentSigned?.ok === true &&
          Boolean(currentSigned.signedUrl) &&
          currentSigned.contractVersionId === currentVersionId &&
          /^[0-9a-f]{64}$/u.test(currentPdfSha256) &&
          currentSigned.isTextDraftVersion === true &&
          currentProvenance !== null &&
          currentProvenance !== undefined &&
          currentSigned.textCorrection?.kind === "full_text" &&
          currentSigned.textCorrection.correctedTextSha256 === currentProvenance.textSha256;

        if (
          (currentVersionMatchesDraft || currentVersionMatchesApprovedCorrection) &&
          currentProvenance &&
          currentSigned?.signedUrl
        ) {
          const identity: ContractVersionIdentity = {
            contractVersionId: currentVersionId,
            pdfSha256: currentPdfSha256,
            isTextDraftVersion: true,
            textProvenance: currentProvenance,
          };
          const prepared: PreparedContractSend = {
            contractId: safeContractId,
            contractVersionId: currentVersionId,
            pdfSha256: currentPdfSha256,
            signedUrl: currentSigned.signedUrl,
            requiresApproval: normalizedStatus !== "approved",
            textProvenance: currentProvenance,
          };
          setContractPreview({
            kind: "contract",
            contractId: safeContractId,
            signedUrl: currentSigned.signedUrl,
            identity,
          });
          setPreparedContractSend(prepared);
          setContractActionSuccess(
            currentVersionMatchesApprovedCorrection
              ? "A versao corrigida e aprovada corresponde ao PDF atual. Confira e confirme o envio desta mesma versao."
              : normalizedStatus === "approved"
              ? "A versao aprovada corresponde exatamente a revisao salva. Confira o PDF e confirme o envio desta mesma versao."
              : "A versao gerada corresponde exatamente a revisao salva. Confira o PDF e aprove antes de confirmar o envio desta mesma versao.",
          );
          return { handled: true, prepared };
        }
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.includes("A versao textual atual possui proveniencia inconsistente")
        ) {
          throw error;
        }
        // Falha ao consultar a versao atual nao autoriza seu reaproveitamento.
      }
    }

    const detailResponse = await fetch(
      `/api/sales-contracts/${encodeURIComponent(safeContractId)}`,
      { method: "GET", cache: "no-store" },
    );
    const detail = (await detailResponse.json().catch(() => null)) as ContractDetailResponse | null;
    const recovery = detailResponse.ok && detail?.ok ? detail.recoverable_text_correction : null;
    if (recovery?.sourceVersionId && /^[0-9a-f]{64}$/u.test(recovery.correctedTextSha256)) {
      if (!window.confirm(
        "Foi encontrada uma edicao textual aprovada que nao e mais a versao atual. Recuperar essa edicao em uma nova versao para conferencia?",
      )) {
        return { handled: true, prepared: null };
      }
      setContractActionLoadingId(safeContractId);
      setContractActionLoadingType("prepare_send");
      setContractActionError(null);
      setContractActionSuccess(null);
      setPreparedContractSend(null);
      try {
        const response = await fetch(
          `/api/sales-contracts/${encodeURIComponent(safeContractId)}/generate-pdf`,
          {
            method: "POST",
            cache: "no-store",
            headers: {
              "Content-Type": "application/json",
              "x-zion-contract-operation-id": crypto.randomUUID(),
            },
            body: JSON.stringify({
              mode: "approved_text_correction_recovery",
              sourceVersionId: recovery.sourceVersionId,
            }),
          },
        );
        const result = (await response.json().catch(() => null)) as
          (SalesContractActionResponse & { version?: Record<string, unknown>; correctedTextSha256?: string }) | null;
        const version = result?.version;
        const versionId = String(version?.id || "").trim();
        const pdfSha256 = String(version?.pdf_sha256 || "").trim().toLowerCase();
        if (!response.ok || !result?.ok || !versionId || !/^[0-9a-f]{64}$/u.test(pdfSha256) ||
            result.correctedTextSha256 !== recovery.correctedTextSha256 ||
            String(result.contract?.current_version_id || "").toLowerCase() !== versionId.toLowerCase()) {
          throw new Error(result?.message || "Nao foi possivel recuperar a edicao textual aprovada.");
        }
        const signedResponse = await fetch(
          `/api/sales-contracts/${encodeURIComponent(safeContractId)}/signed-pdf-url?expectedContractVersionId=${encodeURIComponent(versionId)}`,
          { method: "GET", cache: "no-store" },
        );
        const signed = (await signedResponse.json().catch(() => null)) as SignedContractPdfUrlResponse | null;
        if (!signedResponse.ok || !signed?.ok || !signed.signedUrl || signed.contractVersionId !== versionId ||
            signed.pdfSha256 !== pdfSha256 || signed.textProvenance?.textSha256 !== recovery.correctedTextSha256) {
          throw new Error(signed?.message || "A versao recuperada nao corresponde ao PDF persistido.");
        }
        const provenance = signed.textProvenance;
        if (!provenance) throw new Error("A versao recuperada nao possui proveniencia textual verificavel.");
        setContractPreview({
          kind: "contract",
          contractId: safeContractId,
          signedUrl: signed.signedUrl,
          identity: { contractVersionId: versionId, pdfSha256, isTextDraftVersion: true, textProvenance: provenance },
        });
        setPreparedContractSend({
          contractId: safeContractId,
          contractVersionId: versionId,
          pdfSha256,
          signedUrl: signed.signedUrl,
          requiresApproval: true,
          textProvenance: provenance,
        });
        setContractActionSuccess("A edicao aprovada foi recuperada em nova versao. Confira o PDF e aprove antes de enviar.");
        return { handled: true, prepared: { contractId: safeContractId, contractVersionId: versionId, pdfSha256, signedUrl: signed.signedUrl, requiresApproval: true, textProvenance: provenance } };
      } catch (error: unknown) {
        setContractActionError(error instanceof Error ? error.message : "Nao foi possivel recuperar a edicao textual aprovada.");
        setContractActionSuccess(null);
        return { handled: true, prepared: null };
      } finally {
        setContractActionLoadingId(null);
        setContractActionLoadingType(null);
      }
    }

    if (!draftState) {
      setContractActionError("Nao existe uma revisao textual salva e valida para este contrato.");
      setContractActionSuccess(null);
      return { handled: true, prepared: null };
    }

    if (normalizedStatus === "approved" && !window.confirm(
      "Este contrato ja esta aprovado. Preparar uma nova versao textual vai invalidar a aprovacao atual. Deseja continuar?",
    )) {
      return { handled: true, prepared: null };
    }

    setContractActionLoadingId(safeContractId);
    setContractActionLoadingType("prepare_send");
    setContractActionError(null);
    setContractActionSuccess(null);
    setPreparedContractSend(null);

    try {
      const operationId = crypto.randomUUID();
      const response = await fetch(
        `/api/sales-contracts/${encodeURIComponent(safeContractId)}/generate-pdf`,
        {
          method: "POST",
          cache: "no-store",
          headers: {
            "Content-Type": "application/json",
            "x-zion-contract-operation-id": operationId,
          },
          body: JSON.stringify({
            mode: "saved_text_draft",
            expectedDraftRevision: draftState.revision,
            ...(normalizedStatus === "approved"
              ? { humanAction: "reopen_approved_contract" }
              : {}),
          }),
        },
      );
      const result = (await response.json().catch(() => null)) as
        | (SalesContractActionResponse & { version?: Record<string, unknown>; replayed?: boolean })
        | null;
      const version = result?.version;
      const versionId = String(version?.id || "").trim();
      const pdfSha256 = String(version?.pdf_sha256 || "").trim().toLowerCase();
      const currentVersionId = String(result?.contract?.current_version_id || "").trim();
      if (!response.ok || !result?.ok || !versionId || !/^[0-9a-f]{64}$/u.test(pdfSha256)) {
        throw new Error(result?.message || "Nao foi possivel preparar a versao textual do contrato.");
      }
      if (result.replayed && currentVersionId.toLowerCase() !== versionId.toLowerCase()) {
        throw new Error("A operacao retornou uma versao historica; ela nao pode ser apresentada como atual.");
      }

      const url = new URL(
        `/api/sales-contracts/${encodeURIComponent(safeContractId)}/signed-pdf-url`,
        window.location.origin,
      );
      url.searchParams.set("expectedContractVersionId", versionId);
      const signedResponse = await fetch(url.toString(), { method: "GET", cache: "no-store" });
      const signed = (await signedResponse.json().catch(() => null)) as SignedContractPdfUrlResponse | null;
      const provenance = signed?.textProvenance;
      if (
        !signedResponse.ok ||
        !signed?.ok ||
        !signed.signedUrl ||
        signed.contractVersionId !== versionId ||
        signed.pdfSha256 !== pdfSha256 ||
        signed.isTextDraftVersion !== true ||
        !provenance ||
        provenance.draftId !== draftState.draftId ||
        provenance.revision !== draftState.revision ||
        provenance.textSha256 !== draftState.draftSha256 ||
        provenance.templateVersionId !== draftState.templateVersionId
      ) {
        throw new Error(
          signed?.message ||
            "A identidade do PDF textual nao corresponde a revisao salva. O envio foi interrompido.",
        );
      }

      const identity: ContractVersionIdentity = {
        contractVersionId: versionId,
        pdfSha256,
        isTextDraftVersion: true,
        textProvenance: provenance,
      };
      const prepared: PreparedContractSend = {
        contractId: safeContractId,
        contractVersionId: versionId,
        pdfSha256,
        signedUrl: signed.signedUrl,
        requiresApproval: true,
        textProvenance: provenance,
      };
      setContractPreview({
        kind: "contract",
        contractId: safeContractId,
        signedUrl: signed.signedUrl,
        identity,
      });
      setPreparedContractSend(prepared);
      setContractActionSuccess(
        "Versao textual preparada. Confira o PDF aberto e confirme o envio desta mesma versao.",
      );
      return { handled: true, prepared };
    } catch (error: unknown) {
      setContractActionError(
        error instanceof Error ? error.message : "Nao foi possivel preparar o envio do contrato textual.",
      );
      setContractActionSuccess(null);
      return { handled: true, prepared: null };
    } finally {
      setContractActionLoadingId(null);
      setContractActionLoadingType(null);
    }
  }

  async function confirmPreparedTextContractSend() {
    const prepared = preparedContractSend;
    if (!prepared || contractActionLoadingId || contractSendInFlightRef.current) return;

    contractSendInFlightRef.current = true;

    setContractActionLoadingId(prepared.contractId);
    setContractActionLoadingType("approve");
    setContractActionError(null);
    setContractActionSuccess(null);
    try {
      const result = await confirmManualContractSendFlow({
        prepared,
        confirmHuman: () => window.confirm(
          `Confirma o envio do contrato ${prepared.contractId} na versao ${prepared.contractVersionId}?\nSHA-256 do PDF: ${prepared.pdfSha256}`,
        ),
        approve: async (value) => {
          if (!value.requiresApproval) return true;
          const body = JSON.stringify({ expectedContractVersionId: value.contractVersionId });
          const approveResponse = await fetch(
            `/api/sales-contracts/${encodeURIComponent(value.contractId)}/approve`,
            { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body },
          );
          const approveResult = (await approveResponse.json().catch(() => null)) as SalesContractActionResponse | null;
          if (!approveResponse.ok || !approveResult?.ok) {
            throw new Error(approveResult?.message || "Nao foi possivel aprovar a versao conferida.");
          }
          return true;
        },
        send: async (value) => {
          setContractActionLoadingType("send");
          const body = JSON.stringify({ expectedContractVersionId: value.contractVersionId });
          const sendResponse = await fetch(
            `/api/sales-contracts/${encodeURIComponent(value.contractId)}/send`,
            { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body },
          );
          const sendResult = (await sendResponse.json().catch(() => null)) as SalesContractActionResponse | null;
          if (!sendResponse.ok || !sendResult?.ok) {
            throw new Error(sendResult?.message || "A aprovacao foi preservada, mas o envio nao foi solicitado.");
          }
          return true;
        },
      });

      if (result.outcome === "cancelled") return;
      if (result.outcome !== "sent_requested") {
        throw new Error("A operacao humana nao concluiu o envio da versao conferida.");
      }

      setPreparedContractSend(null);
      setContractActionSuccess("Envio solicitado para a versao conferida.");
      await fetchGeneratedContracts({ silent: true });
      if (leadId) await fetchLeadConversationAndMessages({ silent: true });
    } catch (error: unknown) {
      setContractActionError(
        error instanceof Error
          ? error.message
          : "Nao foi possivel concluir o envio da versao conferida. Nenhum retry automatico foi executado.",
      );
      setContractActionSuccess(null);
      await fetchGeneratedContracts({ silent: true });
    } finally {
      contractSendInFlightRef.current = false;
      setContractActionLoadingId(null);
      setContractActionLoadingType(null);
    }
  }

  async function approveGeneratedContract(
    contractId: string,
    currentStatus: string | null | undefined,
    expectedContractVersionId: string | null | undefined,
  ) {
    const safeContractId = String(contractId || "").trim();
    const normalizedStatus = String(currentStatus || "").trim().toLowerCase();
    const expectedVersionId = String(expectedContractVersionId || "").trim();

    if (!safeContractId) {
      return;
    }

    if (!expectedVersionId) {
      setContractActionError("Este contrato ainda nao possui uma versao PDF conferida para aprovacao.");
      setContractActionSuccess(null);
      return;
    }

    if (normalizedStatus !== "pending_review" && normalizedStatus !== "draft") {
      setContractActionError("Este contrato precisa estar em revisao para ser aprovado.");
      setContractActionSuccess(null);
      return;
    }

    setContractActionLoadingId(safeContractId);
    setContractActionLoadingType("approve");
    setContractActionError(null);
    setContractActionSuccess(null);

    try {
      const response = await fetch(
        `/api/sales-contracts/${encodeURIComponent(safeContractId)}/approve`,
        {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expectedContractVersionId: expectedVersionId }),
        }
      );
      const result = (await response.json()) as SalesContractActionResponse;

      if (!response.ok || !result?.ok) {
        throw new Error(result?.message || "Nao foi possivel aprovar o contrato.");
      }

      await fetchGeneratedContracts({ silent: true });
      setContractActionSuccess("Contrato aprovado com sucesso.");
    } catch (error: any) {
      setContractActionError(error?.message || "Nao foi possivel aprovar o contrato.");
      setContractActionSuccess(null);
    } finally {
      setContractActionLoadingId(null);
      setContractActionLoadingType(null);
    }
  }

  async function sendGeneratedContractToCustomer(
    contractId: string,
    currentStatus: string | null | undefined,
    alreadyClaimed = false,
  ) {
    const safeContractId = String(contractId || "").trim();
    const normalizedStatus = String(currentStatus || "").trim().toLowerCase();

    if (!safeContractId) {
      return;
    }

    if (normalizedStatus !== "approved") {
      setContractActionError("Este contrato precisa ser aprovado antes de ser enviado.");
      setContractActionSuccess(null);
      return;
    }

    if (!window.confirm("Confirma o envio deste contrato ao cliente?")) {
      return;
    }

    if (!alreadyClaimed && contractSendInFlightRef.current) return;
    const ownsContractSendClaim = !alreadyClaimed;
    if (ownsContractSendClaim) contractSendInFlightRef.current = true;

    setContractActionLoadingId(safeContractId);
    setContractActionLoadingType("send");
    setContractActionError(null);
    setContractActionSuccess(null);

    try {
      const response = await fetch(
        `/api/sales-contracts/${encodeURIComponent(safeContractId)}/send`,
        {
          method: "POST",
          cache: "no-store",
        }
      );
      const result = (await response.json()) as SalesContractActionResponse;

      if (!response.ok || !result?.ok) {
        throw new Error(result?.message || "Nao foi possivel enviar o contrato ao cliente.");
      }

      await fetchGeneratedContracts({ silent: true });

      if (leadId) {
        await fetchLeadConversationAndMessages({ silent: true });
      }

      setContractActionSuccess("Contrato enviado ao cliente com sucesso.");
    } catch (error: any) {
      setContractActionError(
        error?.message || "Nao foi possivel enviar o contrato ao cliente."
      );
      setContractActionSuccess(null);
    } finally {
      if (ownsContractSendClaim) contractSendInFlightRef.current = false;
      setContractActionLoadingId(null);
      setContractActionLoadingType(null);
    }
  }

  async function handleContractSend(contract: GeneratedContractSummary | null) {
    if (
      contractActionLoadingId ||
      contractSendInFlightRef.current ||
      manualContractCreateInFlightRef.current
    ) return;

    contractSendInFlightRef.current = true;
    try {
      const preparation = await prepareManualContractSendFlow({
        contract,
        createOrRecover: createOrRecoverManualContract,
        prepare: prepareTextContractSend,
      });
      if (preparation.outcome === "not_handled") {
        await sendGeneratedContractToCustomer(
          preparation.contract.id,
          preparation.contract.status,
          true,
        );
      }
    } finally {
      contractSendInFlightRef.current = false;
    }
  }

  async function registerCustomerContractAcceptance(contractId: string) {
    const safeContractId = String(contractId || "").trim();

    if (!safeContractId || !lead) {
      return;
    }

    setContractActionLoadingId(safeContractId);
    setContractActionLoadingType("customer_sign");
    setContractActionError(null);
    setContractActionSuccess(null);

    try {
      const response = await fetch(
        `/api/sales-contracts/${encodeURIComponent(safeContractId)}/customer-sign`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            signerName: lead.name || "Cliente",
            signerPhone: lead.phone || null,
            acceptanceText:
              "Cliente declarou que leu e aceitou os termos deste contrato.",
          }),
        }
      );
      const result = (await response.json()) as SalesContractActionResponse;

      if (!response.ok || !result?.ok) {
        throw new Error(
          result?.message || "Nao foi possivel registrar o aceite do cliente."
        );
      }

      await fetchGeneratedContracts({ silent: true });
      setContractActionSuccess(
        "Aceite rastreavel do cliente registrado com sucesso."
      );
    } catch (error: any) {
      setContractActionError(
        error?.message || "Nao foi possivel registrar o aceite do cliente."
      );
      setContractActionSuccess(null);
    } finally {
      setContractActionLoadingId(null);
      setContractActionLoadingType(null);
    }
  }

  async function confirmStoreContractSignature(contractId: string) {
    const safeContractId = String(contractId || "").trim();

    if (!safeContractId) {
      return;
    }

    setContractActionLoadingId(safeContractId);
    setContractActionLoadingType("store_sign");
    setContractActionError(null);
    setContractActionSuccess(null);

    try {
      const response = await fetch(
        `/api/sales-contracts/${encodeURIComponent(safeContractId)}/store-sign`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            signerName: "Responsavel da loja",
            acceptanceText:
              "Confirmo a assinatura e validacao deste contrato pela loja.",
          }),
        }
      );
      const result = (await response.json()) as SalesContractActionResponse;

      if (!response.ok || !result?.ok) {
        throw new Error(
          result?.message || "Nao foi possivel confirmar o contrato pela loja."
        );
      }

      await fetchGeneratedContracts({ silent: true });
      setContractActionSuccess("Contrato confirmado pela loja com sucesso.");
    } catch (error: any) {
      setContractActionError(
        error?.message || "Nao foi possivel confirmar o contrato pela loja."
      );
      setContractActionSuccess(null);
    } finally {
      setContractActionLoadingId(null);
      setContractActionLoadingType(null);
    }
  }

  async function loadQuoteForEdit(
    quoteId: string,
    quoteNumber: string | null | undefined,
    currentStatus: string | null | undefined
  ) {
    const safeQuoteId = String(quoteId || "").trim();
    const normalizedStatus = String(currentStatus || "").trim().toLowerCase();
    const scopedDocumentKey = quoteDocumentScopeKey;
    const scopedQuoteEditKey = scopedDocumentKey
      ? `${scopedDocumentKey}:${safeQuoteId}`
      : null;

    if (!safeQuoteId || !scopedQuoteEditKey || quoteListScopeRef.current !== scopedDocumentKey) {
      return;
    }

    const displayedQuote = generatedQuotes.find(
      (quote) => quote.id === safeQuoteId
    );

    if (!displayedQuote) {
      return;
    }

    if (isGeneratingManualQuote || humanQuoteSaveInFlightRef.current) return;

    quoteEditScopeRef.current = scopedQuoteEditKey;
    setLoadingQuoteForEdit(safeQuoteId);
    setGeneratedQuotesError(null);
    setQuoteActionError(null);
    setQuoteActionSuccess(null);

    try {
      const response = await fetch(`/api/sales-quotes/${encodeURIComponent(safeQuoteId)}`, {
        method: "GET",
        cache: "no-store",
      });
      const result = (await response.json().catch(() => null)) as SalesQuoteDetailResponse | null;

      if (!response.ok || !result?.ok || !result.quote) {
        throw new Error(result?.message || "Nao foi possivel carregar o orcamento para edicao.");
      }

      if (quoteEditScopeRef.current !== scopedQuoteEditKey) {
        return;
      }

      if (result.quote.id !== safeQuoteId) {
        return;
      }

      const isHumanEdit = result.quote.human_edit_eligible === true;
      if (displayedQuote.is_unlinked === true && !isHumanEdit) {
        throw new Error("Este documento nao esta habilitado para edicao humana independente.");
      }
      if (!isHumanEdit && !["pending_review", "changes_requested", "approved"].includes(normalizedStatus)) {
        throw new Error("Este orcamento nao pode ser aberto para edicao.");
      }
      const originalTypes = new Map<string, HumanQuoteEditItem["item_type"]>();
      let globalDiscountCents = 0;
      const validity = String(result.quote.validity_days ?? "").trim() || convertQuoteValidUntilToDays(result.quote.valid_until);
      if (isHumanEdit) {
        if (!result.quote.updated_at || (result.quote.current_version_id === null && result.quote.status !== "draft" && result.quote.status !== "changes_requested")) {
          throw new Error("Este orcamento precisa de regularizacao antes da edicao.");
        }
        if (result.quote.lead_id !== leadId || result.quote.organization_id !== lead?.organization_id || result.quote.store_id !== lead?.store_id) {
          throw new Error("Orcamento fora do contexto atual.");
        }
        for (const item of result.items ?? []) {
          const type = item.item_type === "pool_installation" ? "custom" : item.item_type;
          if (!item.id || (type !== "pool" && type !== "catalog_item" && type !== "service" && type !== "custom")) {
            throw new Error("Item historico precisa de regularizacao antes da edicao.");
          }
          originalTypes.set(item.id, type);
        }
        const itemDiscount = (result.items ?? []).reduce((sum, item) => sum + (item.discount_cents ?? 0), 0);
        globalDiscountCents = (result.quote.discount_cents ?? 0) - itemDiscount;
        if (!Number.isSafeInteger(globalDiscountCents) || globalDiscountCents < 0 ||
            (globalDiscountCents > 0 && !result.quote.current_version_id)) {
          throw new Error("Desconto historico divergente dos itens. Regularize antes de salvar.");
        }
        if (globalDiscountCents > 0) {
          const itemTotal = (result.items ?? []).reduce((sum, item) => sum + (item.total_cents ?? 0), 0);
          if (result.quote.total_cents !== itemTotal - globalDiscountCents ||
              result.quote.subtotal_cents !== itemTotal + itemDiscount) {
            throw new Error("Historico financeiro divergente. Regularize antes de salvar.");
          }
        }
      }
      humanQuoteEditRef.current = isHumanEdit ? {
        base: { id: result.quote.id, status: result.quote.status, updated_at: result.quote.updated_at ?? null,
          current_version_id: result.quote.current_version_id, human_edit_eligible: true },
        scopeKey: scopedQuoteEditKey, originalTypes, validity, pending: null,
      } : null;
      setHumanQuoteEditView(isHumanEdit ? originalTypes : null);
      setHumanQuoteGlobalDiscountCents(isHumanEdit ? globalDiscountCents : 0);
      const formItems = Array.isArray(result.items)
        ? result.items.map((item) => {
            const normalizedItemType = String(item.item_type || "").trim().toLowerCase();
            const safeItemType: QuoteFormItem["itemType"] =
              normalizedItemType === "service"
                ? "service"
                : normalizedItemType === "custom"
                  ? "custom"
                  : "custom";

            return {
              id: item.id || createQuoteFormItemId(),
              itemType: safeItemType,
              name: item.name || "",
              description: item.description || "",
              quantity:
                typeof item.quantity === "number" && Number.isFinite(item.quantity)
                  ? String(item.quantity)
                  : "1",
              unitPriceReais: formatMoneyInputFromCents(item.unit_price_cents),
              discountReais: formatMoneyInputFromCents(item.discount_cents),
            } satisfies QuoteFormItem;
          })
        : [];

      setQuoteFormMode("edit");
      setEditingQuoteId(result.quote.id);
      setEditingQuoteNumber(result.quote.quote_number || quoteNumber || null);
      setEditingQuoteStatus(result.quote.status || currentStatus || null);
      setQuoteTitle(result.quote.title || "");
      setQuoteCustomerNotes(result.quote.customer_notes || "");
      setQuoteWarrantyTerms(result.quote.warranty_terms || "");
      setQuoteValidityDays(isHumanEdit ? validity : (String(result.quote.validity_days || "").trim() || convertQuoteValidUntilToDays(result.quote.valid_until)));
      setQuoteItems(formItems.length > 0 ? formItems : [createEmptyQuoteFormItem()]);
      setQuoteFormError(null);
      setQuoteFormSuccess(null);
      setIsQuoteModalOpen(true);
    } catch (error: any) {
      if (quoteEditScopeRef.current !== scopedQuoteEditKey) {
        return;
      }

      setGeneratedQuotesError(
        error?.message || "Nao foi possivel carregar o orcamento para edicao."
      );
    } finally {
      if (quoteEditScopeRef.current === scopedQuoteEditKey) {
        setLoadingQuoteForEdit(null);
      }
    }
  }

  async function approveGeneratedQuote(
    quoteId: string,
    currentStatus: string | null | undefined,
    displayedVersionId: string | null | undefined
  ) {
    const safeQuoteId = String(quoteId || "").trim();
    const normalizedStatus = String(currentStatus || "").trim().toLowerCase();
    const safeVersionId = String(displayedVersionId || "").trim();

    if (!safeQuoteId) {
      return;
    }

    if (!safeVersionId) {
      setQuoteActionError(
        "Recarregue o orcamento e revise a versao atual antes de aprovar."
      );
      setQuoteActionSuccess(null);
      return;
    }

    if (normalizedStatus !== "pending_review") {
      setQuoteActionError("Este orcamento precisa estar em revisao pendente para ser aprovado.");
      setQuoteActionSuccess(null);
      return;
    }

    setQuoteActionLoadingId(safeQuoteId);
    setQuoteActionLoadingType("approve");
    setQuoteActionError(null);
    setQuoteActionSuccess(null);

    try {
      const response = await fetch(
        `/api/sales-quotes/${encodeURIComponent(safeQuoteId)}/approve`,
        {
          method: "POST",
          cache: "no-store",
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify({ quoteVersionId: safeVersionId }),
        }
      );
      const result = (await response.json()) as SalesQuoteActionResponse;

      if (!response.ok || !result?.ok) {
        if (result?.error === "QUOTE_VERSION_STALE") {
          await fetchGeneratedQuotes({ silent: true });
          throw new Error(
            result.message ||
              "Existe uma versao mais recente do orcamento. Revise antes de aprovar."
          );
        }

        throw new Error(result?.message || "Nao foi possivel aprovar o orcamento.");
      }

      await fetchGeneratedQuotes({ silent: true });
      setQuoteActionSuccess("Orcamento aprovado com sucesso.");
    } catch (error: any) {
      setQuoteActionError(error?.message || "Nao foi possivel aprovar o orcamento.");
      setQuoteActionSuccess(null);
    } finally {
      setQuoteActionLoadingId(null);
      setQuoteActionLoadingType(null);
    }
  }

  async function sendGeneratedQuoteToCustomer(
    quoteId: string,
    quoteVersionId: string | null | undefined,
    currentStatus: string | null | undefined
  ) {
    const safeQuoteId = String(quoteId || "").trim();
    const safeVersionId = String(quoteVersionId || "").trim();
    const normalizedStatus = String(currentStatus || "").trim().toLowerCase();

    if (!safeQuoteId || !safeVersionId) {
      setQuoteActionError("Nao foi possivel identificar a versao exata do orcamento para envio.");
      setQuoteActionSuccess(null);
      return;
    }

    if (normalizedStatus !== "approved") {
      setQuoteActionError("Este orcamento precisa ser aprovado antes de ser enviado.");
      setQuoteActionSuccess(null);
      return;
    }

    setQuoteActionLoadingId(safeQuoteId);
    setQuoteActionLoadingType("send");
    setQuoteActionError(null);
    setQuoteActionSuccess(null);

    try {
      const response = await fetch(`/api/sales-quotes/${encodeURIComponent(safeQuoteId)}/send`, {
        method: "POST",
        cache: "no-store",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ quoteVersionId: safeVersionId }),
      });
      const result = (await response.json()) as SalesQuoteActionResponse;

      if (!response.ok || !result?.ok) {
        throw new Error(getQuoteSendErrorMessage(result?.error, result?.message));
      }

      await fetchGeneratedQuotes({ silent: true });

      if (leadId) {
        await fetchLeadConversationAndMessages({ silent: true });
      }

      setQuoteActionSuccess(
        appendQuoteSendWarning(
          String(result.message || "").trim() || "Orcamento enviado ao cliente com sucesso.",
          result.currentCommercialProposalWarning
        )
      );
    } catch (error: any) {
      setQuoteActionError(
        error?.message || "Nao foi possivel enviar o orcamento ao cliente."
      );
      setQuoteActionSuccess(null);
    } finally {
      setQuoteActionLoadingId(null);
      setQuoteActionLoadingType(null);
    }
  }

  async function takeOverConversation() {
    if (takeoverMutationInFlightRef.current || working) {
      return;
    }

    if (!lead || !conversation) {
      setErrorText("Nao foi possivel assumir: conversa nao encontrada para este lead.");
      return;
    }

    takeoverMutationInFlightRef.current = true;
    setWorking(true);
    setErrorText(null);
    setStatusText(null);

    const { error } = await supabase.rpc("panel_takeover_conversation_scoped", {
      p_organization_id: lead.organization_id,
      p_conversation_id: conversation.id,
      p_reason: "manual_takeover_from_crm",
    });

    if (error) {
      console.error("[LeadPage] erro ao assumir conversa:", {
        message: (error as any)?.message ?? null,
        details: (error as any)?.details ?? null,
        hint: (error as any)?.hint ?? null,
        code: (error as any)?.code ?? null,
        full: error,
      });

      setErrorText((error as any)?.message ?? "Erro ao assumir conversa.");
      takeoverMutationInFlightRef.current = false;
      setWorking(false);
      return;
    }

    setStatusText("Conversa assumida. IA pausada.");
    takeoverMutationInFlightRef.current = false;
    setWorking(false);
    await fetchLeadConversationAndMessages({ silent: true });
  }

  async function releaseConversation() {
    if (takeoverMutationInFlightRef.current || working) {
      return;
    }

    if (!lead || !conversation) {
      setErrorText("Nao foi possivel liberar: conversa nao encontrada para este lead.");
      return;
    }

    takeoverMutationInFlightRef.current = true;
    setWorking(true);
    setErrorText(null);
    setStatusText(null);

    const { error } = await supabase.rpc("panel_release_conversation_to_ai_scoped", {
      p_organization_id: lead.organization_id,
      p_conversation_id: conversation.id,
      p_reason: "manual_release_from_crm",
    });

    if (error) {
      console.error("[LeadPage] erro ao liberar IA:", {
        message: (error as any)?.message ?? null,
        details: (error as any)?.details ?? null,
        hint: (error as any)?.hint ?? null,
        code: (error as any)?.code ?? null,
        full: error,
      });

      setErrorText((error as any)?.message ?? "Erro ao liberar IA.");
      takeoverMutationInFlightRef.current = false;
      setWorking(false);
      return;
    }

    setStatusText(
      "IA liberada novamente. O sistema voltou pelo ultimo estado comercial valido com fallback seguro."
    );
    takeoverMutationInFlightRef.current = false;
    setWorking(false);
    await fetchLeadConversationAndMessages({ silent: true });
  }

  async function sendManualAttachment(file: File) {
    if (!lead || !conversation) {
      setErrorText("Nao foi possivel enviar o anexo: conversa nao encontrada para este lead.");
      return false;
    }

    setUploadingManualAttachment(true);

    try {
      const response = await fetch("/api/crm/messages/send-manual-attachment/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: conversation.id,
          fileName: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
        }),
      });

      const result = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        message?: string;
        bucket?: string;
        path?: string;
        token?: string;
        authorizationToken?: string;
      } | null;

      if (!response.ok || !result?.ok) {
        throw new Error(
          result?.message || result?.error || "Nao foi possivel enviar o anexo."
        );
      }

      if (!result.bucket || !result.path || !result.token || !result.authorizationToken) {
        throw new Error("Resposta de upload incompleta.");
      }
      const upload = await supabase.storage
        .from(result.bucket)
        .uploadToSignedUrl(result.path, result.token, file, { contentType: file.type });
      if (upload.error) throw new Error(upload.error.message || "Nao foi possivel carregar o anexo.");

      const finalize = await fetch("/api/crm/messages/send-manual-attachment/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authorizationToken: result.authorizationToken, path: result.path }),
      });
      const finalized = (await finalize.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!finalize.ok || !finalized?.ok) {
        throw new Error(finalized?.error || "Nao foi possivel finalizar o anexo.");
      }

      return true;
    } catch (error: any) {
      setErrorText(error?.message || "Nao foi possivel enviar o anexo.");
      setStatusText(null);
      return false;
    } finally {
      setUploadingManualAttachment(false);
    }
  }

  async function sendTextMessage(text: string) {
    if (!lead || !conversation) {
      setErrorText("Nao foi possivel enviar: conversa nao encontrada para este lead.");
      return false;
    }

    const response = await fetch("/api/crm/messages/send-manual-text", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        organizationId: lead.organization_id,
        storeId: lead.store_id,
        conversationId: conversation.id,
        text,
      }),
    });

    const result = (await response.json().catch(() => null)) as
      | {
          ok?: boolean;
          error?: string;
          message?: string;
        }
      | null;

    if (!response.ok || !result?.ok) {
      console.error("[LeadPage] erro ao enviar mensagem:", {
        status: response.status,
        error: result?.error ?? null,
        message: result?.message ?? null,
      });

      setErrorText(result?.message ?? result?.error ?? "Erro ao enviar mensagem.");
      return false;
    }

    return true;
  }

  function openHumanResponseCommitmentModal(commitment?: HumanResponseCommitment) {
    setCommitmentEditingId(commitment?.id || null);
    setCommitmentDueAt(commitment ? new Date(commitment.due_at).toISOString().slice(0, 16) : "");
    setCommitmentSourceMessageId(commitment?.source_message_id || "");
    setCommitmentConfirmation(false);
    setCommitmentModalOpen(true);
  }

  function closeHumanResponseCommitmentModal() {
    if (commitmentWorking) return;
    setCommitmentModalOpen(false);
    setCommitmentEditingId(null);
    setCommitmentDueAt("");
    setCommitmentSourceMessageId("");
    setCommitmentConfirmation(false);
  }

  async function saveHumanResponseCommitment() {
    if (!conversation || !commitmentDueAt || !commitmentConfirmation) return;
    if (!commitmentEditingId && !commitmentSourceMessageId) {
      setErrorText("Selecione a mensagem humana que comprova o compromisso.");
      return;
    }
    setCommitmentWorking(true);
    setErrorText(null);
    try {
      const response = await fetch("/api/crm/human-response-commitments", {
        method: commitmentEditingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: conversation.id,
          conversationSessionId: commitmentEditingId ? undefined : (messages.find((message) => message.id === commitmentSourceMessageId)?.conversation_session_id || null),
          sourceMessageId: commitmentSourceMessageId || undefined,
          dueAt: new Date(commitmentDueAt).toISOString(),
          operationKey: `crm:human-response:${window.crypto.randomUUID()}`,
          commitmentId: commitmentEditingId || undefined,
          status: "active",
          explicitConfirmation: true,
        }),
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; message?: string; error?: string } | null;
      if (!response.ok || !result?.ok) throw new Error(result?.message || result?.error || "Não foi possível salvar o compromisso.");
      closeHumanResponseCommitmentModal();
      setStatusText(commitmentEditingId ? "Compromisso alterado." : "Compromisso registrado.");
      await fetchHumanResponseCommitments(conversation.id);
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : "Não foi possível salvar o compromisso.");
    } finally {
      setCommitmentWorking(false);
    }
  }

  async function cancelHumanResponseCommitment(commitment: HumanResponseCommitment) {
    if (!conversation || !window.confirm("Cancelar este compromisso de resposta humana?")) return;
    setCommitmentWorking(true);
    try {
      const response = await fetch("/api/crm/human-response-commitments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: conversation.id,
          commitmentId: commitment.id,
          status: "cancelled",
          operationKey: `crm:human-response-cancel:${window.crypto.randomUUID()}`,
        }),
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !result?.ok) throw new Error(result?.error || "Não foi possível cancelar o compromisso.");
      setStatusText("Compromisso cancelado.");
      await fetchHumanResponseCommitments(conversation.id);
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : "Não foi possível cancelar o compromisso.");
    } finally {
      setCommitmentWorking(false);
    }
  }

  async function sendMessage(catalogConfirmed = false) {
    if (manualSendInFlightRef.current || working) {
      return;
    }

    const text = (
      selectedCatalogProduct
        ? selectedCatalogProduct.caption
        : newMessage
    ).trim();

    const pendingAttachment = manualPendingAttachment;

    if (selectedCatalogProduct) {
      if (
        catalogConfirmed !== true ||
        !catalogSelectionCurrent ||
        !canSendMessage ||
        currentCatalogScopeRef.current !== catalogScopeKey
      ) {
        return;
      }

      if (
        selectedCatalogProduct.caption.length >
        CATALOG_COMMERCIAL_CAPTION_LIMIT
      ) {
        setErrorText("A mensagem excede o limite permitido.");
        return;
      }
      if (!text) {
        setErrorText("Digite uma legenda antes de enviar o produto do catalogo.");
        return;
      }
      if (!lead || !conversation) {
        setErrorText("Nao foi possivel enviar: conversa nao encontrada para este lead.");
        return;
      }
      manualSendInFlightRef.current = true;
      setWorking(true);
      setErrorText(null);
      setStatusText(null);
      let sent = false;
      try {
        sent = await sendCatalogProduct(selectedCatalogProduct, text);
      } finally {
        manualSendInFlightRef.current = false;
        setWorking(false);
      }
      if (!sent) return;

      if (
        currentCatalogScopeRef.current !==
        selectedCatalogProduct.scopeKey
      ) {
        return;
      }

      setSelectedCatalogProduct((current) =>
        current?.operationId === selectedCatalogProduct.operationId
          ? null
          : current,
      );

      setNewMessage((current) =>
        current === selectedCatalogProduct.originalDraft
          ? ""
          : current,
      );

      setStatusText("Mensagem do produto registrada no CRM.");
      await fetchLeadConversationAndMessages({ silent: true });
      return;
    }

    if (!text && !pendingAttachment) return;

    if (!lead || !conversation) {
      setErrorText("Nao foi possivel enviar: conversa nao encontrada para este lead.");
      return;
    }

    manualSendInFlightRef.current = true;
    setWorking(true);
    setErrorText(null);
    setStatusText(null);

    let textSent = false;
    let attachmentSent = false;

    if (text) {
      textSent = await sendTextMessage(text);

      if (!textSent) {
        manualSendInFlightRef.current = false;
        setWorking(false);
        return;
      }
    }

    if (pendingAttachment) {
      attachmentSent = await sendManualAttachment(pendingAttachment.file);

      if (!attachmentSent) {
        if (textSent) {
          setNewMessage("");
          setStatusText("Texto enviado, mas o anexo falhou. Revise e tente novamente.");
          await fetchLeadConversationAndMessages({ silent: true });
        }

        manualSendInFlightRef.current = false;
        setWorking(false);
        return;
      }
    }

    if (textSent) {
      setNewMessage("");
    }

    if (attachmentSent) {
      cancelPendingManualAttachment();
    }

    if (textSent && attachmentSent) {
      setStatusText("Mensagem e anexo enviados com sucesso.");
    } else if (attachmentSent) {
      setStatusText("Anexo enviado com sucesso.");
    } else {
      setStatusText("Mensagem enviada com sucesso.");
    }

    manualSendInFlightRef.current = false;
    setWorking(false);
    await fetchLeadConversationAndMessages({ silent: true });
  }

  async function simulateCustomerMessage(options?: { skipRefresh?: boolean }) {
    if (simulatedCustomerMutationInFlightRef.current || simulatingCustomer) {
      return false;
    }

    const text = simulatedCustomerMessage.trim();
    const skipRefresh = options?.skipRefresh ?? false;

    if (!text) return false;

    if (!lead || !conversation) {
      setErrorText("Nao foi possivel simular: conversa nao encontrada para este lead.");
      return false;
    }

    simulatedCustomerMutationInFlightRef.current = true;
    setSimulatingCustomer(true);

    try {
      const response = await fetch("/api/simulate-customer", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          organizationId: lead.organization_id,
          storeId: lead.store_id || undefined,
          conversationId: conversation.id,
          text,
        }),
      });

      const result = (await response.json()) as SimulateCustomerResponse;

      if (!response.ok || !result?.ok) {
        if (result?.customerMessageSaved === true) {
          const diagnosticCode =
            result.aiErrorCode ||
            result.diagnosticCode ||
            result.error ||
            "SIMULATE_CUSTOMER_AI_REPLY_UNAVAILABLE";

          console.warn("[LeadPage] mensagem simulada salva sem resposta da IA:", {
            httpStatus: response.status,
            diagnosticCode,
          });
          setStatusText(null);
          setErrorText(
            `Mensagem do cliente registrada, mas a resposta da IA falhou nesta tentativa. Diagnostico: ${diagnosticCode}. A mensagem foi atualizada no historico; nao reenvie automaticamente.`,
          );
          simulatedCustomerMutationInFlightRef.current = false;
          setSimulatingCustomer(false);
          await fetchLeadConversationAndMessages({ silent: true });
          return false;
        }

        const errorMessage =
          result?.message ||
          result?.error ||
          "Erro ao simular mensagem do cliente.";

        console.error("[LeadPage] erro ao simular cliente:", {
          httpStatus: response.status,
          result,
        });

        setErrorText(String(errorMessage));
        simulatedCustomerMutationInFlightRef.current = false;
        setSimulatingCustomer(false);
        return false;
      }

      if (result.aiReplySaved) {
        setStatusText(
          "Mensagem do cliente simulada com sucesso e resposta da IA salva no chat."
        );
      } else if (result.customerMessageSaved) {
        setStatusText(
          "Mensagem do cliente simulada com sucesso, mas a IA nao salvou resposta nesta tentativa."
        );
      } else {
        setStatusText("Simulacao concluida.");
      }

      simulatedCustomerMutationInFlightRef.current = false;
      setSimulatingCustomer(false);
      if (!skipRefresh) {
        await fetchLeadConversationAndMessages({ silent: true });
      }
      return true;
    } catch (error: any) {
      console.error("[LeadPage] erro inesperado ao simular cliente:", error);

      setErrorText(
        error?.message || "Erro inesperado ao simular mensagem do cliente."
      );
      simulatedCustomerMutationInFlightRef.current = false;
      setSimulatingCustomer(false);
      return false;
    }
  }

  async function simulateCustomerAttachment(
    file: File,
    purpose: string,
    options?: { skipRefresh?: boolean }
  ) {
    const skipRefresh = options?.skipRefresh ?? false;

    if (!lead || !conversation) {
      setErrorText("Nao foi possivel simular o anexo: conversa nao encontrada para este lead.");
      return false;
    }

    setUploadingCustomerAttachment(true);
    setAttachmentMenuOpen(false);

    try {
      const formData = new FormData();
      formData.append("organizationId", lead.organization_id);

      if (lead.store_id) {
        formData.append("storeId", lead.store_id);
      }

      formData.append("conversationId", conversation.id);
      formData.append("purpose", String(purpose || "unknown").trim() || "unknown");
      formData.append("file", file);

      const response = await fetch("/api/simulate-customer-media", {
        method: "POST",
        body: formData,
      });

      const result = (await response.json()) as {
        ok?: boolean;
        error?: string;
        message?: string;
      };

      if (!response.ok || !result?.ok) {
        throw new Error(
          result?.message ||
            result?.error ||
            "Nao foi possivel simular o anexo do cliente."
        );
      }

      setStatusText("Anexo do cliente simulado com sucesso.");
      if (!skipRefresh) {
        await fetchLeadConversationAndMessages({ silent: true });
      }
      return true;
    } catch (error: any) {
      setErrorText(
        error?.message || "Nao foi possivel simular o anexo do cliente."
      );
      setStatusText(null);
      return false;
    } finally {
      setUploadingCustomerAttachment(false);
    }
  }

  function cancelPendingCustomerAttachment() {
    setSimulatedPendingAttachment((current) => {
      if (current?.previewUrl) {
        URL.revokeObjectURL(current.previewUrl);
      }

      return null;
    });
  }

  function prepareCustomerAttachment(
    file: File,
    purpose: string,
    kind: "document" | "media" | "audio"
  ) {
    const safePurpose = String(purpose || "unknown").trim() || "unknown";
    const mimeType = String(file.type || "").trim();
    const previewUrl =
      kind === "media" && mimeType.startsWith("image/")
        ? URL.createObjectURL(file)
        : null;

    setSimulatedPendingAttachment((current) => {
      if (current?.previewUrl) {
        URL.revokeObjectURL(current.previewUrl);
      }

      return {
        file,
        kind,
        purpose: safePurpose,
        fileName: file.name,
        size: file.size,
        mimeType,
        previewUrl,
      };
    });

    setAttachmentMenuOpen(false);
    setErrorText(null);
    setStatusText(null);
  }

  async function submitSimulatedCustomerComposer() {
    if (
      simulatedCustomerSubmitInFlightRef.current ||
      simulatingCustomer ||
      uploadingCustomerAttachment
    ) {
      return;
    }

    const text = simulatedCustomerMessage.trim();
    const pendingAttachment = simulatedPendingAttachment;

    if (!text && !pendingAttachment) {
      return;
    }

    if (!lead || !conversation) {
      setErrorText("Nao foi possivel simular: conversa nao encontrada para este lead.");
      setStatusText(null);
      return;
    }

    simulatedCustomerSubmitInFlightRef.current = true;
    setErrorText(null);
    setStatusText(null);

    let textSent = false;
    let attachmentSent = false;

    if (text) {
      textSent = await simulateCustomerMessage({ skipRefresh: true });

      if (!textSent) {
        simulatedCustomerSubmitInFlightRef.current = false;
        return;
      }
    }

    if (pendingAttachment) {
      attachmentSent = await simulateCustomerAttachment(
        pendingAttachment.file,
        pendingAttachment.purpose,
        { skipRefresh: true }
      );

      if (!attachmentSent) {
        if (textSent) {
          setSimulatedCustomerMessage("");
          setStatusText("Texto enviado, mas o anexo falhou. Revise e tente novamente.");
          await fetchLeadConversationAndMessages({ silent: true });
        }
        simulatedCustomerSubmitInFlightRef.current = false;
        return;
      }
    }

    if (textSent) {
      setSimulatedCustomerMessage("");
    }

    if (attachmentSent) {
      cancelPendingCustomerAttachment();
    }

    if (textSent && attachmentSent) {
      setStatusText("Mensagem do cliente e anexo simulados com sucesso.");
    } else if (attachmentSent) {
      setStatusText("Anexo do cliente simulado com sucesso.");
    }

    await fetchLeadConversationAndMessages({ silent: true });
    simulatedCustomerSubmitInFlightRef.current = false;
  }

  function cancelPendingManualAttachment() {
    setManualPendingAttachment((current) => {
      if (current?.previewUrl) {
        URL.revokeObjectURL(current.previewUrl);
      }

      return null;
    });
  }

  function openCatalogPicker() {
    setAttachmentMenuOpen(false);

    if (
      !catalogScopeKey ||
      working ||
      manualSendInFlightRef.current ||
      uploadingManualAttachment ||
      recordingAudio ||
      selectedCatalogProduct ||
      manualPendingAttachment
    ) {
      setErrorText(
        "Conclua ou remova o anexo atual antes de selecionar outro produto.",
      );
      return;
    }

    catalogPickerScopeRef.current = catalogScopeKey;
    setCatalogPickerOpen(true);
    setErrorText(null);
    setStatusText(null);
  }

  function handleComposerTextChange(value: string) {
    setNewMessage(value);
  }

  function handleCatalogCaptionChange(value: string) {
    if (
      !catalogSelectionCurrent ||
      working ||
      manualSendInFlightRef.current
    ) {
      return;
    }

    setSelectedCatalogProduct((current) => {
      if (!current || current.scopeKey !== catalogScopeKey) {
        return current;
      }

      if (current.caption === value) return current;

      return {
        ...current,
        caption: value,
        operationId: globalThis.crypto.randomUUID(),
      };
    });
  }

  function selectCatalogProduct(product: CatalogComposerProduct) {
    const openingScope = catalogPickerScopeRef.current;

    catalogPickerScopeRef.current = null;
    setCatalogPickerOpen(false);

    if (
      !catalogScopeKey ||
      openingScope !== catalogScopeKey ||
      working ||
      manualSendInFlightRef.current ||
      uploadingManualAttachment ||
      recordingAudio ||
      selectedCatalogProduct ||
      manualPendingAttachment
    ) {
      setErrorText(
        "O contexto da conversa mudou. Abra novamente o cat\u00e1logo.",
      );
      return;
    }

    try {
      const originalDraft = newMessage;

      const prefix = originalDraft.trim()
        ? originalDraft + "\n\n"
        : "";

      const commercialMessage = buildCatalogCommercialMessage(
        product.commercialDetails,
        CATALOG_COMMERCIAL_CAPTION_LIMIT - prefix.length,
      );

      setSelectedCatalogProduct({
        ...product,
        scopeKey: catalogScopeKey,
        caption: prefix + commercialMessage,
        originalDraft,
        operationId: globalThis.crypto.randomUUID(),
      });

      setErrorText(null);
      setStatusText(null);
    } catch {
      setErrorText(
        "N\u00e3o foi poss\u00edvel preparar a mensagem. Revise o texto existente ou os dados do produto.",
      );
    }
  }

  function clearSelectedCatalogProduct() {
    setSelectedCatalogProduct(null);
  }

  async function sendCatalogProduct(product: SelectedCatalogProduct, caption: string) {
    try {
      const response = await fetch("/api/crm/messages/send-manual-catalog-product", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: conversation?.id,
          sourceKind: product.sourceKind,
          sourceId: product.sourceId,
          content: caption,
          operationId: product.operationId, mode: product.previewUrl ? "photo" : "text",
        }),
      });
      const result = (await response.json().catch(() => null)) as {
        ok?: boolean;
      } | null;
      if (!response.ok || !result?.ok) {
        setErrorText("Nao foi possivel enviar o produto do catalogo.");
        return false;
      }
      return true;
    } catch {
      setErrorText("Nao foi possivel enviar o produto do catalogo.");
      return false;
    }
  }

  function inferManualAttachmentKind(file: File): "document" | "media" | "audio" {
    const mimeType = String(file.type || "").toLowerCase();

    if (mimeType.startsWith("audio/")) return "audio";
    if (mimeType.startsWith("image/") || mimeType.startsWith("video/")) return "media";

    return "document";
  }

  function prepareManualAttachment(file: File, kind: "document" | "media" | "audio") {
    if (selectedCatalogProduct) {
      clearSelectedCatalogProduct();
    }

    const mimeType = String(file.type || "").trim();
    const previewUrl =
      kind === "media" && (mimeType.startsWith("image/") || mimeType.startsWith("video/"))
        ? URL.createObjectURL(file)
        : null;

    setManualPendingAttachment((current) => {
      if (current?.previewUrl) {
        URL.revokeObjectURL(current.previewUrl);
      }

      return {
        file,
        kind,
        purpose: "store_manual_attachment",
        fileName: file.name,
        size: file.size,
        mimeType,
        previewUrl,
      };
    });

    setErrorText(null);
    setStatusText(null);
  }

  async function startManualAudioRecording() {
    if (!conversation) {
      setErrorText("Nao foi possivel gravar: conversa nao encontrada para este lead.");
      setStatusText(null);
      return;
    }

    if (recordingAudio) {
      return;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setErrorText("Este navegador nao permite gravar audio diretamente por aqui.");
      setStatusText(null);
      return;
    }

    try {
      setErrorText(null);
      setStatusText(null);

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      audioChunksRef.current = [];

      const preferredMimeType =
        typeof MediaRecorder !== "undefined" &&
        MediaRecorder.isTypeSupported?.("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : "audio/webm";

      const recorder = new MediaRecorder(stream, { mimeType: preferredMimeType });
      audioRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        setErrorText("Nao foi possivel concluir a gravacao do audio.");
        setStatusText(null);
        setRecordingAudio(false);
        setRecordingAudioSeconds(0);
        stream.getTracks().forEach((track) => track.stop());
        audioStreamRef.current = null;
      };

      recorder.onstop = () => {
        const mimeType = recorder.mimeType || preferredMimeType || "audio/webm";
        const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });

        stream.getTracks().forEach((track) => track.stop());
        audioStreamRef.current = null;
        audioRecorderRef.current = null;
        audioChunksRef.current = [];
        setRecordingAudio(false);
        setRecordingAudioSeconds(0);

        if (audioBlob.size <= 0) {
          setErrorText("A gravacao ficou vazia. Tente gravar novamente.");
          setStatusText(null);
          return;
        }

        const extension = mimeType.includes("ogg") ? "ogg" : "webm";
        const fileName = `audio-gravado-${new Date()
          .toISOString()
          .replace(/[:.]/g, "-")}.${extension}`;
        const audioFile = new File([audioBlob], fileName, { type: mimeType });

        prepareManualAttachment(audioFile, "audio");
        setStatusText("Audio gravado. Aperte enviar para mandar ao cliente.");
      };

      recorder.start();
      setRecordingAudio(true);
      setRecordingAudioSeconds(0);
    } catch (error: any) {
      setErrorText(
        error?.message ||
          "Nao foi possivel acessar o microfone. Verifique a permissao do navegador."
      );
      setStatusText(null);
      setRecordingAudio(false);
      setRecordingAudioSeconds(0);
      audioStreamRef.current?.getTracks().forEach((track) => track.stop());
      audioStreamRef.current = null;
    }
  }

  function stopManualAudioRecording() {
    const recorder = audioRecorderRef.current;

    if (!recorder || recorder.state !== "recording") {
      setRecordingAudio(false);
      setRecordingAudioSeconds(0);
      return;
    }

    recorder.stop();
  }

  async function startSimulatedCustomerAudioRecording() {
    if (!conversation) {
      setErrorText("Nao foi possivel gravar: conversa nao encontrada para este lead.");
      setStatusText(null);
      return;
    }

    if (simulatedRecordingAudio) {
      return;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setErrorText("Este navegador nao permite gravar audio diretamente por aqui.");
      setStatusText(null);
      return;
    }

    try {
      setErrorText(null);
      setStatusText(null);

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      simulatedAudioStreamRef.current = stream;
      simulatedAudioChunksRef.current = [];

      const preferredMimeType =
        typeof MediaRecorder !== "undefined" &&
        MediaRecorder.isTypeSupported?.("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : "audio/webm";

      const recorder = new MediaRecorder(stream, { mimeType: preferredMimeType });
      simulatedAudioRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          simulatedAudioChunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        setErrorText("Nao foi possivel concluir a gravacao do audio do cliente.");
        setStatusText(null);
        cleanupSimulatedCustomerAudioRecording();
      };

      recorder.onstop = () => {
        const mimeType = recorder.mimeType || preferredMimeType || "audio/webm";
        const audioBlob = new Blob(simulatedAudioChunksRef.current, { type: mimeType });

        cleanupSimulatedCustomerAudioRecording();

        if (audioBlob.size <= 0) {
          setErrorText("A gravacao do cliente ficou vazia. Tente gravar novamente.");
          setStatusText(null);
          return;
        }

        const extension = mimeType.includes("ogg") ? "ogg" : "webm";
        const fileName = `audio-cliente-${new Date()
          .toISOString()
          .replace(/[:.]/g, "-")}.${extension}`;
        const audioFile = new File([audioBlob], fileName, { type: mimeType });

        prepareCustomerAttachment(audioFile, "unknown", "audio");
        setStatusText("Audio gravado. Aperte simular cliente para enviar.");
      };

      recorder.start();
      setSimulatedRecordingAudio(true);
      setSimulatedRecordingAudioSeconds(0);
    } catch (error: any) {
      setErrorText(
        error?.message ||
          "Nao foi possivel acessar o microfone. Verifique a permissao do navegador."
      );
      setStatusText(null);
      cleanupSimulatedCustomerAudioRecording();
    }
  }

  function stopSimulatedCustomerAudioRecording() {
    const recorder = simulatedAudioRecorderRef.current;

    if (!recorder || recorder.state !== "recording") {
      cleanupSimulatedCustomerAudioRecording();
      return;
    }

    recorder.stop();
  }

  function formatRecordingDuration(seconds: number) {
    const safeSeconds = Math.max(0, seconds);
    const minutes = Math.floor(safeSeconds / 60);
    const remainingSeconds = safeSeconds % 60;

    return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
  }

  function handleManualAttachmentInputChange(
    event: ChangeEvent<HTMLInputElement>,
    kind?: "document" | "media" | "audio"
  ) {
    const file = event.target.files?.[0] || null;
    event.target.value = "";

    if (!file) {
      return;
    }

    if (selectedCatalogProduct) {
      clearSelectedCatalogProduct();
    }

    prepareManualAttachment(file, kind ?? inferManualAttachmentKind(file));
  }

  function inferCustomerAttachmentKind(file: File): "document" | "media" | "audio" {
    return inferManualAttachmentKind(file);
  }

  function handleAttachmentInputChange(
    event: ChangeEvent<HTMLInputElement>,
    purpose: string,
    kind: "document" | "media" | "audio"
  ) {
    const file = event.target.files?.[0] || null;
    event.target.value = "";

    if (!file) {
      return;
    }

    prepareCustomerAttachment(file, purpose, kind);
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (selectedCatalogProduct || event.nativeEvent.isComposing) {
      return;
    }

    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!working) {
        void sendMessage();
      }
    }
  }

  function handleSimulatedCustomerKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (
        !simulatingCustomer &&
        !uploadingCustomerAttachment &&
        !simulatedRecordingAudio
      ) {
        void submitSimulatedCustomerComposer();
      }
    }
  }

  async function loadSignedMediaUrl(
    message: MessageRow,
    options?: { forceRefresh?: boolean }
  ) {
    const safeMessageId = String(message.id || "").trim();

    if (!safeMessageId) {
      throw new Error("Nao foi possivel identificar a mensagem do anexo.");
    }

    const cached = signedMediaByMessageId[safeMessageId];
    const now = Date.now();
    const isCachedStillValid =
      Boolean(cached?.signedUrl) &&
      (!cached?.expiresAt || cached.expiresAt - now > 5_000);

    if (!options?.forceRefresh && isCachedStillValid) {
      return cached;
    }

    setLoadingSignedMediaByMessageId((current) => ({
      ...current,
      [safeMessageId]: true,
    }));
    setSignedMediaErrorByMessageId((current) => {
      if (!current[safeMessageId]) {
        return current;
      }

      const next = { ...current };
      delete next[safeMessageId];
      return next;
    });

    try {
      const response = await fetch(
        `/api/crm/messages/${encodeURIComponent(safeMessageId)}/signed-media-url`,
        {
          method: "GET",
          cache: "no-store",
        }
      );

      const result = (await response.json()) as SignedMediaUrlResponse;

      if (!response.ok || !result?.ok || !result?.signedUrl) {
        throw new Error(
          result?.message ||
            result?.error ||
            "Nao foi possivel gerar a visualizacao segura do anexo."
        );
      }

      const nextState: SignedMediaState = {
        signedUrl: result.signedUrl,
        mimeType: result.mimeType || null,
        attachmentKind: result.attachmentKind || null,
        fileName: result.fileName || null,
        expiresAt: result.expiresInSeconds
          ? Date.now() + result.expiresInSeconds * 1000
          : null,
      };

      setSignedMediaByMessageId((current) => ({
        ...current,
        [safeMessageId]: nextState,
      }));

      return nextState;
    } catch (error: any) {
      const messageText =
        error?.message || "Erro ao abrir o anexo com seguranca.";
      setSignedMediaErrorByMessageId((current) => ({
        ...current,
        [safeMessageId]: messageText,
      }));
      throw error;
    } finally {
      setLoadingSignedMediaByMessageId((current) => {
        if (!current[safeMessageId]) {
          return current;
        }

        const next = { ...current };
        delete next[safeMessageId];
        return next;
      });
    }
  }

  async function openSignedAttachment(message: MessageRow, fallbackErrorText: string) {
    try {
      const signedMedia = await loadSignedMediaUrl(message);
      window.open(signedMedia.signedUrl, "_blank", "noopener,noreferrer");
    } catch (error: any) {
      setErrorText(error?.message || fallbackErrorText);
      setStatusText(null);
    }
  }

  async function openCustomerLocationPhoto(message: MessageRow) {
    await openSignedAttachment(
      message,
      "Erro ao abrir a foto recebida com seguranca."
    );
  }

  function openCatalogProductPhoto(message: MessageRow) {
    const safeMediaUrl = String(message.media_url || "").trim();

    if (!/^https?:\/\//i.test(safeMediaUrl)) {
      void openSignedAttachment(message, "Nao foi possivel abrir a foto do catalogo com seguranca.");
      return;
    }

    window.open(safeMediaUrl, "_blank", "noopener,noreferrer");
  }

  function cleanupSimulatedCustomerAudioRecording() {
    simulatedAudioStreamRef.current?.getTracks().forEach((track) => track.stop());
    simulatedAudioStreamRef.current = null;
    simulatedAudioRecorderRef.current = null;
    simulatedAudioChunksRef.current = [];
    setSimulatedRecordingAudio(false);
    setSimulatedRecordingAudioSeconds(0);
  }

  function handleCatalogPreviewError(messageId: string) {
    const safeMessageId = String(messageId || "").trim();

    if (!safeMessageId) {
      return;
    }

    setImagePreviewErrors((current) => {
      if (current[safeMessageId]) {
        return current;
      }

      return {
        ...current,
        [safeMessageId]: true,
      };
    });
  }

  useEffect(() => {
    const messagesToPreload = messages.filter((message) => {
      const safeMessageId = String(message.id || "").trim();
      const inlineKind = getInlinePrivateMediaKind(message);
      const isPrivateCatalogPhoto =
        isCatalogProductPhotoMessage(message) &&
        !/^https?:\/\//i.test(String(message.media_url || "").trim());

      if (!safeMessageId || (!inlineKind && !isPrivateCatalogPhoto)) {
        return false;
      }

      if (signedMediaByMessageId[safeMessageId]?.signedUrl) {
        return false;
      }

      if (loadingSignedMediaByMessageId[safeMessageId]) {
        return false;
      }

      if (signedMediaErrorByMessageId[safeMessageId]) {
        return false;
      }

      return true;
    });

    if (messagesToPreload.length === 0) {
      return;
    }

    messagesToPreload.forEach((message) => {
      void loadSignedMediaUrl(message).catch(() => null);
    });
  }, [messages, loadingSignedMediaByMessageId, signedMediaByMessageId, signedMediaErrorByMessageId]);

  useEffect(() => {
    void fetchLeadConversationAndMessages();
  }, [leadId, requestedConversationId, requestedOpportunityId]);

  useEffect(() => {
    documentScopeRef.current = documentScopeKey;
    quoteListScopeRef.current = quoteDocumentScopeKey;
    quoteListSequenceRef.current += 1;
    quoteEditScopeRef.current = null;
    setLoadingQuoteForEdit(null);
    setGeneratedQuotes([]);
    setCurrentCommercialProposal(null);
    setGeneratedQuotesError(null);
    setGeneratedQuotesLoading(false);
    setOpeningGeneratedQuoteId(null);
    setQuotePdfPreparationUncertainId(null);
    setQuoteActionLoadingId(null);
    setQuoteActionLoadingType(null);
    setQuoteActionError(null);
    setQuoteActionSuccess(null);
    setHasLoadedGeneratedQuotes(false);
    setGeneratedContracts([]);
    setGeneratedContractsError(null);
    setGeneratedContractsLoading(false);
    setOpeningGeneratedContractId(null);
    setBlockedContractPdf(null);
    setContractPreview(null);
    setContractTextCorrection(null);
    setContractTextCorrectionLoading(false);
    setContractDraftState(null);
    setPreparedContractSend(null);
    automaticContractPreviewRef.current = null;
    setContractActionLoadingId(null);
    setContractActionLoadingType(null);
    setContractActionError(null);
    setContractActionSuccess(null);
    setHasLoadedGeneratedContracts(false);
    setContractTemplateSource(null);
    setContractTemplateSourceError(null);
    setContractTemplateSourceLoading(false);
    loadedContractDataScopeRef.current = null;
  }, [documentScopeKey, quoteDocumentScopeKey]);

  useEffect(() => {
    void fetchAcceptedQuoteSummary();
  }, [documentScopeKey]);

  useEffect(() => {
    if (activeDetailsTab === "summary" && activeInformationSection === "financial") {
      void loadSelectedOpportunityPayment();
      return;
    }

    if (activeDetailsTab !== "pdfs") {
      return;
    }

    if (quoteDocumentScopeKey) void fetchGeneratedQuotes();
    if (!documentScopeKey) {
      setHasLoadedGeneratedContracts(true);
      return;
    }
    void fetchGeneratedContracts();
    void fetchContractTemplateSource();
    void fetchContractDraftState({ silent: true });
  }, [activeDetailsTab, activeInformationSection, documentScopeKey, quoteDocumentScopeKey]);

  useEffect(() => {
    if (
      activeDetailsTab !== "pdfs" ||
      !documentScopeKey ||
      loadedContractDataScopeRef.current !== documentScopeKey
    ) return;

    const target = chooseContractPreviewTarget(generatedContracts, contractTemplateSource);
    if (!target) {
      return;
    }

    const targetKey = target.kind === "contract"
      ? `${documentScopeKey}:contract:${target.id}:${generatedContracts.find((item) => item.id === target.id)?.current_version_id || ""}`
      : `${documentScopeKey}:template:${target.signedUrl}`;
    if (automaticContractPreviewRef.current === targetKey) return;
    automaticContractPreviewRef.current = targetKey;

    if (target.kind === "template") {
      void Promise.resolve().then(() => {
        if (documentScopeRef.current === documentScopeKey) {
          setContractPreview({ kind: "template", contractId: "template", signedUrl: target.signedUrl });
        }
      });
      return;
    }

    void Promise.resolve().then(async () => {
      if (documentScopeRef.current === documentScopeKey) {
        return openGeneratedContractPdf(target.id, generatedContracts, undefined, false);
      }
      return undefined;
    });
  }, [
    activeDetailsTab,
    contractTemplateSource,
    documentScopeKey,
    generatedContracts,
    generatedContractsLoading,
  ]);

  useEffect(() => {
    if (loading) return;

    scrollMessagesToBottom(
      hasScrolledMessagesInitiallyRef.current ? "smooth" : "auto"
    );
    hasScrolledMessagesInitiallyRef.current = true;
  }, [messages.length, loading]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    if (quoteFormMode !== "create") {
      return;
    }

    if (!quoteDraftStorageKey || hasRestoredQuoteDraftRef.current || !lead?.id || lead.id !== leadId) {
      return;
    }

    const rawDraft =
      (quoteDraftPrimaryStorageKey
        ? window.localStorage.getItem(quoteDraftPrimaryStorageKey)
        : null) ??
      (quoteDraftFallbackStorageKey
        ? window.localStorage.getItem(quoteDraftFallbackStorageKey)
        : null);

    hasRestoredQuoteDraftRef.current = true;

    if (!rawDraft) {
      return;
    }

    try {
      const parsed = JSON.parse(rawDraft) as Partial<QuoteDraftPayload> | null;
      if (parsed?.quoteCreationOriginLeadId && parsed.quoteCreationOriginLeadId !== leadId) {
        throw new Error("Rascunho pertence a outro contexto.");
      }
      // An open legacy draft used implicit linkage. Preserve its context on recovery.
      const restoredLinkLead = typeof parsed?.quoteCreationLinkLead === "boolean"
        ? parsed.quoteCreationLinkLead : parsed?.isQuoteModalOpen === true;
      setQuoteCreationState({
        originLeadId: leadId,
        linkLead: restoredLinkLead,
        customerName: !restoredLinkLead && typeof parsed?.quoteCreationCustomerName === "string" ? parsed.quoteCreationCustomerName : "",
        customerPhone: !restoredLinkLead && typeof parsed?.quoteCreationCustomerPhone === "string" ? parsed.quoteCreationCustomerPhone : "",
      });
      const draftItems = Array.isArray(parsed?.quoteItems)
        ? parsed.quoteItems
            .map((item) => {
              if (!item || typeof item !== "object") {
                return null;
              }

              const safeItemType =
                item.itemType === "pool_installation" ||
                item.itemType === "service" ||
                item.itemType === "custom"
                  ? item.itemType
                  : "custom";

              return {
                id:
                  typeof item.id === "string" && item.id.trim().length > 0
                    ? item.id
                    : createQuoteFormItemId(),
                itemType: safeItemType,
                name: typeof item.name === "string" ? item.name : "",
                description: typeof item.description === "string" ? item.description : "",
                quantity: typeof item.quantity === "string" ? item.quantity : "1",
                unitPriceReais:
                  typeof item.unitPriceReais === "string" ? item.unitPriceReais : "",
                discountReais:
                  typeof item.discountReais === "string" ? item.discountReais : "",
              } satisfies QuoteFormItem;
            })
            .filter((item): item is QuoteFormItem => item !== null)
        : [];

      setQuoteTitle(typeof parsed?.quoteTitle === "string" ? parsed.quoteTitle : "");
      setQuoteCustomerNotes(
        typeof parsed?.quoteCustomerNotes === "string" ? parsed.quoteCustomerNotes : ""
      );
      setQuoteWarrantyTerms(
        typeof parsed?.quoteWarrantyTerms === "string" ? parsed.quoteWarrantyTerms : ""
      );
      setQuoteValidityDays(
        typeof parsed?.quoteValidityDays === "string" ? parsed.quoteValidityDays : ""
      );
      setQuoteItems(draftItems.length > 0 ? draftItems : [createEmptyQuoteFormItem()]);
      setIsQuoteModalOpen(parsed?.isQuoteModalOpen === true);
    } catch {
      clearQuoteDraft();
    }
  }, [
    clearQuoteDraft,
    lead?.id,
    leadId,
    quoteDraftFallbackStorageKey,
    quoteDraftPrimaryStorageKey,
    quoteFormMode,
    quoteDraftStorageKey,
  ]);

  useEffect(() => {
    latestQuoteDraftRef.current = quoteDraftPayload;
  }, [quoteDraftPayload]);

  useEffect(() => {
    if (typeof window === "undefined" || !detailsTabStorageKey) {
      return;
    }

    const savedTab = window.sessionStorage.getItem(detailsTabStorageKey);
    if (!savedTab) {
      return;
    }

    if (VALID_DETAIL_TABS.includes(savedTab as DetailTab)) {
      setActiveDetailsTab(savedTab as DetailTab);
    }
  }, [detailsTabStorageKey]);

  useEffect(() => {
    if (typeof window === "undefined" || !detailsTabStorageKey) {
      return;
    }

    if (activeDetailsTab && VALID_DETAIL_TABS.includes(activeDetailsTab)) {
      window.sessionStorage.setItem(detailsTabStorageKey, activeDetailsTab);
      return;
    }

    window.sessionStorage.removeItem(detailsTabStorageKey);
  }, [activeDetailsTab, detailsTabStorageKey]);

  useEffect(() => {
    if (typeof window === "undefined" || !quoteDraftStorageKey) {
      return;
    }

    if (quoteFormMode !== "create") {
      return;
    }

    if (!hasRestoredQuoteDraftRef.current) {
      return;
    }

    persistQuoteDraftToStorage();
  }, [
    quoteDraftStorageKey,
    quoteFormMode,
    persistQuoteDraftToStorage,
    quoteDraftPayload,
  ]);

  useEffect(() => {
    if (typeof window === "undefined" || !quoteDraftStorageKey) {
      return;
    }

    if (quoteFormMode !== "create") {
      return;
    }

    const flushQuoteDraft = () => {
      if (!hasRestoredQuoteDraftRef.current || !latestQuoteDraftRef.current) {
        return;
      }

      persistQuoteDraftToStorage(latestQuoteDraftRef.current);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushQuoteDraft();
      }
    };

    window.addEventListener("pagehide", flushQuoteDraft);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("pagehide", flushQuoteDraft);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [persistQuoteDraftToStorage, quoteDraftStorageKey, quoteFormMode]);

  if (loading) {
    return <div className="p-6">Carregando lead e mensagens...</div>;
  }

  if (errorText && !lead) {
    return (
      <div className="p-6">
        <h1 className="text-2xl font-bold">Erro ao carregar lead</h1>
        <p className="mt-3">{errorText}</p>
      </div>
    );
  }

  if (!lead) {
    return <div className="p-6">Lead não encontrado</div>;
  }

  const detailTabs: Array<{
    id: DetailTab;
    label: string;
    value: string;
    help: string;
  }> = [
    {
      id: "summary",
      label: "Informações",
      value: conversation?.last_message_preview ? "Atualizado" : "Sem resumo",
      help: "Resumo, oportunidade, contexto e pendências",
    },
    {
      id: "appointments",
      label: "Agenda",
      value: `${appointments.length}`,
      help: appointments.length === 1 ? "compromisso" : "compromissos",
    },
    {
      id: "pdfs",
      label: "Documentos",
      value: `${generatedQuotes.length + generatedContracts.length}`,
      help:
        generatedQuotes.length + generatedContracts.length === 1
          ? "arquivo listado"
          : "arquivos listados",
    },
  ];

  const acceptedQuoteTotalCents =
    acceptedQuoteSummary.status === "accepted" &&
    acceptedQuoteSummary.quote &&
    Number.isInteger(acceptedQuoteSummary.quote.total_cents) &&
    Number(acceptedQuoteSummary.quote.total_cents) >= 0
      ? Number(acceptedQuoteSummary.quote.total_cents)
      : null;
  const confirmedPaymentCents = paymentState
    ? Number.isInteger(paymentState.confirmedAmountCents) &&
      paymentState.confirmedAmountCents >= 0
      ? paymentState.confirmedAmountCents
      : null
    : null;
  const paymentBalanceCents =
    acceptedQuoteTotalCents !== null && confirmedPaymentCents !== null
      ? acceptedQuoteTotalCents - confirmedPaymentCents
      : null;
  const paymentHasValueDivergence =
    paymentBalanceCents !== null && paymentBalanceCents < 0;
  const paymentSituation =
    paymentHasValueDivergence
      ? "Divergencia: pagamentos acima do valor vigente"
      : paymentState?.obligationSatisfied
        ? "Quitado pela loja"
        : paymentState?.progressState === "in_progress"
          ? "Pagamento parcial"
          : paymentState?.progressState === "not_started"
            ? "Nenhum pagamento confirmado"
            : paymentState?.progressState || "Indisponivel";

  return (
    <div className="h-full min-h-0 min-w-0 overflow-y-auto overscroll-contain bg-white">
      <div className="flex h-full min-h-min w-full min-w-0 max-w-none flex-col p-0">
        <div className="sr-only" role="status" aria-live="polite">
          {refreshing ? "Atualizando..." : ""}
        </div>

        {errorText ? (
          <div className="mb-4 rounded-2xl bg-red-50 p-4 text-sm text-red-800 ring-1 ring-red-600/20">
            <div className="font-semibold">Erro</div>
            <div className="mt-1 break-words">{errorText}</div>
          </div>
        ) : null}

        {statusText ? (
          <div className="mb-4 rounded-2xl bg-emerald-50 p-4 text-sm text-emerald-800 ring-1 ring-emerald-600/20">
            <div className="font-semibold">Sucesso</div>
            <div className="mt-1 break-words">{statusText}</div>
          </div>
        ) : null}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-white">
          <div className="min-w-0 shrink-0 border-b border-gray-100 px-3 py-2 sm:px-4 lg:px-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="sr-only">
                  Conversa com cliente
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <h1 className="break-words text-xl font-bold text-gray-950">
                    {lead.name ?? "Lead sem nome"}
                  </h1>
                  <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-800">
                    {isHumanActive ? "Humano no controle" : "IA ativa"}
                  </span>
                  <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-gray-700 ring-1 ring-black/10">
                    {selectedOpportunityStageLabel}
                  </span>

                  {selectedPriorityVisual ? (
                    <div ref={priorityPopoverRef} className="relative">
                      <button
                        type="button"
                        aria-label={`Prioridade ${selectedPriorityVisual.label.toLowerCase()}`}
                        aria-haspopup="dialog"
                        aria-expanded={priorityPopoverOpen}
                        title={`Prioridade ${selectedPriorityVisual.label.toLowerCase()}`}
                        onClick={() => {
                          void loadSelectedOpportunityPriority();
                          setPriorityPopoverOpen((current) => !current);
                        }}
                        className={`inline-flex h-11 sm:h-8 w-11 sm:w-8 items-center justify-center rounded-full ring-1 transition ${selectedPriorityVisual.buttonClass}`}
                      >
                        <PriorityFlameIcon className="h-[19px] w-[19px]" />
                      </button>

                      {priorityPopoverOpen ? (
                        <div
                          role="dialog"
                          aria-label="Prioridade comercial do lead"
                          className="absolute left-0 top-full z-40 mt-2 w-[min(22rem,calc(100vw-2rem))] rounded-2xl bg-white p-4 text-left shadow-xl ring-1 ring-black/10"
                        >
                          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-gray-400">
                            Temperatura do lead
                          </div>

                          <div className="mt-1 text-sm font-bold text-gray-950">
                            Atual: {selectedPriorityVisual.label}
                          </div>

                          <p className="mt-1 text-xs leading-5 text-gray-500">
                            A cor da chama mostra o nível de atenção que este lead precisa no momento.
                          </p>

                          <div className="mt-3 space-y-2">
                            {COMMERCIAL_PRIORITY_ORDER.map((band) => {
                              const visual = COMMERCIAL_PRIORITY_VISUALS[band];

                              return (
                                <div
                                  key={band}
                                  className="flex items-start gap-3 rounded-xl bg-gray-50 px-3 py-2.5"
                                >
                                  <span
                                    className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white ring-1 ring-black/5 ${visual.iconClass}`}
                                  >
                                    <PriorityFlameIcon className="h-[19px] w-[19px]" />
                                  </span>

                                  <div className="min-w-0">
                                    <div className="text-xs font-bold text-gray-900">
                                      {visual.label}
                                    </div>
                                    <div className="mt-0.5 text-[11px] leading-4 text-gray-500">
                                      {visual.description}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
                <button
                  type="button"
                  aria-label="Recarregar conversa"
                  title="Recarregar conversa"
                  onClick={() => {
                    setCommercialActionsOpen(false);
                    void refreshCurrentScreenSnapshot();
                  }}
                  disabled={working || refreshing || simulatingCustomer}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-zion-border bg-zion-surface text-zion-accent shadow-sm transition hover:border-zion-accent hover:bg-zion-selected focus-visible:outline-2 focus-visible:outline-zion-accent disabled:cursor-not-allowed disabled:opacity-50 lg:h-[34px] lg:w-[34px] lg:rounded-lg"
                >
                  <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className={`h-5 w-5 ${working || refreshing ? "motion-safe:animate-spin" : ""}`}
                          aria-hidden="true"
                        >
                          <path d="M20 4v6h-6 M20 10a8 8 0 1 0 0 5" />
                        </svg>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    isHumanActive
                      ? void releaseConversation()
                      : void takeOverConversation()
                  }
                  disabled={isHumanActive ? !canReleaseToAI : !canTakeOver}
                  className="min-h-11 flex-1 rounded-xl bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none lg:min-h-[34px] lg:rounded-lg lg:px-3 lg:py-1.5"
                >
                  {isHumanActive ? "Devolver para IA" : "Assumir conversa"}
                </button>

                <div ref={commercialActionsRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setCommercialActionsOpen((current) => !current)}
                    className="min-h-11 rounded-xl bg-zion-surface px-4 py-2.5 text-xs font-semibold text-zion-ink shadow-sm ring-1 ring-zion-border hover:bg-zion-selected lg:min-h-[34px] lg:rounded-lg lg:px-3 lg:py-1.5"
                    aria-expanded={commercialActionsOpen}
                  >
                    Ações
                  </button>

                  {commercialActionsOpen ? (
                    <div className="absolute right-0 top-full z-40 mt-2 w-56 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl bg-white p-2 shadow-xl ring-1 ring-black/10">
                      <button
                        type="button"
                        onClick={() => {
                          setCommercialActionsOpen(false);
                          openPaymentModal();
                        }}
                        disabled={
                          !selectedOpportunity ||
                          working ||
                          refreshing ||
                          simulatingCustomer ||
                          paymentSubmitting
                        }
                        className="flex w-full items-center rounded-xl px-3 py-2.5 text-left text-xs font-semibold text-gray-900 hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-400 group gap-2.5 min-w-0 focus-visible:outline-2 focus-visible:outline-zion-accent"
                      ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4 shrink-0 text-zion-accent group-disabled:text-zion-muted"><path d="M3 5h17v14H3z M3 9h17 M15 12h6v4h-6z" /></svg>
                        Pagamentos
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setCommercialActionsOpen(false);
                          openCreateQuoteModal();
                        }}
                        disabled={
                          working ||
                          refreshing ||
                          simulatingCustomer
                        }
                        className="flex w-full items-center rounded-xl px-3 py-2.5 text-left text-xs font-semibold text-gray-900 hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-400 group gap-2.5 min-w-0 focus-visible:outline-2 focus-visible:outline-zion-accent"
                      ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4 shrink-0 text-zion-accent group-disabled:text-zion-muted"><path d="M6 2h8l4 4v16H6z M14 2v5h4 M9 12h6 M9 16h6" /></svg>
                        Criar orçamento
                      </button>

                      <button
                        type="button"
                        onClick={openContractPanel}
                        disabled={working || refreshing || simulatingCustomer}
                        className="flex w-full items-center rounded-xl px-3 py-2.5 text-left text-xs font-semibold text-gray-900 hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-400 group gap-2.5 min-w-0 focus-visible:outline-2 focus-visible:outline-zion-accent"
                      ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4 shrink-0 text-zion-accent group-disabled:text-zion-muted"><path d="M6 2h8l4 4v16H6z M14 2v5h4 M9 14l2 2 4-4" /></svg>
                        Enviar contrato
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setCommercialActionsOpen(false);
                          openGoogleMapsRoute(
                            storeRouteOriginAddress,
                            selectedRouteDestinationAddress
                          );
                        }}
                        disabled={!selectedRouteUrl}
                        title={
                          selectedRouteUrl
                            ? "Abrir rota no Google Maps"
                            : selectedRouteDisabledReason || undefined
                        }
                        className="flex w-full items-center rounded-xl px-3 py-2.5 text-left text-xs font-semibold text-gray-900 hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-400 group gap-2.5 min-w-0 focus-visible:outline-2 focus-visible:outline-zion-accent"
                      ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4 shrink-0 text-zion-accent group-disabled:text-zion-muted"><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0z M12 10h.01" /></svg>
                        Abrir rota
                      </button>

                      <div className="my-1 h-px bg-gray-100" />

                      {canConcludeSelectedOpportunity ? (
                        <button
                          type="button"
                          onClick={() => {
                            setCommercialActionsOpen(false);
                            void concludeSelectedOpportunity();
                          }}
                          disabled={
                            !selectedOpportunity ||
                            !isConcludeSelectedOpportunityEnabled ||
                            working ||
                            refreshing ||
                            simulatingCustomer
                          }
                          title={
                            selectedOpportunity &&
                            !isConcludeSelectedOpportunityEnabled
                              ? "Disponivel ao final do Pos-venda"
                              : undefined
                          }
                          className="flex w-full items-center rounded-xl px-3 py-2.5 text-left text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-400 group gap-2.5 min-w-0 focus-visible:outline-2 focus-visible:outline-zion-accent"
                        ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4 shrink-0 text-zion-accent group-disabled:text-zion-muted"><path d="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M8 12l3 3 5-6" /></svg>
                          Concluir oportunidade
                        </button>
                      ) : null}

                      {canRenderReopenSelectedOpportunity ? (
                        <button
                          type="button"
                          onClick={() => {
                            setCommercialActionsOpen(false);
                            void reopenSelectedOpportunityForPostSale();
                          }}
                          disabled={
                            !selectedOpportunity ||
                            !canEnableReopenSelectedOpportunity ||
                            working ||
                            refreshing ||
                            simulatingCustomer
                          }
                          className="flex w-full items-center rounded-xl px-3 py-2.5 text-left text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-400 group gap-2.5 min-w-0 focus-visible:outline-2 focus-visible:outline-zion-accent"
                        ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4 shrink-0 text-zion-accent group-disabled:text-zion-muted"><path d="M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5" /></svg>
                          Reabrir para Pós-venda
                        </button>
                      ) : null}

                      {canStartNewCommercialCycle ? (
                        <button
                          type="button"
                          onClick={() => {
                            setCommercialActionsOpen(false);
                            void startNewCommercialCycle();
                          }}
                          disabled={working || refreshing || simulatingCustomer}
                          className="flex w-full items-center rounded-xl px-3 py-2.5 text-left text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-400 group gap-2.5 min-w-0 focus-visible:outline-2 focus-visible:outline-zion-accent"
                        ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4 shrink-0 text-zion-accent group-disabled:text-zion-muted"><path d="M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5" /></svg>
                          Iniciar novo ciclo comercial
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            {!conversation ? (
              <div className="mt-4 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-600/20">
                Este lead ainda não possui conversa. Os controles ficam bloqueados até existir uma conversa.
              </div>
            ) : null}

            {requiresOpportunitySelection ? (
              <div className="mt-4 rounded-2xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-600/20">
                <div className="font-semibold">
                  Selecione a oportunidade comercial desta conversa.
                </div>
                <div className="mt-1">
                  Nenhuma oportunidade foi escolhida automaticamente porque existem
                  multiplas oportunidades ativas.
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {activeOpportunities.map((opportunity) => {
                    const isSelected = selectedOpportunity?.id === opportunity.id;
                    return (
                      <button
                        key={opportunity.id}
                        type="button"
                        onClick={() => applySelectedOpportunity(opportunity.id)}
                        className={`rounded-xl px-3 py-2 text-xs font-semibold shadow-sm ${
                          isSelected
                            ? "bg-amber-900 text-white"
                            : "bg-white text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100"
                        }`}
                      >
                        {formatOpportunityStage(opportunity.stage)}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>

          <div className="min-w-0 shrink-0 border-b border-zion-border bg-zion-surface px-3 py-2.5 sm:px-4 lg:px-5">
            <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
              {detailTabs.map((tab) => {
                const isActive = activeDetailsTab === tab.id;

                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveDetailsTab(tab.id)}
                    className={`min-h-10 shrink-0 rounded-xl px-4 py-2 text-xs font-semibold transition lg:min-h-8 lg:rounded-lg lg:px-3 lg:py-1 ${
                      isActive
                        ? "bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] text-white"
                        : "bg-zion-canvas text-zion-ink hover:bg-zion-selected"
                    }`}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={isActive ? "mr-1.5 inline-block h-4 w-4 align-middle text-white" : "mr-1.5 inline-block h-4 w-4 align-middle text-zion-accent"}> <path d={tab.id === "summary" ? "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M12 11v5 M12 8h.01" : tab.id === "appointments" ? "M3 5h18v16H3z M7 3v4 M17 3v4 M3 10h18" : "M6 2h8l4 4v16H6z M14 2v5h4 M9 12h6 M9 16h6"} /> </svg>{tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {activeDetailsTab ? (
            <div className={`fixed inset-0 z-50 flex items-center justify-center bg-black/30 ${activeDetailsTab === "pdfs" ? "p-0 sm:px-4 sm:py-4 lg:px-10 lg:py-8" : "p-0 sm:px-3 sm:py-3 lg:px-6 lg:py-5"}`}>
              <div className={`flex h-dvh max-h-dvh w-full min-w-0 flex-col overflow-hidden rounded-none bg-zion-surface shadow-2xl ring-1 ring-zion-border sm:h-auto sm:max-h-[96vh] sm:rounded-3xl ${
                activeDetailsTab === "pdfs" ? "!max-h-dvh h-dvh max-w-[1480px] !rounded-none sm:!max-h-[90dvh] sm:h-[90dvh] sm:!rounded-2xl" : "max-w-6xl"
              }`}>
                <div className="flex shrink-0 min-w-0 items-center justify-between gap-3 border-b border-zion-border bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-3 py-2.5 text-white sm:px-5">
                  <div className="flex min-w-0 flex-1 items-center gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/20" aria-hidden="true">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
<path d={activeDetailsTab === "appointments"
? "M3 5h18v16H3z M7 3v4 M17 3v4 M3 10h18 M8 14h3 M13 14h3"
: activeDetailsTab === "pdfs"
? "M6 2h8l4 4v16H6z M14 2v5h4 M9 12h6 M9 16h6"
: "M3 5h18v14H3z M7 9a2 2 0 1 0 4 0 2 2 0 0 0-4 0 M6 16v-1a3 3 0 0 1 6 0v1 M15 9h3 M15 13h3"} />
</svg></span><div>
                    <div className="sr-only">
                      Detalhes do cliente
                    </div>
                    <h2 className="break-words text-base font-bold leading-6 tracking-tight sm:text-lg">
                      {detailTabs.find((tab) => tab.id === activeDetailsTab)?.label}
                    </h2>
                    <div className="mt-0.5 break-words text-[13px] leading-[18px] text-white/85">
                      {detailTabs.find((tab) => tab.id === activeDetailsTab)?.help}
                    </div>
                  </div></div>

                  <button
                    type="button"
                    onClick={() => setActiveDetailsTab(null)}
                    className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-white sm:min-h-9 sm:px-3"
                  >
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4 shrink-0"><path d="M6 6l12 12M18 6 6 18" /></svg><span>Fechar</span>
</button>
                </div>

                <div className={`min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain ${activeDetailsTab === "pdfs" ? "p-2 sm:p-3 lg:p-4" : "p-3 sm:p-5 lg:p-7"}`}>
                  {activeDetailsTab === "summary" ? (
                    <div className="space-y-5">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5 rounded-xl border border-zion-border bg-zion-surface p-1.5 shadow-sm">
                        <button
                          type="button"
                          onClick={() => setActiveInformationSection("summary")}
                          className={`inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-lg border px-3 py-1.5 text-left text-[13px] leading-5 font-semibold transition focus-visible:outline-2 focus-visible:outline-zion-accent sm:min-h-9 ${activeInformationSection === "summary" ? "border-zion-accent/30 bg-zion-selected text-zion-primary" : "border-transparent bg-zion-surface text-zion-muted hover:bg-zion-canvas"}`}
aria-pressed={activeInformationSection === "summary"}
                        >
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-zion-accent"><path d="M3 3h8v8H3z M13 3h8v5h-8z M3 13h8v8H3z M13 10h8v11h-8z" /></svg><span className="min-w-0 break-words">Resumo rápido</span>
</button>
                        <button
                          type="button"
                          onClick={() => setActiveInformationSection("opportunity")}
                          className={`inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-lg border px-3 py-1.5 text-left text-[13px] leading-5 font-semibold transition focus-visible:outline-2 focus-visible:outline-zion-accent sm:min-h-9 ${activeInformationSection === "opportunity" ? "border-zion-accent/30 bg-zion-selected text-zion-primary" : "border-transparent bg-zion-surface text-zion-muted hover:bg-zion-canvas"}`}
aria-pressed={activeInformationSection === "opportunity"}
                        >
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-zion-accent"><path d="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10 M12 12h.01" /></svg><span className="min-w-0 break-words">Dados da oportunidade</span>
</button>
                        <button
                          type="button"
                          onClick={() => setActiveInformationSection("context")}
                          className={`inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-lg border px-3 py-1.5 text-left text-[13px] leading-5 font-semibold transition focus-visible:outline-2 focus-visible:outline-zion-accent sm:min-h-9 ${activeInformationSection === "context" ? "border-zion-accent/30 bg-zion-selected text-zion-primary" : "border-transparent bg-zion-surface text-zion-muted hover:bg-zion-canvas"}`}
aria-pressed={activeInformationSection === "context"}
                        >
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-zion-accent"><path d="M20 13l-7 7-9-9V4h7z M8 8h.01" /></svg><span className="min-w-0 break-words">Interesses e contexto</span>
</button>
                        <button
                          type="button"
                          onClick={() => setActiveInformationSection("tasks")}
                          className={`inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-lg border px-3 py-1.5 text-left text-[13px] leading-5 font-semibold transition focus-visible:outline-2 focus-visible:outline-zion-accent sm:min-h-9 ${activeInformationSection === "tasks" ? "border-zion-accent/30 bg-zion-selected text-zion-primary" : "border-transparent bg-zion-surface text-zion-muted hover:bg-zion-canvas"}`}
aria-pressed={activeInformationSection === "tasks"}
                        >
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-zion-accent"><path d="M8 4H4v17h16V4h-4 M8 2h8v5H8z M8 12h8 M8 16h8" /></svg><span className="min-w-0 break-words">Pendências comerciais</span>
</button>
                        <button
                          type="button"
                          onClick={() => setActiveInformationSection("financial")}
                          className={`inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-lg border px-3 py-1.5 text-left text-[13px] leading-5 font-semibold transition focus-visible:outline-2 focus-visible:outline-zion-accent sm:min-h-9 ${activeInformationSection === "financial" ? "border-zion-accent/30 bg-zion-selected text-zion-primary" : "border-transparent bg-zion-surface text-zion-muted hover:bg-zion-canvas"}`}
aria-pressed={activeInformationSection === "financial"}
                        >
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-zion-accent"><path d="M3 5h17v14H3z M3 9h17 M15 12h6v4h-6z" /></svg><span className="min-w-0 break-words">Financeiro</span>
</button>
                      </div>

                      {activeInformationSection === "summary" ? (
                        <section className="rounded-2xl border border-zion-border bg-zion-surface p-5 lg:p-6">
                                                <div className="mb-3">
                                                  <h3 className="text-base font-bold text-zion-ink">Resumo rápido</h3>
                                                  <p className="mt-1 text-xs text-zion-muted">
                                                    Situação atual da conversa e dados canônicos da oportunidade.
                                                  </p>
                                                </div>
                                                <div className="grid gap-3 md:grid-cols-2">
                                                  <InfoCard executiveIcon="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7l.6 3a2 2 0 0 1-.6 2L7.9 10a16 16 0 0 0 6.1 6.1l1.3-1.2a2 2 0 0 1 2-.6l3 .6a2 2 0 0 1 1.7 2z"
                                                    label="Telefone"
                                                    value={lead.phone ?? "Sem telefone"}
                                                  />
                                                  <InfoCard executiveIcon="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l2-4a8.5 8.5 0 1 1 15-4.5z M8 11h9 M8 15h5"
                                                    label="Status da conversa"
                                                    value={
                                                      conversation
                                                        ? formatConversationStatus(conversation.status)
                                                        : "Sem conversa"
                                                    }
                                                  />
                                                  <InfoCard executiveIcon="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10 M12 12h.01"
                                                    label="Etapa comercial"
                                                    value={selectedOpportunityStageLabel}
                                                  />
                                                  <InfoCard executiveIcon="M8 4H4v17h16V4h-4 M8 2h8v5H8z M8 12h8 M8 16h8"
                                                    label="Pendências abertas"
                                                    value={`${commercialTasks.length}`}
                                                  />
                                                </div>

                                                <div className="mt-4 rounded-2xl border border-zion-border bg-zion-canvas p-4">
                                                  <div className="flex flex-wrap items-start justify-between gap-3">
                                                    <div>
                                                      <h3 className="text-sm font-bold text-zion-ink">Orçamento aceito</h3>
                                                      <p className="mt-1 text-xs text-zion-muted">
                                                        Resumo somente leitura da versão comprovadamente aceita pelo cliente.
                                                      </p>
                                                    </div>
                                                    <button
                                                      type="button"
                                                      onClick={() => {
                                                        setActiveGeneratedPdfTab("quotes");
                                                        setActiveDetailsTab("pdfs");
                                                      }}
                                                      className="rounded-xl bg-zion-surface px-3 py-2 text-xs font-semibold text-zion-ink ring-1 ring-zion-border hover:bg-zion-selected"
                                                    >
                                                      Ver todos os orçamentos
                                                    </button>
                                                  </div>

                                                  {acceptedQuoteSummary.status === "loading" ? (
                                                    <div className="mt-3 text-sm text-zion-muted">Verificando o orçamento aceito...</div>
                                                  ) : acceptedQuoteSummary.status === "error" ? (
                                                    <div className="mt-3 text-sm text-red-700">
                                                      Não foi possível verificar o orçamento aceito.
                                                    </div>
                                                  ) : acceptedQuoteSummary.status === "none" || !acceptedQuoteSummary.quote ? (
                                                    <div className="mt-3 text-sm text-zion-muted">
                                                      Nenhum orçamento aceito registrado para este lead.
                                                    </div>
                                                  ) : (
                                                    <div className="mt-4 space-y-4">
                                                      <div className="grid gap-3 md:grid-cols-2">
                                                        <InfoCard
                                                          label="Orçamento"
                                                          value={
                                                            acceptedQuoteSummary.quote.title ||
                                                            acceptedQuoteSummary.quote.quote_number ||
                                                            "Sem identificação"
                                                          }
                                                        />
                                                        <InfoCard
                                                          label="Aceito em"
                                                          value={
                                                            acceptedQuoteSummary.acceptedAt
                                                              ? formatDateTime(acceptedQuoteSummary.acceptedAt)
                                                              : "Data não informada"
                                                          }
                                                        />
                                                        <InfoCard
                                                          label="Subtotal"
                                                          value={
                                                            acceptedQuoteSummary.quote.subtotal_cents === null
                                                              ? "Não informado"
                                                              : formatCurrencyBRL(acceptedQuoteSummary.quote.subtotal_cents / 100)
                                                          }
                                                        />
                                                        <InfoCard
                                                          label="Desconto"
                                                          value={
                                                            acceptedQuoteSummary.quote.discount_cents === null
                                                              ? "Não informado"
                                                              : formatCurrencyBRL(acceptedQuoteSummary.quote.discount_cents / 100)
                                                          }
                                                        />
                                                        <InfoCard
                                                          label="Total aprovado"
                                                          value={
                                                            acceptedQuoteSummary.quote.total_cents === null
                                                              ? "Não informado"
                                                              : formatCurrencyBRL(acceptedQuoteSummary.quote.total_cents / 100)
                                                          }
                                                        />
                                                        <InfoCard
                                                          label="Validade"
                                                          value={
                                                            acceptedQuoteSummary.quote.valid_until ||
                                                            acceptedQuoteSummary.quote.validity_days ||
                                                            "Não informada"
                                                          }
                                                        />
                                                      </div>

                                                      {acceptedQuoteSummary.items.length > 0 ? (
                                                        <div>
                                                          <div className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                                                            Produtos e serviços
                                                          </div>
                                                          <div className="mt-2 space-y-2">
                                                            {acceptedQuoteSummary.items.map((item) => (
                                                              <div key={item.id} className="rounded-xl bg-zion-surface p-3 ring-1 ring-zion-border">
                                                                <div className="flex flex-wrap items-start justify-between gap-2">
                                                                  <div className="min-w-0">
                                                                    <div className="text-sm font-semibold text-zion-ink">
                                                                      {item.name || "Item sem nome"}
                                                                    </div>
                                                                    {item.description ? (
                                                                      <div className="mt-1 text-xs leading-5 text-zion-muted">
                                                                        {item.description}
                                                                      </div>
                                                                    ) : null}
                                                                  </div>
                                                                  <div className="text-xs font-semibold text-zion-muted">
                                                                    Qtd.: {item.quantity === null ? "Não informada" : item.quantity}
                                                                  </div>
                                                                </div>
                                                                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zion-muted">
                                                                  <span>
                                                                    Unitário: {item.unit_price_cents === null ? "Não informado" : formatCurrencyBRL(item.unit_price_cents / 100)}
                                                                  </span>
                                                                  <span>
                                                                    Desconto: {item.discount_cents === null ? "Não informado" : formatCurrencyBRL(item.discount_cents / 100)}
                                                                  </span>
                                                                  <span>
                                                                    Total: {item.total_cents === null ? "Não informado" : formatCurrencyBRL(item.total_cents / 100)}
                                                                  </span>
                                                                </div>
                                                              </div>
                                                            ))}
                                                          </div>
                                                        </div>
                                                      ) : null}

                                                      <div className="grid gap-3 md:grid-cols-3">
                                                        {acceptedQuoteSummary.quote.payment_terms ? (
                                                          <InfoCard label="Pagamento" value={acceptedQuoteSummary.quote.payment_terms} />
                                                        ) : null}
                                                        {acceptedQuoteSummary.quote.delivery_terms ? (
                                                          <InfoCard label="Entrega" value={acceptedQuoteSummary.quote.delivery_terms} />
                                                        ) : null}
                                                        {acceptedQuoteSummary.quote.warranty_terms ? (
                                                          <InfoCard label="Garantia" value={acceptedQuoteSummary.quote.warranty_terms} />
                                                        ) : null}
                                                      </div>
                                                    </div>
                                                  )}
                                                </div>

                                                <div className="mt-3 rounded-2xl bg-zion-canvas p-4 ring-1 ring-zion-border">
                                                  <div className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                                                    Última mensagem
                                                  </div>
                                                  <div className="mt-2 text-sm leading-6 text-zion-ink">
                                                    {conversation?.last_message_preview ||
                                                      "Ainda sem mensagem resumida na conversa."}
                                                  </div>
                                                  <div className="mt-2 text-xs text-zion-muted">
                                                    {conversation?.last_message_at
                                                      ? formatDateTime(conversation.last_message_at)
                                                      : "Sem horário registrado"}
                                                  </div>
                                                </div>

                                                <div className="mt-3 rounded-2xl bg-zion-canvas p-4 ring-1 ring-zion-border">
                                                  <div className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                                                    Necessidade
                                                  </div>
                                                  <div className="mt-2 text-sm leading-6 text-zion-ink">
                                                    {needSummaryDisplay.value}
                                                    <button type="button" onClick={() => beginEditingFact("need_summary")} className="ml-2 rounded-lg px-2 py-1 text-xs font-semibold text-zion-accent hover:bg-zion-selected">
                                                      Editar
                                                    </button>
                                                  </div>
                                                  {needSummaryDisplay.help ? (
                                                    <div className="mt-2 text-xs text-zion-muted">
                                                      {needSummaryDisplay.help}
                                                    </div>
                                                  ) : null}
                                                </div>
                                              </section>
                      ) : null}

                      {activeInformationSection === "opportunity" ? (
                        <section className="rounded-2xl border border-zion-border bg-zion-surface p-5 lg:p-6">
                                                <div className="mb-3">
                                                  <h3 className="text-base font-bold text-zion-ink">Dados da oportunidade</h3>
                                                  <p className="mt-1 text-xs text-zion-muted">
                                                    Contexto comercial usado pelas ações desta conversa.
                                                  </p>
                                                </div>
                                                <div className="grid gap-3 md:grid-cols-2">
                                                  <InfoCard executiveIcon="M4 4h16v16H4z M8 12l3 3 5-6"
                                                    label="Oportunidade atual"
                                                    value={
                                                      selectedOpportunity
                                                        ? "Selecionada"
                                                        : requiresOpportunitySelection
                                                          ? "Seleção obrigatória"
                                                          : "Nenhuma selecionada"
                                                    }
                                                  />
                                                  <InfoCard executiveIcon="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10 M12 12h.01"
                                                    label="Etapa atual"
                                                    value={selectedOpportunityStageLabel}
                                                  />
                                                  <InfoCard executiveIcon="M12 3l9 5-9 5-9-5 9-5z M3 12l9 5 9-5 M3 16l9 5 9-5"
                                                    label="Oportunidades ativas"
                                                    value={`${activeOpportunities.length}`}
                                                  />
                                                  <InfoCard executiveIcon="M8 3h8l4 4v14H8z M16 3v5h4 M11 12h6 M11 16h6 M4 6v12"
                                                    label="Orçamentos e contratos"
                                                    value={`${generatedQuotes.length} orçamento(s) e ${generatedContracts.length} contrato(s)`}
                                                  />
                                                  <InfoCard executiveIcon="M12 2l8 4v6c0 5-4 8-8 10-4-2-8-5-8-10V6z M8 12l3 3 5-6"
                                                    label="Avisos seguros"
                                                    value={
                                                      requiresOpportunitySelection
                                                        ? "Seleção obrigatória antes das ações comerciais."
                                                        : "Sem aviso adicional."
                                                    }
                                                  />
                                                </div>

                                                {opportunities.length > 0 ? (
                                                  <div className="mt-4 space-y-2">
                                                    {opportunities.map((opportunity) => {
                                                      const isSelected = selectedOpportunity?.id === opportunity.id;
                                                      return (
                                                        <div
                                                          key={opportunity.id}
                                                          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zion-border bg-zion-surface p-3"
                                                        >
                                                          <div>
                                                            <div className="text-sm font-semibold text-zion-ink">
                                                              {formatOpportunityStage(opportunity.stage)}
                                                            </div>
                                                            <div className="mt-1 text-xs text-zion-muted">
                                                              Atualizada em{" "}
                                                              {formatDateTime(
                                                                opportunity.updatedAt ||
                                                                  opportunity.stageChangedAt ||
                                                                  opportunity.createdAt
                                                              )}
                                                            </div>
                                                          </div>
                                                          <button
                                                            type="button"
                                                            onClick={() => applySelectedOpportunity(opportunity.id)}
                                                            className={`rounded-xl px-3 py-2 text-xs font-semibold ${
                                                              isSelected
                                                                ? "bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] text-white"
                                                                : "bg-zion-canvas text-zion-ink hover:bg-zion-selected"
                                                            }`}
                                                          >
                                                            {isSelected ? "Selecionada" : "Selecionar"}
                                                          </button>
                                                        </div>
                                                      );
                                                    })}
                                                  </div>
                                                ) : null}
                                              </section>
                      ) : null}

                      {activeInformationSection === "context" ? (
                        <section className="rounded-2xl border border-zion-border bg-zion-surface p-5 lg:p-6">
                                                <div className="mb-3">
                                                  <h3 className="text-base font-bold text-zion-ink">
                                                    Interesses e contexto
                                                  </h3>
                                                  <p className="mt-1 text-xs text-zion-muted">
                                                    Informações comerciais já conhecidas sobre o cliente.
                                                  </p>
                                                </div>
                                                <div className="grid gap-3 md:grid-cols-2">
                                                  <InfoCard executiveIcon="M20 13l-7 7-9-9V4h7z M8 8h.01"
                                                    label="Produto citado"
                                                    value={productReferenceDisplay.value}
                                                    help={productReferenceDisplay.help}
                                                    onEdit={() => beginEditingFact("interested_product_reference")}
                                                  />
                                                  <InfoCard executiveIcon="M3 16L16 3l5 5L8 21z M7 12l3 3 M11 8l3 3 M15 4l3 3"
                                                    label="Área informada"
                                                    value={requestedAreaDisplay.value}
                                                    help={requestedAreaDisplay.help}
                                                    onEdit={() => beginEditingFact("requested_area_m2")}
                                                  />
                                                  <InfoCard executiveIcon="M9 3H3v6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6 M8 8h8v8H8z"
                                                    label="Espaço informado"
                                                    value={spaceTextDisplay.value}
                                                    help={spaceTextDisplay.help}
                                                    onEdit={() => beginEditingFact("space_text")}
                                                  />
                                                  <InfoCard executiveIcon="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0z M12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"
                                                    label="Localização mencionada"
                                                    value={locationTextDisplay.value}
                                                    help={locationTextDisplay.help}
                                                    onEdit={() => beginEditingFact("location_text")}
                                                  />
                                                  <InfoCard executiveIcon="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0z M12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" label="Endereço de atendimento" value={customerAddressDisplay.value} help={customerAddressDisplay.help} onEdit={() => beginEditingFact("customer_address_text")} />
                                                  <InfoCard executiveIcon="M4 21V4h16v17 M8 8h2 M14 8h2 M8 12h2 M14 12h2 M8 16h2 M14 16h2" label="Cidade do cliente" value={customerCityDisplay.value} help={customerCityDisplay.help} onEdit={() => beginEditingFact("customer_city")} />
                                                  <InfoCard executiveIcon="M4 5h16v14H4z M8 9h8 M8 13h5" label="UF do cliente" value={customerStateCodeDisplay.value} help={customerStateCodeDisplay.help} onEdit={() => beginEditingFact("customer_state_code")} />
                                                  <InfoCard executiveIcon="M14 6l4 4 M13 7l4 4 M4 20l9-9 M4 20l-1-3 9-9 M14 6l3-3 4 4-3 3"
                                                    label="Interesse em instalação"
                                                    value={installationInterestDisplay.value}
                                                    help={installationInterestDisplay.help}
                                                    onEdit={() => beginEditingFact("installation_interest")}
                                                  />
                                                  <InfoCard executiveIcon="M3 5h18v16H3z M7 3v4 M17 3v4 M3 10h18 M8 15l3 3 5-5"
                                                    label="Interesse em visita técnica"
                                                    value={technicalVisitInterestDisplay.value}
                                                    help={technicalVisitInterestDisplay.help}
                                                    onEdit={() => beginEditingFact("technical_visit_interest")}
                                                  />
                                                  <InfoCard executiveIcon="M3 5h18v14H3z M3 10h18 M7 15h4"
                                                    label="Pagamento/parcelamento mencionado"
                                                    value={paymentInterestDisplay.value}
                                                    help={paymentInterestDisplay.help}
                                                    onEdit={() => beginEditingFact("payment_interest")}
                                                  />
                                                  <InfoCard executiveIcon="M4 20l9-9 M4 20l-1-3 9-9 M14 6l3-3 4 4-3 3 M13 7l4 4" label="Medição no local necessária" value={onSiteMeasurementRequiredDisplay.value} help={onSiteMeasurementRequiredDisplay.help} onEdit={() => beginEditingFact("on_site_measurement_required")} />
                                                  <InfoCard executiveIcon="M4 4h16v16H4z M8 12l3 3 5-6" label="Confirmação das medidas necessária" value={measurementsConfirmationRequiredDisplay.value} help={measurementsConfirmationRequiredDisplay.help} onEdit={() => beginEditingFact("measurements_confirmation_required")} />
                                                  <InfoCard executiveIcon="M3 5h17v14H3z M3 9h17 M15 12h6v4h-6z"
                                                    label="Orçamento ou faixa mencionada"
                                                    value={budgetTextDisplay.value}
                                                    help={budgetTextDisplay.help}
                                                    onEdit={() => beginEditingFact("budget_text")}
                                                  />
                                                  <InfoCard executiveIcon="M12 3v5 M12 8H5v5 M12 8h7v5 M3 13h4v5H3z M17 13h4v5h-4z M10 3h4"
                                                    label="Contexto de decisão"
                                                    value={decisionContextDisplay.value}
                                                    help={decisionContextDisplay.help}
                                                    onEdit={() => beginEditingFact("decision_context")}
                                                  />
                                                  <InfoCard executiveIcon="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M12 6v6l4 2"
                                                    label="Período preferido"
                                                    value={preferredPeriodDisplay.value}
                                                    help={preferredPeriodDisplay.help}
                                                    onEdit={() => beginEditingFact("preferred_period_text")}
                                                  />
                                                  <InfoCard executiveIcon="M4 5h16 M4 12h16 M4 19h16 M8 3v4 M16 10v4 M10 17v4"
                                                    label="Preferências do cliente"
                                                    value={customerPreferencesDisplay.value}
                                                    help={customerPreferencesDisplay.help}
                                                    onEdit={() => beginEditingFact("customer_preferences_text")}
                                                  />
                                                  <InfoCard executiveIcon="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l2-4a8.5 8.5 0 1 1 15-4.5z M12 7v5 M12 15h.01"
                                                    label="Objeção relevante"
                                                    value={relevantObjectionDisplay.value}
                                                    help={relevantObjectionDisplay.help}
                                                    onEdit={() => beginEditingFact("relevant_objection_text")}
                                                  />
                                                </div>
                                              </section>
                      ) : null}

                      {activeInformationSection === "tasks" ? (
                        <section className="rounded-2xl border border-zion-border bg-zion-surface p-5 lg:p-6">
                                                <div className="mb-3">
                                                  <h3 className="text-base font-bold text-zion-ink">
                                                    Pendências comerciais
                                                  </h3>
                                                  <p className="mt-1 text-xs text-zion-muted">
                                                    Itens que ainda exigem acompanhamento ou ação.
                                                  </p>
                                                </div>

                                                {commercialTasks.length === 0 ? (
                                                  <div className="flex min-w-0 flex-col items-center justify-center gap-2 rounded-xl border border-zion-border bg-zion-canvas px-4 py-5 text-center">
<span className="flex h-12 w-12 items-center justify-center rounded-xl bg-zion-selected text-zion-accent" aria-hidden="true">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-6 w-6"><path d="M8 4H4v17h16V4h-4 M8 2h8v5H8z M8 14l3 3 5-6" /></svg>
</span>
<div className="text-sm font-bold text-zion-primary">Nenhuma pendência registrada</div>
<p className="max-w-lg break-words text-sm leading-5 text-zion-muted">{"Ainda não existem pendências comerciais registradas para este cliente."}</p>
</div>
                                                ) : (
                                                  <div className="space-y-3">
                                                    {commercialTasks.map((task) => (
                                                      <div
                                                        key={task.id}
                                                        className="min-w-0 rounded-xl border border-zion-border bg-zion-surface p-4 shadow-sm"
                                                      >
                                                        <div className="flex flex-wrap items-center gap-2">
                                                          <span className="rounded-full bg-zion-primary px-3 py-1 text-xs font-semibold text-white">
                                                            {formatTaskTypeLabel(task.task_type)}
                                                          </span>
                                                          <span className="rounded-full bg-zion-surface px-3 py-1 text-xs font-semibold text-zion-muted ring-1 ring-zion-border">
                                                            {formatTaskStatusLabel(task.status)}
                                                          </span>
                                                          <span className="rounded-full bg-zion-surface px-3 py-1 text-xs font-semibold text-zion-muted ring-1 ring-zion-border">
                                                            Prioridade {formatPriorityLabel(task.priority)}
                                                          </span>
                                                        </div>

                                                        <div className="mt-3 text-sm font-semibold text-zion-ink">
                                                          {task.title || formatTaskTypeLabel(task.task_type)}
                                                        </div>
                                                        <div className="mt-2 text-sm leading-6 text-zion-muted">
                                                          {task.description || "Sem descrição registrada."}
                                                        </div>

                                                        {task.task_type === "commercial_quote_request" &&
                                                        task.task_payload?.quote_preparation_manual_required === true ? (
                                                          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
                                                            O orçamento não foi preparado automaticamente. Prepare-o manualmente.
                                                          </div>
                                                        ) : null}

                                                        <div className="mt-3 grid gap-3 md:grid-cols-2">
                                                          <InfoCard
                                                            label="Última mensagem do cliente"
                                                            value={
                                                              task.task_payload?.last_customer_message ||
                                                              "Sem mensagem registrada"
                                                            }
                                                          />
                                                          <InfoCard
                                                            label="Próximo passo"
                                                            value={
                                                              task.task_payload?.next_step ||
                                                              "Sem próximo passo registrado"
                                                            }
                                                          />
                                                        </div>

                                                        <div className="mt-3 text-xs text-zion-muted">
                                                          Atualizado em {formatDateTime(task.updated_at || task.created_at)}
                                                        </div>
                                                      </div>
                                                    ))}
                                                  </div>
                                                )}
                                              </section>
                      ) : null}

                    </div>
                  ) : null}

                  {activeDetailsTab === "pdfs" || (activeDetailsTab === "summary" && activeInformationSection === "financial") ? (
                    <div className="space-y-5 pt-5">
                      {activeDetailsTab === "summary" && activeInformationSection === "financial" ? (
                      <section className="rounded-2xl border border-zion-border bg-zion-surface p-5 shadow-sm">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <h2 className="text-base font-bold text-zion-ink">
                              Financeiro da oportunidade
                            </h2>
                            <p className="mt-1 text-xs leading-5 text-zion-muted">
                              Valores derivados somente do orçamento aceito vigente e do estado financeiro resolvido desta oportunidade.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={openPaymentModal}
                            disabled={
                              working ||
                              refreshing ||
                              simulatingCustomer ||
                              paymentSubmitting ||
                              !selectedOpportunity
                            }
                            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-zion-accent disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
                          >
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4 shrink-0"><path d="M3 5h17v14H3z M3 9h17 M15 12h6v4h-6z" /></svg>
<span>Abrir pagamento</span>
</button>
                        </div>

                        {acceptedQuoteSummary.status === "loading" || paymentLoading ? (
                          <div className="mt-4 rounded-xl bg-zion-canvas p-4 text-sm text-zion-muted ring-1 ring-zion-border">
                            Carregando dados financeiros...
                          </div>
                        ) : !paymentState || confirmedPaymentCents === null ? (
                          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                            Estado dos pagamentos indisponível. Nenhum saldo foi presumido.
                          </div>
                        ) : (
                          <div className="mt-4 space-y-3">
                            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                              <InfoCard executiveIcon="M6 2h8l4 4v16H6z M14 2v5h4 M9 14l2 2 4-4"
                                label="Orçamento aceito"
                                value={
                                  acceptedQuoteTotalCents === null
                                    ? "Valor aprovado indisponível"
                                    : acceptedQuoteSummary.quote?.title ||
                                  acceptedQuoteSummary.quote?.quote_number ||
                                  "Versao aceita vigente"
                                }
                              />
                              <InfoCard executiveIcon="M3 5h18v14H3z M7 12h.01 M17 12h.01 M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"
                                label="Valor aprovado"
                                value={
                                  acceptedQuoteTotalCents === null
                                    ? "Indisponível"
                                    : formatCurrencyBRL(acceptedQuoteTotalCents / 100)
                                }
                              />
                              <InfoCard executiveIcon="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M8 12l3 3 5-6"
                                label="Pagamentos confirmados"
                                value={formatCurrencyBRL(confirmedPaymentCents / 100)}
                              />
                              <InfoCard executiveIcon="M3 5h17v14H3z M3 9h17 M15 12h6v4h-6z"
                                label="Saldo restante"
                                value={
                                  paymentBalanceCents === null
                                    ? "Indisponível: sem valor aprovado confiável"
                                    : paymentHasValueDivergence
                                    ? `Divergencia de ${formatCurrencyBRL(Math.abs(paymentBalanceCents || 0) / 100)}`
                                    : formatCurrencyBRL((paymentBalanceCents || 0) / 100)
                                }
                              />
                            </div>

                            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                              <InfoCard executiveIcon="M3 12h4l3-7 4 14 3-7h4" label="Situação financeira" value={paymentSituation} />
                              <InfoCard executiveIcon="M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5 M12 7v5l4 2"
                                label="Histórico financeiro"
                                value={`${paymentHistory.length} registro(s) no historico financeiro`}
                              />
                            </div>

                            {acceptedQuoteTotalCents === null ? (
                              <div className="flex min-w-0 items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0"><path d="M12 3L2 21h20L12 3z M12 9v5 M12 17h.01" /></svg>

                                Pagamentos confirmados disponíveis, mas não há orçamento aceito vigente comprovado para calcular o saldo.
                              </div>
                            ) : null}

                            {paymentHasValueDivergence ? (
                              <div className="flex min-w-0 items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0"><path d="M12 3L2 21h20L12 3z M12 9v5 M12 17h.01" /></svg>

                                Os pagamentos confirmados superam o valor do orçamento aceito vigente. Revise a divergência comercial; o saldo não foi tratado como dívida negativa.
                              </div>
                            ) : null}

                            <div className="min-w-0 rounded-xl border border-zion-border bg-zion-surface p-4 shadow-sm">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <h3 className="flex items-center gap-2 text-sm font-bold text-zion-ink">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-zion-accent"><path d="M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5 M12 7v5l4 2" /></svg>

                                    Histórico detalhado
                                  </h3>
                                  <p className="mt-1 text-xs text-zion-muted">
                                    Recebimentos, estornos e eventos de quitação deste ciclo da oportunidade.
                                  </p>
                                </div>
                                <span className="text-xs font-semibold text-zion-muted">
                                  {paymentHistory.length} registro(s)
                                </span>
                              </div>

                              {paymentHistory.length === 0 ? (
                                <div className="mt-3 flex min-w-0 items-center gap-3 rounded-xl border border-zion-border bg-zion-canvas p-3 text-sm leading-5 text-zion-muted">
<span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-zion-selected text-zion-accent"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-[18px] w-[18px] shrink-0"><path d="M5 3h14v18l-3-2-4 2-4-2-3 2V3z M8 8h8 M8 12h8 M8 16h5" /></svg></span>

                                  Nenhum evento financeiro registrado neste ciclo.
                                </div>
                              ) : (
                                <div className="mt-3 space-y-2">
                                  {paymentHistory.map((event) => {
                                    const isSettlement = event.eventKind === "settlement";
                                    const isReversal = event.eventType === "reversal";
                                    const title = isSettlement
                                      ? event.settlementState === "satisfied"
                                        ? "Quitacao confirmada"
                                        : "Quitacao reaberta"
                                      : isReversal
                                        ? "Estorno de pagamento"
                                        : "Pagamento confirmado";

                                    return (
                                      <div
                                        key={`${event.eventKind}:${event.id}`}
                                        className="rounded-xl bg-zion-surface p-3 ring-1 ring-zion-border"
                                      >
                                        <div className="flex flex-wrap items-start justify-between gap-2">
                                          <div>
                                            <div className="text-sm font-semibold text-zion-ink">
                                              {title}
                                            </div>
                                            <div className="mt-1 text-xs text-zion-muted">
                                              {formatDateTime(event.createdAt)}
                                            </div>
                                          </div>
                                          <div className="text-sm font-bold text-zion-ink">
                                            {event.amountCents === null
                                              ? "Sem valor"
                                              : `${isReversal ? "-" : ""}${formatCurrencyBRL(event.amountCents / 100)}`}
                                          </div>
                                        </div>

                                        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zion-muted">
                                          {!isSettlement ? (
                                            <span>Forma: {event.paymentMethod || "Nao informado"}</span>
                                          ) : null}
                                          {!isSettlement ? (
                                            <span>Classificacao: {formatPaymentKindLabel(event.paymentKind)}</span>
                                          ) : null}
                                          {event.source ? <span>Origem: {event.source}</span> : null}
                                          {event.reasonCode ? <span>Motivo: {event.reasonCode}</span> : null}
                                        </div>

                                        {event.reversedPaymentEventId ? (
                                          <div className="mt-2 text-xs text-amber-700">
                                            Ajuste vinculado ao evento {event.reversedPaymentEventId}.
                                          </div>
                                        ) : null}
                                        {event.notes ? (
                                          <div className="mt-2 text-xs leading-5 text-zion-muted">
                                            Observacao: {event.notes}
                                          </div>
                                        ) : null}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </section>
                      ) : null}

                      {activeDetailsTab === "pdfs" ? (
                        <>

                      <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-zion-border bg-zion-surface p-1.5 shadow-sm">
                        <button aria-pressed={activeGeneratedPdfTab === "quotes"}
                          type="button"
                          onClick={() => setActiveGeneratedPdfTab("quotes")}
                          className={`inline-flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-zion-accent sm:min-h-9 ${activeGeneratedPdfTab === "quotes" ? "border-zion-accent/40 bg-zion-selected text-zion-primary" : "border-transparent bg-transparent text-zion-ink hover:bg-zion-canvas"}`}
                        >
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4 shrink-0 text-zion-accent"><path d="M6 2h8l4 4v16H6z M14 2v5h4 M9 13h6 M9 17h6" /></svg>

                          {`Orçamentos (${generatedQuotes.length})`}
                        </button>

                        <button aria-pressed={activeGeneratedPdfTab === "contracts"}
                          type="button"
                          onClick={() => setActiveGeneratedPdfTab("contracts")}
                          className={`inline-flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-zion-accent sm:min-h-9 ${activeGeneratedPdfTab === "contracts" ? "border-zion-accent/40 bg-zion-selected text-zion-primary" : "border-transparent bg-transparent text-zion-ink hover:bg-zion-canvas"}`}
                        >
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4 shrink-0 text-zion-accent"><path d="M6 2h8l4 4v16H6z M14 2v5h4 M9 14l2 2 4-4" /></svg>

                          {`Contratos (${generatedContracts.length})`}
                        </button>
                      </div>

                      {activeGeneratedPdfTab === "quotes" ? (
                        <div>
                          <div className="text-sm font-semibold text-zion-ink">
                            Orçamentos
                          </div>
                          <div className="mt-1 text-xs text-zion-muted">
                            PDFs de orçamento gerados para este lead.
                          </div>

                          {generatedQuotesError ? (
                            <div className="mt-3 rounded-2xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-600/20">
                              {generatedQuotesError}
                            </div>
                          ) : null}

                          {quoteActionError ? (
                            <div className="mt-3 rounded-2xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-600/20">
                              {quoteActionError}
                            </div>
                          ) : null}

                          {quoteActionSuccess ? (
                            <div className="mt-3 rounded-2xl bg-emerald-50 p-3 text-sm text-emerald-800 ring-1 ring-emerald-600/20">
                              {quoteActionSuccess}
                            </div>
                          ) : null}

                          {generatedQuotesLoading ? (
                            <div className="mt-3 rounded-2xl bg-zion-canvas p-4 text-sm text-zion-muted ring-1 ring-zion-border">
                              Carregando orçamentos gerados...
                            </div>
                          ) : null}

                          {!generatedQuotesLoading && generatedQuotes.length === 0 ? (
                            <div className="mt-3 flex min-w-0 items-center gap-3 rounded-xl border border-zion-border bg-zion-canvas p-4 text-sm leading-5 text-zion-muted">
<span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-zion-selected text-zion-accent"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-5 w-5"><path d="M6 2h8l4 4v16H6z M14 2v5h4 M9 13h6 M9 17h6" /></svg></span>

                              {selectedDocumentOpportunityId
                                ? "Nenhum orçamento gerado ainda."
                                : "Nenhum orçamento livre para este cliente."}
                            </div>
                          ) : null}

                          {!generatedQuotesLoading && generatedQuotes.length > 0 ? (
                            <div className="mt-3 space-y-3">
                              {generatedQuotes.map((quote) => {
                                const normalizedStatus = String(quote.status || "")
                                  .trim()
                                  .toLowerCase();
                                const linkedContract = contractsByQuoteId[quote.id];
                                const currentProposalQuoteId = String(
                                  currentCommercialProposal?.current_quote_id || ""
                                ).trim();
                                const currentProposalQuoteVersionId = String(
                                  currentCommercialProposal?.current_quote_version_id || ""
                                ).trim();
                                const isCurrentCommercialProposal =
                                  currentCommercialProposal?.proposal_state === "available" &&
                                  currentProposalQuoteId === quote.id &&
                                  Boolean(currentProposalQuoteVersionId);
                                const exactContractKey = isCurrentCommercialProposal
                                  ? buildContractQuoteVersionKey(
                                      quote.id,
                                      currentProposalQuoteVersionId
                                    )
                                  : null;
                                const exactLinkedContract = exactContractKey
                                  ? contractsByQuoteVersionKey[exactContractKey]
                                  : null;
                                const hasPdf =
                                  Boolean(quote.current_version?.storage_bucket) &&
                                  Boolean(quote.current_version?.storage_path);
                                const isOpening = openingGeneratedQuoteId === quote.id;
                                const isActionLoading = quoteActionLoadingId === quote.id;
                                const isContractActionLoading = contractActionLoadingId === quote.id;
                                const isLoadingForEdit = loadingQuoteForEdit === quote.id;
                                const canApprove = quote.is_unlinked !== true && normalizedStatus === "pending_review";
                                const canSend = quote.is_unlinked !== true && normalizedStatus === "approved";
                                const wasSent = normalizedStatus === "sent";
                                const canCreateContract =
                                  hasLoadedGeneratedContracts &&
                                  (normalizedStatus === "approved" || normalizedStatus === "sent") &&
                                  isCurrentCommercialProposal &&
                                  !exactLinkedContract;
                                const canEditQuote = quote.human_edit_eligible === true
                                  ? Boolean(quote.current_version_id) || normalizedStatus === "draft" || normalizedStatus === "changes_requested"
                                  : quote.is_unlinked !== true && (normalizedStatus === "pending_review" ||
                                    normalizedStatus === "changes_requested" ||
                                    normalizedStatus === "approved");
                                const canPrepareDraftPdf =
                                  quote.is_unlinked !== true &&
                                  normalizedStatus === "draft" &&
                                  !hasPdf &&
                                  quotePdfPreparationUncertainId !== quote.id;

                                return (
                                  <div
                                    key={quote.id}
                                    className="min-w-0 rounded-xl border border-zion-border bg-zion-surface p-4 shadow-sm"
                                  >
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                      <div className="min-w-0 flex-1 basis-[360px]">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="rounded-full bg-zion-primary px-3 py-1 text-xs font-semibold text-white">
                                            {quote.quote_number || "Sem número"}
                                          </span>
                                          <span className="rounded-full bg-zion-surface px-3 py-1 text-xs font-semibold text-zion-muted ring-1 ring-zion-border">
                                            {formatQuoteStatusLabel(quote.status)}{quote.is_unlinked ? " · Sem oportunidade" : ""}
                                          </span>
                                        </div>

                                        <div className="mt-3 text-sm font-semibold text-zion-ink">
                                          {quote.title || "Orçamento sem título"}
                                        </div>
                                        <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0 [&>*]:[overflow-wrap:anywhere]">
                                          <InfoCard executiveIcon="M3 5h18v14H3z M7 12h.01 M17 12h.01 M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"
                                            label="Valor total"
                                            value={formatCurrencyBRL((Number(quote.total_cents || 0) || 0) / 100)}
                                          />
                                          <InfoCard executiveIcon="M3 5h18v16H3z M7 3v4 M17 3v4 M3 10h18"
                                            label="Criado em"
                                            value={formatDateTime(quote.created_at)}
                                          />
                                          <InfoCard executiveIcon="M6 2h8l4 4v16H6z M14 2v5h4 M9 13h6 M9 17h6"
                                            label="Arquivo PDF"
                                            value={
                                              quote.current_version?.original_filename ||
                                              "PDF ainda nao disponivel"
                                            }
                                          />
                                          <InfoCard executiveIcon="M5 3h14l2 10v7H3v-7z M3 13h18 M7 17h.01 M11 17h.01"
                                            label="Tamanho"
                                            value={
                                              typeof quote.current_version?.size_bytes === "number"
                                                ? formatFileSize(quote.current_version.size_bytes)
                                                : "Sem tamanho registrado"
                                            }
                                          />
                                        </div>
                                      </div>

                                      <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
                                        {canPrepareDraftPdf ? (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void prepareDraftQuoteForReview(quote.id, quote.status)
                                            }
                                            disabled={isActionLoading}
                                            className="rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-amber-700 disabled:cursor-not-allowed disabled:bg-amber-200 disabled:text-amber-700"
                                          >
                                            {isActionLoading && quoteActionLoadingType === "generate_pdf"
                                              ? "Preparando..."
                                              : "Preparar PDF para revisão"}
                                          </button>
                                        ) : null}

                                        {canEditQuote ? (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void loadQuoteForEdit(
                                                quote.id,
                                                quote.quote_number,
                                                quote.status
                                              )
                                            }
                                            disabled={isLoadingForEdit || isActionLoading}
                                            className="rounded-xl bg-zion-surface px-3.5 py-2 text-xs font-semibold text-zion-ink shadow-sm ring-1 ring-zion-border hover:bg-zion-selected disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400"
                                          >
                                            {isLoadingForEdit
                                              ? "Carregando..."
                                              : "Editar orçamento"}
                                          </button>
                                        ) : null}

                                        {canApprove ? (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void approveGeneratedQuote(
                                                quote.id,
                                                quote.status,
                                                quote.current_version?.id ||
                                                  quote.current_version_id
                                              )
                                            }
                                            disabled={isActionLoading}
                                            className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-200 disabled:text-emerald-700"
                                          >
                                            {isActionLoading && quoteActionLoadingType === "approve"
                                              ? "Aprovando..."
                                              : "Aprovar"}
                                          </button>
                                        ) : null}

                                        {canSend ? (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void sendGeneratedQuoteToCustomer(
                                                quote.id,
                                                quote.current_version_id,
                                                quote.status
                                              )
                                            }
                                            disabled={isActionLoading}
                                            className="rounded-xl bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-110 disabled:cursor-not-allowed disabled:bg-none disabled:bg-blue-200 disabled:text-blue-700"
                                          >
                                            {isActionLoading && quoteActionLoadingType === "send"
                                              ? "Enviando..."
                                              : "Enviar ao cliente"}
                                          </button>
                                        ) : null}

                                        {wasSent ? (
                                          <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-600/20">
                                            Enviado ao cliente
                                          </span>
                                        ) : null}

                                        {linkedContract ? (
                                          <span className="rounded-full bg-sky-100 px-3 py-1 text-xs font-semibold text-sky-800 ring-1 ring-sky-600/20">
                                            Contrato vinculado
                                          </span>
                                        ) : null}

                                        {canCreateContract ? (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void createContractFromQuote(
                                                quote.id,
                                                currentProposalQuoteVersionId
                                              )
                                            }
                                            disabled={isContractActionLoading}
                                            className="rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-sky-700 disabled:cursor-not-allowed disabled:bg-sky-200 disabled:text-sky-700"
                                          >
                                            {isContractActionLoading &&
                                            contractActionLoadingType === "create"
                                              ? "Criando..."
                                              : "Gerar contrato"}
                                          </button>
                                        ) : null}

                                        <button
                                          type="button"
                                          onClick={() => void openGeneratedQuotePdf(quote.id)}
                                          disabled={!hasPdf || isOpening}
                                          className="rounded-xl bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-90 disabled:cursor-not-allowed disabled:bg-none disabled:bg-gray-200 disabled:text-gray-500 disabled:opacity-100"
                                        >
                                          {isOpening ? "Abrindo..." : "Abrir PDF"}
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {activeGeneratedPdfTab === "contracts" ? (
                        <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(320px,360px)]">
                          <section className="min-w-0 rounded-xl border border-zion-border bg-zion-surface p-3 ring-1 ring-zion-border lg:sticky lg:top-0 lg:col-start-2 lg:row-start-1 lg:max-h-[calc(100dvh-8rem)] lg:self-start lg:overflow-y-auto shadow-sm">
                            <div className="flex items-center gap-2 text-sm font-bold text-zion-ink">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-5 w-5 shrink-0 text-zion-accent"><path d="M3 4h18v16H3z M7 9a2 2 0 1 0 4 0 2 2 0 0 0-4 0 M5 16c0-4 8-4 8 0 M15 9h4 M15 13h4" /></svg>

                              Dados do cliente
                            </div>

                            <ContractCustomerInfoList
                              items={[
                                { label: "Nome", value: lead.name?.trim() || "Nao informado" },
                                { label: "CPF", value: "Nao informado", help: "Ainda nao ha CPF disponivel no cadastro desta conversa." },
                                { label: "Telefone", value: lead.phone?.trim() || "Nao informado" },
                                {
                                  label: "Endereco",
                                  value: selectedRouteDestinationAddress || "Nao informado",
                                  help: selectedRouteDestinationAddress
                                    ? "Endereco registrado para atendimento."
                                    : "Nenhum endereco de atendimento foi identificado.",
                                },
                                { label: "Necessidade", value: needSummaryDisplay.value, help: needSummaryDisplay.help },
                                { label: "Produto de interesse", value: productReferenceDisplay.value, help: productReferenceDisplay.help },
                                { label: "Localizacao", value: locationTextDisplay.value, help: locationTextDisplay.help },
                                { label: "Preferencias", value: customerPreferencesDisplay.value, help: customerPreferencesDisplay.help },
                              ]}
                            />
                          </section>

                          <div className="min-w-0 lg:col-start-1 lg:row-start-1">
                          {contractPreview ? (
                            <section className="mb-4 overflow-hidden rounded-2xl border border-zion-border bg-zion-surface ring-1 ring-zion-border">
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zion-border px-4 py-3">
                                <div>
                                <div className="text-sm font-semibold text-zion-ink">
                                  {contractPreview.kind === "contract"
                                    ? "Contrato da oportunidade"
                                    : contractPreview.contractId === "template"
                                      ? "Modelo ativo da loja"
                                      : "Corrigir contrato enviado"}
                                </div>
                                <div className="text-xs text-zion-muted">
                                  {contractPreview.kind === "contract"
                                    ? "Visualizacao segura do documento especifico deste comprador."
                                    : contractPreview.kind === "correction"
                                      ? "Edite o texto historico deste contrato. O original permanece preservado."
                                      : "Texto editavel do modelo ativo da loja. Alteracoes ainda nao sao salvas."}
                                </div>
                                </div>

                              </div>
                               {contractPreview.kind === "template" ? (
                                 <ContractTemplateTextEditor
                                   key={documentScopeKey || "contract-template-editor"}
                                   leadId={leadId}
                                   commercialOpportunityId={selectedDocumentOpportunityId}
                                   onDraftStateChange={handleContractDraftStateChange}
                                 />
                               ) : contractPreview.kind === "correction" && contractTextCorrection ? (
                                 <ContractTemplateTextEditor
                                   key={`contract-correction-${contractTextCorrection.contractId}-${contractTextCorrection.expectedSentVersionId}`}
                                   leadId={leadId}
                                   commercialOpportunityId={selectedDocumentOpportunityId}
                                   correction={{
                                     contractId: contractTextCorrection.contractId,
                                     text: contractTextCorrection.text,
                                     originalFilename: contractTextCorrection.originalFilename,
                                     onSaveText: saveFullTextContractCorrection,
                                     onCancel: cancelFullTextContractCorrection,
                                   }}
                                 />
                               ) : (
                                 <iframe
                                   title={`Visualizacao do contrato ${contractPreview.contractId}`}
                                   src={contractPreview.signedUrl}
                                   className="h-[45dvh] min-h-[16rem] w-full min-w-0 bg-zion-canvas sm:h-[52vh] sm:min-h-[24rem]"
                                 />
                               )}
                               {preparedContractSend && preparedContractSend.contractId === contractPreview.contractId ? (
                                 <div className="border-t border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                                   <p className="font-semibold">Confira a versão materializada antes de confirmar.</p>
                                   <p className="mt-1 text-xs break-all">
                                     Versão: {preparedContractSend.contractVersionId} · SHA-256: {preparedContractSend.pdfSha256}
                                   </p>
                                   <p className="mt-1 text-xs">
                                     Draft {preparedContractSend.textProvenance.draftId} · revisão {preparedContractSend.textProvenance.revision} · hash textual {preparedContractSend.textProvenance.textSha256} · modelo {preparedContractSend.textProvenance.templateVersionId}.
                                   </p>
                                   <button
                                     type="button"
                                     onClick={() => void confirmPreparedTextContractSend()}
                                     disabled={Boolean(contractActionLoadingId)}
                                     className="mt-3 rounded-xl bg-amber-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-60"
                                   >
                                     {contractActionLoadingType === "approve" || contractActionLoadingType === "send"
                                       ? "Processando..."
                                       : "Confirmar envio desta versão"}
                                   </button>
                                 </div>
                               ) : null}
                            </section>
                          ) : (
                            <div className="mb-4 rounded-2xl border border-dashed border-zion-border bg-zion-canvas p-5 text-sm text-zion-muted">
                              {contractTemplateSourceLoading || generatedContractsLoading
                                ? "Carregando documento..."
                                : contractTemplateSource?.available && contractTemplateSource.signedUrl
                                  ? <>
                                       {contractTemplateSource.originalFilename || "O modelo ativo"} está em formato {contractTemplateSource.mimeType || "não visualizável no navegador"}.{" "}
                                      <a href={contractTemplateSource.signedUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-sky-700 underline">
                                         Abrir arquivo com URL temporaria
                                      </a>
                                    </>
                                  : "Nenhum documento disponível para esta oportunidade."}
                            </div>
                          )}
                          {contractTemplateSourceError ? (
                            <div className="mb-4 rounded-xl bg-red-100 p-3 text-xs text-red-800">
                              {contractTemplateSourceError}
                            </div>
                          ) : null}

                          <div className="text-sm font-semibold text-zion-ink">
                            Contratos
                          </div>
                          <div className="mt-1 text-xs text-zion-muted">
                            Contratos gerados para este lead e seus próximos passos operacionais.
                          </div>

                          {generatedContractsError ? (
                            <div className="mt-3 rounded-2xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-600/20">
                              {generatedContractsError}
                              {blockedContractPdf ? (
                                <a
                                  href={blockedContractPdf.signedUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="mt-2 inline-flex font-semibold underline"
                                >
                                  Abrir PDF em nova aba
                                </a>
                              ) : null}
                            </div>
                          ) : null}

                          {contractActionError ? (
                            <div className="mt-3 rounded-2xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-600/20">
                              {contractActionError}
                            </div>
                          ) : null}

                          {contractActionSuccess ? (
                            <div className="mt-3 rounded-2xl bg-emerald-50 p-3 text-sm text-emerald-800 ring-1 ring-emerald-600/20">
                              {contractActionSuccess}
                            </div>
                          ) : null}

                          {generatedContractsLoading ? (
                            <div className="mt-3 rounded-2xl bg-zion-canvas p-4 text-sm text-zion-muted ring-1 ring-zion-border">
                              Carregando contratos...
                            </div>
                          ) : null}

                          {!generatedContractsLoading && generatedContracts.length === 0 ? (
                            <div className="mt-3 min-w-0 space-y-2 rounded-xl border border-zion-border bg-zion-canvas p-4 text-sm leading-5 text-zion-muted">
<span className="flex h-10 w-10 items-center justify-center rounded-lg bg-zion-selected text-zion-accent"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-5 w-5"><path d="M6 2h8l4 4v16H6z M14 2v5h4 M9 14l2 2 4-4" /></svg></span>

                              {selectedDocumentOpportunityId ? (
                                <>
                                  <p>Nenhum contrato canônico gerado ainda.</p>
                                  <p className="mt-1 text-xs text-zion-muted">
                                    O contrato manual pode ser criado somente a partir de um rascunho salvo e válido.
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() => void handleContractSend(null)}
                                    disabled={
                                      Boolean(contractActionLoadingId) ||
                                      !contractDraftState?.ready ||
                                      !contractDraftState.draftId ||
                                      !contractDraftState.draftSha256 ||
                                      contractDraftState.changed === true ||
                                      contractDraftState.conflict === true
                                    }
                                    className="mt-3 rounded-xl bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-110 disabled:cursor-not-allowed disabled:bg-none disabled:bg-blue-200 disabled:text-blue-700"
                                  >
                                    {contractActionLoadingType === "create"
                                      ? "Criando..."
                                      : "Enviar"}
                                  </button>
                                </>
                              ) : "Selecione uma oportunidade para ver os contratos."}
                            </div>
                          ) : null}

                          {!generatedContractsLoading && generatedContracts.length > 0 ? (
                            <div className="mt-3 space-y-3">
                              {generatedContracts.map((contract) => {
                                const normalizedStatus = String(contract.status || "")
                                  .trim()
                                  .toLowerCase();
                                const hasCurrentVersion = Boolean(contract.current_version_id);
                                const hasSavedTextDraft = Boolean(
                                  contractDraftState?.ready && contractDraftState.revision,
                                );
                                const canTextContractAction =
                                  hasSavedTextDraft &&
                                  ["draft", "pending_review", "generated", "approved"].includes(normalizedStatus) &&
                                  (!hasCurrentVersion || normalizedStatus === "approved");
                                const isOpening = openingGeneratedContractId === contract.id;
                                const isActionLoading = contractActionLoadingId === contract.id;
                                const canGeneratePdf = !hasCurrentVersion && !hasSavedTextDraft;
                                const canApprove =
                                  (normalizedStatus === "pending_review" ||
                                    normalizedStatus === "draft") &&
                                  hasCurrentVersion;
                                const canSend = normalizedStatus === "approved" && !canTextContractAction;
                                const canRegisterCustomerAcceptance =
                                  normalizedStatus === "sent_to_customer";
                                const canCorrectBuyer =
                                  canRegisterCustomerAcceptance &&
                                  contract.manual_provenance?.source === "responsible_text_draft" &&
                                  contract.manual_provenance.created_via === "create_sales_contract_manual_by_system";
                                const canConfirmStore = normalizedStatus === "customer_signed";
                                const isCompleted = normalizedStatus === "completed";

                                return (
                                  <div
                                    key={contract.id}
                                    className="min-w-0 rounded-xl border border-zion-border bg-zion-surface p-4 shadow-sm"
                                  >
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                      <div className="min-w-0 flex-1 basis-[360px]">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="rounded-full bg-zion-primary px-3 py-1 text-xs font-semibold text-white">
                                            {contract.contract_number || "Sem número"}
                                          </span>
                                          <span className="rounded-full bg-zion-surface px-3 py-1 text-xs font-semibold text-zion-muted ring-1 ring-zion-border">
                                            {formatContractStatusLabel(contract.status)}
                                          </span>
                                        </div>

                                        <div className="mt-3 text-sm font-semibold text-zion-ink">
                                          {contract.title || "Contrato sem titulo"}
                                        </div>
                                        <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0 [&>*]:[overflow-wrap:anywhere]">
                                          <InfoCard executiveIcon="M3 5h18v14H3z M7 12h.01 M17 12h.01 M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"
                                            label="Valor total"
                                            value={formatCurrencyBRL((Number(contract.total_cents || 0) || 0) / 100)}
                                          />
                                          <InfoCard executiveIcon="M3 5h18v16H3z M7 3v4 M17 3v4 M3 10h18"
                                            label="Criado em"
                                            value={formatDateTime(contract.created_at)}
                                          />
                                          <InfoCard executiveIcon="M22 2L9 15 M22 2l-7 20-6-7-7-6z"
                                            label="Enviado em"
                                            value={formatDateTime(contract.sent_at)}
                                          />
                                          <InfoCard executiveIcon="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M8 12l3 3 5-6"
                                            label="Aceite do cliente"
                                            value={formatDateTime(contract.customer_signed_at)}
                                          />
                                          <InfoCard executiveIcon="M4 4h16v16H4z M8 12l3 3 5-6"
                                            label="Conclusão"
                                            value={formatDateTime(contract.completed_at)}
                                          />
                                          <InfoCard executiveIcon="M8 3h8l4 4v14H8z M16 3v5h4 M4 6v12 M11 12h6"
                                            label="PDF atual"
                                            value={hasCurrentVersion
                                              ? `V${contract.current_version?.version_number ?? "?"} · ${formatContractStatusLabel(contract.current_version?.status || contract.status)}`
                                              : "PDF ainda não gerado"}
                                          />
                                          {hasCurrentVersion && contract.current_version ? (
                                            <>
                                              <InfoCard executiveIcon="M6 2h8l4 4v16H6z M14 2v5h4 M9 14h6 M12 11v6" label="Versão criada em" value={formatDateTime(contract.current_version.created_at)} />
                                              <InfoCard executiveIcon="M6 2h8l4 4v16H6z M14 2v5h4 M9 14l2 2 4-4" label="Versão aprovada em" value={formatDateTime(contract.current_version.approved_at)} />
                                              <InfoCard executiveIcon="M3 4h18v16H3z M3 5l9 8 9-8" label="Versão enviada em" value={formatDateTime(contract.current_version.sent_at || contract.sent_at)} />
                                              <InfoCard executiveIcon="M9 3L6 21 M18 3l-3 18 M3 9h18 M2 15h18" label="Identificador da versão" value={contract.current_version.id} />
                                            </>
                                          ) : null}
                                        </div>
                                      </div>

                                      <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
                                        {canTextContractAction && contractTemplateSource ? (
                                          <button
                                            type="button"
                                            onClick={() => openContractTextEditor(contract.id)}
                                            disabled={isActionLoading}
                                            className="rounded-xl bg-zion-surface px-3.5 py-2 text-xs font-semibold text-zion-ink shadow-sm ring-1 ring-zion-border hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-60"
                                          >
                                            Editar
                                          </button>
                                        ) : null}

                                        {canGeneratePdf ? (
                                          <button
                                            type="button"
                                            onClick={() => void generateContractPdf(contract.id)}
                                            disabled={isActionLoading}
                                            className="rounded-xl bg-zion-surface px-3.5 py-2 text-xs font-semibold text-zion-ink shadow-sm ring-1 ring-zion-border hover:bg-zion-selected disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400"
                                          >
                                            {isActionLoading &&
                                            contractActionLoadingType === "generate_pdf"
                                              ? "Gerando..."
                                              : "Gerar PDF"}
                                          </button>
                                        ) : null}

                                        {canApprove ? (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void approveGeneratedContract(
                                                contract.id,
                                                contract.status,
                                                contract.current_version_id,
                                              )
                                            }
                                            disabled={isActionLoading}
                                            className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-200 disabled:text-emerald-700"
                                          >
                                            {isActionLoading && contractActionLoadingType === "approve"
                                              ? "Aprovando..."
                                              : "Aprovar"}
                                          </button>
                                        ) : null}

                                        {canSend ? (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void sendGeneratedContractToCustomer(contract.id, contract.status)
                                            }
                                            disabled={isActionLoading}
                                            className="rounded-xl bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-110 disabled:cursor-not-allowed disabled:bg-none disabled:bg-blue-200 disabled:text-blue-700"
                                          >
                                            {isActionLoading && contractActionLoadingType === "send"
                                              ? "Enviando..."
                                              : "Enviar ao cliente"}
                                          </button>
                                        ) : null}

                                        {canCorrectBuyer ? (
                                          <button
                                            type="button"
                                            onClick={() => void openFullTextContractCorrection(contract)}
                                            disabled={isActionLoading || contractTextCorrectionLoading}
                                            className="rounded-xl bg-zion-surface px-3.5 py-2 text-xs font-semibold text-zion-ink shadow-sm ring-1 ring-zion-border hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-60"
                                          >
                                            {contractTextCorrectionLoading ? "Carregando..." : "Corrigir"}
                                          </button>
                                        ) : null}

                                        {canTextContractAction ? (
                                          <button
                                            type="button"
                                            onClick={() => void handleContractSend(contract)}
                                            disabled={isActionLoading || contractDraftState?.changed === true}
                                            className="rounded-xl bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-110 disabled:cursor-not-allowed disabled:bg-none disabled:bg-blue-200 disabled:text-blue-700"
                                          >
                                            {isActionLoading && contractActionLoadingType === "prepare_send"
                                              ? "Preparando..."
                                              : "Enviar"}
                                          </button>
                                        ) : null}

                                        {canRegisterCustomerAcceptance ? (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void registerCustomerContractAcceptance(contract.id)
                                            }
                                            disabled={isActionLoading}
                                            className="rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-amber-700 disabled:cursor-not-allowed disabled:bg-amber-200 disabled:text-amber-700"
                                          >
                                            {isActionLoading &&
                                            contractActionLoadingType === "customer_sign"
                                              ? "Registrando..."
                                              : "Registrar aceite do cliente"}
                                          </button>
                                        ) : null}

                                        {canConfirmStore ? (
                                          <button
                                            type="button"
                                            onClick={() => void confirmStoreContractSignature(contract.id)}
                                            disabled={isActionLoading}
                                            className="rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-sky-700 disabled:cursor-not-allowed disabled:bg-sky-200 disabled:text-sky-700"
                                          >
                                            {isActionLoading && contractActionLoadingType === "store_sign"
                                              ? "Confirmando..."
                                              : "Confirmar pela loja"}
                                          </button>
                                        ) : null}

                                        {isCompleted ? (
                                          <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-600/20">
                                            Concluído
                                          </span>
                                        ) : null}

                                        <button
                                          type="button"
                                          onClick={() =>
                                            void openGeneratedContractPdf(
                                              contract.id,
                                              generatedContracts,
                                              contract.current_version_id,
                                            )
                                          }
                                          disabled={!hasCurrentVersion || isOpening}
                                          className="rounded-xl bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-90 disabled:cursor-not-allowed disabled:bg-none disabled:bg-gray-200 disabled:text-gray-500 disabled:opacity-100"
                                        >
                                          {isOpening ? "Abrindo..." : "Abrir"}
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ) : null}
                        </div>
                        </div>
                      ) : null}
                        </>
                      ) : null}
                    </div>
                  ) : null}

                  {activeDetailsTab === "appointments" ? (
                    <div>
                      {appointments.length === 0 ? (
                        <div className="flex min-w-0 flex-col items-center justify-center gap-2 rounded-xl border border-zion-border bg-zion-canvas px-4 py-5 text-center">
<span className="flex h-12 w-12 items-center justify-center rounded-xl bg-zion-selected text-zion-accent">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-6 w-6"><path d="M3 5h18v16H3z M7 3v4 M17 3v4 M3 10h18 M8 14h3 M13 14h3" /></svg>
</span>
<div className="text-sm font-bold text-zion-primary">Nenhum compromisso registrado</div>
<p className="max-w-lg break-words text-sm leading-5 text-zion-muted">{"Ainda não existem compromissos registrados para este cliente."}</p>
</div>
                      ) : (
                        <div className="space-y-3">
                          {appointments.map((appointment) => (
                            (() => {
                              const appointmentRouteUrl = buildGoogleMapsDirectionsUrl({
                                origin: storeRouteOriginAddress,
                                destination: appointment.address_text,
                              });
                              return (
                            <div
                              key={appointment.id}
                              className="min-w-0 rounded-xl border border-zion-border bg-zion-surface p-4 shadow-sm"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div>
                                  <div className="text-sm font-semibold text-zion-ink flex min-w-0 items-center gap-2 break-words">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-zion-accent"><path d="M3 5h18v16H3z M7 3v4 M17 3v4 M3 10h18" /></svg>

                                    {formatAppointmentTypeLabel(appointment.appointment_type)}
                                  </div>
                                  <div className="mt-1 text-xs text-zion-muted">
                                    {formatAppointmentStatusLabel(appointment.status)}
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center justify-end gap-2 text-xs text-zion-muted">
                                  <span>
                                    {formatDateTime(appointment.scheduled_start || appointment.scheduled_end)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => openGoogleMapsRoute(storeRouteOriginAddress, appointment.address_text)}
                                    disabled={!appointmentRouteUrl}
                                    title={
                                      appointmentRouteUrl
                                        ? "Abrir rota no Google Maps"
                                        : "Cadastre o endereco da loja e o endereco do cliente para abrir a rota"
                                    }
                                    className="rounded-lg bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-3 py-1.5 text-[11px] font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:bg-none disabled:bg-gray-200 disabled:text-gray-500 disabled:opacity-100"
                                  >
                                    Rota
                                  </button>
                                </div>
                              </div>

                              <div className="mt-3 grid gap-3 md:grid-cols-2">
                                <InfoCard
                                  label="Endereço"
                                  value={appointment.address_text || "Sem endereco registrado"}
                                />
                                <InfoCard
                                  label="Observações"
                                  value={appointment.notes || "Sem observacoes registradas"}
                                />
                              </div>
                            </div>
                              );
                            })()
                          ))}
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {isPaymentModalOpen ? (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-0 sm:px-3 sm:py-3 lg:px-6 lg:py-5">
              <div className="flex h-dvh max-h-dvh w-full min-w-0 max-w-5xl flex-col overflow-hidden rounded-none bg-zion-surface shadow-2xl ring-1 ring-zion-border sm:h-auto sm:max-h-[92vh] sm:rounded-3xl">
                <div className="flex shrink-0 min-w-0 items-center justify-between gap-3 border-b border-zion-border bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-3 py-2.5 text-white sm:px-5">
                  <div className="flex min-w-0 flex-1 items-center gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/20"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-6 w-6"><path d="M3 5h17v14H3z M3 9h17 M15 12h6v4h-6z" /></svg></span><div>
                    <div className="sr-only">
                      Oportunidade comercial
                    </div>
                    <h2 className="break-words text-base font-bold leading-6 tracking-tight sm:text-lg">Pagamento</h2>
                    <div className="mt-0.5 break-words text-[13px] leading-[18px] text-white/85">
                      Registre apenas valores que foram confirmados pela loja.
                    </div>
                  </div></div>

                  <button
                    type="button"
                    onClick={closePaymentModal}
                    disabled={paymentSubmitting}
                    className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9 sm:px-3"
                  >
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-4 w-4 shrink-0"><path d="M6 6l12 12M18 6L6 18" /></svg>
<span>Fechar</span>
</button>
                </div>

                <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-3 sm:max-h-[80vh] sm:p-5 lg:p-7">
                  <div className="grid gap-5">
                    <div className="rounded-2xl border border-zion-border bg-zion-canvas p-4">
                      {paymentLoading ? (
                        <p className="text-sm text-zion-muted">
                          Carregando pagamento...
                        </p>
                      ) : paymentState ? (
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-zion-muted">
                              Valor confirmado
                            </div>
                            <div className="mt-1 text-lg font-bold text-zion-ink">
                              {formatCurrencyBRL(
                                paymentState.confirmedAmountCents / 100,
                              )}
                            </div>
                          </div>

                          <div>
                            <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-zion-muted">
                              Estado
                            </div>
                            <div className="mt-1 text-sm font-semibold text-zion-ink">
                              {paymentState.obligationSatisfied
                                ? "Quitado pela loja"
                                : paymentState.progressState === "in_progress"
                                  ? "Pagamento parcial"
                                  : paymentState.progressState === "not_started"
                                    ? "Nao iniciado"
                                    : paymentState.progressState}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <p className="text-sm text-zion-muted">
                          Estado do pagamento indisponível.
                        </p>
                      )}
                    </div>

                    <div className="grid min-w-0 grid-cols-1 gap-4 rounded-xl border border-zion-border bg-zion-surface p-4 shadow-sm sm:grid-cols-2">
<div className="flex min-w-0 items-center gap-2 text-sm font-bold text-zion-ink sm:col-span-2"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-5 w-5 shrink-0 text-zion-accent"><path d="M3 5h18v14H3z M3 10h18 M7 15h4" /></svg>
<span>Registrar pagamento</span></div>

                      <div className="min-w-0">
                        <label className="text-xs font-semibold text-zion-muted">
                          Valor confirmado
                        </label>
                        <div className="mt-1 flex items-center gap-2">
                          <span className="text-sm font-semibold text-zion-muted">
                            R$
                          </span>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={paymentAmountReais}
                            onChange={(event) =>
                              setPaymentAmountReais(event.target.value)
                            }
                            disabled={paymentSubmitting}
                            placeholder="0,00"
                            className="w-full rounded-xl border border-zion-border bg-zion-canvas px-3 py-2 text-base sm:text-sm text-zion-ink outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 disabled:bg-gray-100 min-w-0"
                          />
                        </div>
                      </div>

                      <div className="min-w-0">
                        <label className="text-xs font-semibold text-zion-muted">
                          Forma de pagamento
                        </label>
                        <input
                          type="text"
                          value={paymentMethod}
                          onChange={(event) =>
                            setPaymentMethod(event.target.value)
                          }
                          disabled={paymentSubmitting}
                          placeholder="Ex.: pix"
                          className="mt-1 w-full rounded-xl border border-zion-border bg-zion-canvas px-3 py-2 text-base sm:text-sm text-zion-ink outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 disabled:bg-gray-100 min-w-0"
                        />
                      </div>

                      <div className="min-w-0 sm:col-span-2">
                        <label className="text-xs font-semibold text-zion-muted">
                          Observações
                        </label>
                        <textarea
                          value={paymentNotes}
                          onChange={(event) =>
                            setPaymentNotes(event.target.value)
                          }
                          disabled={paymentSubmitting}
                          rows={3}
                          placeholder="Opcional"
                          className="mt-1 w-full resize-none rounded-xl border border-zion-border bg-zion-canvas px-3 py-2 text-base sm:text-sm text-zion-ink outline-none focus:border-zion-accent focus:ring-2 focus:ring-zion-accent/15 disabled:bg-gray-100 min-w-0"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          void submitSelectedOpportunityPaymentAction(
                            "confirm_payment",
                          )
                        }
                        disabled={
                          paymentSubmitting ||
                          paymentLoading ||
                          !selectedOpportunity
                        }
                                    className="rounded-xl bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 sm:col-span-2"
                      >
                        {paymentSubmitting
                          ? "Salvando..."
                          : "Registrar pagamento confirmado"}
                      </button>
                    </div>

                    {paymentState?.obligationSatisfied ? (
                      <div className="rounded-2xl border border-zion-border p-4">
                        <div className="text-sm font-semibold text-zion-ink">
                          Pagamento quitado
                        </div>
                        <p className="mt-1 text-xs leading-5 text-zion-muted">
                          A loja confirmou que a obrigação de pagamento foi
                          satisfeita.
                        </p>

                        <button
                          type="button"
                          onClick={() =>
                            void submitSelectedOpportunityPaymentAction("reopen")
                          }
                          disabled={paymentSubmitting || paymentLoading}
                          className="mt-3 rounded-xl bg-zion-surface px-4 py-2.5 text-sm font-semibold text-zion-ink ring-1 ring-zion-border hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Reabrir obrigação de pagamento
                        </button>
                      </div>
                    ) : (
                      <div className="rounded-2xl border border-zion-border p-4">
                        <div className="text-sm font-semibold text-zion-ink flex items-center gap-2">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-5 w-5 shrink-0 text-zion-accent"><path d="M12 2l8 4v6c0 5-4 8-8 10-4-2-8-5-8-10V6z M8 12l3 3 5-6" /></svg>

                          Confirmação de quitação
                        </div>
                        <p className="mt-1 text-xs leading-5 text-zion-muted">
                          Use esta ação somente quando a loja tiver confirmado
                          que a obrigação de pagamento desta oportunidade foi
                          satisfeita.
                        </p>

                        <button
                          type="button"
                          onClick={() =>
                            void submitSelectedOpportunityPaymentAction("settle")
                          }
                          disabled={
                            paymentSubmitting ||
                            paymentLoading ||
                            !paymentState ||
                            paymentState.confirmedAmountCents <= 0
                          }
                          className="mt-3 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-gray-900 ring-1 ring-black/10 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Confirmar obrigação quitada
                        </button>
                      </div>
                    )}

                    {paymentError ? (
                      <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                        {paymentError}
                      </div>
                    ) : null}

                    {paymentSuccess ? (
                      <div className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-800">
                        {paymentSuccess}
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {manualQuoteSuccess &&
          manualQuoteSuccess.contextKey === manualQuoteContextKey &&
          !isQuoteModalOpen ? (
            <ManualQuoteSuccessPanel
              scope={manualQuoteSuccess.scope}
              quoteId={manualQuoteSuccess.quoteId}
              quoteVersionId={manualQuoteSuccess.quoteVersionId}
              onClose={() => setManualQuoteSuccess(null)}
              onAccepted={async (recipient) => {
                if (
                  recipient.kind === "lead" &&
                  recipient.leadId === leadId
                ) {
                  await fetchLeadConversationAndMessages({
                    silent: true,
                  });

                  if (
                    hasLoadedGeneratedQuotes ||
                    activeDetailsTab === "pdfs"
                  ) {
                    await fetchGeneratedQuotes({ silent: true });
                  }
                }
              }}
            />
          ) : null}

          {isQuoteModalOpen ? (
            <QuoteEditorModal
              isEditingQuote={isEditingQuote}
              humanQuoteEditView={humanQuoteEditView}
              editingQuoteNumber={editingQuoteNumber}
              isGeneratingManualQuote={isGeneratingManualQuote}
              closeQuoteModalAndReset={closeQuoteModalAndReset}
              quoteTitle={quoteTitle}
              setQuoteTitle={setQuoteTitle}
              quoteWarrantyTerms={quoteWarrantyTerms}
              setQuoteWarrantyTerms={setQuoteWarrantyTerms}
              quoteValidityDays={quoteValidityDays}
              setQuoteValidityDays={setQuoteValidityDays}
              quoteCustomerNotes={quoteCustomerNotes}
              setQuoteCustomerNotes={setQuoteCustomerNotes}
              quoteItems={quoteItems}
              removeQuoteItem={removeQuoteItem}
              updateQuoteItem={updateQuoteItem}
              addQuoteItem={addQuoteItem}
              quoteServiceOptionEnabled={quoteServiceOptionEnabled}
              quoteTechnicalServicesPolicy={quoteTechnicalServicesPolicy}
              applyCatalogPrefillToQuoteItem={applyCatalogPrefillToQuoteItem}
              quoteFormError={quoteFormError}
              quoteFormSuccess={quoteFormSuccess}
              quoteValidationMessage={quoteValidationMessage}
              quoteSubtotalReais={quoteSubtotalReais}
              quoteDiscountTotalReais={quoteDiscountTotalReais}
              quoteGlobalDiscountReais={quoteGlobalDiscountReais}
              quoteTotalReais={quoteTotalReais}
              canGenerateQuotePdf={canGenerateQuotePdf}
              catalogScope={
                lead?.organization_id && lead?.store_id
                  ? { organizationId: lead.organization_id, storeId: lead.store_id }
                  : null
              }
              onSubmit={isEditingQuote ? generateEditedQuoteVersion : generateManualQuotePdf}
              creationLinkSection={
                !isEditingQuote ? (
                        <div className="mb-4 grid gap-3 rounded-2xl border border-gray-200 bg-gray-50 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-gray-800">
                              {quoteCreationState.linkLead ? "Lead vinculado" : "Orçamento sem vínculo"}
                            </span>
                            <button
                              type="button"
                              disabled={isGeneratingManualQuote || !lead?.id || lead.id !== leadId || quoteCreationState.originLeadId !== leadId}
                              onClick={() => setQuoteCreationState((current) => ({
                                originLeadId: leadId, linkLead: !current.linkLead,
                                customerName: "", customerPhone: "",
                              }))}
                              className="rounded-xl border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-900 disabled:opacity-50"
                            >
                              {quoteCreationState.linkLead ? "Desvincular lead" : "Vincular lead ao orçamento"}
                            </button>
                          </div>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <label className="grid gap-1 text-xs font-semibold text-gray-600">
                              Nome do cliente (opcional)
                              <input
                                value={quoteCreationState.linkLead ? lead?.name || "" : quoteCreationState.customerName}
                                readOnly={quoteCreationState.linkLead}
                                disabled={isGeneratingManualQuote || quoteCreationState.originLeadId !== leadId}
                                onChange={(event) => setQuoteCreationState((current) => ({ ...current, customerName: event.target.value }))}
                                className="min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900"
                              />
                            </label>
                            <label className="grid gap-1 text-xs font-semibold text-gray-600">
                              Telefone (opcional)
                              <input
                                type="tel"
                                value={quoteCreationState.linkLead ? lead?.phone || "" : quoteCreationState.customerPhone}
                                readOnly={quoteCreationState.linkLead}
                                disabled={isGeneratingManualQuote || quoteCreationState.originLeadId !== leadId}
                                onChange={(event) => setQuoteCreationState((current) => ({ ...current, customerPhone: event.target.value }))}
                                className="min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900"
                              />
                            </label>
                          </div>
                        </div>
                      ) : null
              }
            />
          ) : null}

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div
              ref={messagesContainerRef}
              className="min-h-16 min-w-0 flex-1 overflow-y-auto overscroll-contain bg-zion-canvas px-3 py-3 [contain:size] sm:px-4 sm:py-4 lg:px-5"
            >
              {!conversation ? (
                <div className="rounded-2xl bg-zion-surface p-4 text-sm text-zion-muted ring-1 ring-zion-border">
                  Este lead ainda não possui conversa criada.
                </div>
              ) : messages.length === 0 ? (
                <div className="rounded-2xl bg-zion-surface p-4 text-sm text-zion-muted ring-1 ring-zion-border">
                  Nenhuma mensagem encontrada para esta conversa.
                </div>
              ) : (
                <div className="space-y-3">
                  {messages.map((message, index) => {
                    const dayLabel = formatMessageDay(message.created_at);
                    const previousDayLabel = index > 0
                      ? formatMessageDay(messages[index - 1].created_at)
                      : null;

                    return (
                      <div key={message.id}>
                        {dayLabel !== previousDayLabel ? (
                          <div
                            role="separator"
                            aria-label={"Mensagens de " + dayLabel}
                            className="flex justify-center py-1"
                          >
                            <span className="rounded-full bg-zion-surface px-3 py-1 text-xs font-medium text-zion-muted shadow-sm ring-1 ring-zion-border">
                              {dayLabel}
                            </span>
                          </div>
                        ) : null}
                        <div className="flex w-full">
                      <div
                        className={`min-w-0 max-w-[92%] break-words rounded-2xl px-3.5 py-2.5 text-sm shadow-sm sm:max-w-[82%] ${bubbleClass(
                          message
                        )}`}
                      >
                        {(() => {
                          const isCustomerLocationPhoto =
                            isCustomerLocationPhotoMessage(message);
                          const isCatalogProductPhoto =
                            isCatalogProductPhotoMessage(message);
                          const hasCatalogPreviewError =
                            imagePreviewErrors[message.id] === true;
                          const catalogMediaUrl = String(message.media_url || "").trim();
                          const attachmentKind = getAttachmentKind(message);
                          const inlinePrivateMediaKind = getInlinePrivateMediaKind(message);
                          const originalFileName = getOriginalFileName(message);
                          const mimeType = getMimeType(message);
                          const signedMedia = signedMediaByMessageId[message.id] || null;
                          const signedMediaError =
                            signedMediaErrorByMessageId[message.id] || null;
                          const isLoadingSignedMedia =
                            loadingSignedMediaByMessageId[message.id] === true;
                          const catalogPreviewUrl = /^https?:\/\//i.test(catalogMediaUrl)
                            ? catalogMediaUrl
                            : signedMedia?.signedUrl || null;
                          const shouldRenderInlinePrivateImage =
                            inlinePrivateMediaKind === "image" && !isCatalogProductPhoto;
                          const shouldRenderInlinePrivateAudio =
                            inlinePrivateMediaKind === "audio";
                          const shouldRenderInlinePrivateVideo =
                            inlinePrivateMediaKind === "video";
                          const shouldRenderAttachmentCard =
                            isStoredAttachmentMessage(message) &&
                            !isCatalogProductPhoto &&
                            !shouldRenderInlinePrivateImage &&
                            !shouldRenderInlinePrivateAudio &&
                            !shouldRenderInlinePrivateVideo;

                          return (
                            <>
                              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide opacity-60">
                                {formatSender(message)}
                              </div>

                              <div className="whitespace-pre-wrap break-words leading-5">
                                {getMessageDisplayContent(message)}
                              </div>

                              {shouldRenderInlinePrivateImage ? (
                                <div className="mt-3 max-w-full">
                                  {signedMedia?.signedUrl ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void openSignedAttachment(
                                          message,
                                          "Erro ao abrir a imagem com seguranca."
                                        )
                                      }
                                      className="block max-w-full overflow-hidden rounded-xl"
                                    >
                                      <img
                                        src={signedMedia.signedUrl}
                                        alt={message.content || originalFileName || "Imagem"}
                                        className="block h-auto max-h-[320px] w-full max-w-[320px] rounded-xl object-cover ring-1 ring-zion-border"
                                      />
                                    </button>
                                  ) : (
                                    <div className="rounded-xl bg-zion-surface/70 px-3 py-2 text-xs text-zion-muted ring-1 ring-zion-border">
                                      {signedMediaError
                                        ? "Nao foi possivel carregar a imagem."
                                        : isLoadingSignedMedia
                                          ? "Carregando imagem..."
                                          : "Preparando imagem..."}
                                    </div>
                                  )}

                                  {(originalFileName || mimeType) && !signedMediaError ? (
                                    <div className="mt-2 space-y-1 text-[11px] opacity-70">
                                      {originalFileName ? (
                                        <div className="break-words">{originalFileName}</div>
                                      ) : null}
                                      {mimeType ? <div className="break-words">{mimeType}</div> : null}
                                    </div>
                                  ) : null}

                                  <div className="mt-2 flex flex-wrap gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void openSignedAttachment(
                                          message,
                                          "Erro ao abrir a imagem com seguranca."
                                        )
                                      }
                                      disabled={isLoadingSignedMedia}
                                      className="rounded-lg border border-current/20 px-3 py-1.5 text-xs font-semibold opacity-90 transition hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                      {isLoadingSignedMedia ? "Abrindo..." : "Abrir foto"}
                                    </button>

                                    {signedMediaError ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void loadSignedMediaUrl(message, { forceRefresh: true }).catch(
                                            () => null
                                          )
                                        }
                                        disabled={isLoadingSignedMedia}
                                        className="rounded-lg border border-current/20 px-3 py-1.5 text-xs font-semibold opacity-90 transition hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-60"
                                      >
                                        {isLoadingSignedMedia ? "Carregando..." : "Tentar novamente"}
                                      </button>
                                    ) : null}
                                  </div>

                                  {signedMediaError ? (
                                    <div className="mt-2 text-[11px] text-red-600">
                                      {signedMediaError}
                                    </div>
                                  ) : null}
                                </div>
                              ) : null}

                              {shouldRenderAttachmentCard ? (
                                <div className="mt-2 rounded-xl bg-zion-surface/70 p-3 text-xs text-zion-ink ring-1 ring-zion-border">
                                  <div className="font-semibold">
                                    {getStoredAttachmentLabel(attachmentKind)}
                                  </div>
                                  <div className="mt-1 break-words text-zion-muted">
                                    {originalFileName || "Anexo salvo com seguranca"}
                                  </div>
                                  {mimeType ? (
                                    <div className="mt-1 break-words text-[11px] text-zion-muted">
                                      {getFriendlyMimeTypeLabel(mimeType)}
                                    </div>
                                  ) : null}

                                  <div className="mt-2 flex flex-wrap gap-2">
                                    {attachmentKind === "file" ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void openSignedAttachment(
                                            message,
                                            "Erro ao abrir o arquivo com seguranca."
                                          )
                                        }
                                        disabled={isLoadingSignedMedia}
                                        className="rounded-lg border border-zion-border bg-zion-surface px-3 py-1.5 text-xs font-semibold text-zion-ink transition hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-60"
                                      >
                                        {isLoadingSignedMedia ? "Abrindo..." : "Abrir arquivo"}
                                      </button>
                                    ) : null}
                                  </div>

                                  {signedMediaError ? (
                                    <div className="mt-2 text-[11px] text-red-600">
                                      {signedMediaError}
                                    </div>
                                  ) : null}
                                </div>
                              ) : null}

                              {shouldRenderInlinePrivateAudio ? (
                                <div className="mt-3 rounded-xl bg-zion-surface/70 p-3 text-xs text-zion-ink ring-1 ring-zion-border">
                                  <div className="font-semibold">Audio</div>
                                  <div className="mt-1 break-words text-zion-muted">
                                    {originalFileName || "Audio salvo com seguranca"}
                                  </div>
                                  {mimeType ? (
                                    <div className="mt-1 break-words text-[11px] text-zion-muted">
                                      {mimeType}
                                    </div>
                                  ) : null}

                                  <div className="mt-3">
                                    {signedMedia?.signedUrl ? (
                                      <audio
                                        controls
                                        preload="none"
                                        src={signedMedia.signedUrl}
                                        className="h-10 w-full max-w-[320px]"
                                      />
                                    ) : (
                                      <div className="rounded-xl bg-zion-surface px-3 py-2 text-[11px] text-zion-muted ring-1 ring-zion-border">
                                        {signedMediaError
                                          ? "Nao foi possivel carregar o audio."
                                          : isLoadingSignedMedia
                                            ? "Carregando audio..."
                                            : "Preparando audio..."}
                                      </div>
                                    )}
                                  </div>

                                  <div className="mt-2 flex flex-wrap gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void openSignedAttachment(
                                          message,
                                          "Erro ao abrir o audio com seguranca."
                                        )
                                      }
                                      disabled={isLoadingSignedMedia}
                                      className="rounded-lg border border-zion-border bg-zion-surface px-3 py-1.5 text-xs font-semibold text-zion-ink transition hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                      {isLoadingSignedMedia ? "Abrindo..." : "Abrir audio"}
                                    </button>

                                    {signedMediaError ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void loadSignedMediaUrl(message, { forceRefresh: true }).catch(
                                            () => null
                                          )
                                        }
                                        disabled={isLoadingSignedMedia}
                                        className="rounded-lg border border-zion-border bg-zion-surface px-3 py-1.5 text-xs font-semibold text-zion-ink transition hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-60"
                                      >
                                        {isLoadingSignedMedia ? "Carregando..." : "Tentar novamente"}
                                      </button>
                                    ) : null}
                                  </div>

                                  {signedMediaError ? (
                                    <div className="mt-2 text-[11px] text-red-600">
                                      {signedMediaError}
                                    </div>
                                  ) : null}
                                </div>
                              ) : null}

                              {shouldRenderInlinePrivateVideo ? (
                                <div className="mt-3 rounded-xl bg-zion-surface/70 p-3 text-xs text-zion-ink ring-1 ring-zion-border">
                                  <div className="font-semibold">Video</div>
                                  <div className="mt-1 break-words text-zion-muted">
                                    {originalFileName || "Video salvo com seguranca"}
                                  </div>
                                  {mimeType ? (
                                    <div className="mt-1 break-words text-[11px] text-zion-muted">
                                      {mimeType}
                                    </div>
                                  ) : null}

                                  <div className="mt-3 max-w-full">
                                    {signedMedia?.signedUrl ? (
                                      <video
                                        controls
                                        preload="metadata"
                                        src={signedMedia.signedUrl}
                                        className="block h-auto max-h-[240px] w-full max-w-[320px] rounded-xl ring-1 ring-zion-border"
                                      />
                                    ) : (
                                      <div className="rounded-xl bg-zion-surface px-3 py-2 text-[11px] text-zion-muted ring-1 ring-zion-border">
                                        {signedMediaError
                                          ? "Nao foi possivel carregar o video."
                                          : isLoadingSignedMedia
                                            ? "Carregando video..."
                                            : "Preparando video..."}
                                      </div>
                                    )}
                                  </div>

                                  <div className="mt-2 flex flex-wrap gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void openSignedAttachment(
                                          message,
                                          "Erro ao abrir o video com seguranca."
                                        )
                                      }
                                      disabled={isLoadingSignedMedia}
                                      className="rounded-lg border border-zion-border bg-zion-surface px-3 py-1.5 text-xs font-semibold text-zion-ink transition hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                      {isLoadingSignedMedia ? "Abrindo..." : "Abrir video"}
                                    </button>

                                    {signedMediaError ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void loadSignedMediaUrl(message, { forceRefresh: true }).catch(
                                            () => null
                                          )
                                        }
                                        disabled={isLoadingSignedMedia}
                                        className="rounded-lg border border-zion-border bg-zion-surface px-3 py-1.5 text-xs font-semibold text-zion-ink transition hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-60"
                                      >
                                        {isLoadingSignedMedia ? "Carregando..." : "Tentar novamente"}
                                      </button>
                                    ) : null}
                                  </div>

                                  {signedMediaError ? (
                                    <div className="mt-2 text-[11px] text-red-600">
                                      {signedMediaError}
                                    </div>
                                  ) : null}
                                </div>
                              ) : null}

                              {isCatalogProductPhoto ? (
                                <div className="mt-3 max-w-full">
                                  {!hasCatalogPreviewError && catalogPreviewUrl ? (
                                    <img
                                      src={catalogPreviewUrl}
                                      alt={message.content || "Foto de catalogo"}
                                      onError={() => handleCatalogPreviewError(message.id)}
                                      className="block h-auto max-h-[220px] w-full max-w-[320px] rounded-xl object-cover ring-1 ring-zion-border"
                                    />
                                  ) : (
                                    <div className="rounded-xl bg-black/5 px-3 py-2 text-xs text-zion-muted ring-1 ring-zion-border">
                                      {signedMediaError || (isLoadingSignedMedia ? "Carregando foto..." : "Preparando foto...")}
                                    </div>
                                  )}
                                </div>
                              ) : null}

                              {getMessageSecondaryContent(message) ? (
                                <div className="mt-2 whitespace-pre-wrap break-words text-xs opacity-80">
                                  {getMessageSecondaryContent(message)}
                                </div>
                              ) : null}

                              {isCustomerLocationPhoto && !shouldRenderInlinePrivateImage ? (
                                <div className="mt-3">
                                  <button
                                    type="button"
                                    onClick={() => void openCustomerLocationPhoto(message)}
                                    disabled={isLoadingSignedMedia}
                                    className="rounded-lg border border-current/20 px-3 py-1.5 text-xs font-semibold opacity-90 transition hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-60"
                                  >
                                    {isLoadingSignedMedia ? "Abrindo..." : "Ver foto"}
                                  </button>
                                </div>
                              ) : null}

                              {isCatalogProductPhoto ? (
                                <div className="mt-3">
                                  <button
                                    type="button"
                                    onClick={() => openCatalogProductPhoto(message)}
                                    disabled={isLoadingSignedMedia}
                                    className="rounded-lg border border-current/20 px-3 py-1.5 text-xs font-semibold opacity-90 transition hover:opacity-100 disabled:opacity-60"
                                  >
                                    {isLoadingSignedMedia ? "Carregando..." : "Abrir foto"}
                                  </button>
                                </div>
                              ) : null}

                              <div className="mt-1.5 text-right text-[11px] opacity-60">
                                {formatMessageTime(message.created_at)}
                              </div>
                            </>
                          );
                        })()}
                      </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <div ref={messagesEndRef} aria-hidden="true" />
            </div>

            {commitmentModalOpen ? (
              <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-3 sm:items-center">
                <div className="w-full max-w-lg rounded-2xl bg-zion-surface p-4 shadow-xl ring-1 ring-zion-border">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-zion-ink">
                        {commitmentEditingId ? "Alterar compromisso de resposta" : "Registrar compromisso de resposta"}
                      </h3>
                      <p className="mt-1 text-xs leading-5 text-zion-muted">
                        Registro manual. O sistema não interpreta mensagens nem libera a IA.
                      </p>
                    </div>
                    <button type="button" onClick={closeHumanResponseCommitmentModal} className="rounded-lg px-2 py-1 text-sm text-zion-muted hover:bg-zion-selected">Fechar</button>
                  </div>

                  {!commitmentEditingId ? (
                    <label className="mt-4 block text-xs font-semibold text-zion-muted">
                      Mensagem humana de origem
                      <select
                        value={commitmentSourceMessageId}
                        onChange={(event) => setCommitmentSourceMessageId(event.target.value)}
                        className="mt-1 w-full rounded-xl border border-zion-border bg-zion-surface px-3 py-2 text-sm font-normal text-zion-ink"
                      >
                        <option value="">Selecione uma mensagem enviada pelo painel</option>
                        {messages
                          .filter((message) => message.sender === "human" && message.direction === "outgoing" && message.metadata?.source === "panel")
                          .map((message) => (
                            <option key={message.id} value={message.id}>
                              {message.content?.slice(0, 80) || "Mensagem sem texto"} — {formatMessageTime(message.created_at)}
                            </option>
                          ))}
                      </select>
                    </label>
                  ) : null}

                  <label className="mt-3 block text-xs font-semibold text-zion-muted">
                    Responder até
                    <input type="datetime-local" value={commitmentDueAt} onChange={(event) => setCommitmentDueAt(event.target.value)} className="mt-1 w-full rounded-xl border border-zion-border px-3 py-2 text-sm font-normal text-zion-ink" />
                  </label>
                  <label className="mt-3 flex items-start gap-2 text-xs leading-5 text-zion-muted">
                    <input type="checkbox" checked={commitmentConfirmation} onChange={(event) => setCommitmentConfirmation(event.target.checked)} className="mt-1" />
                    Confirmo que este é um compromisso humano explícito de responder ao cliente neste prazo.
                  </label>
                  <div className="mt-4 flex justify-end gap-2">
                    <button type="button" onClick={closeHumanResponseCommitmentModal} className="rounded-xl px-3 py-2 text-sm font-semibold text-zion-muted ring-1 ring-zion-border">Cancelar</button>
                    <button type="button" onClick={() => void saveHumanResponseCommitment()} disabled={commitmentWorking || !commitmentDueAt || !commitmentConfirmation || (!commitmentEditingId && !commitmentSourceMessageId)} className="rounded-xl bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
                      {commitmentWorking ? "Salvando..." : commitmentEditingId ? "Salvar alteração" : "Registrar compromisso"}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            <div className={humanResponseCommitments.some((commitment) => commitment.status === "active") ? "mb-3 flex min-w-0 shrink-0 flex-wrap items-center gap-2" : "hidden"}>
              {humanResponseCommitments.filter((commitment) => commitment.status === "active").map((commitment) => (
                <span key={commitment.id} className="inline-flex items-center gap-1 rounded-xl bg-zion-canvas px-2 py-1 text-xs text-zion-muted ring-1 ring-zion-border">
                  Até {new Date(commitment.due_at).toLocaleString("pt-BR")}
                  <button type="button" onClick={() => openHumanResponseCommitmentModal(commitment)} className="font-semibold underline">Alterar</button>
                  <button type="button" onClick={() => void cancelHumanResponseCommitment(commitment)} className="font-semibold underline">Cancelar</button>
                </span>
              ))}
            </div>

            <div className="relative z-20 min-w-0 shrink-0 border-t border-zion-border bg-zion-surface px-2 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] sm:z-auto sm:px-4 sm:py-3 lg:px-5">
              <input
                ref={documentInputRef}
                type="file"
                accept={MANUAL_DOCUMENT_ACCEPT}
                onChange={(event) => handleManualAttachmentInputChange(event, "document")}
                className="hidden"
              />
              <input
                ref={mediaInputRef}
                type="file"
                accept={MANUAL_MEDIA_ACCEPT}
                onChange={(event) => handleManualAttachmentInputChange(event, "media")}
                className="hidden"
              />
              <input
                ref={audioInputRef}
                type="file"
                accept={MANUAL_AUDIO_ACCEPT}
                onChange={(event) => handleManualAttachmentInputChange(event, "audio")}
                className="hidden"
              />
              {manualPendingAttachment ? (
                <div className="mb-3 rounded-2xl bg-zion-canvas p-3 ring-1 ring-zion-border">
                  <div className="flex flex-wrap items-center gap-3">
                    {manualPendingAttachment.kind === "media" &&
                    manualPendingAttachment.previewUrl &&
                    manualPendingAttachment.mimeType.startsWith("image/") ? (
                      <img
                        src={manualPendingAttachment.previewUrl}
                        alt={manualPendingAttachment.fileName}
                        className="h-16 w-16 rounded-xl object-cover ring-1 ring-zion-border"
                      />
                    ) : manualPendingAttachment.kind === "media" &&
                      manualPendingAttachment.previewUrl &&
                      manualPendingAttachment.mimeType.startsWith("video/") ? (
                      <video
                        src={manualPendingAttachment.previewUrl}
                        muted
                        playsInline
                        preload="metadata"
                        aria-label={`Preview de ${manualPendingAttachment.fileName}`}
                        className="h-16 w-16 rounded-xl object-cover ring-1 ring-zion-border"
                      />
                    ) : (
                      <div className="flex h-16 w-16 flex-col items-center justify-center rounded-xl bg-zion-surface text-[10px] font-bold uppercase text-zion-muted ring-1 ring-zion-border">
                        <span>
                          {manualPendingAttachment.kind === "audio"
                            ? "ÁUDIO"
                            : manualPendingAttachment.kind === "document"
                              ? "DOC"
                              : "VÍDEO"}
                        </span>
                        <span className="mt-1 text-[9px] font-medium normal-case">
                          {manualPendingAttachment.mimeType.split("/")[1] || "arquivo"}
                        </span>
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="break-words text-sm font-semibold text-zion-ink">
                        {manualPendingAttachment.fileName}
                      </div>
                      <div className="mt-1 break-words text-xs text-zion-muted">
                        {manualPendingAttachment.kind === "audio"
                          ? "Áudio"
                          : manualPendingAttachment.kind === "document"
                            ? "Documento"
                            : manualPendingAttachment.mimeType.startsWith("video/")
                              ? "Vídeo"
                              : "Foto"}
                        {" • "}
                        {formatFileSize(manualPendingAttachment.size)}
                        {manualPendingAttachment.mimeType
                          ? ` • ${manualPendingAttachment.mimeType}`
                          : ""}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={cancelPendingManualAttachment}
                      disabled={working || uploadingManualAttachment}
                      className="rounded-lg bg-zion-surface px-3 py-2 text-xs font-semibold text-zion-ink ring-1 ring-zion-border hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : null}

              <CatalogProductComposerPicker
                open={catalogPickerOpen}
                onSelect={editingFactKey === "interested_product_reference" ? (product) => {
                  setEditingFactValue(product.name);
                  setCatalogPickerOpen(false);
                } : selectCatalogProduct}
                onClose={() => {
                  catalogPickerScopeRef.current = null;
                  setCatalogPickerOpen(false);
                }}
              />

              {selectedCatalogProduct && catalogSelectionCurrent ? (
                <div className="mb-3 flex flex-col gap-3 rounded-2xl bg-zion-canvas p-3 ring-1 ring-zion-border">
                  <div className="flex items-center gap-3">
                  {selectedCatalogProduct.previewUrl ? (
                    <img
                      src={selectedCatalogProduct.previewUrl}
                      alt={selectedCatalogProduct.name}
                      className="h-16 w-16 rounded-xl object-cover ring-1 ring-zion-border"
                    />
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-zion-ink">
                      {selectedCatalogProduct.name}
                    </div>
                    <div className="text-xs text-zion-muted">
                      {selectedCatalogProduct.sourceKind === "pool" ? "Piscina" : "Produto do catálogo"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={clearSelectedCatalogProduct}
                    disabled={working}
                    className="rounded-lg bg-zion-surface px-3 py-2 text-xs font-semibold text-zion-ink ring-1 ring-zion-border hover:bg-zion-selected disabled:opacity-50"
                  >
                    Remover produto
                  </button>
                  </div>

                  <textarea
                    aria-label="Mensagem comercial do produto"
                    value={selectedCatalogProduct.caption}
                    onChange={(event) =>
                      handleCatalogCaptionChange(event.target.value)
                    }
                    disabled={
                      working ||
                      simulatingCustomer ||
                      uploadingManualAttachment ||
                      !catalogSelectionCurrent
                    }
                    maxLength={CATALOG_COMMERCIAL_CAPTION_LIMIT}
                    rows={8}
                    className="w-full min-w-0 resize-y rounded-xl border border-zion-border bg-zion-surface p-3 text-sm leading-6 text-zion-ink outline-none focus:border-zion-accent disabled:opacity-50"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-zion-muted">
                      {selectedCatalogProduct.caption.length}/
                      {CATALOG_COMMERCIAL_CAPTION_LIMIT} caracteres
                    </span>

                    <button
                      type="button"
                      onClick={() => void sendMessage(true)}
                      disabled={!canSendMessage}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-4 py-3 text-sm font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {working ? (
                        "Enviando..."
                      ) : (
                        <>
                          <SendComposerIcon />
                          {selectedCatalogProduct.previewUrl ? "Enviar mensagem e foto" : "Enviar mensagem sem foto"}
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ) : null}


              <div className={
                selectedCatalogProduct
                  ? "hidden"
                  : "flex min-w-0 items-center gap-1.5 sm:gap-2"
              }>
                <button
                  type="button"
                  onClick={() => setAttachmentMenuOpen((current) => !current)}
                  disabled={!conversation || working || uploadingManualAttachment}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zion-surface text-zion-primary ring-1 ring-zion-border transition hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-50"
                  aria-label="Anexar arquivo"
                  title="Anexar arquivo"
                >
                  <PaperclipComposerIcon />
                </button>

                <button
                  type="button"
                  onClick={() => openHumanResponseCommitmentModal()}
                  disabled={!conversation || working || commitmentWorking}
                  className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zion-surface text-zion-primary ring-1 ring-zion-border transition hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-50"
                  aria-label="Registrar compromisso de resposta"
                  title="Registrar compromisso de resposta"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M19 10V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h5"/>
                    <path d="M7 2v4M15 2v4M3 9h16"/>
                    <circle cx="17" cy="17" r="5"/>
                    <path d="M17 14v3l2 1"/>
                  </svg>
                  {humanResponseCommitments.some((commitment) => commitment.status === "active") ? (
                    <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-gray-900 ring-2 ring-white" aria-hidden="true" />
                  ) : null}
                </button>

                {attachmentMenuOpen ? (
                  <div className="absolute bottom-full left-0 z-20 mb-2 flex w-56 max-w-[calc(100vw-2rem)] flex-col gap-1 rounded-2xl border border-zion-border bg-zion-surface p-2 shadow-lg ring-1 ring-zion-border">
                    <button
                      type="button"
                      onClick={() => {
                        setAttachmentMenuOpen(false);
                        mediaInputRef.current?.click();
                      }}
                      className="rounded-xl px-3 py-2 text-left text-sm font-semibold text-zion-ink hover:bg-zion-selected"
                    >
                      Foto/Vídeo
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAttachmentMenuOpen(false);
                        documentInputRef.current?.click();
                      }}
                      className="rounded-xl px-3 py-2 text-left text-sm font-semibold text-zion-ink hover:bg-zion-selected"
                    >
                      Documento
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAttachmentMenuOpen(false);
                        audioInputRef.current?.click();
                      }}
                      className="rounded-xl px-3 py-2 text-left text-sm font-semibold text-zion-ink hover:bg-zion-selected"
                    >
                      Áudio
                    </button>
                    <button
                      type="button"
                      onClick={openCatalogPicker}
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold text-zion-ink hover:bg-zion-selected"
                    >
                      <CatalogComposerIcon />
                      Produto do catálogo
                    </button>
                  </div>
                ) : null}

                <input
                  value={newMessage}
                  onChange={(e) => handleComposerTextChange(e.target.value)}
                  onKeyDown={handleInputKeyDown}
                  disabled={working || simulatingCustomer || uploadingManualAttachment || !conversation}
                  className="h-11 w-0 min-w-0 flex-1 rounded-full border border-zion-border bg-zion-canvas px-3 text-base outline-none focus:border-zion-accent disabled:cursor-not-allowed disabled:bg-gray-100 sm:px-4 sm:text-sm"
                  placeholder={
                    conversation
                      ? "Mensagem"
                      : "Este lead ainda nao possui conversa disponivel."
                  }
                />

                <button
                  type="button"
                  onClick={() =>
                    recordingAudio
                      ? stopManualAudioRecording()
                      : void startManualAudioRecording()
                  }
                  disabled={!conversation || working || uploadingManualAttachment}
                  className={`flex h-11 shrink-0 items-center justify-center gap-2 rounded-full px-3 text-sm font-semibold ring-1 ring-black/10 transition disabled:cursor-not-allowed disabled:opacity-50 ${
                    recordingAudio
                      ? "bg-red-600 text-white hover:bg-red-700"
                      : "bg-white text-gray-900 hover:bg-gray-50"
                  }`}
                  aria-label={recordingAudio ? "Parar gravacao" : "Gravar audio"}
                  title={recordingAudio ? "Parar gravacao" : "Gravar audio"}
                >
                  {recordingAudio ? (
                    <>
                      <StopRecordingComposerIcon />
                      <span>{formatRecordingDuration(recordingAudioSeconds)}</span>
                    </>
                  ) : (
                    <MicrophoneComposerIcon />
                  )}
                </button>

                <button
                  onClick={() => void sendMessage()}
                  disabled={!canSendMessage}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gray-700 text-white shadow-sm transition hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
                  aria-label="Enviar mensagem"
                  title="Enviar mensagem"
                >
                  {working || uploadingManualAttachment ? "..." : <SendComposerIcon />}
                </button>
              </div>
            </div>
          </div>
        </div>
        <details className="max-h-[min(32dvh,14rem)] min-w-0 shrink-0 overflow-y-auto overscroll-contain border-t border-zion-border bg-zion-surface px-3 py-2 sm:px-4 lg:px-5">
          <summary className="cursor-pointer break-words rounded-lg px-2 py-2 text-xs font-semibold text-zion-muted hover:bg-zion-canvas focus-visible:outline-2 focus-visible:outline-zion-accent">
            Área de testes — Simular mensagem do cliente
            {simulatedRecordingAudio ? " — Gravando áudio" : ""}
          </summary>
          <div className="min-w-0 px-2 pb-2 pt-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-zion-muted">
                Area de testes
              </div>
              <h2 className="mt-1 text-base font-bold text-zion-ink">
                Simular mensagem do cliente
              </h2>
              <p className="mt-1 text-xs text-zion-muted">
                Bloco temporario para testes do Pilar 10. No produto final, esta area deve sair da tela da loja.
              </p>
            </div>
          </div>

          <input
            ref={customerAttachmentInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/jpg,video/mp4,video/webm,video/quicktime,audio/mpeg,audio/mp4,audio/ogg,audio/webm,audio/wav,audio/x-wav,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation"
            onChange={(event) => {
              const file = event.target.files?.[0] || null;
              if (!file) {
                event.target.value = "";
                return;
              }

              handleAttachmentInputChange(
                event,
                customerAttachmentPurpose,
                inferCustomerAttachmentKind(file)
              );
            }}
            className="hidden"
          />

          <div className="mt-4 grid min-w-0 gap-3 md:grid-cols-[minmax(0,1fr)_220px]">
            <input
              value={simulatedCustomerMessage}
              onChange={(event) => setSimulatedCustomerMessage(event.target.value)}
              onKeyDown={handleSimulatedCustomerKeyDown}
              disabled={
                !conversation ||
                simulatingCustomer ||
                uploadingCustomerAttachment ||
                simulatedRecordingAudio
              }
              className="h-11 w-full min-w-0 rounded-xl border border-zion-border bg-zion-canvas px-4 text-base sm:text-sm outline-none focus:border-zion-accent disabled:cursor-not-allowed disabled:bg-gray-100"
              placeholder="Digite como se fosse o cliente"
            />

            <select
              value={customerAttachmentPurpose}
              onChange={(event) => setCustomerAttachmentPurpose(event.target.value)}
              disabled={
                !conversation ||
                simulatingCustomer ||
                uploadingCustomerAttachment ||
                simulatedRecordingAudio
              }
              className="h-11 w-full min-w-0 max-w-full rounded-xl border border-zion-border bg-zion-canvas px-3 text-base sm:text-sm outline-none focus:border-zion-accent disabled:cursor-not-allowed disabled:bg-gray-100"
            >
              <option value="customer_location_photo">Foto do local</option>
              <option value="customer_product_or_pool_photo">Foto de produto/piscina</option>
              <option value="payment_proof">Comprovante de pagamento</option>
              <option value="conversation_or_document_screenshot">Print/documento</option>
              <option value="unknown">Outro anexo</option>
            </select>
          </div>

          {simulatedPendingAttachment ? (
            <div className="mt-3 rounded-2xl bg-zion-canvas p-3 ring-1 ring-zion-border">
              <div className="flex flex-wrap items-center gap-3">
                {simulatedPendingAttachment.previewUrl ? (
                  <img
                    src={simulatedPendingAttachment.previewUrl}
                    alt={simulatedPendingAttachment.fileName}
                    className="h-14 w-14 rounded-xl object-cover ring-1 ring-zion-border"
                  />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-zion-surface text-xs font-bold text-zion-muted ring-1 ring-zion-border">
                    ANEXO
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="break-words text-sm font-semibold text-zion-ink">
                    {simulatedPendingAttachment.fileName}
                  </div>
                  <div className="mt-1 break-words text-xs text-zion-muted">
                    {formatFileSize(simulatedPendingAttachment.size)}
                    {simulatedPendingAttachment.mimeType
                      ? ` • ${simulatedPendingAttachment.mimeType}`
                      : ""}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={cancelPendingCustomerAttachment}
                  disabled={simulatingCustomer || uploadingCustomerAttachment}
                  className="rounded-lg bg-zion-surface px-3 py-2 text-xs font-semibold text-zion-ink ring-1 ring-zion-border hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() =>
                simulatedRecordingAudio
                  ? stopSimulatedCustomerAudioRecording()
                  : void startSimulatedCustomerAudioRecording()
              }
              disabled={!conversation || simulatingCustomer || uploadingCustomerAttachment}
              className={`flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl px-3 text-xs font-semibold ring-1 ring-black/10 transition disabled:cursor-not-allowed disabled:opacity-50 ${
                simulatedRecordingAudio
                  ? "bg-red-600 text-white hover:bg-red-700"
                  : "bg-white text-gray-900 hover:bg-gray-50"
              }`}
              aria-label={
                simulatedRecordingAudio
                  ? "Parar gravacao do cliente"
                  : "Gravar audio como cliente"
              }
              title={
                simulatedRecordingAudio
                  ? "Parar gravacao do cliente"
                  : "Gravar audio como cliente"
              }
            >
              {simulatedRecordingAudio ? (
                <>
                  <StopRecordingComposerIcon />
                  <span>{formatRecordingDuration(simulatedRecordingAudioSeconds)}</span>
                </>
              ) : (
                <MicrophoneComposerIcon />
              )}
            </button>

            <button
              type="button"
              onClick={() => customerAttachmentInputRef.current?.click()}
              disabled={!canSimulateCustomerAttachment}
              className="rounded-xl bg-zion-surface px-3.5 py-2 text-xs font-semibold text-zion-ink shadow-sm ring-1 ring-zion-border hover:bg-zion-selected disabled:cursor-not-allowed disabled:opacity-50"
            >
              Anexar como cliente
            </button>

            <button
              type="button"
              onClick={() => void submitSimulatedCustomerComposer()}
              disabled={!canSimulateCustomerMessage}
              className="rounded-xl bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {simulatingCustomer || uploadingCustomerAttachment ? "Enviando..." : "Simular cliente"}
            </button>
          </div>
          </div>
        </details>

        {editingFactKey && editingFactConfig ? (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4">
            <div className="w-full max-w-lg rounded-2xl bg-zion-surface p-5 shadow-2xl ring-1 ring-zion-border">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-zion-ink">Editar informação comercial</h2>
                  <p className="mt-1 text-xs leading-5 text-zion-muted">
                    O registro será confirmado pelo responsável e ficará no histórico da oportunidade.
                  </p>
                </div>
                <button type="button" onClick={closeEditingFact} disabled={editingFactWorking} className="rounded-lg px-2 py-1 text-sm text-zion-muted hover:bg-zion-selected disabled:opacity-50">Fechar</button>
              </div>

              {editingFactKey === "interested_product_reference" ? (
                <div className="mt-4">
                  <button type="button" onClick={() => setCatalogPickerOpen((current) => !current)} disabled={editingFactWorking} className="rounded-xl bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                    Selecionar produto do catálogo
                  </button>
                </div>
              ) : null}

              <label className="mt-4 block text-xs font-semibold text-zion-muted">
                {editingFactConfig.label}
                {editingFactConfig.kind === "boolean" ? (
                  <select
                    value={typeof editingFactValue === "boolean" ? String(editingFactValue) : ""}
                    onChange={(event) => setEditingFactValue(event.target.value === "true" ? true : event.target.value === "false" ? false : "")}
                    disabled={editingFactWorking}
                    className="mt-2 h-11 w-full rounded-xl border border-zion-border bg-zion-canvas px-3 text-sm font-normal outline-none focus:border-zion-accent"
                  >
                    <option value="">Selecione</option>
                    <option value="true">Sim</option>
                    <option value="false">Não</option>
                  </select>
                ) : (
                  <input
                    type={editingFactConfig.kind === "number" ? "number" : "text"}
                    min={editingFactConfig.kind === "number" ? "0" : undefined}
                    step={editingFactConfig.kind === "number" ? "any" : undefined}
                    value={String(editingFactValue)}
                    onChange={(event) => setEditingFactValue(event.target.value)}
                    readOnly={editingFactKey === "interested_product_reference"}
                    placeholder={editingFactKey === "interested_product_reference" ? "Selecione no catálogo" : undefined}
                    disabled={editingFactWorking}
                    className="mt-2 h-11 w-full rounded-xl border border-zion-border bg-zion-canvas px-3 text-sm font-normal outline-none focus:border-zion-accent"
                  />
                )}
              </label>

              {editingFactError ? <div className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">{editingFactError}</div> : null}
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" onClick={closeEditingFact} disabled={editingFactWorking} className="rounded-xl px-3 py-2 text-xs font-semibold text-zion-muted ring-1 ring-zion-border disabled:opacity-50">Cancelar</button>
                <button type="button" onClick={() => void saveEditingFact()} disabled={editingFactWorking} className="rounded-xl bg-[linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{editingFactWorking ? "Salvando..." : "Salvar informação"}</button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
