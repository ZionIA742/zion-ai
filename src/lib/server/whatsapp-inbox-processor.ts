import { randomUUID } from "crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  generateAndSaveAiSalesReply,
  type SalesAiWorkerClaimContext,
} from "@/lib/server/generate-and-save-ai-sales-reply";
import { isSalesAiConversationStatusEligible } from "@/lib/server/conversation-ai-sales-eligibility";
import { routeIncomingCustomerReplyToOperationalTask } from "@/lib/server/process-assistant-operational-tasks";
import {
  downloadAndStoreWhatsappInboundMedia,
  removeWhatsappInboundStoredMedia,
  type DownloadAndStoreWhatsappInboundMediaResult,
} from "@/lib/server/whatsapp-inbound-media";
import {
  recordPostTechnicalVisitResponsibleInbound,
} from "@/lib/server/post-technical-visit-followups";
import { runPostTechnicalVisitRuntime } from "@/lib/server/post-technical-visit-runtime";
import { routeResponsibleWhatsappToAssistant } from "@/lib/server/assistant/responsible-whatsapp-conversation";
import { cancelPendingAssistantPanelTemplateNotifications } from "@/lib/server/assistant/assistant-panel-whatsapp-sync";
import {
  loadCanonicalActivePrimaryStoreResponsible,
  normalizeResponsibleWhatsappDestination,
} from "@/lib/server/store-responsibles";
import { classifyIncomingMediaMessage } from "@/lib/server/media-classification";
import { transcribeCustomerAudioFromStorage } from "@/lib/server/transcribe-customer-audio";
import { ingestCommercialConversationFactsFromMessage } from "@/lib/server/ingest-commercial-conversation-facts";
import {
  markAudioRetentionEligibleBySystem,
  resolveAudioFactExtractionStatus,
} from "@/lib/server/audio-retention-eligibility";
import { analyzeCustomerLocationPhotoFromStorage } from "@/lib/server/analyze-customer-location-photo";
import { decideQuoteApprovalFromPersistedInbound } from "@/lib/server/sales-quotes/quote-approval-decision";
import { tryHandlePaymentProofDecision } from "@/lib/server/assistant/payment-proof-decision";
import {
  resolveReceivedContractDocumentDecision,
  tryHandleReceivedContractDocumentDecision,
} from "@/lib/server/assistant/received-contract-document-decision";
import {
  registerReceivedContractDocumentEvidence,
  type ReceivedContractDocumentEvidencePersistence,
} from "@/lib/server/sales-contracts/received-contract-document-evidence";
import { pushAssistantReceivedContractDocumentMessage } from "@/lib/server/assistant/document-review-messages";
import { enqueueReceivedContractDocumentAcknowledgement } from "@/lib/server/assistant/received-contract-document-acknowledgement";
import { formatSalesAiProcessingError } from "@/lib/server/sales-ai-error-diagnostics";
import {
  classifyCustomerMediaForPayment,
  detectCustomerCancellationRequest,
  isCustomerCancellationReasonRefusal,
  renderCancellationReasonQuestion,
  renderPaymentProofClarificationQuestion,
} from "@/lib/server/assistant/customer-commercial-intents";
import {
  CANCELLATION_REQUEST_SOURCE,
  PAYMENT_PROOF_SOURCE,
  enqueueCustomerCommercialAlert,
} from "@/lib/server/assistant/customer-commercial-notifications";
import {
  enqueuePersistedSalesAiFailureAlerts,
  enqueueSalesAiFailureOperationalAlert,
} from "@/lib/server/sales-ai-failure-operational-alert";
import {
  assertWorkerClaimActiveBySystem,
  claimWhatsappInboxEventsBySystem,
  finalizeWorkerTaskBySystem,
  WORKER_MAX_ATTEMPTS,
} from "@/lib/server/whatsapp-worker-claims";

type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json }
  | Json[];

type InboxRow = {
  id: string;
  organization_id: string;
  store_id: string;
  provider: string | null;
  external_event_id: string;
  payload: Json;
  received_at: string | null;
  processed_at: string | null;
  processing_error: string | null;
  claim_token?: string | null;
  claim_expires_at?: string | null;
  attempt_count?: number | null;
};

const RETRYABLE_AI_INBOX_ERROR_PREFIX = "sales_ai_retryable:";
const FINAL_AI_INBOX_ERROR_PREFIX = "sales_ai_failed_final:";

async function registerReceivedContractDocumentEvidenceSafely(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  sourceMessageId: string;
  leadId?: string | null;
  customerMessage?: string | null;
}): Promise<ReceivedContractDocumentEvidencePersistence | null> {
  let persisted: ReceivedContractDocumentEvidencePersistence | null = null;
  try {
    persisted = await registerReceivedContractDocumentEvidence(args);
    if (persisted.outcome === "not_contract_related" || !persisted.record) return persisted;

    let customerName: string | null = null;
    if (args.leadId) {
      try {
        const { data: lead, error } = await args.supabase
          .from("leads")
          .select("id, name")
          .eq("id", args.leadId)
          .eq("organization_id", args.organizationId)
          .eq("store_id", args.storeId)
          .maybeSingle();
        if (error) throw new Error(`Falha ao carregar cliente da evidencia documental: ${error.message}`);
        customerName = typeof lead?.name === "string" ? lead.name.trim() || null : null;
      } catch (error) {
        console.warn("[whatsapp_inbound] nome do cliente da evidencia indisponivel:", error);
      }
    }

    await pushAssistantReceivedContractDocumentMessage({
      supabase: args.supabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      sourceMessageId: persisted.record.sourceMessageId,
      customerName,
      customerMessage: args.customerMessage,
      relatedLeadId: args.leadId,
      relatedConversationId: persisted.record.conversationId,
      contractId: persisted.record.contractId,
      contractVersionId: persisted.record.contractVersionId,
      receivedDocument: {
        storageBucket: persisted.record.receivedDocument.storageBucket,
        storagePath: persisted.record.receivedDocument.storagePath,
        mimeType: persisted.record.receivedDocument.mimeType,
        originalFileName: persisted.record.receivedDocument.originalFileName,
        sha256: persisted.record.receivedDocument.sha256,
      },
      identificationStatus: persisted.record.identificationStatus,
      identificationReason: persisted.record.identificationReason,
      forwardToResponsible: true,
    });
    if (persisted.record.conversationId && persisted.record.sourceMessageId) {
      await enqueueReceivedContractDocumentAcknowledgement({
        supabase: args.supabase,
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: persisted.record.conversationId,
        sourceMessageId: persisted.record.sourceMessageId,
        customerName,
      });
    }
    return persisted;
  } catch (error) {
    console.warn("[whatsapp_inbound] received contract document evidence skipped:", error);
    if (persisted) throw error;
    return persisted;
  }
}

export function shouldSkipAiSalesReplyForReceivedContractDocument(
  persistence: ReceivedContractDocumentEvidencePersistence | null,
) {
  return Boolean(persistence && persistence.outcome !== "not_contract_related" && persistence.record);
}

type LeadRow = {
  id: string;
  organization_id: string;
  store_id: string | null;
  name: string | null;
  phone: string | null;
  created_at: string | null;
  updated_at: string | null;
};

type ConversationRow = {
  id: string;
  organization_id: string;
  lead_id: string;
  status: string | null;
  is_human_active?: boolean | null;
  last_message_at: string | null;
  created_at: string | null;
};

type ConversationAiWindowStateRow = {
  conversation_id: string;
  next_resume_at: string | null;
};

type MessageRow = {
  id: string;
  conversation_id: string;
  lead_id: string | null;
  store_id: string | null;
  external_message_id: string | null;
  message_type?: string | null;
  content?: string | null;
  metadata?: Record<string, unknown> | null;
  conversation_session_id?: string | null;
  commercial_session_context_link_id?: string | null;
};

type StatusMessageRow = {
  id: string;
  organization_id: string;
  conversation_id: string;
  lead_id: string | null;
  store_id: string | null;
  external_message_id: string | null;
  delivered_at: string | null;
  read_at: string | null;
  metadata: Record<string, unknown> | null;
};

type ResponsibleExternalStatusRow = {
  id: string;
  delivered_at: string | null;
  read_at: string | null;
  context: Record<string, unknown> | null;
};

type MetaTextPayload = {
  body?: unknown;
};

type MetaImagePayload = {
  id?: unknown;
  mime_type?: unknown;
  sha256?: unknown;
  caption?: unknown;
};

type MetaAudioPayload = {
  id?: unknown;
  mime_type?: unknown;
  sha256?: unknown;
  voice?: unknown;
};

type MetaVideoPayload = {
  id?: unknown;
  mime_type?: unknown;
  sha256?: unknown;
  caption?: unknown;
};

type MetaDocumentPayload = {
  id?: unknown;
  mime_type?: unknown;
  sha256?: unknown;
  filename?: unknown;
  caption?: unknown;
};

type MetaLocationPayload = {
  latitude?: unknown;
  longitude?: unknown;
  name?: unknown;
  address?: unknown;
};

type MetaMessagePayload = {
  [key: string]: unknown;
  id?: unknown;
  from?: unknown;
  type?: unknown;
  text?: MetaTextPayload | null;
  image?: MetaImagePayload | null;
  audio?: MetaAudioPayload | null;
  video?: MetaVideoPayload | null;
  document?: MetaDocumentPayload | null;
  location?: MetaLocationPayload | null;
  contacts?: unknown;
  context?: {
    id?: unknown;
  } | null;
};

type StoredInboxPayload = {
  source?: unknown;
  event_kind?: unknown;
  phone_number_id?: unknown;
  whatsapp_business_account_id?: unknown;
  display_phone_number?: unknown;
  message?: MetaMessagePayload | null;
  status?: Record<string, unknown> | null;
  change?: Record<string, unknown> | null;
  raw_payload?: {
    entry?: Array<{
      changes?: Array<{
        value?: {
          contacts?: Array<{
            profile?: {
              name?: unknown;
            } | null;
          }>;
        };
      }>;
    }>;
  } | null;
};

type InsertMessageResult = {
  id?: string | null;
  conversation_id?: string | null;
  lead_id?: string | null;
  store_id?: string | null;
  conversation_session_id?: string | null;
  commercial_session_context_link_id?: string | null;
  content?: string | null;
  metadata?: Record<string, unknown> | null;
};

export type ResolveWhatsappInboundThreadArgs = {
  supabase: {
    rpc(
      fn: string,
      payload: Record<string, unknown>,
    ): PromiseLike<{
      data: unknown;
      error: { message: string } | null;
    }>;
  };
  organizationId: string;
  storeId: string;
  whatsappIdentity: string;
  contactName?: string | null;
};

type ResolveWhatsappInboundThreadRow = {
  lead_id?: string | null;
  conversation_id?: string | null;
  normalized_whatsapp_identity?: string | null;
  thread_state?: string | null;
  lead_created?: boolean | null;
  conversation_created?: boolean | null;
};

export type BootstrapCommercialContextBeforeInsertArgs = {
  supabase: {
    rpc(
      fn: string,
      payload: Record<string, unknown>,
    ): PromiseLike<{
      data: unknown;
      error: { message: string } | null;
    }>;
  };
  organizationId: string;
  storeId: string;
  leadId: string;
  conversationId: string;
  whatsappIdentity: string;
  contactName?: string | null;
};

type BootstrapCommercialContextBeforeInsertRow = {
  customer_id?: string | null;
  customer_channel_identity_id?: string | null;
  customer_store_link_id?: string | null;
  lead_customer_link_id?: string | null;
  commercial_opportunity_id?: string | null;
  bootstrap_state?: string | null;
  customer_created?: boolean | null;
  customer_channel_identity_created?: boolean | null;
  customer_store_link_created?: boolean | null;
  lead_customer_link_created?: boolean | null;
  commercial_opportunity_created?: boolean | null;
};

export type ProcessWhatsappInboxInput = {
  organizationId: string;
  storeId: string;
  limit?: number;
  runAiFlow?: typeof generateAndSaveAiSalesReply;
  requireClaim?: boolean;
};

type ProcessorStatus = "succeeded" | "failed" | "skipped";
type ProcessorAiStatus =
  | "called"
  | "routed_operational_task"
  | "skipped_human_active"
  | "skipped_ai_paused"
  | "skipped_not_text"
  | "skipped_customer_clarification"
  | "skipped_contract_document_review"
  | "skipped_duplicate"
  | "failed";

type ProcessorResultItem = {
  inbox_id: string;
  external_event_id: string;
  status: ProcessorStatus;
  message_id?: string | null;
  lead_id?: string | null;
  conversation_id?: string | null;
  detail?: string;
  ai_status?: ProcessorAiStatus;
  ai_message_id?: string | null;
  ai_error?: string | null;
};

export type ProcessWhatsappInboxResult = {
  ok: true;
  processed: number;
  succeeded: number;
  failed: number;
  skipped: number;
  results: ProcessorResultItem[];
};

function getSupabaseAdmin(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL nao esta definido.");
  }

  if (!serviceRoleKey) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY nao esta definido.");
  }

  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asTrimmedString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function normalizeWhatsappSha256(value: unknown): string | null {
  const normalized = asTrimmedString(value);
  if (!normalized) return null;
  if (/^[0-9a-f]{64}$/iu.test(normalized)) return normalized.toLowerCase();

  const compactBase64 = normalized.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(compactBase64)) return null;
  try {
    const bytes = Buffer.from(compactBase64, "base64");
    if (bytes.length !== 32 || bytes.toString("base64") !== compactBase64) return null;
    return bytes.toString("hex");
  } catch {
    return null;
  }
}

function asBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  return null;
}

function normalizePhone(value: string): string {
  return value.replace(/[^\d]/g, "");
}

export function isLikelyResponsibleAssistantQuestion(value: unknown) {
  const text = String(value || "").trim().toLocaleLowerCase("pt-BR");
  if (!text) return false;
  if (/\b(visita|visitas|t[eé]cnic\w*|instala[cç][aã]o\w*|servi[cç]o\w*|resultado\w*|realizad\w*|conclu[ií]d\w*|cancelad\w*|remarcad\w*|agendament\w*|compromisso\w*|atendimento t[eé]cnico)\b/.test(text)) {
    return false;
  }
  if (text.includes("?")) return true;
  return /^(o que|qual|quais|como|quando|onde|por que|porque|temos|voc[eê]s? (podem|conseguem|sabem)|me diga|pode me dizer)\b/.test(text);
}

function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }

  return value.slice(0, maxLength);
}

function safeProcessingError(value: unknown): string {
  const text =
    value instanceof Error ? value.message : String(value || "processing_failed");
  return truncateText(text.trim() || "processing_failed", 1000);
}

function safeAiError(value: unknown): string {
  return truncateText(safeProcessingError(value), 300);
}

function isDuplicateError(error: { code?: string | null; message?: string | null }) {
  const code = String(error.code || "").trim();
  const message = String(error.message || "").toLowerCase();

  return code === "23505" || message.includes("duplicate key");
}

function isFutureIso(value: string | null | undefined): boolean {
  if (!value) return false;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return false;
  return parsed > Date.now();
}

function extractContactName(payload: StoredInboxPayload): string | null {
  const rawEntries = payload.raw_payload?.entry;
  if (!Array.isArray(rawEntries)) return null;

  for (const entry of rawEntries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const contacts = Array.isArray(change?.value?.contacts)
        ? change.value.contacts
        : [];
      for (const contact of contacts) {
        const name = asTrimmedString(contact?.profile?.name);
        if (name) return name;
      }
    }
  }

  return null;
}

export function extractIncomingMessage(payload: StoredInboxPayload) {
  const message = isRecord(payload.message) ? payload.message : null;
  const messageId = asTrimmedString(message?.id);
  const fromPhoneRaw = asTrimmedString(message?.from);
  const rawMessageType = asTrimmedString(message?.type);
  const textNode = isRecord(message?.text) ? message?.text : null;
  const textBody = asTrimmedString(textNode?.body);
  const imageNode = isRecord(message?.image) ? message?.image : null;
  const audioNode = isRecord(message?.audio) ? message?.audio : null;
  const videoNode = isRecord(message?.video) ? message?.video : null;
  const documentNode = isRecord(message?.document) ? message?.document : null;
  const buttonNode = isRecord(message?.button) ? message?.button : null;
  const interactiveNode = isRecord(message?.interactive) ? message?.interactive : null;
  const buttonReplyNode = isRecord(interactiveNode?.button_reply)
    ? interactiveNode.button_reply
    : null;
  const locationNode = isRecord(message?.location) ? message?.location : null;
  const contactsPayload = message?.contacts;
  const contextNode = isRecord(message?.context) ? message?.context : null;
  const phoneNumberId = asTrimmedString(payload.phone_number_id);
  const contactName = extractContactName(payload);
  const envelope = payload as unknown as Record<string, unknown>;
  const storedChange = isRecord(envelope.change)
    ? envelope.change
    : null;
  const storedValue = isRecord(storedChange?.value)
    ? storedChange.value
    : null;
  const storedMetadata = isRecord(storedValue?.metadata)
    ? storedValue.metadata
    : null;

  const rootDisplayPhone = asTrimmedString(payload.display_phone_number);
  const nestedDisplayPhone = asTrimmedString(storedMetadata?.display_phone_number);
  const nestedPhoneNumberId = asTrimmedString(storedMetadata?.phone_number_id);

  const identityConflict = Boolean(
    (nestedPhoneNumberId && nestedPhoneNumberId !== phoneNumberId) ||
    (rootDisplayPhone && nestedDisplayPhone &&
      normalizePhone(rootDisplayPhone) !== normalizePhone(nestedDisplayPhone))
  );

  const displayPhoneNumber = identityConflict
    ? null
    : rootDisplayPhone ||
      (nestedPhoneNumberId && nestedPhoneNumberId === phoneNumberId
        ? nestedDisplayPhone
        : null);

  const normalizedDisplayPhone = normalizePhone(displayPhoneNumber || "");
  const normalizedFromPhone = fromPhoneRaw ? normalizePhone(fromPhoneRaw) : null;
  const messageRecord = message as Record<string, unknown> | null;
  const messageTimestampIso = resolveWhatsappStatusTimestamp(messageRecord?.timestamp);
  const isGroupMessage = Boolean(
    messageRecord &&
      (typeof messageRecord.group_id === "string" ||
        typeof messageRecord.groupId === "string" ||
        messageRecord.is_group === true ||
        messageRecord.isGroup === true ||
        messageRecord.chat_type === "group"),
  );
  const isSelfOriginated = Boolean(
    payload.event_kind === "smb_message_echoes" ||
      payload.event_kind === "message_echo" ||
      messageRecord?.from_me === true ||
      messageRecord?.fromMe === true ||
      messageRecord?.is_from_me === true ||
      messageRecord?.origin === "business_app" ||
      (normalizedFromPhone &&
        normalizedDisplayPhone &&
        normalizedFromPhone === normalizedDisplayPhone),
  );

  return {
    messageId,
    messageTimestampIso,
    contextMessageId: asTrimmedString(contextNode?.id),
    fromPhoneRaw,
    toPhoneRaw: asTrimmedString(message?.to),
    fromPhoneNormalized: fromPhoneRaw ? normalizePhone(fromPhoneRaw) : null,
    toPhoneNormalized: asTrimmedString(message?.to)
      ? normalizePhone(asTrimmedString(message?.to) || "")
      : null,
    isGroupMessage,
    isSelfOriginated,
    rawMessageType,
    textBody,
    interactiveButtonId:
      asTrimmedString(buttonReplyNode?.id) || asTrimmedString(buttonNode?.payload),
    interactiveButtonTitle:
      asTrimmedString(buttonReplyNode?.title) || asTrimmedString(buttonNode?.text),
    imageMediaId: asTrimmedString(imageNode?.id),
    imageMimeType: asTrimmedString(imageNode?.mime_type),
    imageSha256: asTrimmedString(imageNode?.sha256),
    imageCaption: asTrimmedString(imageNode?.caption),
    audioMediaId: asTrimmedString(audioNode?.id),
    audioMimeType: asTrimmedString(audioNode?.mime_type),
    audioSha256: asTrimmedString(audioNode?.sha256),
    audioVoice: asBoolean(audioNode?.voice),
    videoMediaId: asTrimmedString(videoNode?.id),
    videoMimeType: asTrimmedString(videoNode?.mime_type),
    videoSha256: asTrimmedString(videoNode?.sha256),
    videoCaption: asTrimmedString(videoNode?.caption),
    documentMediaId: asTrimmedString(documentNode?.id),
    documentMimeType: asTrimmedString(documentNode?.mime_type),
    documentSha256: normalizeWhatsappSha256(documentNode?.sha256),
    documentFilename: asTrimmedString(documentNode?.filename),
    documentCaption: asTrimmedString(documentNode?.caption),
    locationLatitude: locationNode?.latitude,
    locationLongitude: locationNode?.longitude,
    locationName: asTrimmedString(locationNode?.name),
    locationAddress: asTrimmedString(locationNode?.address),
    contactsPayload,
    phoneNumberId,
    whatsappBusinessAccountId: asTrimmedString(payload.whatsapp_business_account_id),
    displayPhoneNumber,
    contactName,
  };
}

export function resolveResponsibleInboundContent(
  extracted: ReturnType<typeof extractIncomingMessage>,
): string {
  if (extracted.rawMessageType !== "interactive" && extracted.rawMessageType !== "button") {
    return extracted.textBody || "";
  }

  const buttonId = extracted.interactiveButtonId || "";
  const buttonTitle = extracted.interactiveButtonTitle || "";
  return resolveReceivedContractDocumentDecision(buttonId)
    ? buttonId
    : resolveReceivedContractDocumentDecision(buttonTitle)
      ? buttonTitle
      : buttonId || buttonTitle;
}

type CanonicalLocation = {
  latitude: number;
  longitude: number;
  name?: string;
  address?: string;
};

function parseCanonicalLocation(extracted: ReturnType<typeof extractIncomingMessage>): CanonicalLocation {
  const latitude = extracted.locationLatitude;
  const longitude = extracted.locationLongitude;
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180
  ) {
    throw new Error("malformed_location_coordinates");
  }

  return {
    latitude,
    longitude,
    ...(extracted.locationName ? { name: extracted.locationName } : {}),
    ...(extracted.locationAddress ? { address: extracted.locationAddress } : {}),
  };
}

type CanonicalContact = {
  name?: string;
  phones?: string[];
  emails?: string[];
};

function parseCanonicalContacts(extracted: ReturnType<typeof extractIncomingMessage>): CanonicalContact[] {
  if (!Array.isArray(extracted.contactsPayload) || extracted.contactsPayload.length === 0) {
    throw new Error("malformed_contacts_payload");
  }

  const contacts: CanonicalContact[] = [];
  for (const candidate of extracted.contactsPayload) {
    if (!isRecord(candidate)) continue;
    const nameNode = isRecord(candidate.name) ? candidate.name : null;
    const name =
      asTrimmedString(nameNode?.formatted_name) ||
      asTrimmedString(nameNode?.first_name) ||
      asTrimmedString(candidate.display_name) ||
      asTrimmedString(candidate.name);
    const phones = Array.isArray(candidate.phones)
      ? candidate.phones
          .map((phone) => (isRecord(phone) ? asTrimmedString(phone.phone) : asTrimmedString(phone)) || null)
          .filter((phone): phone is string => Boolean(phone))
      : [];
    const emails = Array.isArray(candidate.emails)
      ? candidate.emails
          .map((email) => (isRecord(email) ? asTrimmedString(email.email) : asTrimmedString(email)) || null)
          .filter((email): email is string => Boolean(email))
      : [];
    if (name || phones.length > 0 || emails.length > 0) {
      contacts.push({
        ...(name ? { name } : {}),
        ...(phones.length > 0 ? { phones } : {}),
        ...(emails.length > 0 ? { emails } : {}),
      });
    }
  }
  if (contacts.length === 0) throw new Error("malformed_contacts_payload");
  return contacts;
}

function buildLocationContent(location: CanonicalLocation) {
  const labels = [location.name, location.address].filter(Boolean);
  const suffix = labels.length > 0 ? ` ${labels.join(" - ")}` : "";
  return `Cliente compartilhou uma localizacao:${suffix} (${location.latitude}, ${location.longitude}).`;
}

function buildContactsContent(contacts: CanonicalContact[]) {
  const rendered = contacts.map((contact) => {
    const details = [
      contact.name,
      ...(contact.phones || []).map((phone) => `telefone ${phone}`),
      ...(contact.emails || []).map((email) => `email ${email}`),
    ].filter(Boolean);
    return details.join(", ");
  });
  return `Cliente compartilhou contatos: ${rendered.join("; ")}.`;
}

async function handleResponsibleInboundBeforeCustomerThread(args: {
  supabase: SupabaseClient;
  inbox: InboxRow;
  extracted: ReturnType<typeof extractIncomingMessage>;
  payload: StoredInboxPayload;
}) {
  const responsible = await loadCanonicalActivePrimaryStoreResponsible({
    supabase: args.supabase,
    organizationId: args.inbox.organization_id,
    storeId: args.inbox.store_id,
  });
  if (!responsible.ok) return { isResponsible: false as const };

  const incoming = normalizeResponsibleWhatsappDestination(
    args.extracted.fromPhoneRaw || "",
  );
  if (!incoming || incoming !== responsible.responsible.whatsappNumber) {
    return { isResponsible: false as const };
  }

  const buttonId = (asTrimmedString(args.extracted.interactiveButtonId) || "").toUpperCase();
  const buttonTitle = (asTrimmedString(args.extracted.interactiveButtonTitle) || "").toUpperCase();
  const isContinue =
    buttonId === "CONTINUAR" ||
    buttonTitle === "CONTINUAR";
  if (isContinue) {
    await cancelPendingAssistantPanelTemplateNotifications({
      supabase: args.supabase as never,
      organizationId: args.inbox.organization_id,
      storeId: args.inbox.store_id,
      responsibleId: responsible.responsible.id,
    });

    const assistantResult = await routeResponsibleWhatsappToAssistant({
      supabase: args.supabase,
      organizationId: args.inbox.organization_id,
      storeId: args.inbox.store_id,
      responsibleId: responsible.responsible.id,
      externalMessageId: args.extracted.messageId || args.inbox.external_event_id,
      fromPhone: args.extracted.fromPhoneRaw || "",
      phoneNumberId: args.extracted.phoneNumberId || "",
      content: "CONTINUAR",
      messageType: "text",
      metadata: {
        source: "meta_whatsapp_webhook",
        event_kind: args.payload.event_kind || null,
        context_message_id: args.extracted.contextMessageId,
        inbox_id: args.inbox.id,
        external_event_id: args.inbox.external_event_id,
        responsible_quick_reply: "CONTINUAR",
      },
      onInboundPersisted: async () => null,
    });
    return {
      isResponsible: true as const,
      result: { correlationStatus: assistantResult.status, ...assistantResult },
    };
  }

  const onResponsibleInboundPersisted = async (inbound: {
    inboundMessageId: string;
    externalMessageId: string;
    content: string;
    contextMessageId: string | null;
  }) => {
    const paymentDecision = await tryHandlePaymentProofDecision({
      supabase: args.supabase,
      organizationId: args.inbox.organization_id,
      storeId: args.inbox.store_id,
      responsibleId: responsible.responsible.id,
      decisionMessageId: inbound.inboundMessageId,
      externalMessageId: inbound.externalMessageId,
      content: inbound.content,
      contextMessageId: inbound.contextMessageId,
    });
    if (paymentDecision) {
      return {
        kind: "payment_proof_decision" as const,
        responseText: paymentDecision.decision === "yes"
          ? "Recebi a confirmacao humana do comprovante; o lancamento financeiro ficou pendente de regularizacao no CRM."
          : "Registrei a rejeicao do comprovante; o pagamento nao foi confirmado.",
        result: paymentDecision,
      };
    }
    // Preserve the canonical quote path: return decideQuoteApprovalFromPersistedInbound(...)
    const contractDecision = await tryHandleReceivedContractDocumentDecision({
      supabase: args.supabase,
      organizationId: args.inbox.organization_id,
      storeId: args.inbox.store_id,
      decisionMessageId: inbound.inboundMessageId,
      content: inbound.content,
      channel: "whatsapp",
      contextMessageId: inbound.contextMessageId,
    });
    if (contractDecision) return contractDecision;
    return decideQuoteApprovalFromPersistedInbound({
      supabase: args.supabase,
      organizationId: args.inbox.organization_id,
      storeId: args.inbox.store_id,
      responsibleId: responsible.responsible.id,
      inboundMessageId: inbound.inboundMessageId,
      externalMessageId: inbound.externalMessageId,
      content: inbound.content,
      contextMessageId: inbound.contextMessageId,
    });
  };

  if (args.extracted.rawMessageType === "text") {
    let result: Awaited<ReturnType<typeof recordPostTechnicalVisitResponsibleInbound>>;
    try {
      result = await recordPostTechnicalVisitResponsibleInbound({
        organizationId: args.inbox.organization_id,
        storeId: args.inbox.store_id,
        responsibleId: responsible.responsible.id,
        inboundExternalMessageId: args.extracted.messageId || args.inbox.external_event_id,
        repliedToExternalMessageId: args.extracted.contextMessageId,
        rawContent: args.extracted.textBody,
        metadata: {
          source: "meta_whatsapp_webhook",
          event_kind: args.payload.event_kind || null,
          message_type: args.extracted.rawMessageType,
          context_message_id: args.extracted.contextMessageId,
          inbox_id: args.inbox.id,
          external_event_id: args.inbox.external_event_id,
          media_ids: {
            image: args.extracted.imageMediaId,
            audio: args.extracted.audioMediaId,
            video: args.extracted.videoMediaId,
            document: args.extracted.documentMediaId,
          },
        },
      });
    } catch (error) {
      if (args.extracted.contextMessageId || !isLikelyResponsibleAssistantQuestion(args.extracted.textBody)) {
        throw error;
      }
      console.error("P9 follow-up processing failed before Assistant fallback", {
        organizationId: args.inbox.organization_id,
        storeId: args.inbox.store_id,
        inboxId: args.inbox.id,
        error: error instanceof Error ? error.message : String(error),
      });
      result = { handled: false, correlationStatus: "p9_error_assistant_fallback", responseId: null };
    }

    if (result.correlationStatus === "responsible_primary_invalid") {
      throw new Error("P9_RESPONSIBLE_IDENTITY_INVALID");
    }

    if (result.handled) {
      if (!result.responseId) {
        throw new Error("POST_TECHNICAL_VISIT_RESPONSE_ID_MISSING");
      }

      const runtime = await runPostTechnicalVisitRuntime({
        organizationId: args.inbox.organization_id,
        storeId: args.inbox.store_id,
        responseId: result.responseId,
      });

      return { isResponsible: true as const, result, runtime };
    }

    const assistantResult = await routeResponsibleWhatsappToAssistant({
      supabase: args.supabase,
      organizationId: args.inbox.organization_id,
      storeId: args.inbox.store_id,
      responsibleId: responsible.responsible.id,
      externalMessageId: args.extracted.messageId || args.inbox.external_event_id,
      fromPhone: args.extracted.fromPhoneRaw || "",
      phoneNumberId: args.extracted.phoneNumberId || "",
      content: resolveResponsibleInboundContent(args.extracted),
      messageType: args.extracted.rawMessageType || undefined,
      metadata: {
        source: "meta_whatsapp_webhook",
        event_kind: args.payload.event_kind || null,
        context_message_id: args.extracted.contextMessageId,
        inbox_id: args.inbox.id,
        external_event_id: args.inbox.external_event_id,
      },
      onInboundPersisted: onResponsibleInboundPersisted,
    });

    return { isResponsible: true as const, result: { ...result, ...assistantResult } };
  }

  const media =
    args.extracted.rawMessageType === "image" && args.extracted.imageMediaId
      ? {
          mediaId: args.extracted.imageMediaId,
          mediaKind: "image" as const,
          mimeType: args.extracted.imageMimeType,
          sha256: args.extracted.imageSha256,
          caption: args.extracted.imageCaption,
        }
      : args.extracted.rawMessageType === "audio" && args.extracted.audioMediaId
        ? {
            mediaId: args.extracted.audioMediaId,
            mediaKind: "audio" as const,
            mimeType: args.extracted.audioMimeType,
            sha256: args.extracted.audioSha256,
            voice: args.extracted.audioVoice,
          }
        : args.extracted.rawMessageType === "document" && args.extracted.documentMediaId
          ? {
              mediaId: args.extracted.documentMediaId,
              mediaKind: "document" as const,
              mimeType: args.extracted.documentMimeType,
              sha256: args.extracted.documentSha256,
              fileName: args.extracted.documentFilename,
              caption: args.extracted.documentCaption,
            }
          : null;

  const isInteractiveResponsibleReply =
    args.extracted.rawMessageType === "button" ||
    args.extracted.rawMessageType === "interactive";

  if (!media && !isInteractiveResponsibleReply) {
    throw new Error("RESPONSIBLE_MEDIA_UNSUPPORTED_OR_MISSING");
  }

  const assistantResult = await routeResponsibleWhatsappToAssistant({
    supabase: args.supabase,
    organizationId: args.inbox.organization_id,
    storeId: args.inbox.store_id,
    responsibleId: responsible.responsible.id,
    externalMessageId: args.extracted.messageId || args.inbox.external_event_id,
    fromPhone: args.extracted.fromPhoneRaw || "",
    phoneNumberId: args.extracted.phoneNumberId || "",
    content: isInteractiveResponsibleReply
      ? resolveResponsibleInboundContent(args.extracted)
      : args.extracted.textBody || "",
    messageType: args.extracted.rawMessageType || undefined,
    media,
    metadata: {
      source: "meta_whatsapp_webhook",
      event_kind: args.payload.event_kind || null,
      context_message_id: args.extracted.contextMessageId,
      inbox_id: args.inbox.id,
      external_event_id: args.inbox.external_event_id,
      ...(isInteractiveResponsibleReply
        ? {
            interactive_button_id: args.extracted.interactiveButtonId,
            interactive_button_title: args.extracted.interactiveButtonTitle,
          }
        : {}),
    },
    onInboundPersisted: isInteractiveResponsibleReply
      ? onResponsibleInboundPersisted
      : undefined,
  });

  return {
    isResponsible: true as const,
    result: { correlationStatus: assistantResult.status, ...assistantResult },
  };
}

async function listPendingInboxRows(
  supabase: SupabaseClient,
  organizationId: string,
  storeId: string,
  limit: number,
  requireClaim = false,
) {
  if (requireClaim) {
    const claimed = await claimWhatsappInboxEventsBySystem(supabase, {
      organizationId,
      storeId,
      limit,
      claimedBy: `whatsapp-process-all:${organizationId}:${storeId}`,
    });
    return claimed as unknown as InboxRow[];
  }

  const buildBaseQuery = () =>
    supabase
      .from("channel_whatsapp_inbox")
      .select(
        "id, organization_id, store_id, provider, external_event_id, payload, received_at, processed_at, processing_error",
      )
      .eq("organization_id", organizationId)
      .eq("store_id", storeId)
      .is("processed_at", null)
      .or(
        `processing_error.is.null,processing_error.like.${RETRYABLE_AI_INBOX_ERROR_PREFIX}%`,
      )
      .contains("payload", {
        source: "meta_whatsapp_webhook",
      })
      .order("received_at", { ascending: true })
      .limit(limit);

  const [{ data: messageRows, error: messageError }, { data: statusRows, error: statusError }] =
    await Promise.all([
      buildBaseQuery().in("payload->>event_kind", ["message", "message_echo"]),
      buildBaseQuery().contains("payload", {
        source: "meta_whatsapp_webhook",
        event_kind: "status",
      }),
    ]);

  if (messageError) {
    throw new Error(`Falha ao carregar inbox pendente de mensagens: ${messageError.message}`);
  }

  if (statusError) {
    throw new Error(`Falha ao carregar inbox pendente de status: ${statusError.message}`);
  }

  const rows = [
    ...((messageRows || []) as InboxRow[]),
    ...((statusRows || []) as InboxRow[]),
  ]
    .sort((a, b) => {
      const left = Date.parse(a.received_at || "") || 0;
      const right = Date.parse(b.received_at || "") || 0;
      return left - right;
    })
    .slice(0, limit);

  return rows;
}

function getMessageMetadata(value: Record<string, unknown> | null | undefined) {
  return value && isRecord(value) ? { ...value } : {};
}

function normalizeWhatsappStatus(value: unknown) {
  const normalized = String(value || "").trim().toLowerCase();

  if (
    normalized === "sent" ||
    normalized === "delivered" ||
    normalized === "read" ||
    normalized === "failed"
  ) {
    return normalized as "sent" | "delivered" | "read" | "failed";
  }

  return null;
}

function getWhatsappStatusRank(value: string | null | undefined) {
  if (value === "sent") return 1;
  if (value === "delivered") return 2;
  if (value === "read") return 3;
  return 0;
}

function resolveWhatsappStatusTimestamp(value: unknown) {
  const rawValue = String(value || "").trim();

  if (/^\d+$/.test(rawValue)) {
    const unixSeconds = Number(rawValue);
    if (Number.isFinite(unixSeconds) && unixSeconds > 0) {
      return new Date(unixSeconds * 1000).toISOString();
    }
  }

  const parsed = Date.parse(rawValue);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString();
  }

  return new Date().toISOString();
}

function buildStatusProcessingError(statusValue: string) {
  return `invalid_status_event: ${statusValue}`;
}

function extractIncomingStatus(payload: StoredInboxPayload) {
  const statusNode = isRecord(payload.status) ? payload.status : null;
  const statusId = asTrimmedString(statusNode?.id);
  const statusValue = normalizeWhatsappStatus(statusNode?.status);
  const rawStatusValue = asTrimmedString(statusNode?.status);

  return {
    statusId,
    statusValue,
    rawStatusValue,
    statusTimestampIso: resolveWhatsappStatusTimestamp(statusNode?.timestamp),
    recipientId: asTrimmedString(statusNode?.recipient_id),
    conversation: isRecord(statusNode?.conversation) ? statusNode.conversation : null,
    pricing: isRecord(statusNode?.pricing) ? statusNode.pricing : null,
    errors: Array.isArray(statusNode?.errors)
      ? statusNode.errors
      : statusNode?.errors && isRecord(statusNode.errors)
        ? [statusNode.errors]
        : null,
    rawStatusPayload: statusNode,
  };
}

async function findMessageByExternalIdForStatus(
  supabase: SupabaseClient,
  organizationId: string,
  storeId: string,
  externalMessageId: string,
) {
  const { data, error } = await supabase
    .from("messages")
    .select(
      "id, organization_id, conversation_id, lead_id, store_id, external_message_id, delivered_at, read_at, metadata",
    )
    .eq("organization_id", organizationId)
    .eq("store_id", storeId)
    .eq("external_message_id", externalMessageId)
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(
      `Falha ao buscar message de status por external_message_id: ${error.message}`,
    );
  }

  return (data as StatusMessageRow | null) ?? null;
}

async function findResponsibleExternalNotificationByExternalIdForStatus(
  supabase: SupabaseClient,
  organizationId: string,
  storeId: string,
  externalMessageId: string,
) {
  const { data, error } = await supabase
    .from("store_responsible_external_notifications")
    .select("id, delivered_at, read_at, context")
    .eq("organization_id", organizationId)
    .eq("store_id", storeId)
    .eq("external_message_id", externalMessageId)
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(
      `Falha ao buscar notificacao externa por external_message_id: ${error.message}`,
    );
  }

  return (data as ResponsibleExternalStatusRow | null) ?? null;
}

async function updateResponsibleExternalWhatsappStatus(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  notification: ResponsibleExternalStatusRow;
  statusValue: "sent" | "delivered" | "read" | "failed";
  statusTimestampIso: string;
  recipientId: string | null;
  conversation: Record<string, unknown> | null;
  pricing: Record<string, unknown> | null;
  errors: unknown[] | null;
  rawStatusPayload: Record<string, unknown> | null;
}) {
  const currentContext = isRecord(args.notification.context)
    ? args.notification.context
    : {};
  const nextContext: Record<string, unknown> = {
    ...currentContext,
    whatsapp_last_status: args.statusValue,
    whatsapp_last_status_at: args.statusTimestampIso,
    whatsapp_last_status_payload: args.rawStatusPayload,
    ...(args.recipientId ? { whatsapp_recipient_id: args.recipientId } : {}),
    ...(args.conversation ? { whatsapp_conversation: args.conversation } : {}),
    ...(args.pricing ? { whatsapp_pricing: args.pricing } : {}),
    ...(args.errors ? { whatsapp_status_errors: args.errors } : {}),
  };

  const updatePayload: Record<string, unknown> = {
    context: nextContext,
    updated_at: args.statusTimestampIso,
  };

  if (args.statusValue === "delivered" && !args.notification.delivered_at) {
    updatePayload.delivered_at = args.statusTimestampIso;
  }
  if (args.statusValue === "read") {
    if (!args.notification.delivered_at) updatePayload.delivered_at = args.statusTimestampIso;
    if (!args.notification.read_at) updatePayload.read_at = args.statusTimestampIso;
  }
  if (args.statusValue === "failed") {
    updatePayload.failed_at = args.statusTimestampIso;
    updatePayload.error_text = "whatsapp_delivery_failed";
  }

  const { error, count } = await args.supabase
    .from("store_responsible_external_notifications")
    .update(updatePayload, { count: "exact" })
    .eq("id", args.notification.id)
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId);

  if (error) {
    throw new Error(`Falha ao atualizar status da notificacao externa: ${error.message}`);
  }

  return count === 1;
}

async function updateMessageWhatsappStatus(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  message: StatusMessageRow;
  statusValue: "sent" | "delivered" | "read" | "failed";
  statusTimestampIso: string;
  recipientId: string | null;
  conversation: Record<string, unknown> | null;
  pricing: Record<string, unknown> | null;
  errors: unknown[] | null;
  rawStatusPayload: Record<string, unknown> | null;
}) {
  const currentMetadata = getMessageMetadata(args.message.metadata);
  const currentStatus = normalizeWhatsappStatus(currentMetadata.whatsapp_status);
  const currentStatusRank = getWhatsappStatusRank(currentStatus);
  const incomingStatusRank = getWhatsappStatusRank(args.statusValue);
  const nextMetadata: Record<string, unknown> = {
    ...currentMetadata,
    whatsapp_last_status: args.statusValue,
    whatsapp_last_status_at: args.statusTimestampIso,
    whatsapp_last_status_payload: args.rawStatusPayload,
  };
  const updatePayload: Record<string, unknown> = {
    metadata: nextMetadata,
  };

  if (args.recipientId) {
    nextMetadata.whatsapp_recipient_id = args.recipientId;
  }

  if (args.conversation) {
    nextMetadata.whatsapp_conversation = args.conversation;
  }

  if (args.pricing) {
    nextMetadata.whatsapp_pricing = args.pricing;
  }

  if (args.statusValue === "sent") {
    nextMetadata.whatsapp_sent_at = args.statusTimestampIso;
    if (currentStatusRank < incomingStatusRank) {
      nextMetadata.whatsapp_status = "sent";
    }
  }

  if (args.statusValue === "delivered") {
    nextMetadata.whatsapp_delivered_at = args.statusTimestampIso;
    if (!args.message.delivered_at) {
      updatePayload.delivered_at = args.statusTimestampIso;
    }

    if (currentStatus !== "read") {
      nextMetadata.whatsapp_status = "delivered";
    }
  }

  if (args.statusValue === "read") {
    nextMetadata.whatsapp_read_at = args.statusTimestampIso;
    nextMetadata.whatsapp_status = "read";

    if (!args.message.delivered_at) {
      updatePayload.delivered_at = args.statusTimestampIso;
    }

    if (!args.message.read_at) {
      updatePayload.read_at = args.statusTimestampIso;
    }
  }

  if (args.statusValue === "failed") {
    nextMetadata.whatsapp_failed_at = args.statusTimestampIso;
    if (args.errors) {
      nextMetadata.whatsapp_status_errors = args.errors;
      nextMetadata.whatsapp_error = args.errors;
    }

    if (currentStatus !== "delivered" && currentStatus !== "read") {
      nextMetadata.whatsapp_status = "failed";
    }
  }

  const { error, count } = await args.supabase
    .from("messages")
    .update(updatePayload, { count: "exact" })
    .eq("id", args.message.id)
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .is("deleted_at", null);

  if (error) {
    throw new Error(`Falha ao atualizar status WhatsApp da message: ${error.message}`);
  }

  return count === 1;
}

async function reconcilePersistedWhatsappStatuses(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  externalMessageId: string;
}) {
  // Narrow the read to the exact status first; only an existing candidate is
  // sent to the canonical lease/token claim authority.
  const candidate = await args.supabase
    .from("channel_whatsapp_inbox")
    .select("id")
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .eq("payload->>event_kind", "status")
    .eq("payload->status->>id", args.externalMessageId)
    .is("processed_at", null)
    .limit(1);
  if (candidate.error) throw new Error(`Falha ao buscar status WhatsApp antecipado: ${candidate.error.message}`);
  if (!candidate.data?.[0]?.id) return;

  // Claim exactly this status through the canonical lease/token authority.
  const { data, error } = await args.supabase.rpc("claim_whatsapp_status_event_by_system", {
    p_organization_id: args.organizationId,
    p_store_id: args.storeId,
    p_external_message_id: args.externalMessageId,
    p_claimed_by: "whatsapp-status-reconciler",
    p_lease_seconds: 120,
  });
  if (error) throw new Error(`Falha ao claimar status WhatsApp antecipado: ${error.message}`);
  const row = (Array.isArray(data) ? data[0] : data) as InboxRow | null;
  if (!row?.id || !row.claim_token) return;
  const payload = isRecord(row.payload) ? row.payload as StoredInboxPayload : null;
  const status = payload ? extractIncomingStatus(payload) : null;
  if (!status?.statusValue) {
    await finalizeWorkerTaskBySystem(args.supabase, {
      kind: "inbox", organizationId: args.organizationId, storeId: args.storeId,
      id: row.id, claimToken: row.claim_token, outcome: "retryable",
      errorText: "whatsapp_status_payload_invalid",
    });
    return;
  }
  const message = await findMessageByExternalIdForStatus(
    args.supabase, args.organizationId, args.storeId, args.externalMessageId,
  );
  if (!message?.id) {
    await finalizeWorkerTaskBySystem(args.supabase, {
      kind: "inbox", organizationId: args.organizationId, storeId: args.storeId,
      id: row.id, claimToken: row.claim_token, outcome: "retryable",
      errorText: "whatsapp_status_waiting_for_message",
    });
    return;
  }
  const statusUpdated = await updateMessageWhatsappStatus({
    supabase: args.supabase, organizationId: args.organizationId, storeId: args.storeId,
    message, statusValue: status.statusValue, statusTimestampIso: status.statusTimestampIso,
    recipientId: status.recipientId, conversation: status.conversation, pricing: status.pricing,
    errors: status.errors, rawStatusPayload: status.rawStatusPayload,
  });
  if (!statusUpdated) {
    await finalizeWorkerTaskBySystem(args.supabase, {
      kind: "inbox", organizationId: args.organizationId, storeId: args.storeId,
      id: row.id, claimToken: row.claim_token, outcome: "retryable",
      errorText: "whatsapp_status_message_update_not_applied",
    });
    throw new Error("whatsapp_status_message_update_not_applied");
  }
  await finalizeWorkerTaskBySystem(args.supabase, {
    kind: "inbox", organizationId: args.organizationId, storeId: args.storeId,
    id: row.id, claimToken: row.claim_token, outcome: "processed",
    recoveryEvidence: "whatsapp_status_applied",
  });
}

async function beginHumanEchoIngress(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  conversationId: string;
  messageId: string;
  messageAt: string;
}) {
  const { data, error } = await args.supabase.rpc("begin_human_echo_ingress_by_system", {
    p_organization_id: args.organizationId,
    p_store_id: args.storeId,
    p_conversation_id: args.conversationId,
    p_message_id: args.messageId,
    p_message_at: args.messageAt,
  });
  if (error) throw new Error(`HUMAN_ECHO_INGRESS_FENCE_UNAVAILABLE: ${error.message}`);
  const row = Array.isArray(data) ? data[0] : data;
  const status = isRecord(row) ? asTrimmedString(row.status) : asTrimmedString(data);
  if (!status) throw new Error("HUMAN_ECHO_INGRESS_FENCE_INVALID");
  return status;
}

async function completeHumanEchoIngress(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  conversationId: string;
  messageId: string;
}) {
  const { error } = await args.supabase.rpc("complete_human_echo_ingress_by_system", {
    p_organization_id: args.organizationId,
    p_store_id: args.storeId,
    p_conversation_id: args.conversationId,
    p_message_id: args.messageId,
  });
  if (error) throw new Error(`HUMAN_ECHO_INGRESS_COMPLETION_FAILED: ${error.message}`);
}

async function markInboxProcessed(
  supabase: SupabaseClient,
  inbox: InboxRow | string,
  recoveryEvidence?:
    | "whatsapp_status_applied"
    | "whatsapp_quote_status_reconciled"
    | "whatsapp_sales_ai_reply_persisted",
) {
  if (typeof inbox !== "string" && inbox.claim_token) {
    await finalizeWorkerTaskBySystem(supabase, {
      kind: "inbox",
      organizationId: inbox.organization_id,
      storeId: inbox.store_id,
      id: inbox.id,
      claimToken: inbox.claim_token,
      outcome: "processed",
      ...(recoveryEvidence
        ? { recoveryEvidence }
        : {}),
    });
    return;
  }
  const inboxId = typeof inbox === "string" ? inbox : inbox.id;
  const { error } = await supabase
    .from("channel_whatsapp_inbox")
    .update({
      processed_at: new Date().toISOString(),
      processing_error: null,
    })
    .eq("id", inboxId);

  if (error) {
    throw new Error(`Falha ao marcar inbox como processado: ${error.message}`);
  }
}

async function markInboxError(
  supabase: SupabaseClient,
  inbox: InboxRow | string,
  errorText: string,
) {
  if (typeof inbox !== "string" && inbox.claim_token) {
    await finalizeWorkerTaskBySystem(supabase, {
      kind: "inbox",
      organizationId: inbox.organization_id,
      storeId: inbox.store_id,
      id: inbox.id,
      claimToken: inbox.claim_token,
      outcome: "failed_final",
      errorText,
    });
    return;
  }
  const inboxId = typeof inbox === "string" ? inbox : inbox.id;
  const { error } = await supabase
    .from("channel_whatsapp_inbox")
    .update({
      processing_error: safeProcessingError(errorText),
    })
    .eq("id", inboxId);

  if (error) {
    throw new Error(`Falha ao marcar erro no inbox: ${error.message}`);
  }
}

async function markAiInboxFailure(
  supabase: SupabaseClient,
  inbox: InboxRow,
  errorText: string,
) {
  const safeError = safeProcessingError(errorText);
  if (inbox.claim_token) {
    const retryAlreadyUsed =
      typeof inbox.processing_error === "string" &&
      inbox.processing_error.startsWith(RETRYABLE_AI_INBOX_ERROR_PREFIX);
    const terminal =
      retryAlreadyUsed || Number(inbox.attempt_count || 0) >= WORKER_MAX_ATTEMPTS;
    await finalizeWorkerTaskBySystem(supabase, {
      kind: "inbox",
      organizationId: inbox.organization_id,
      storeId: inbox.store_id,
      id: inbox.id,
      claimToken: inbox.claim_token,
      outcome: terminal ? "failed_final" : "retryable",
      errorText: safeError,
    });
    return terminal;
  }
  const retryAlreadyUsed =
    typeof inbox.processing_error === "string" &&
    inbox.processing_error.startsWith(RETRYABLE_AI_INBOX_ERROR_PREFIX);
  const prefix = retryAlreadyUsed
    ? FINAL_AI_INBOX_ERROR_PREFIX
    : RETRYABLE_AI_INBOX_ERROR_PREFIX;

  const query = supabase
    .from("channel_whatsapp_inbox")
    .update({
      processing_error: `${prefix}${safeError}`,
    })
    .eq("id", inbox.id)
    .is("processed_at", null);
  const { error } = await (inbox.processing_error
    ? query.eq("processing_error", inbox.processing_error)
    : query.is("processing_error", null));

  if (error) {
    throw new Error(`Falha ao marcar falha recuperável no inbox: ${error.message}`);
  }
  return retryAlreadyUsed;
}

async function findExistingMessageByExternalId(
  supabase: SupabaseClient,
  organizationId: string,
  storeId: string,
  externalMessageId: string,
) {
  const { data, error } = await supabase
    .from("messages")
    .select("id, conversation_id, lead_id, store_id, external_message_id, message_type, content, metadata, conversation_session_id, commercial_session_context_link_id")
    .eq("organization_id", organizationId)
    .eq("store_id", storeId)
    .eq("external_message_id", externalMessageId)
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(`Falha ao buscar message por external_message_id: ${error.message}`);
  }

  return (data as MessageRow | null) ?? null;
}

export async function resolveWhatsappInboundThreadBySystem(
  args: ResolveWhatsappInboundThreadArgs,
) {
  const organizationId = String(args.organizationId || "").trim();
  const storeId = String(args.storeId || "").trim();
  const whatsappIdentity = String(args.whatsappIdentity || "").trim();
  const contactName = String(args.contactName || "").trim() || null;

  if (!organizationId || !storeId || !whatsappIdentity) {
    throw new Error(
      "resolveWhatsappInboundThreadBySystem requires organization, store and WhatsApp identity.",
    );
  }

  const { data, error } = await args.supabase.rpc(
    "resolve_whatsapp_inbound_thread_by_system",
    {
      p_organization_id: organizationId,
      p_store_id: storeId,
      p_whatsapp_identity: whatsappIdentity,
      p_contact_name: contactName,
    },
  );

  if (error) {
    throw new Error(
      `Falha ao resolver lead/conversation canÃ´nicos do inbound: ${error.message}`,
    );
  }

  const rows = Array.isArray(data) ? data : data ? [data] : [];
  if (rows.length !== 1) {
    throw new Error(
      `resolve_whatsapp_inbound_thread_by_system retornou ${rows.length} linhas; esperado exatamente 1.`,
    );
  }

  const row = rows[0] as ResolveWhatsappInboundThreadRow;
  const leadId = String(row?.lead_id || "").trim();
  const conversationId = String(row?.conversation_id || "").trim();
  const normalizedWhatsappIdentity = String(
    row?.normalized_whatsapp_identity || "",
  ).trim();
  const threadState = String(row?.thread_state || "").trim();

  if (
    !leadId ||
    !conversationId ||
    !normalizedWhatsappIdentity ||
    (threadState !== "existing_active_thread" &&
      threadState !== "created_active_thread")
  ) {
    throw new Error(
      "resolve_whatsapp_inbound_thread_by_system retornou contrato inv\u00e1lido.",
    );
  }

  return {
    leadId,
    conversationId,
    normalizedWhatsappIdentity,
    threadState,
    leadCreated: row?.lead_created === true,
    conversationCreated: row?.conversation_created === true,
  };
}

async function insertIncomingMessage(args: {
  supabase: SupabaseClient;
  conversationId: string;
  inbox: InboxRow;
  messageId: string;
  textBody: string;
  fromPhone: string;
  phoneNumberId: string;
  contactName: string | null;
  rawMessageType: string;
  whatsappBusinessAccountId: string | null;
  displayPhoneNumber: string | null;
  messageType?: "text" | "image" | "audio" | "video" | "document";
  content?: string;
  mediaUrl?: string | null;
  metadata?: Record<string, unknown>;
}) {
  const metadata = {
    source: "meta_whatsapp_webhook",
    external_channel: "whatsapp",
    channel: "whatsapp",
    provider: "meta",
    inbox_id: args.inbox.id,
    external_event_id: args.inbox.external_event_id,
    whatsapp_from: args.fromPhone,
    phone_number_id: args.phoneNumberId,
    whatsapp_business_account_id: args.whatsappBusinessAccountId,
    display_phone_number: args.displayPhoneNumber,
    contact_name: args.contactName,
    raw_message_type: args.rawMessageType,
    ...(args.metadata || {}),
  };
  const messageType = args.messageType || "text";
  const content = args.content ?? args.textBody;
  const mediaUrl = args.mediaUrl ?? null;

  const { data, error } = await args.supabase.rpc("insert_message", {
    p_conversation_id: args.conversationId,
    p_sender: "user",
    p_direction: "incoming",
    p_message_type: messageType,
    p_content: content,
    p_external_message_id: args.messageId,
    p_media_url: mediaUrl,
    p_metadata: metadata,
  });

  if (error) {
    throw error;
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id) {
    throw new Error("insert_message nao retornou message.id.");
  }

  return row as InsertMessageResult;
}

async function insertCustomerAssistantText(args: {
  supabase: SupabaseClient;
  conversationId: string;
  content: string;
  metadata: Record<string, unknown>;
}) {
  const { data, error } = await args.supabase.rpc("insert_message", {
    p_conversation_id: args.conversationId,
    p_sender: "ai",
    p_direction: "outgoing",
    p_message_type: "text",
    p_content: args.content,
    p_external_message_id: null,
    p_media_url: null,
    p_metadata: {
      source: "customer_commercial_clarification",
      channel: "whatsapp",
      external_channel: "whatsapp",
      send_external: true,
      outbound_origin: "customer_commercial_clarification",
      ...args.metadata,
    },
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id) throw new Error("insert_message nao retornou message.id.");
  return String(row.id);
}

async function insertHumanAppEchoMessage(args: {
  supabase: SupabaseClient;
  conversationId: string;
  inbox: InboxRow;
  messageId: string;
  content: string;
  fromPhone: string;
  toPhone: string;
  phoneNumberId: string;
  contactName: string | null;
  rawMessageType: string;
  originalMessageType?: string | null;
  whatsappBusinessAccountId: string | null;
  displayPhoneNumber: string | null;
  humanActivityAt: string;
  storedMedia?: DownloadAndStoreWhatsappInboundMediaResult | null;
  whatsappMediaId?: string | null;
}) {
  const isAudio = args.rawMessageType === "audio";
  const metadata = {
    source: "meta_whatsapp_webhook",
    external_channel: "whatsapp",
    channel: "whatsapp",
    provider: "meta",
    origin: "whatsapp_business_app",
    event_kind: "message_echo",
    inbox_id: args.inbox.id,
    external_event_id: args.inbox.external_event_id,
    whatsapp_from: args.fromPhone,
    whatsapp_to: args.toPhone,
    phone_number_id: args.phoneNumberId,
    whatsapp_business_account_id: args.whatsappBusinessAccountId,
    display_phone_number: args.displayPhoneNumber,
    contact_name: args.contactName,
    human_activity_key: args.messageId,
    human_activity_at: args.humanActivityAt,
    ...(args.originalMessageType && args.originalMessageType !== args.rawMessageType
      ? { original_message_type: args.originalMessageType }
      : {}),
    ...(isAudio
      ? {
          media_origin: "human",
          attachment_kind: "audio",
          whatsapp_media_id: args.whatsappMediaId || args.messageId,
          mime_type: args.storedMedia?.mimeType || null,
          storage_bucket: args.storedMedia?.storageBucket || null,
          storage_path: args.storedMedia?.storagePath || null,
          original_file_name: args.storedMedia?.originalFileName || null,
          size_bytes: args.storedMedia?.sizeBytes || null,
          sha256: args.storedMedia?.sha256 || null,
          transcription_status: "not_requested",
        }
      : {}),
  };
  const { data, error } = await args.supabase.rpc("insert_message", {
    p_conversation_id: args.conversationId,
    p_sender: "human",
    p_direction: "outgoing",
    p_message_type: args.rawMessageType,
    p_content: args.content,
    p_external_message_id: args.messageId,
    p_media_url: args.storedMedia?.storagePath || null,
    p_metadata: metadata,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id) throw new Error("insert_message nao retornou message.id.");
  return { ...(row as InsertMessageResult), metadata };
}

async function ensureHumanAppEchoAudioTranscript(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  conversationId: string;
  messageId: string;
  metadata: Record<string, unknown>;
}) {
  const metadata = { ...args.metadata };
  const existingTranscript = asTrimmedString(metadata.audio_transcript);
  if (
    existingTranscript &&
    String(metadata.transcription_status || "").trim().toLowerCase() === "succeeded"
  ) {
    return { transcript: existingTranscript, metadata };
  }

  const bucket = asTrimmedString(metadata.storage_bucket);
  const storagePath = asTrimmedString(metadata.storage_path);
  if (!bucket || !storagePath) throw new Error("human_audio_storage_identity_missing");

  const transcription = await transcribeCustomerAudioFromStorage({
    supabase: args.supabase,
    bucket,
    storagePath,
    fileName: asTrimmedString(metadata.original_file_name) || "whatsapp-human-audio.ogg",
    mimeType: asTrimmedString(metadata.mime_type) || "audio/ogg",
  });
  const nextMetadata: Record<string, unknown> = {
    ...metadata,
    transcription_provider: transcription.provider,
    transcription_model: transcription.model,
    transcription_attempted_at: new Date().toISOString(),
  };
  if (!transcription.ok) {
    Object.assign(nextMetadata, {
      transcription_status: "failed",
      transcription_error: transcription.error,
      transcription_retryable: true,
    });
    await updateCustomerMediaMetadata({
      supabase: args.supabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      messageId: args.messageId,
      metadata: nextMetadata,
    });
    throw new Error(`human_audio_transcription_failed: ${transcription.error}`);
  }

  const transcript = asTrimmedString(transcription.transcript);
  if (!transcript) throw new Error("human_audio_transcription_empty");
  Object.assign(nextMetadata, {
    audio_transcript: transcript,
    transcription_status: "succeeded",
    transcription_error: null,
    transcription_retryable: false,
    transcription_completed_at: new Date().toISOString(),
  });
  await updateCustomerMediaMetadata({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    messageId: args.messageId,
    metadata: nextMetadata,
  });
  return { transcript, metadata: nextMetadata };
}

async function ensureHumanAppEchoMedia(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  conversationId: string;
  message: MessageRow;
  extracted: ReturnType<typeof extractIncomingMessage>;
}) {
  const rawType = args.extracted.rawMessageType;
  const media = rawType === "audio"
    ? { id: args.extracted.audioMediaId, mime: args.extracted.audioMimeType, kind: "audio" as const, base: "whatsapp-human-audio" }
    : rawType === "image"
      ? { id: args.extracted.imageMediaId, mime: args.extracted.imageMimeType, kind: "image" as const, base: "whatsapp-human-image" }
      : rawType === "video"
        ? { id: args.extracted.videoMediaId, mime: args.extracted.videoMimeType, kind: "video" as const, base: "whatsapp-human-video" }
        : rawType === "document"
          ? { id: args.extracted.documentMediaId, mime: args.extracted.documentMimeType, kind: "document" as const, base: "whatsapp-human-document" }
          : null;
  if (!media?.id) return args.message;
  const current = getMessageMetadata(args.message.metadata);
  const hasStorage = Boolean(asTrimmedString(current.storage_bucket) && asTrimmedString(current.storage_path));
  let stored: DownloadAndStoreWhatsappInboundMediaResult | null = null;
  if (!hasStorage) {
    stored = await downloadAndStoreWhatsappInboundMedia({
      supabase: args.supabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      mediaId: media.id,
      mediaKind: media.kind,
      preferredMimeType: media.mime,
      fallbackBaseName: media.base,
    });
  }
  const nextMetadata: Record<string, unknown> = {
    ...current,
    media_origin: "human",
    attachment_kind: media.kind,
    whatsapp_media_id: media.id,
    ...(stored ? {
      mime_type: stored.mimeType,
      storage_bucket: stored.storageBucket,
      storage_path: stored.storagePath,
      original_file_name: stored.originalFileName,
      size_bytes: stored.sizeBytes,
      sha256: stored.sha256,
    } : {}),
  };
  await updateCustomerMediaMetadata({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    messageId: args.message.id,
    metadata: nextMetadata,
  });
  return { ...args.message, metadata: nextMetadata };
}

async function ingestCommercialConversationFactsOrThrow(args: Parameters<typeof ingestCommercialConversationFactsFromMessage>[0]) {
  const result = await ingestCommercialConversationFactsFromMessage(args);
  if (result.errors.length > 0) {
    throw new Error("commercial_conversation_fact_ingestion_failed");
  }
  if (String(args.message.message_type || "").trim().toLowerCase() === "audio") {
    const factExtractionStatus = resolveAudioFactExtractionStatus(result);
    if (factExtractionStatus) {
      await markAudioRetentionEligibleBySystem({
        supabase: args.supabase,
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        messageId: args.message.id,
        factExtractionStatus,
      });
    }
  }
  return result;
}

async function processHumanAppEcho(args: {
  supabase: SupabaseClient;
  inbox: InboxRow;
  extracted: ReturnType<typeof extractIncomingMessage>;
}) {
  const { extracted } = args;
  const businessPhone = normalizePhone(extracted.displayPhoneNumber || "");
  const hasMediaIdentity = Boolean(
    extracted.audioMediaId ||
      extracted.imageMediaId ||
      extracted.videoMediaId ||
      extracted.documentMediaId,
  );
  const hasValidPayload = Boolean(
    extracted.textBody ||
      hasMediaIdentity ||
      extracted.locationLatitude !== undefined ||
      extracted.contactsPayload,
  );
  if (
    !extracted.toPhoneNormalized ||
    !businessPhone ||
    extracted.fromPhoneNormalized !== businessPhone
  ) {
    throw new Error("invalid_business_app_message_echo_identity");
  }

  const thread = await resolveWhatsappInboundThreadBySystem({
    supabase: args.supabase,
    organizationId: args.inbox.organization_id,
    storeId: args.inbox.store_id,
    whatsappIdentity: extracted.toPhoneNormalized,
    contactName: extracted.contactName,
  });

  const existing = await findExistingMessageByExternalId(
    args.supabase,
    args.inbox.organization_id,
    args.inbox.store_id,
    extracted.messageId || args.inbox.external_event_id,
  );
  if (existing?.id && existing.conversation_id !== thread.conversationId) {
    throw new Error("business_app_echo_conversation_scope_mismatch");
  }

  if (existing?.id) {
    let existingMessage = await ensureHumanAppEchoMedia({
      supabase: args.supabase,
      organizationId: args.inbox.organization_id,
      storeId: args.inbox.store_id,
      conversationId: existing.conversation_id,
      message: existing,
      extracted,
    });
    if (extracted.rawMessageType === "audio") {
      const transcript = await ensureHumanAppEchoAudioTranscript({
        supabase: args.supabase,
        organizationId: args.inbox.organization_id,
        storeId: args.inbox.store_id,
        conversationId: existing.conversation_id,
        messageId: existing.id,
        metadata: existing.metadata || {},
      });
      existingMessage = {
        ...existing,
        content: transcript.transcript,
        metadata: transcript.metadata,
      };
    }
    await reconcilePersistedWhatsappStatuses({
      supabase: args.supabase,
      organizationId: args.inbox.organization_id,
      storeId: args.inbox.store_id,
      externalMessageId: extracted.messageId || args.inbox.external_event_id,
    });
    await ingestCommercialConversationFactsOrThrow({
      supabase: args.supabase,
      organizationId: args.inbox.organization_id,
      storeId: args.inbox.store_id,
      leadId: existing.lead_id || thread.leadId,
      conversationId: existing.conversation_id,
      message: {
        ...existingMessage,
        sender: "human",
        message_type: existingMessage.message_type || extracted.rawMessageType,
        content: existingMessage.content || extracted.textBody || null,
      },
    });
    await completeHumanEchoIngress({
      supabase: args.supabase,
      organizationId: args.inbox.organization_id,
      storeId: args.inbox.store_id,
      conversationId: existing.conversation_id,
      messageId: extracted.messageId || args.inbox.external_event_id,
    });
    return {
      messageId: existing.id,
      leadId: existing.lead_id || thread.leadId,
      conversationId: existing.conversation_id,
      ingressStatus: "duplicate_completed",
    };
  }

  if (!hasValidPayload) {
    throw new Error("invalid_business_app_message_echo_payload");
  }

  // The trusted ingress RPC atomically records the pending echo and enters
  // human takeover under the conversation lock. It does not trust metadata.
  const ingressStatus = await beginHumanEchoIngress({
    supabase: args.supabase,
    organizationId: args.inbox.organization_id,
    storeId: args.inbox.store_id,
    conversationId: thread.conversationId,
    messageId: extracted.messageId || args.inbox.external_event_id,
    messageAt: extracted.messageTimestampIso,
  });
  if (ingressStatus !== "claimed") {
    if (ingressStatus === "duplicate_pending") {
      const recovered = await findExistingMessageByExternalId(
        args.supabase,
        args.inbox.organization_id,
        args.inbox.store_id,
        extracted.messageId || args.inbox.external_event_id,
      );
      if (recovered?.id && recovered.conversation_id === thread.conversationId) {
        const enriched = await ensureHumanAppEchoMedia({
          supabase: args.supabase,
          organizationId: args.inbox.organization_id,
          storeId: args.inbox.store_id,
          conversationId: recovered.conversation_id,
          message: recovered,
          extracted,
        });
        if (extracted.rawMessageType === "audio") {
          await ensureHumanAppEchoAudioTranscript({
            supabase: args.supabase,
            organizationId: args.inbox.organization_id,
            storeId: args.inbox.store_id,
            conversationId: recovered.conversation_id,
            messageId: recovered.id,
            metadata: enriched.metadata || {},
          });
        }
        await reconcilePersistedWhatsappStatuses({
          supabase: args.supabase,
          organizationId: args.inbox.organization_id,
          storeId: args.inbox.store_id,
          externalMessageId: extracted.messageId || args.inbox.external_event_id,
        });
        await completeHumanEchoIngress({
          supabase: args.supabase,
          organizationId: args.inbox.organization_id,
          storeId: args.inbox.store_id,
          conversationId: recovered.conversation_id,
          messageId: extracted.messageId || args.inbox.external_event_id,
        });
        return { messageId: recovered.id, leadId: recovered.lead_id || thread.leadId, conversationId: recovered.conversation_id, ingressStatus };
      }
      throw new Error("human_echo_ingress_processing_in_progress");
    }
    return {
      messageId: null,
      leadId: thread.leadId,
      conversationId: thread.conversationId,
      ingressStatus,
    };
  }

  let storedMedia: DownloadAndStoreWhatsappInboundMediaResult | null = null;
  if (extracted.rawMessageType === "audio") {
    storedMedia = await downloadAndStoreWhatsappInboundMedia({
      supabase: args.supabase,
      organizationId: args.inbox.organization_id,
      storeId: args.inbox.store_id,
      conversationId: thread.conversationId,
      mediaId: extracted.audioMediaId!,
      mediaKind: "audio",
      preferredMimeType: extracted.audioMimeType,
      fallbackBaseName: "whatsapp-human-audio",
    });
  }

  const persistedMessageType = new Set([
    "text",
    "image",
    "audio",
    "video",
    "document",
  ]).has(extracted.rawMessageType || "")
    ? extracted.rawMessageType || "text"
    : "text";
  const inserted = await insertHumanAppEchoMessage({
    supabase: args.supabase,
    conversationId: thread.conversationId,
    inbox: args.inbox,
    messageId: extracted.messageId || args.inbox.external_event_id,
    content: extracted.textBody || (
      extracted.rawMessageType === "audio"
        ? "Funcionário enviou um áudio."
        : persistedMessageType === "text" && extracted.rawMessageType !== "text"
          ? `Funcionário enviou uma mensagem não suportada (${extracted.rawMessageType || "desconhecida"}).`
          : `Funcionário enviou uma mensagem do tipo ${extracted.rawMessageType || persistedMessageType}.`
    ),
    fromPhone: extracted.fromPhoneRaw || "",
    toPhone: extracted.toPhoneRaw || "",
    phoneNumberId: extracted.phoneNumberId || "",
    contactName: extracted.contactName,
    rawMessageType: persistedMessageType,
    originalMessageType: extracted.rawMessageType,
    whatsappBusinessAccountId: extracted.whatsappBusinessAccountId,
    displayPhoneNumber: extracted.displayPhoneNumber,
    humanActivityAt: extracted.messageTimestampIso,
    storedMedia,
    whatsappMediaId: extracted.audioMediaId,
  });

  await reconcilePersistedWhatsappStatuses({
    supabase: args.supabase,
    organizationId: args.inbox.organization_id,
    storeId: args.inbox.store_id,
    externalMessageId: extracted.messageId || args.inbox.external_event_id,
  });

  let persistedHumanMessage: InsertMessageResult = inserted;
  if (extracted.rawMessageType === "audio") {
    const transcript = await ensureHumanAppEchoAudioTranscript({
      supabase: args.supabase,
      organizationId: args.inbox.organization_id,
      storeId: args.inbox.store_id,
      conversationId: inserted.conversation_id || thread.conversationId,
      messageId: inserted.id!,
      metadata: inserted.metadata || {},
    });
    persistedHumanMessage = {
      ...inserted,
      content: transcript.transcript,
      metadata: transcript.metadata,
    };
  }

  await ingestCommercialConversationFactsOrThrow({
    supabase: args.supabase,
    organizationId: args.inbox.organization_id,
    storeId: args.inbox.store_id,
    leadId: persistedHumanMessage.lead_id || thread.leadId,
    conversationId: persistedHumanMessage.conversation_id || thread.conversationId,
    message: {
      id: persistedHumanMessage.id!,
      sender: "human",
      content: persistedHumanMessage.content || args.extracted.textBody || null,
      message_type: args.extracted.rawMessageType,
      metadata: persistedHumanMessage.metadata || null,
      conversation_session_id: (persistedHumanMessage as InsertMessageResult & { conversation_session_id?: string | null }).conversation_session_id,
    },
  });

  await completeHumanEchoIngress({
    supabase: args.supabase,
    organizationId: args.inbox.organization_id,
    storeId: args.inbox.store_id,
    conversationId: persistedHumanMessage.conversation_id || thread.conversationId,
    messageId: extracted.messageId || args.inbox.external_event_id,
  });

  return {
    messageId: inserted.id,
    leadId: thread.leadId,
    conversationId: thread.conversationId,
    ingressStatus,
  };
}

async function insertIncomingImageMessage(args: {
  supabase: SupabaseClient;
  conversationId: string;
  inbox: InboxRow;
  messageId: string;
  fromPhone: string;
  phoneNumberId: string;
  contactName: string | null;
  whatsappBusinessAccountId: string | null;
  displayPhoneNumber: string | null;
  mediaId: string;
  mimeType: string | null;
  sha256: string | null;
  caption: string | null;
  storageBucket: string;
  storagePath: string;
  originalFileName: string;
  sizeBytes: number;
  classificationMetadata?: Record<string, unknown>;
}) {
  return insertIncomingMessage({
    supabase: args.supabase,
    conversationId: args.conversationId,
    inbox: args.inbox,
    messageId: args.messageId,
    textBody: args.caption || "Cliente enviou uma imagem.",
    fromPhone: args.fromPhone,
    phoneNumberId: args.phoneNumberId,
    contactName: args.contactName,
    rawMessageType: "image",
    whatsappBusinessAccountId: args.whatsappBusinessAccountId,
    displayPhoneNumber: args.displayPhoneNumber,
    messageType: "image",
    content: args.caption || "Cliente enviou uma imagem.",
    mediaUrl: args.storagePath,
    metadata: {
      media_origin: "customer",
      attachment_kind: "image",
      whatsapp_media_id: args.mediaId,
      mime_type: args.mimeType,
      sha256: args.sha256,
      caption: args.caption,
      storage_bucket: args.storageBucket,
      storage_path: args.storagePath,
      original_file_name: args.originalFileName,
      size_bytes: args.sizeBytes,
      downloaded_from_meta: true,
      ...(args.classificationMetadata || {}),
    },
  });
}

async function insertIncomingAudioMessage(args: {
  supabase: SupabaseClient;
  conversationId: string;
  inbox: InboxRow;
  messageId: string;
  fromPhone: string;
  phoneNumberId: string;
  contactName: string | null;
  whatsappBusinessAccountId: string | null;
  displayPhoneNumber: string | null;
  mediaId: string;
  mimeType: string | null;
  sha256: string | null;
  isVoiceMessage: boolean | null;
  storageBucket: string;
  storagePath: string;
  originalFileName: string;
  sizeBytes: number;
  classificationMetadata?: Record<string, unknown>;
}) {
  return insertIncomingMessage({
    supabase: args.supabase,
    conversationId: args.conversationId,
    inbox: args.inbox,
    messageId: args.messageId,
    textBody: "Cliente enviou um audio.",
    fromPhone: args.fromPhone,
    phoneNumberId: args.phoneNumberId,
    contactName: args.contactName,
    rawMessageType: "audio",
    whatsappBusinessAccountId: args.whatsappBusinessAccountId,
    displayPhoneNumber: args.displayPhoneNumber,
    messageType: "audio",
    content: "Cliente enviou um audio.",
    mediaUrl: args.storagePath,
    metadata: {
      media_origin: "customer",
      attachment_kind: "audio",
      whatsapp_media_id: args.mediaId,
      mime_type: args.mimeType,
      sha256: args.sha256,
      storage_bucket: args.storageBucket,
      storage_path: args.storagePath,
      original_file_name: args.originalFileName,
      size_bytes: args.sizeBytes,
      downloaded_from_meta: true,
      voice: args.isVoiceMessage,
      is_voice_message: args.isVoiceMessage,
      ...(args.classificationMetadata || {}),
    },
  });
}

async function insertIncomingVideoMessage(args: {
  supabase: SupabaseClient;
  conversationId: string;
  inbox: InboxRow;
  messageId: string;
  fromPhone: string;
  phoneNumberId: string;
  contactName: string | null;
  whatsappBusinessAccountId: string | null;
  displayPhoneNumber: string | null;
  mediaId: string;
  mimeType: string | null;
  sha256: string | null;
  caption: string | null;
  storageBucket: string;
  storagePath: string;
  originalFileName: string;
  sizeBytes: number;
  classificationMetadata?: Record<string, unknown>;
}) {
  const content = args.caption || "Cliente enviou um video.";

  return insertIncomingMessage({
    supabase: args.supabase,
    conversationId: args.conversationId,
    inbox: args.inbox,
    messageId: args.messageId,
    textBody: content,
    fromPhone: args.fromPhone,
    phoneNumberId: args.phoneNumberId,
    contactName: args.contactName,
    rawMessageType: "video",
    whatsappBusinessAccountId: args.whatsappBusinessAccountId,
    displayPhoneNumber: args.displayPhoneNumber,
    messageType: "video",
    content,
    mediaUrl: args.storagePath,
    metadata: {
      media_origin: "customer",
      attachment_kind: "video",
      whatsapp_media_id: args.mediaId,
      mime_type: args.mimeType,
      sha256: args.sha256,
      caption: args.caption,
      storage_bucket: args.storageBucket,
      storage_path: args.storagePath,
      original_file_name: args.originalFileName,
      size_bytes: args.sizeBytes,
      downloaded_from_meta: true,
      ...(args.classificationMetadata || {}),
    },
  });
}

async function insertIncomingDocumentMessage(args: {
  supabase: SupabaseClient;
  conversationId: string;
  inbox: InboxRow;
  messageId: string;
  fromPhone: string;
  phoneNumberId: string;
  contactName: string | null;
  whatsappBusinessAccountId: string | null;
  displayPhoneNumber: string | null;
  mediaId: string;
  mimeType: string | null;
  sha256: string | null;
  caption: string | null;
  fileName: string | null;
  storageBucket: string;
  storagePath: string;
  originalFileName: string;
  sizeBytes: number;
  classificationMetadata?: Record<string, unknown>;
}) {
  const content =
    args.caption ||
    (args.fileName
      ? `Cliente enviou o arquivo ${args.fileName}.`
      : "Cliente enviou um arquivo.");

  return insertIncomingMessage({
    supabase: args.supabase,
    conversationId: args.conversationId,
    inbox: args.inbox,
    messageId: args.messageId,
    textBody: content,
    fromPhone: args.fromPhone,
    phoneNumberId: args.phoneNumberId,
    contactName: args.contactName,
    rawMessageType: "document",
    whatsappBusinessAccountId: args.whatsappBusinessAccountId,
    displayPhoneNumber: args.displayPhoneNumber,
    messageType: "document",
    content,
    mediaUrl: args.storagePath,
    metadata: {
      media_origin: "customer",
      attachment_kind: "file",
      whatsapp_media_id: args.mediaId,
      mime_type: args.mimeType,
      sha256: args.sha256,
      caption: args.caption,
      storage_bucket: args.storageBucket,
      storage_path: args.storagePath,
      original_file_name: args.originalFileName,
      size_bytes: args.sizeBytes,
      downloaded_from_meta: true,
      ...(args.classificationMetadata || {}),
    },
  });
}

function buildMediaClassificationMetadata(args: {
  messageType: string;
  mimeType: string | null;
  fileName: string | null;
  content: string | null;
  contextMessageId?: string | null;
  recentConversationText?: string[];
}) {
  const classification = classifyIncomingMediaMessage({
    messageType: args.messageType,
    mimeType: args.mimeType,
    fileName: args.fileName,
    content: args.content,
    sender: "user",
    direction: "incoming",
    sourceChannel: "whatsapp",
    recentConversationText: args.recentConversationText,
  });

  return {
    media_purpose: classification.mediaPurpose,
    media_purpose_normalized: classification.mediaPurpose,
    media_classification_confidence: classification.confidence,
    media_classification_reason: classification.reason,
    media_requires_ai_analysis: classification.requiresAiAnalysis,
    media_requires_human_review: classification.requiresHumanReview,
    media_classified_by: "classifyIncomingMediaMessage",
    ...(args.contextMessageId ? { context_message_id: args.contextMessageId } : {}),
  } satisfies Record<string, unknown>;
}

function isCustomerMediaMessageType(
  value: string | null | undefined,
): value is "image" | "audio" | "video" | "document" {
  return value === "image" || value === "audio" || value === "video" || value === "document";
}

async function loadRecentConversationText(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  conversationId: string;
}) {
  const { data, error } = await args.supabase
    .from("messages")
    .select("content, sender, direction")
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .eq("conversation_id", args.conversationId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(12);
  if (error) throw new Error(`Falha ao carregar contexto comercial recente: ${error.message}`);
  return (data || [])
    .filter((row: { content?: unknown }) => typeof row.content === "string")
    .map((row: { content?: unknown }) => row.content as string);
}

type PendingCustomerCommercialClarification = {
  id: string;
  content: string | null;
  metadata: Record<string, unknown>;
  kind: "payment_proof" | "cancellation_reason";
};

async function loadPendingCustomerCommercialClarification(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  conversationId: string;
}): Promise<PendingCustomerCommercialClarification | null> {
  const { data, error } = await args.supabase
    .from("messages")
    .select("id, content, metadata")
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .eq("conversation_id", args.conversationId)
    .eq("sender", "user")
    .eq("direction", "incoming")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(24);
  if (error) throw new Error(`Falha ao consultar esclarecimentos comerciais pendentes: ${error.message}`);

  for (const row of data || []) {
    const rawMetadata = (row as { metadata?: unknown }).metadata;
    const metadata = getMessageMetadata(isRecord(rawMetadata) ? rawMetadata : null);
    const kind = metadata.customer_clarification_kind;
    const status = metadata.customer_clarification_status;
    if (
      status === "pending" &&
      (kind === "payment_proof" || kind === "cancellation_reason")
    ) {
      return {
        id: String((row as { id: unknown }).id),
        content: typeof (row as { content?: unknown }).content === "string" ? (row as { content: string }).content : null,
        metadata,
        kind,
      };
    }
  }
  return null;
}

async function updateCustomerClarificationMetadata(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  conversationId: string;
  messageId: string;
  metadata: Record<string, unknown>;
}) {
  const { data, error } = await args.supabase
    .from("messages")
    .update({ metadata: args.metadata })
    .eq("id", args.messageId)
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .eq("conversation_id", args.conversationId)
    .eq("sender", "user")
    .is("deleted_at", null)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(`Falha ao atualizar esclarecimento comercial: ${error.message}`);
  if (!data?.id) throw new Error("Esclarecimento comercial nao encontrado para atualizacao.");
}

async function resolvePendingCustomerCommercialClarification(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  conversationId: string;
  sourceMessageId: string;
  content: string | null;
  customerName?: string | null;
  commercialOpportunityId?: string | null;
  recentConversationText?: string[];
}) {
  const pending = await loadPendingCustomerCommercialClarification(args);
  if (!pending) return null;

  const normalized = String(args.content || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
  const isYes = /^(sim|s|confirmo|confirmado|e esse mesmo)$/.test(normalized);
  const isNo = /^(nao|n|negativo|nao e|nao foi)$/.test(normalized);
  const refusal = pending.kind === "cancellation_reason" && isCustomerCancellationReasonRefusal(args.content);

  if (!isYes && !isNo && !refusal) return null;

  if (pending.kind === "payment_proof") {
    await updateCustomerClarificationMetadata({
      ...args,
      messageId: pending.id,
      metadata: {
        ...pending.metadata,
        customer_clarification_status: isYes ? "confirmed" : "rejected",
        customer_clarification_response_message_id: args.sourceMessageId,
      },
    });
    if (!isYes) return { kind: "payment_proof_clarification_rejected" as const };
    const alert = await enqueueCustomerCommercialAlert({
      supabase: args.supabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      leadId: undefined,
      conversationId: args.conversationId,
      sourceMessageId: pending.id,
      source: PAYMENT_PROOF_SOURCE,
      customerName: args.customerName,
      storageBucket: String(pending.metadata.storage_bucket || ""),
      storagePath: String(pending.metadata.storage_path || ""),
      commercialOpportunityId: args.commercialOpportunityId,
      reference: "customer_confirmed_ambiguous_media",
      eventSuffix: "confirmed",
    });
    return alert;
  }

  await updateCustomerClarificationMetadata({
    ...args,
    messageId: pending.id,
    metadata: {
      ...pending.metadata,
      customer_clarification_status: "reason_received",
      cancellation_reason: refusal ? null : String(args.content || "").trim(),
      cancellation_reason_informed: !refusal,
      customer_clarification_response_message_id: args.sourceMessageId,
    },
  });
  return enqueueCustomerCommercialAlert({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    leadId: undefined,
    conversationId: args.conversationId,
    sourceMessageId: pending.id,
    source: CANCELLATION_REQUEST_SOURCE,
    customerName: args.customerName,
    reason: refusal ? null : String(args.content || "").trim(),
    commercialOpportunityId: args.commercialOpportunityId,
    eventSuffix: "reason_update",
  });
}

async function enqueueCustomerCommercialIntent(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  leadId: string;
  conversationId: string;
  sourceMessageId: string;
  customerName?: string | null;
  currentContent?: string | null;
  recentConversationText?: string[];
  metadata?: Record<string, unknown> | null;
  commercialOpportunityId?: string | null;
}) {
  const pendingResolution = await resolvePendingCustomerCommercialClarification({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    sourceMessageId: args.sourceMessageId,
    content: args.currentContent ?? null,
    customerName: args.customerName,
    commercialOpportunityId: args.commercialOpportunityId,
    recentConversationText: args.recentConversationText,
  });
  if (pendingResolution) return pendingResolution;

  const cancellation = detectCustomerCancellationRequest(args.currentContent);
  if (cancellation) {
    if (cancellation.needsReason) {
      const pendingMetadata = {
        ...(args.metadata || {}),
        customer_clarification_kind: "cancellation_reason",
        customer_clarification_status: "pending",
        cancellation_reason_informed: false,
      };
      await updateCustomerMediaMetadata({
        supabase: args.supabase,
        organizationId: args.organizationId,
        storeId: args.storeId,
        conversationId: args.conversationId,
        messageId: args.sourceMessageId,
        metadata: pendingMetadata,
      });
      await insertCustomerAssistantText({
        supabase: args.supabase,
        conversationId: args.conversationId,
        content: renderCancellationReasonQuestion(),
        metadata: {
          customer_clarification_kind: "cancellation_reason",
          customer_clarification_for_message_id: args.sourceMessageId,
        },
      });
    }
    const alert = await enqueueCustomerCommercialAlert({
      supabase: args.supabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      leadId: args.leadId,
      conversationId: args.conversationId,
      sourceMessageId: args.sourceMessageId,
      source: CANCELLATION_REQUEST_SOURCE,
      customerName: args.customerName,
      reason: cancellation.reason,
      commercialOpportunityId: args.commercialOpportunityId,
    });
    return cancellation.needsReason
      ? { ...alert, pendingCustomerClarification: true as const }
      : alert;
  }

  const media = classifyCustomerMediaForPayment({
    messageType: String(args.metadata?.message_type || ""),
    mimeType: String(args.metadata?.mime_type || ""),
    fileName: String(args.metadata?.original_file_name || ""),
    caption: args.currentContent,
    recentConversationText: args.recentConversationText,
  });
  if (media.intent !== "payment_proof") return null;
  if (media.requiresCustomerConfirmation) {
    await updateCustomerMediaMetadata({
      supabase: args.supabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      messageId: args.sourceMessageId,
      metadata: {
        ...(args.metadata || {}),
        customer_clarification_kind: "payment_proof",
        customer_clarification_status: "pending",
        storage_bucket: String(args.metadata?.storage_bucket || ""),
        storage_path: String(args.metadata?.storage_path || ""),
      },
    });
    await insertCustomerAssistantText({
      supabase: args.supabase,
      conversationId: args.conversationId,
      content: renderPaymentProofClarificationQuestion(),
      metadata: {
        customer_clarification_kind: "payment_proof",
        customer_clarification_for_message_id: args.sourceMessageId,
      },
    });
    return { pendingCustomerClarification: true as const };
  }
  return enqueueCustomerCommercialAlert({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    leadId: args.leadId,
    conversationId: args.conversationId,
    sourceMessageId: args.sourceMessageId,
    source: PAYMENT_PROOF_SOURCE,
    customerName: args.customerName,
    storageBucket: String(args.metadata?.storage_bucket || ""),
    storagePath: String(args.metadata?.storage_path || ""),
    commercialOpportunityId: args.commercialOpportunityId,
    reference: media.reason,
  });
}

async function updateCustomerMediaMetadata(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  conversationId: string;
  messageId: string;
  metadata: Record<string, unknown>;
}) {
  const { data, error } = await args.supabase
    .from("messages")
    .update({ metadata: args.metadata })
    .eq("id", args.messageId)
    .eq("organization_id", args.organizationId)
    .eq("store_id", args.storeId)
    .eq("conversation_id", args.conversationId)
    .is("deleted_at", null)
    .select("id")
    .maybeSingle();

  if (error) {
    throw new Error(`Falha ao atualizar inteligencia da media: ${error.message}`);
  }
  if (!data?.id || data.id !== args.messageId) {
    throw new Error(
      "Falha ao atualizar inteligencia da media: nenhuma linha correspondente foi atualizada.",
    );
  }
}

async function processCustomerMediaIntelligence(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  conversationId: string;
  message: MessageRow;
  messageType: "image" | "audio" | "video" | "document";
  mimeType: string | null;
  fileName: string | null;
  content: string | null;
  recentConversationText?: string[];
}) {
  const currentMetadata = getMessageMetadata(args.message.metadata);
  const classificationMetadata = buildMediaClassificationMetadata({
    messageType: args.messageType,
    mimeType: args.mimeType,
    fileName: args.fileName,
    content: args.content,
    recentConversationText: args.recentConversationText,
  });
  let metadata: Record<string, unknown> = { ...currentMetadata, ...classificationMetadata };
  if (args.messageType === "audio" && !asTrimmedString(metadata.audio_transcript)) {
    metadata.transcription_status = "pending";
  }
  if (
    args.messageType === "image" &&
    metadata.media_purpose_normalized === "customer_location_photo" &&
    !isRecord(metadata.location_photo_analysis)
  ) {
    metadata.visual_analysis_status = "pending";
  }
  const bucket = asTrimmedString(metadata.storage_bucket);
  const storagePath = asTrimmedString(metadata.storage_path);

  if (!bucket || !storagePath) {
    throw new Error("media_storage_identity_missing");
  }

  if (args.messageType === "audio") {
    const existingTranscript = asTrimmedString(metadata.audio_transcript);
    if (
      existingTranscript &&
      String(metadata.transcription_status || "").trim().toLowerCase() === "succeeded"
    ) {
      metadata = {
        ...metadata,
        transcription_status: "succeeded",
      };
    } else {
      const transcription = await transcribeCustomerAudioFromStorage({
        supabase: args.supabase,
        bucket,
        storagePath,
        fileName: asTrimmedString(metadata.original_file_name) || "customer-audio.webm",
        mimeType: args.mimeType,
      });
      if (!transcription.ok) {
        await updateCustomerMediaMetadata({
          supabase: args.supabase,
          organizationId: args.organizationId,
          storeId: args.storeId,
          conversationId: args.conversationId,
          messageId: args.message.id,
          metadata: {
            ...metadata,
            transcription_status: "failed",
            transcription_provider: transcription.provider,
            transcription_model: transcription.model,
            transcription_error: transcription.error,
          },
        });
        throw new Error(`customer_audio_transcription_failed: ${transcription.error}`);
      }
      metadata = {
        ...metadata,
        audio_transcript: transcription.transcript,
        transcription_status: "succeeded",
        transcription_provider: transcription.provider,
        transcription_model: transcription.model,
        transcription_error: null,
        transcription_completed_at: new Date().toISOString(),
      };
    }
  }

  if (
    args.messageType === "image" &&
    metadata.media_purpose_normalized === "customer_location_photo"
  ) {
    const existingAnalysis =
      isRecord(metadata.location_photo_analysis) &&
      String(metadata.visual_analysis_status || "").trim().toLowerCase() === "succeeded";
    if (!existingAnalysis) {
      const analysis = await analyzeCustomerLocationPhotoFromStorage({
        supabase: args.supabase,
        bucket,
        storagePath,
        fileName: asTrimmedString(metadata.original_file_name) || "customer-image.jpg",
        mimeType: args.mimeType,
      });
      if (!analysis.ok) {
        await updateCustomerMediaMetadata({
          supabase: args.supabase,
          organizationId: args.organizationId,
          storeId: args.storeId,
          conversationId: args.conversationId,
          messageId: args.message.id,
          metadata: {
            ...metadata,
            visual_analysis_status: "failed",
            visual_analysis_provider: analysis.provider,
            visual_analysis_model: analysis.model,
            visual_analysis_error: analysis.error,
          },
        });
        throw new Error(`customer_location_photo_analysis_failed: ${analysis.error}`);
      }
      metadata = {
        ...metadata,
        location_photo_analysis: analysis.analysis,
        visual_analysis_status: "succeeded",
        visual_analysis_provider: analysis.provider,
        visual_analysis_model: analysis.model,
        visual_analysis_error: null,
        visual_analysis_completed_at: new Date().toISOString(),
      };
    }
  }

  await updateCustomerMediaMetadata({
    supabase: args.supabase,
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    messageId: args.message.id,
    metadata,
  });
  return metadata;
}

export function resolveCustomerMessageForAiDispatch(args: {
  rawMessageType: string;
  textBody?: string | null;
  imageCaption?: string | null;
  videoCaption?: string | null;
  documentCaption?: string | null;
  documentFilename?: string | null;
  metadata?: Record<string, unknown> | null;
  canonicalLocation?: CanonicalLocation | null;
  canonicalContacts?: CanonicalContact[] | null;
}) {
  if (args.rawMessageType === "audio") {
    const transcript = asTrimmedString(args.metadata?.audio_transcript);
    if (!transcript) {
      throw new Error("customer_audio_transcript_missing");
    }
    return transcript;
  }

  return (
    asTrimmedString(args.textBody) ||
    asTrimmedString(args.imageCaption) ||
    asTrimmedString(args.videoCaption) ||
    asTrimmedString(args.documentCaption) ||
    (args.rawMessageType === "image"
      ? "Cliente enviou uma imagem."
      : args.rawMessageType === "video"
        ? "Cliente enviou um video."
        : args.rawMessageType === "document"
          ? `Cliente enviou o arquivo ${asTrimmedString(args.documentFilename) || "anexo"}.`
          : args.rawMessageType === "location"
            ? buildLocationContent(args.canonicalLocation as CanonicalLocation)
            : args.rawMessageType === "contacts"
              ? buildContactsContent(args.canonicalContacts as CanonicalContact[])
              : "")
  );
}

async function loadConversationAutomationState(args: {
  supabase: SupabaseClient;
  organizationId: string;
  conversationId: string;
}) {
  const { data, error } = await args.supabase
    .from("conversations")
    .select("id, organization_id, lead_id, status, is_human_active, last_message_at, created_at")
    .eq("id", args.conversationId)
    .eq("organization_id", args.organizationId)
    .maybeSingle();

  if (error) {
    throw new Error(`Falha ao consultar estado atual da conversa: ${error.message}`);
  }

  return (data as ConversationRow | null) ?? null;
}

async function loadConversationAiWindowState(args: {
  supabase: SupabaseClient;
  conversationId: string;
}) {
  const { data, error } = await args.supabase
    .from("conversation_ai_window_state")
    .select("conversation_id, next_resume_at")
    .eq("conversation_id", args.conversationId)
    .maybeSingle();

  if (error) {
    throw new Error(`Falha ao consultar janela da IA da conversa: ${error.message}`);
  }

  return (data as ConversationAiWindowStateRow | null) ?? null;
}

export async function dispatchAiSalesReplyForConversation(args: {
  supabase: SupabaseClient;
  organizationId: string;
  storeId: string;
  conversationId: string;
  messageId?: string | null;
  customerMessage?: string | null;
  runAiFlow?: typeof generateAndSaveAiSalesReply;
  workerClaim?: SalesAiWorkerClaimContext;
  onPersistedReply?: (messageId: string) => void;
}) {
  const messageId = String(args.messageId || "").trim();
  const customerMessage = String(args.customerMessage || "").trim();

  if (messageId && customerMessage) {
    const operationalRoute = await routeIncomingCustomerReplyToOperationalTask({
      supabase: args.supabase,
      organizationId: args.organizationId,
      storeId: args.storeId,
      conversationId: args.conversationId,
      messageId,
      customerMessage,
      workerName: "whatsapp-inbox-inline-router",
    });

    if (operationalRoute.handled) {
      return {
        ai_status: operationalRoute.ok
          ? ("routed_operational_task" as const)
          : ("failed" as const),
        ai_error: operationalRoute.ok
          ? null
          : safeAiError(
              operationalRoute.error ||
                operationalRoute.reason ||
                "operational_customer_reply_failed",
            ),
        ai_message_id: null,
      };
    }
  }

  const conversationState = await loadConversationAutomationState({
    supabase: args.supabase,
    organizationId: args.organizationId,
    conversationId: args.conversationId,
  });

  if (!conversationState?.id) {
    return {
      ai_status: "failed" as const,
      ai_error: "conversation_not_found_after_insert",
      ai_message_id: null,
    };
  }

  if (!isSalesAiConversationStatusEligible(conversationState.status)) {
    return {
      ai_status: "failed" as const,
      ai_error: "conversation_not_active",
      ai_message_id: null,
    };
  }

  if (conversationState.is_human_active === true) {
    return {
      ai_status: "skipped_human_active" as const,
      ai_error: null,
      ai_message_id: null,
    };
  }

  // The ingress fence is a production authority, not an optional test hook.
  // Missing RPC support fails closed so generation can never outrun ingress.
  const { data: fence, error: fenceError } = await args.supabase.rpc(
    "is_human_echo_ingress_pending_by_system",
    {
      p_organization_id: args.organizationId,
      p_store_id: args.storeId,
      p_conversation_id: args.conversationId,
    },
  );
  if (fenceError) {
    throw new Error(`HUMAN_ECHO_INGRESS_FENCE_UNAVAILABLE: ${fenceError.message}`);
  }
  if (fence === true || (Array.isArray(fence) && fence[0] === true)) {
    return {
      ai_status: "skipped_human_active" as const,
      ai_error: null,
      ai_message_id: null,
    };
  }

  const windowState = await loadConversationAiWindowState({
    supabase: args.supabase,
    conversationId: args.conversationId,
  });

  if (isFutureIso(windowState?.next_resume_at)) {
    return {
      ai_status: "skipped_ai_paused" as const,
      ai_error: null,
      ai_message_id: null,
    };
  }

  const aiResult = await (args.runAiFlow || generateAndSaveAiSalesReply)({
    organizationId: args.organizationId,
    storeId: args.storeId,
    conversationId: args.conversationId,
    workerClaim: args.workerClaim,
  });

  if (aiResult.ok) {
    if (!String(aiResult.messageId || "").trim()) {
      return {
        ai_status: "failed" as const,
        ai_error: "AI_REPLY_NOT_PERSISTED",
        ai_message_id: null,
      };
    }

    if (aiResult.persisted === true) {
      args.onPersistedReply?.(
        String(aiResult.messageId).trim(),
      );
    }

    return {
      ai_status: "called" as const,
      ai_error: null,
      ai_message_id: aiResult.messageId ?? null,
    };
  }

  if (
    aiResult.error === "HUMAN_HANDOFF_ACTIVE" ||
    aiResult.error === "HUMAN_ACTIVE"
  ) {
    return {
      ai_status: "skipped_human_active" as const,
      ai_error: null,
      ai_message_id: null,
    };
  }

  if (
    aiResult.error === "AI_REPLY_ALREADY_EXISTS_FOR_LATEST_CUSTOMER_MESSAGE" ||
    aiResult.error === "AI_REPLY_SUPERSEDED_BY_NEWER_CUSTOMER_MESSAGE"
  ) {
    return {
      ai_status: "skipped_duplicate" as const,
      ai_error: null,
      ai_message_id: null,
    };
  }

  return {
    ai_status: "failed" as const,
    ai_error: aiResult.diagnostic
      ? formatSalesAiProcessingError(aiResult.error, aiResult.diagnostic)
      : safeAiError(aiResult.message || aiResult.error || "ai_reply_failed"),
    ai_message_id: null,
  };
}

export async function bootstrapCommercialContextBeforeInsert(
  args: BootstrapCommercialContextBeforeInsertArgs,
) {
  const organizationId = String(args.organizationId || "").trim();
  const storeId = String(args.storeId || "").trim();
  const leadId = String(args.leadId || "").trim();
  const conversationId = String(args.conversationId || "").trim();
  const whatsappIdentity = String(args.whatsappIdentity || "").trim();
  const contactName = String(args.contactName || "").trim() || null;

  if (!organizationId || !storeId || !leadId || !conversationId || !whatsappIdentity) {
    throw new Error(
      "bootstrapCommercialContextBeforeInsert requires organization, store, lead, conversation and WhatsApp identity.",
    );
  }

  const { data, error } = await args.supabase.rpc(
    "bootstrap_first_commercial_context_for_inbound_by_system",
    {
      p_organization_id: organizationId,
      p_store_id: storeId,
      p_lead_id: leadId,
      p_conversation_id: conversationId,
      p_whatsapp_identity: whatsappIdentity,
      p_contact_name: contactName,
    },
  );

  if (error) {
    throw new Error(
      `Falha ao executar o bootstrap comercial antes do insert_message: ${error.message}`,
    );
  }

  const rows = Array.isArray(data) ? data : data ? [data] : [];
  if (rows.length !== 1) {
    throw new Error(
      `bootstrap_first_commercial_context_for_inbound_by_system retornou ${rows.length} linhas; esperado exatamente 1.`,
    );
  }

  const row = rows[0] as BootstrapCommercialContextBeforeInsertRow;
  const customerId = String(row?.customer_id || "").trim();
  const customerChannelIdentityId = String(
    row?.customer_channel_identity_id || "",
  ).trim();
  const customerStoreLinkId = String(row?.customer_store_link_id || "").trim();
  const leadCustomerLinkId = String(row?.lead_customer_link_id || "").trim();
  const commercialOpportunityId =
    String(row?.commercial_opportunity_id || "").trim() || null;
  const bootstrapState = String(row?.bootstrap_state || "").trim();

  const opportunityRequiredStates = new Set([
    "existing_active_commercial_context",
    "existing_contextual_opportunity",
    "created_first_contextual_opportunity",
  ]);
  const opportunityForbiddenStates = new Set([
    "historical_context_requires_manual_resolution",
    "commercial_opportunity_exact_context_ambiguous",
  ]);

  if (
    !customerId ||
    !customerChannelIdentityId ||
    !customerStoreLinkId ||
    !leadCustomerLinkId ||
    (!opportunityRequiredStates.has(bootstrapState) &&
      !opportunityForbiddenStates.has(bootstrapState)) ||
    (opportunityRequiredStates.has(bootstrapState) && !commercialOpportunityId) ||
    (opportunityForbiddenStates.has(bootstrapState) && commercialOpportunityId) ||
    (row?.commercial_opportunity_created === true &&
      bootstrapState !== "created_first_contextual_opportunity")
  ) {
    throw new Error(
      "bootstrap_first_commercial_context_for_inbound_by_system retornou contrato inv\u00e1lido.",
    );
  }

  return {
    customerId,
    customerChannelIdentityId,
    customerStoreLinkId,
    leadCustomerLinkId,
    commercialOpportunityId,
    bootstrapState,
    customerCreated: row?.customer_created === true,
    customerChannelIdentityCreated:
      row?.customer_channel_identity_created === true,
    customerStoreLinkCreated: row?.customer_store_link_created === true,
    leadCustomerLinkCreated: row?.lead_customer_link_created === true,
    commercialOpportunityCreated: row?.commercial_opportunity_created === true,
  };
}


/**
 * Independent human quote status events are resolved
 * from persisted provider evidence, never by phone alone.
 */
async function processHumanQuoteStatusEvidence(
  supabase: SupabaseClient,
  inbox: InboxRow,
  afterMissingMessageFailure = false,
): Promise<ProcessorResultItem | null> {

  const identity = await supabase.rpc(
    "identify_human_quote_status_event_by_system",
    {
      p_organization_id: inbox.organization_id,
      p_store_id: inbox.store_id,
      p_inbox_id: inbox.id,
    },
  );

  if (identity.error) {
    throw new Error("HUMAN_QUOTE_STATUS_IDENTITY_RPC_FAILED");
  }

  const result: unknown = identity.data;

  const validUuid = (value: unknown): value is string =>
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

  if (!isRecord(result)) {
    throw new Error("HUMAN_QUOTE_STATUS_IDENTITY_INVALID");
  }

  if (
    result.outcome === "unmatched" &&
    (
      result.reason === "NO_ACCEPTED_HUMAN_QUOTE_OPERATION" ||
      result.reason === "STATUS_ID_UNAVAILABLE"
    )
  ) {
    return null;
  }

  if (
    result.outcome === "rejected" &&
    (
      result.reason === "HUMAN_QUOTE_EVENT_PROVIDER_INVALID" ||
      result.reason === "HUMAN_QUOTE_EVENT_EVIDENCE_INVALID"
    )
  ) {

    // Preserve the original finalized failure.
    // Do not reuse a released worker claim.
    if (afterMissingMessageFailure) {
      return null;
    }

    const detail = String(result.reason);

    await markInboxError(supabase, inbox, detail);

    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "failed",
      detail,
    };
  }

  if (
    result.outcome !== "matched" ||
    result.reason !== "PROVEN_HUMAN_QUOTE_STATUS_EVENT" ||
    !validUuid(result.operation_id) ||
    !validUuid(result.actor_user_id) ||
    !["lead", "phone", "responsible"].includes(
      String(result.recipient_kind)
    ) ||
    !["sent", "delivered", "read", "failed"].includes(
      String(result.status_value)
    ) ||
    typeof result.status_at !== "string" ||
    !Number.isFinite(Date.parse(result.status_at))
  ) {
    throw new Error("HUMAN_QUOTE_STATUS_IDENTITY_INVALID");
  }

  let projectionOutcome = "not_applicable";

  let messageId: string | undefined;

  if (result.recipient_kind === "lead") {

    const projection = await supabase.rpc(
      "project_human_quote_history_delivery_by_system",
      {
        p_organization_id: inbox.organization_id,
        p_store_id: inbox.store_id,
        p_actor_user_id: result.actor_user_id,
        p_operation_id: result.operation_id,
      },
    );

    if (projection.error || !isRecord(projection.data)) {
      throw new Error("HUMAN_QUOTE_STATUS_PROJECTION_FAILED");
    }

    const data = projection.data;

    const reconciled =
      (
        data.outcome === "projected" ||
        data.outcome === "unchanged"
      ) &&
      data.reason === "DELIVERY_EVIDENCE_RECONCILED" &&
      validUuid(data.message_id) &&
      ["sent", "delivered", "read", "failed"].includes(
        String(data.delivery_status)
      ) &&
      typeof data.evidence_count === "number" &&
      Number.isSafeInteger(data.evidence_count) &&
      data.evidence_count > 0;

    const deferred =
      data.outcome === "pending" &&
      data.reason === "HISTORY_PROJECTION_PENDING";

    const skipped =
      (
        data.outcome === "not_applicable" &&
        data.reason === "HISTORY_PROJECTION_SKIPPED"
      ) ||
      (
        data.outcome === "skipped" &&
        (
          data.reason === "BOUND_CONVERSATION_UNAVAILABLE" ||
          data.reason === "BOUND_HISTORY_MESSAGE_UNAVAILABLE"
        )
      );

    if (!reconciled && !deferred && !skipped) {
      throw new Error("HUMAN_QUOTE_STATUS_PROJECTION_INVALID");
    }

    projectionOutcome = String(data.outcome);

    if (reconciled && validUuid(data.message_id)) {
      messageId = data.message_id;
    }
  }

  // The inbox remains the provider evidence authority.
  // Pending history is recovered by the send/replay path.

  if (afterMissingMessageFailure) {

    const reconciliation = await supabase.rpc(
      "reconcile_human_quote_status_inbox_by_system",
      {
        p_organization_id: inbox.organization_id,
        p_store_id: inbox.store_id,
        p_actor_user_id: result.actor_user_id,
        p_operation_id: result.operation_id,
      },
    );

    const data = reconciliation.data;

    if (
      reconciliation.error ||
      !isRecord(data) ||
      data.reason !== "SCOPED_STATUS_RECONCILIATION" ||
      typeof data.reconciled_count !== "number" ||
      !Number.isSafeInteger(data.reconciled_count) ||
      data.reconciled_count < 0 ||
      (
        data.reconciled_count === 0
          ? data.outcome !== "unchanged"
          : data.outcome !== "reconciled"
      )
    ) {
      return null;
    }

    // A positive batch count does not prove that this
    // particular event was reconciled.

    const persisted = await supabase
      .from("channel_whatsapp_inbox")
      .select("processed_at, processing_error")
      .eq("organization_id", inbox.organization_id)
      .eq("store_id", inbox.store_id)
      .eq("id", inbox.id)
      .maybeSingle();

    if (
      persisted.error ||
      !persisted.data ||
      typeof persisted.data.processed_at !== "string" ||
      !Number.isFinite(
        Date.parse(persisted.data.processed_at)
      ) ||
      persisted.data.processing_error !== null
    ) {
      return null;
    }

    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "succeeded",
      ...(messageId ? { message_id: messageId } : {}),
      detail: "human_quote_status_reconciled_after_failure",
    };
  }

  await markInboxProcessed(
    supabase,
    inbox,
    messageId
      ? "whatsapp_quote_status_reconciled"
      : undefined,
  );

  return {
    inbox_id: inbox.id,
    external_event_id: inbox.external_event_id,
    status: "succeeded",
    ...(messageId ? { message_id: messageId } : {}),
    detail: "human_quote_status_" + projectionOutcome,
  };
}

async function processStatusInboxRow(
  supabase: SupabaseClient,
  inbox: InboxRow,
  payload: StoredInboxPayload,
): Promise<ProcessorResultItem> {
  const extracted = extractIncomingStatus(payload);

  if (!extracted.statusId) {
    const detail = buildStatusProcessingError("missing_status_id");
    await markInboxError(supabase, inbox, detail);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "skipped",
      detail,
    };
  }

  if (!extracted.statusValue) {
    const detail = buildStatusProcessingError(
      extracted.rawStatusValue || "missing_status_value",
    );
    await markInboxError(supabase, inbox, detail);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "skipped",
      detail,
    };
  }

  const humanQuoteResult =
    await processHumanQuoteStatusEvidence(supabase, inbox);

  if (humanQuoteResult) {
    return humanQuoteResult;
  }

  const message = await findMessageByExternalIdForStatus(
    supabase,
    inbox.organization_id,
    inbox.store_id,
    extracted.statusId,
  );

  if (!message?.id) {
    const externalNotification = await findResponsibleExternalNotificationByExternalIdForStatus(
      supabase,
      inbox.organization_id,
      inbox.store_id,
      extracted.statusId,
    );

    if (externalNotification?.id) {
      const notificationStatusApplied = await updateResponsibleExternalWhatsappStatus({
        supabase,
        organizationId: inbox.organization_id,
        storeId: inbox.store_id,
        notification: externalNotification,
        statusValue: extracted.statusValue,
        statusTimestampIso: extracted.statusTimestampIso,
        recipientId: extracted.recipientId,
        conversation: extracted.conversation,
        pricing: extracted.pricing,
        errors: extracted.errors,
        rawStatusPayload: extracted.rawStatusPayload,
      });
      await markInboxProcessed(
        supabase,
        inbox,
        notificationStatusApplied === true
          ? "whatsapp_status_applied"
          : undefined,
      );
      return {
        inbox_id: inbox.id,
        external_event_id: inbox.external_event_id,
        status: "succeeded",
        detail: `external_notification_status_applied_${extracted.statusValue}`,
      };
    }

    // Acceptance may have become visible after the first lookup.
    const lateQuoteResult =
      await processHumanQuoteStatusEvidence(supabase, inbox);

    if (lateQuoteResult) {
      return lateQuoteResult;
    }

    const detail = "status_message_not_found_by_external_message_id";
    await markInboxError(supabase, inbox, detail);

    // Close the race where provider acceptance becomes
    // visible immediately after the worker records failure.
    // The old claim is already finalized.

    try {

      const recovered =
        await processHumanQuoteStatusEvidence(
          supabase,
          inbox,
          true
        );

      if (recovered) {
        return recovered;
      }

    } catch {
      // Do not finalize an already released claim again.
      // Preserve the original result for later reconciliation.
    }

    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "failed",
      detail,
    };
  }

  // Never route independent quote history through the
  // conventional non-atomic status updater.
  if (
    message.metadata?.source === "human_quote_send_history" ||
    message.metadata?.outbound_origin === "human_quote_send_history" ||
    typeof message.metadata?.human_quote_send_operation_key === "string"
  ) {

    const lateQuoteResult =
      await processHumanQuoteStatusEvidence(supabase, inbox);

    if (lateQuoteResult) {
      return lateQuoteResult;
    }

    throw new Error("HUMAN_QUOTE_HISTORY_IDENTITY_UNRESOLVED");
  }

  const statusApplied = await updateMessageWhatsappStatus({
    supabase,
    organizationId: inbox.organization_id,
    storeId: inbox.store_id,
    message,
    statusValue: extracted.statusValue,
    statusTimestampIso: extracted.statusTimestampIso,
    recipientId: extracted.recipientId,
    conversation: extracted.conversation,
    pricing: extracted.pricing,
    errors: extracted.errors,
    rawStatusPayload: extracted.rawStatusPayload,
  });

  await markInboxProcessed(
    supabase,
    inbox,
    statusApplied === true
      ? "whatsapp_status_applied"
      : undefined,
  );

  return {
    inbox_id: inbox.id,
    external_event_id: inbox.external_event_id,
    status: "succeeded",
    message_id: message.id,
    lead_id: message.lead_id,
    conversation_id: message.conversation_id,
    detail: `status_applied_${extracted.statusValue}`,
  };
}

async function processSingleInboxRow(
  supabase: SupabaseClient,
  inbox: InboxRow,
  runAiFlow?: typeof generateAndSaveAiSalesReply,
  workerClaim?: SalesAiWorkerClaimContext,
): Promise<ProcessorResultItem> {

  let persistedReplyForRecovery: string | null = null;

  function rememberPersistedReply(messageId: string) {
    persistedReplyForRecovery = messageId;
  }

  async function recoveryEvidenceForReply(
    result: {
      ai_status?: string;
      ai_message_id?: string | null;
    },
    originalMessageId: string | null | undefined,
  ): Promise<"whatsapp_sales_ai_reply_persisted" | undefined> {

    if (
      !inbox.claim_token ||
      result.ai_status !== "called" ||
      !persistedReplyForRecovery ||
      !originalMessageId ||
      result.ai_message_id !== persistedReplyForRecovery
    ) {
      return undefined;
    }

    try {
      const proof = await supabase
        .from("messages")
        .select("id")
        .eq("id", persistedReplyForRecovery)
        .eq("organization_id", inbox.organization_id)
        .eq("store_id", inbox.store_id)
        .eq("sender", "ai")
        .is("deleted_at", null)
        .eq("metadata->>source", "ai_sales_reply_set")
        .eq(
          "metadata->>p19a_response_set_anchor_message_id",
          originalMessageId,
        )
        .abortSignal(AbortSignal.timeout(1200))
        .maybeSingle();

      if (
        !proof.error &&
        proof.data?.id === persistedReplyForRecovery
      ) {
        return "whatsapp_sales_ai_reply_persisted";
      }
    } catch {
      // Diagnostic verification must not fail the operation.
    }

    return undefined;
  }


  const payload = isRecord(inbox.payload)
    ? (inbox.payload as StoredInboxPayload)
    : null;

  if (!inbox.id || !inbox.organization_id || !inbox.store_id || !payload) {
    const detail = "invalid_inbox_row";
    await markInboxError(supabase, inbox, detail);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "skipped",
      detail,
    };
  }

  const source = asTrimmedString(payload.source);
  const eventKind = asTrimmedString(payload.event_kind);
  if (source !== "meta_whatsapp_webhook") {
    const detail = "unsupported_inbox_payload";
    await markInboxError(supabase, inbox, detail);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "skipped",
      detail,
    };
  }

  if (eventKind === "status") {
    return processStatusInboxRow(supabase, inbox, payload);
  }

  if (eventKind !== "message" && eventKind !== "message_echo") {
    const detail = "unsupported_inbox_payload";
    await markInboxError(supabase, inbox, detail);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "skipped",
      detail,
    };
  }

  const extracted = extractIncomingMessage(payload);

  if (!extracted.messageId) {
    const detail = "missing_message_id";
    await markInboxError(supabase, inbox, detail);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "skipped",
      detail,
    };
  }

  if (!extracted.fromPhoneNormalized) {
    const detail = "missing_from";
    await markInboxError(supabase, inbox, detail);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "skipped",
      detail,
    };
  }

  if (!extracted.rawMessageType) {
    const detail = "missing_message_type";
    await markInboxError(supabase, inbox, detail);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "skipped",
      detail,
    };
  }

  if (extracted.rawMessageType === "text" && !extracted.textBody) {
    const detail = "missing_text_body";
    await markInboxError(supabase, inbox, detail);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "skipped",
      detail,
    };
  }

  if (!extracted.phoneNumberId) {
    const detail = "missing_phone_number_id";
    await markInboxError(supabase, inbox, detail);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "skipped",
      detail,
    };
  }

  if (eventKind === "message_echo") {
    const echoed = await processHumanAppEcho({ supabase, inbox, extracted });
    await markInboxProcessed(supabase, inbox);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "succeeded",
      detail: echoed.ingressStatus === "claimed"
        ? "business_app_human_intervention_recorded"
        : `business_app_echo_${echoed.ingressStatus}`,
      message_id: echoed.messageId,
      lead_id: echoed.leadId,
      conversation_id: echoed.conversationId,
      ai_status: "skipped_human_active",
      ai_message_id: null,
      ai_error: null,
    };
  }

  let canonicalLocation: CanonicalLocation | null = null;
  let canonicalContacts: CanonicalContact[] | null = null;
  try {
    if (extracted.rawMessageType === "location") {
      canonicalLocation = parseCanonicalLocation(extracted);
    } else if (extracted.rawMessageType === "contacts") {
      canonicalContacts = parseCanonicalContacts(extracted);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : "malformed_known_message";
    await markInboxError(supabase, inbox, detail);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "failed",
      detail,
      ai_status: "failed",
    };
  }

  const supportedMessageType =
    extracted.rawMessageType === "text" ||
    extracted.rawMessageType === "image" ||
    extracted.rawMessageType === "audio" ||
    extracted.rawMessageType === "video" ||
    extracted.rawMessageType === "document" ||
    extracted.rawMessageType === "location" ||
    extracted.rawMessageType === "contacts" ||
    extracted.rawMessageType === "reaction" ||
    extracted.rawMessageType === "sticker" ||
    extracted.rawMessageType === "button" ||
    extracted.rawMessageType === "interactive";

  if (!supportedMessageType) {
    const detail = `unsupported_message_type: ${extracted.rawMessageType}`;
    await markInboxProcessed(supabase, inbox);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "skipped",
      detail,
      ai_status: "skipped_not_text",
    };
  }

  if (extracted.rawMessageType === "reaction" || extracted.rawMessageType === "sticker") {
    await markInboxProcessed(supabase, inbox);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "skipped",
      detail: `${extracted.rawMessageType}_not_supported_inbound_pilot`,
      ai_status: "skipped_not_text",
    };
  }

  if (extracted.isGroupMessage || extracted.isSelfOriginated) {
    await markInboxProcessed(supabase, inbox);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "skipped",
      detail: extracted.isGroupMessage
        ? "group_message_not_supported"
        : "self_originated_or_echo_not_ai_input",
      ai_status: "skipped_not_text",
    };
  }

  const responsibleInbound = await handleResponsibleInboundBeforeCustomerThread({
    supabase,
    inbox,
    extracted,
    payload,
  });
  if (responsibleInbound.isResponsible) {
    await markInboxProcessed(supabase, inbox);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "succeeded",
      detail: `responsible_inbound_${responsibleInbound.result.correlationStatus ?? ("status" in responsibleInbound.result ? responsibleInbound.result.status : undefined) ?? "failed"}`,
    };
  }

  if (extracted.rawMessageType === "button" || extracted.rawMessageType === "interactive") {
    await markInboxProcessed(supabase, inbox);
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "skipped",
      detail: "interactive_message_not_supported_for_customer",
      ai_status: "skipped_not_text",
    };
  }

  const resolvedMessageId = extracted.messageId;
  const resolvedFromPhone = extracted.fromPhoneNormalized;
  const resolvedPhoneNumberId = extracted.phoneNumberId;

  const existingMessage = await findExistingMessageByExternalId(
    supabase,
    inbox.organization_id,
    inbox.store_id,
    resolvedMessageId,
  );

  if (existingMessage?.id) {
    const existingMessageType = String(
      existingMessage.message_type || extracted.rawMessageType || "",
    ).trim();
    if (isCustomerMediaMessageType(existingMessageType)) {
      const processedMetadata = await processCustomerMediaIntelligence({
        supabase,
        organizationId: inbox.organization_id,
        storeId: inbox.store_id,
        conversationId: existingMessage.conversation_id,
        message: existingMessage,
        messageType: existingMessageType,
        mimeType:
          extracted.imageMimeType ||
          extracted.audioMimeType ||
          extracted.videoMimeType ||
          extracted.documentMimeType,
        fileName: extracted.documentFilename,
        content:
          extracted.imageCaption ||
          extracted.videoCaption ||
          extracted.documentCaption ||
          existingMessage.content ||
          null,
      });
      await ingestCommercialConversationFactsOrThrow({
        supabase,
        organizationId: inbox.organization_id,
        storeId: inbox.store_id,
        leadId: existingMessage.lead_id || "",
        conversationId: existingMessage.conversation_id,
        message: { ...existingMessage, sender: "user", metadata: processedMetadata },
      });

      if (existingMessageType === "document" || existingMessageType === "image") {
        const contractEvidence = await registerReceivedContractDocumentEvidenceSafely({
          supabase,
          organizationId: inbox.organization_id,
          storeId: inbox.store_id,
          sourceMessageId: existingMessage.id,
          leadId: existingMessage.lead_id,
          customerMessage: existingMessage.content,
        });

        if (shouldSkipAiSalesReplyForReceivedContractDocument(contractEvidence)) {
          await markInboxProcessed(supabase, inbox);
          return {
            inbox_id: inbox.id,
            external_event_id: inbox.external_event_id,
            status: "succeeded",
            detail: "received_contract_document_review_pending",
            message_id: existingMessage.id,
            lead_id: existingMessage.lead_id,
            conversation_id: existingMessage.conversation_id,
            ai_status: "skipped_contract_document_review",
            ai_message_id: null,
            ai_error: null,
          };
        }
      }

      const mediaAiResult = await dispatchAiSalesReplyForConversation({
        onPersistedReply: rememberPersistedReply,
        supabase,
        organizationId: inbox.organization_id,
        storeId: inbox.store_id,
        conversationId: existingMessage.conversation_id,
        messageId: existingMessage.id,
        customerMessage: resolveCustomerMessageForAiDispatch({
          rawMessageType: existingMessageType,
          metadata: processedMetadata,
          textBody: existingMessage.content,
        }),
        runAiFlow,
        workerClaim,
      });
      if (mediaAiResult.ai_status === "failed") {
        await markAiInboxFailure(
          supabase,
          inbox,
          mediaAiResult.ai_error || "ai_dispatch_failed",
        );
        return {
          inbox_id: inbox.id,
          external_event_id: inbox.external_event_id,
          status: "failed",
          detail: mediaAiResult.ai_error || "ai_dispatch_failed",
          message_id: existingMessage.id,
          lead_id: existingMessage.lead_id,
          conversation_id: existingMessage.conversation_id,
          ...mediaAiResult,
        };
      }
      await markInboxProcessed(
        supabase,
        inbox,
        await recoveryEvidenceForReply(
          mediaAiResult,
          existingMessage.id,
        ),
      );
      return {
        inbox_id: inbox.id,
        external_event_id: inbox.external_event_id,
        status: "succeeded",
        detail: "duplicate_media_intelligence_reused",
        message_id: existingMessage.id,
        lead_id: existingMessage.lead_id,
        conversation_id: existingMessage.conversation_id,
        ...mediaAiResult,
      };
    }

    const duplicateAiResult = await dispatchAiSalesReplyForConversation({
      onPersistedReply: rememberPersistedReply,
        supabase,
      organizationId: inbox.organization_id,
      storeId: inbox.store_id,
      conversationId: existingMessage.conversation_id,
      messageId: existingMessage.id,
      customerMessage: existingMessage.content || "Cliente enviou uma mensagem.",
      runAiFlow,
      workerClaim,
    });
    if (duplicateAiResult.ai_status === "failed") {
      await markAiInboxFailure(
        supabase,
        inbox,
        duplicateAiResult.ai_error || "ai_dispatch_failed",
      );
      return {
        inbox_id: inbox.id,
        external_event_id: inbox.external_event_id,
        status: "failed",
        detail: duplicateAiResult.ai_error || "ai_dispatch_failed",
        message_id: existingMessage.id,
        lead_id: existingMessage.lead_id,
        conversation_id: existingMessage.conversation_id,
        ...duplicateAiResult,
      };
    }

    await markInboxProcessed(
        supabase,
        inbox,
        await recoveryEvidenceForReply(
          duplicateAiResult,
          existingMessage.id,
        ),
      );
    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "succeeded",
      detail: "duplicate_message_already_exists",
      message_id: existingMessage.id,
      lead_id: existingMessage.lead_id,
      conversation_id: existingMessage.conversation_id,
      ...duplicateAiResult,
    };
  }

  const thread = await resolveWhatsappInboundThreadBySystem({
    supabase,
    organizationId: inbox.organization_id,
    storeId: inbox.store_id,
    whatsappIdentity: resolvedFromPhone,
    contactName: extracted.contactName,
  });

  const lead = { id: thread.leadId } as LeadRow;
  const conversation = { id: thread.conversationId } as ConversationRow;

  const bootstrap = await bootstrapCommercialContextBeforeInsert({
    supabase,
    organizationId: inbox.organization_id,
    storeId: inbox.store_id,
    leadId: thread.leadId,
    conversationId: thread.conversationId,
    whatsappIdentity: resolvedFromPhone,
    contactName: extracted.contactName,
  });
  const recentConversationText = await loadRecentConversationText({
    supabase,
    organizationId: inbox.organization_id,
    storeId: inbox.store_id,
    conversationId: conversation.id,
  });

  let uploadedMediaStoragePath: string | null = null;
  let processedMediaMetadata: Record<string, unknown> | null = null;

  try {
    let inserted: InsertMessageResult;

    if (extracted.rawMessageType === "image") {
      if (!extracted.imageMediaId) {
        throw new Error("missing_image_media_id");
      }

      const storedMedia = await downloadAndStoreWhatsappInboundMedia({
        supabase,
        organizationId: inbox.organization_id,
        storeId: inbox.store_id,
        conversationId: conversation.id,
        mediaId: extracted.imageMediaId,
        mediaKind: "image",
        preferredMimeType: extracted.imageMimeType,
        fallbackBaseName: "whatsapp-image",
      });

      uploadedMediaStoragePath = storedMedia.reusedExisting ? null : storedMedia.storagePath;
      const classificationMetadata = buildMediaClassificationMetadata({
        messageType: "image",
        mimeType: storedMedia.mimeType || extracted.imageMimeType,
        fileName: storedMedia.originalFileName,
        content: extracted.imageCaption,
        contextMessageId: extracted.contextMessageId,
        recentConversationText,
      });

      inserted = await insertIncomingImageMessage({
        supabase,
        conversationId: conversation.id,
        inbox,
        messageId: resolvedMessageId,
        fromPhone: resolvedFromPhone,
        phoneNumberId: resolvedPhoneNumberId,
        contactName: extracted.contactName,
        whatsappBusinessAccountId: extracted.whatsappBusinessAccountId,
        displayPhoneNumber: extracted.displayPhoneNumber,
        mediaId: extracted.imageMediaId,
        mimeType: storedMedia.mimeType || extracted.imageMimeType,
        sha256: extracted.imageSha256 || storedMedia.sha256,
        caption: extracted.imageCaption,
        storageBucket: storedMedia.storageBucket,
        storagePath: storedMedia.storagePath,
        originalFileName: storedMedia.originalFileName,
        sizeBytes: storedMedia.sizeBytes,
        classificationMetadata,
      });
    } else if (extracted.rawMessageType === "audio") {
      if (!extracted.audioMediaId) {
        throw new Error("missing_audio_media_id");
      }

      const storedMedia = await downloadAndStoreWhatsappInboundMedia({
        supabase,
        organizationId: inbox.organization_id,
        storeId: inbox.store_id,
        conversationId: conversation.id,
        mediaId: extracted.audioMediaId,
        mediaKind: "audio",
        preferredMimeType: extracted.audioMimeType,
        fallbackBaseName: "whatsapp-audio",
      });

      uploadedMediaStoragePath = storedMedia.reusedExisting ? null : storedMedia.storagePath;
      const classificationMetadata = buildMediaClassificationMetadata({
        messageType: "audio",
        mimeType: storedMedia.mimeType || extracted.audioMimeType,
        fileName: storedMedia.originalFileName,
        content: null,
        contextMessageId: extracted.contextMessageId,
        recentConversationText,
      });

      inserted = await insertIncomingAudioMessage({
        supabase,
        conversationId: conversation.id,
        inbox,
        messageId: resolvedMessageId,
        fromPhone: resolvedFromPhone,
        phoneNumberId: resolvedPhoneNumberId,
        contactName: extracted.contactName,
        whatsappBusinessAccountId: extracted.whatsappBusinessAccountId,
        displayPhoneNumber: extracted.displayPhoneNumber,
        mediaId: extracted.audioMediaId,
        mimeType: storedMedia.mimeType || extracted.audioMimeType,
        sha256: extracted.audioSha256 || storedMedia.sha256,
        isVoiceMessage: extracted.audioVoice,
        storageBucket: storedMedia.storageBucket,
        storagePath: storedMedia.storagePath,
        originalFileName: storedMedia.originalFileName,
        sizeBytes: storedMedia.sizeBytes,
        classificationMetadata,
      });
    } else if (extracted.rawMessageType === "video") {
      if (!extracted.videoMediaId) {
        throw new Error("missing_video_media_id");
      }

      const storedMedia = await downloadAndStoreWhatsappInboundMedia({
        supabase,
        organizationId: inbox.organization_id,
        storeId: inbox.store_id,
        conversationId: conversation.id,
        mediaId: extracted.videoMediaId,
        mediaKind: "video",
        preferredMimeType: extracted.videoMimeType,
        fallbackBaseName: "whatsapp-video",
      });

      uploadedMediaStoragePath = storedMedia.reusedExisting ? null : storedMedia.storagePath;
      const classificationMetadata = buildMediaClassificationMetadata({
        messageType: "video",
        mimeType: storedMedia.mimeType || extracted.videoMimeType,
        fileName: storedMedia.originalFileName,
        content: extracted.videoCaption,
        contextMessageId: extracted.contextMessageId,
        recentConversationText,
      });

      inserted = await insertIncomingVideoMessage({
        supabase,
        conversationId: conversation.id,
        inbox,
        messageId: resolvedMessageId,
        fromPhone: resolvedFromPhone,
        phoneNumberId: resolvedPhoneNumberId,
        contactName: extracted.contactName,
        whatsappBusinessAccountId: extracted.whatsappBusinessAccountId,
        displayPhoneNumber: extracted.displayPhoneNumber,
        mediaId: extracted.videoMediaId,
        mimeType: storedMedia.mimeType || extracted.videoMimeType,
        sha256: extracted.videoSha256 || storedMedia.sha256,
        caption: extracted.videoCaption,
        storageBucket: storedMedia.storageBucket,
        storagePath: storedMedia.storagePath,
        originalFileName: storedMedia.originalFileName,
        sizeBytes: storedMedia.sizeBytes,
        classificationMetadata,
      });
    } else if (extracted.rawMessageType === "document") {
      if (!extracted.documentMediaId) {
        throw new Error("missing_document_media_id");
      }

      const storedMedia = await downloadAndStoreWhatsappInboundMedia({
        supabase,
        organizationId: inbox.organization_id,
        storeId: inbox.store_id,
        conversationId: conversation.id,
        mediaId: extracted.documentMediaId,
        mediaKind: "document",
        preferredMimeType: extracted.documentMimeType,
        preferredFileName: extracted.documentFilename,
        fallbackBaseName: "whatsapp-document",
      });

      uploadedMediaStoragePath = storedMedia.reusedExisting ? null : storedMedia.storagePath;
      const classificationMetadata = buildMediaClassificationMetadata({
        messageType: "document",
        mimeType: storedMedia.mimeType || extracted.documentMimeType,
        fileName: extracted.documentFilename || storedMedia.originalFileName,
        content: extracted.documentCaption,
        contextMessageId: extracted.contextMessageId,
        recentConversationText,
      });

      inserted = await insertIncomingDocumentMessage({
        supabase,
        conversationId: conversation.id,
        inbox,
        messageId: resolvedMessageId,
        fromPhone: resolvedFromPhone,
        phoneNumberId: resolvedPhoneNumberId,
        contactName: extracted.contactName,
        whatsappBusinessAccountId: extracted.whatsappBusinessAccountId,
        displayPhoneNumber: extracted.displayPhoneNumber,
        mediaId: extracted.documentMediaId,
        mimeType: storedMedia.mimeType || extracted.documentMimeType,
        sha256: normalizeWhatsappSha256(extracted.documentSha256 || storedMedia.sha256),
        caption: extracted.documentCaption,
        fileName: extracted.documentFilename || storedMedia.originalFileName,
        storageBucket: storedMedia.storageBucket,
        storagePath: storedMedia.storagePath,
        originalFileName: storedMedia.originalFileName,
        sizeBytes: storedMedia.sizeBytes,
        classificationMetadata,
      });
    } else if (extracted.rawMessageType === "location") {
      const locationContent = buildLocationContent(canonicalLocation as CanonicalLocation);
      inserted = await insertIncomingMessage({
        supabase,
        conversationId: conversation.id,
        inbox,
        messageId: resolvedMessageId,
        textBody: locationContent,
        fromPhone: resolvedFromPhone,
        phoneNumberId: resolvedPhoneNumberId,
        contactName: extracted.contactName,
        rawMessageType: "location",
        whatsappBusinessAccountId: extracted.whatsappBusinessAccountId,
        displayPhoneNumber: extracted.displayPhoneNumber,
        messageType: "text",
        content: locationContent,
        metadata: {
          whatsapp_special_type: "location",
          location: canonicalLocation,
          ...(extracted.contextMessageId ? { context_message_id: extracted.contextMessageId } : {}),
        },
      });
    } else if (extracted.rawMessageType === "contacts") {
      const contactsContent = buildContactsContent(canonicalContacts as CanonicalContact[]);
      inserted = await insertIncomingMessage({
        supabase,
        conversationId: conversation.id,
        inbox,
        messageId: resolvedMessageId,
        textBody: contactsContent,
        fromPhone: resolvedFromPhone,
        phoneNumberId: resolvedPhoneNumberId,
        contactName: extracted.contactName,
        rawMessageType: "contacts",
        whatsappBusinessAccountId: extracted.whatsappBusinessAccountId,
        displayPhoneNumber: extracted.displayPhoneNumber,
        messageType: "text",
        content: contactsContent,
        metadata: {
          whatsapp_special_type: "contacts",
          contacts: canonicalContacts,
          ...(extracted.contextMessageId ? { context_message_id: extracted.contextMessageId } : {}),
        },
      });
    } else {
      inserted = await insertIncomingMessage({
        supabase,
        conversationId: conversation.id,
        inbox,
        messageId: resolvedMessageId,
        textBody: extracted.textBody || "",
        fromPhone: resolvedFromPhone,
        phoneNumberId: resolvedPhoneNumberId,
        contactName: extracted.contactName,
        rawMessageType: extracted.rawMessageType,
        whatsappBusinessAccountId: extracted.whatsappBusinessAccountId,
        displayPhoneNumber: extracted.displayPhoneNumber,
        metadata: extracted.contextMessageId
          ? { context_message_id: extracted.contextMessageId }
          : undefined,
      });
    }

    uploadedMediaStoragePath = null;
    const persistedMessage = await findExistingMessageByExternalId(
      supabase,
      inbox.organization_id,
      inbox.store_id,
      resolvedMessageId,
    );
    if (!persistedMessage?.id) {
      throw new Error("persisted_inbound_message_not_found");
    }

    await reconcilePersistedWhatsappStatuses({
      supabase,
      organizationId: inbox.organization_id,
      storeId: inbox.store_id,
      externalMessageId: resolvedMessageId,
    });

    if (isCustomerMediaMessageType(extracted.rawMessageType)) {
      processedMediaMetadata = await processCustomerMediaIntelligence({
        supabase,
        organizationId: inbox.organization_id,
        storeId: inbox.store_id,
        conversationId: conversation.id,
        message: persistedMessage,
        messageType: extracted.rawMessageType,
        mimeType:
          extracted.imageMimeType ||
          extracted.audioMimeType ||
          extracted.videoMimeType ||
          extracted.documentMimeType,
        fileName: extracted.documentFilename,
        content:
          extracted.imageCaption ||
          extracted.videoCaption ||
          extracted.documentCaption ||
          persistedMessage.content ||
          null,
        recentConversationText,
      });

      await ingestCommercialConversationFactsOrThrow({
        supabase,
        organizationId: inbox.organization_id,
        storeId: inbox.store_id,
        leadId: persistedMessage.lead_id || lead.id,
        conversationId: conversation.id,
        message: { ...persistedMessage, sender: "user", metadata: processedMediaMetadata },
      });

      const commercialIntent = await enqueueCustomerCommercialIntent({
        supabase,
        organizationId: inbox.organization_id,
        storeId: inbox.store_id,
        leadId: persistedMessage.lead_id || lead.id,
        conversationId: conversation.id,
        sourceMessageId: persistedMessage.id,
        customerName: extracted.contactName,
        currentContent: persistedMessage.content,
        recentConversationText,
        metadata: {
          ...(processedMediaMetadata || {}),
          message_type: extracted.rawMessageType,
        },
        commercialOpportunityId: bootstrap.commercialOpportunityId,
      });

      const contractEvidence = await registerReceivedContractDocumentEvidenceSafely({
        supabase,
        organizationId: inbox.organization_id,
        storeId: inbox.store_id,
        sourceMessageId: persistedMessage.id,
        leadId: persistedMessage.lead_id,
        customerMessage: persistedMessage.content,
      });

      if (shouldSkipAiSalesReplyForReceivedContractDocument(contractEvidence)) {
        await markInboxProcessed(supabase, inbox);
        return {
          inbox_id: inbox.id,
          external_event_id: inbox.external_event_id,
          status: "succeeded",
          detail: "received_contract_document_review_pending",
          message_id: inserted.id || null,
          lead_id: lead.id,
          conversation_id: conversation.id,
          ai_status: "skipped_contract_document_review",
          ai_message_id: null,
          ai_error: null,
        };
      }

      if (commercialIntent && "pendingCustomerClarification" in commercialIntent) {
        await markInboxProcessed(supabase, inbox);
        return {
          inbox_id: inbox.id,
          external_event_id: inbox.external_event_id,
          status: "succeeded",
          detail: "customer_clarification_pending",
          message_id: inserted.id || null,
          lead_id: lead.id,
          conversation_id: conversation.id,
          ai_status: "skipped_customer_clarification",
          ai_message_id: null,
          ai_error: null,
        };
      }
    }

    if (extracted.rawMessageType === "text") {
      await ingestCommercialConversationFactsOrThrow({
        supabase,
        organizationId: inbox.organization_id,
        storeId: inbox.store_id,
        leadId: persistedMessage.lead_id || lead.id,
        conversationId: conversation.id,
        message: { ...persistedMessage, sender: "user" },
      });
    }

    if (extracted.rawMessageType === "text") {
      const commercialIntent = await enqueueCustomerCommercialIntent({
        supabase,
        organizationId: inbox.organization_id,
        storeId: inbox.store_id,
        leadId: persistedMessage.lead_id || lead.id,
        conversationId: conversation.id,
        sourceMessageId: persistedMessage.id,
        customerName: extracted.contactName,
        currentContent: persistedMessage.content,
        recentConversationText,
        metadata: null,
        commercialOpportunityId: bootstrap.commercialOpportunityId,
      });
      if (commercialIntent && "pendingCustomerClarification" in commercialIntent) {
        await markInboxProcessed(supabase, inbox);
        return {
          inbox_id: inbox.id,
          external_event_id: inbox.external_event_id,
          status: "succeeded",
          detail: "customer_clarification_pending",
          message_id: inserted.id || null,
          lead_id: lead.id,
          conversation_id: conversation.id,
          ai_status: "skipped_customer_clarification",
          ai_message_id: null,
          ai_error: null,
        };
      }
    }

    let aiDispatchResult: Pick<
      ProcessorResultItem,
      "ai_status" | "ai_message_id" | "ai_error"
    > = {
      ai_status: "failed",
      ai_message_id: null,
      ai_error: "ai_dispatch_not_attempted",
    };

    try {
      aiDispatchResult = await dispatchAiSalesReplyForConversation({
        onPersistedReply: rememberPersistedReply,
        supabase,
        organizationId: inbox.organization_id,
        storeId: inbox.store_id,
        conversationId: conversation.id,
        messageId: inserted.id || null,
        customerMessage: resolveCustomerMessageForAiDispatch({
          rawMessageType: extracted.rawMessageType,
          textBody: extracted.textBody,
          imageCaption: extracted.imageCaption,
          videoCaption: extracted.videoCaption,
          documentCaption: extracted.documentCaption,
          documentFilename: extracted.documentFilename,
          metadata: processedMediaMetadata,
          canonicalLocation,
          canonicalContacts,
        }),
        runAiFlow,
        workerClaim,
      });
    } catch (aiError) {
      aiDispatchResult = {
        ai_status: "failed",
        ai_message_id: null,
        ai_error: safeAiError(aiError),
      };
    }

    if (aiDispatchResult.ai_status === "failed") {
      await markAiInboxFailure(
        supabase,
        inbox,
        aiDispatchResult.ai_error || "ai_dispatch_failed",
      );
      return {
        inbox_id: inbox.id,
        external_event_id: inbox.external_event_id,
        status: "failed",
        message_id: inserted.id || null,
        lead_id: lead.id,
        conversation_id: conversation.id,
        ...aiDispatchResult,
      };
    }

    await markInboxProcessed(
        supabase,
        inbox,
        await recoveryEvidenceForReply(
          aiDispatchResult,
          persistedMessage.id,
        ),
      );

    return {
      inbox_id: inbox.id,
      external_event_id: inbox.external_event_id,
      status: "succeeded",
      message_id: inserted.id || null,
      lead_id: lead.id,
      conversation_id: conversation.id,
      ...aiDispatchResult,
    };
  } catch (error) {
    if (
      isDuplicateError(error as { code?: string | null; message?: string | null })
    ) {
      const duplicate = await findExistingMessageByExternalId(
        supabase,
        inbox.organization_id,
        inbox.store_id,
        resolvedMessageId,
      );

      if (uploadedMediaStoragePath) {
        try {
          await removeWhatsappInboundStoredMedia({
            supabase,
            storagePath: uploadedMediaStoragePath,
          });
        } catch {
          // Mantemos o resultado principal e evitamos falhar o fluxo por cleanup.
        }
      }

      await markInboxProcessed(supabase, inbox);

      return {
        inbox_id: inbox.id,
        external_event_id: inbox.external_event_id,
        status: "succeeded",
        detail: "duplicate_message_already_exists",
        message_id: duplicate?.id || null,
        lead_id: duplicate?.lead_id || lead.id,
        conversation_id: duplicate?.conversation_id || conversation.id,
        ai_status: "skipped_duplicate",
      };
    }

    if (uploadedMediaStoragePath) {
      try {
        await removeWhatsappInboundStoredMedia({
          supabase,
          storagePath: uploadedMediaStoragePath,
        });
      } catch {
        // Mantemos o erro principal e evitamos mascarar o motivo da falha.
      }
    }

    throw error;
  }
}

export async function processWhatsappInbox(
  input: ProcessWhatsappInboxInput,
): Promise<ProcessWhatsappInboxResult> {
  const organizationId = String(input.organizationId || "").trim();
  const storeId = String(input.storeId || "").trim();
  const limit = Math.max(1, Math.min(Number(input.limit ?? 10) || 10, 100));

  if (!organizationId) {
    throw new Error("organizationId e obrigatorio.");
  }

  if (!storeId) {
    throw new Error("storeId e obrigatorio.");
  }

  const supabase = getSupabaseAdmin();
  const inboxRows = await listPendingInboxRows(
    supabase,
    organizationId,
    storeId,
    limit,
    input.requireClaim === true,
  );
  if (input.requireClaim === true) {
    try {
      await enqueuePersistedSalesAiFailureAlerts(supabase, {
        organizationId,
        storeId,
        source: "inbox",
      });
    } catch (error) {
      console.warn("[sales-ai-worker] failed to enqueue persisted terminal alert", {
        organizationId,
        storeId,
        source: "inbox",
        error,
      });
    }
  }

  const results: ProcessorResultItem[] = [];
  let succeeded = 0;
  let failed = 0;
  let skipped = 0;

  for (const inbox of inboxRows) {
    const workerClaim =
      input.requireClaim === true && inbox.claim_token
        ? {
            kind: "inbox" as const,
            id: inbox.id,
            token: inbox.claim_token,
          }
        : undefined;
    try {
      if (input.requireClaim === true && !workerClaim) {
        throw new Error("WHATSAPP_INBOX_WORKER_CLAIM_MISSING");
      }
      if (workerClaim) {
        await assertWorkerClaimActiveBySystem(supabase, {
          kind: "inbox",
          organizationId: inbox.organization_id,
          storeId: inbox.store_id,
          id: workerClaim.id,
          claimToken: workerClaim.token,
        });
      }
      const result = await processSingleInboxRow(
        supabase,
        inbox,
        input.runAiFlow,
        workerClaim,
      );
      results.push(result);

      if (result.status === "succeeded") succeeded += 1;
      if (result.status === "failed") failed += 1;
      if (result.status === "skipped") skipped += 1;
    } catch (error) {
      const detail = safeProcessingError(error);

      if (input.requireClaim !== true || workerClaim) {
        try {
          const terminal = await markAiInboxFailure(supabase, inbox, detail);
          if (terminal) {
            await enqueueSalesAiFailureOperationalAlert(supabase, {
              source: "inbox",
              id: inbox.id,
              organizationId: inbox.organization_id,
              storeId: inbox.store_id,
              processingError: `sales_ai_failed_final:${detail}`,
              eventKind: isRecord(inbox.payload) ? inbox.payload.event_kind : null,
              externalEventId: inbox.external_event_id,
            });
          }
        } catch {
          // Mantemos o erro principal como resultado e evitamos expor detalhes extras.
        }
      }

      results.push({
        inbox_id: inbox.id,
        external_event_id: inbox.external_event_id,
        status: "failed",
        detail,
      });
      failed += 1;
    }
  }

  return {
    ok: true,
    processed: inboxRows.length,
    succeeded,
    failed,
    skipped,
    results,
  };
}
