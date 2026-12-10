"use client";

import ZionMark from "@/components/ZionMark";
import { getAdminStorePage } from "./admin-store-pagination";
import "./admin-overview-light.css";
import "./admin-alerts-light.css";
import "./admin-mobile-foundation.css";
import { AlertDetails, AlertIcon, type AlertIconKind } from "./ZionAdminAlertsVisual";

import ZionAdminComparisonsSection from "./ZionAdminComparisonsSection";
import ZionAdminIntelligenceSection from "./ZionAdminIntelligenceSection";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import ZionAdminCostsSection from "./ZionAdminCostsSection";
import ZionAdminAgendaSection from "./ZionAdminAgendaSection";
import ZionAdminPinRotationControls from "./ZionAdminPinRotationControls";
import ZionAdminWhatsappNumberChange from "./ZionAdminWhatsappNumberChange";
import ZionAdminDiagnosticIncidents, { type SchedulerAccess } from "./ZionAdminDiagnosticIncidents";
import ZionAdminSchedulerFailures from "./ZionAdminSchedulerFailures";
import {
  ensureFacebookSdkLoaded,
  classifyMetaEmbeddedSignupMessage,
  createMetaEmbeddedSignupFlowCoordinator,
  isMetaEmbeddedSignupFlowActive,
  extractMetaEmbeddedSignupSession,
  getMetaEmbeddedSignupConfig,
  isMetaEmbeddedSignupCancellation,
  type FacebookLoginResponse,
  type MetaEmbeddedSignupSession,
} from "@/lib/client/meta-embedded-signup";
import {
  getFirstAccessControlState,
  type StoreAccountAccess,
} from "./first-access-control";
import { supabase } from "@/lib/supabaseBrowser";
import {
  formatAvailableOverviewValue,
  getOverviewDiagnosticsAvailability,
  getOverviewAvailabilityLabel,
  getOverviewOperationalAvailability,
  getOverviewQueueAvailability,
  getPendingDetailsAvailabilityNotices,
  normalizeOverviewDataAvailability,
  type OverviewDataAvailability,
} from "./overview-availability";
import { selectRecentAiErrors } from "./recent-ai-errors";
import { classifyAiRunEvent, getAiRunGuidance, shouldShowAiRunCause } from "./ai-run-classification";
import {
  formatOperationalHealthIssueLabel,
  getOperationalHealthCommercialEvidenceText,
  getOperationalHealthEmptyGuidance,
  getOperationalHealthIssueGuidance,
} from "./operational-health-guidance";
// Sem pendências operacionais críticas remains represented by the shared operational summary helper.
import {
  compareOperationalStores,
  getOperationalDetails,
  getOperationalSummary,
} from "./operational-summary";

type OverviewPanelKey =
  | "ia"
  | "cost"
  | "tokens"
  | "pending"
  | "compare"
  | "conversations"
  | "messages"
  | "leads"
  | "appointments"
  | "assistant";

type StoreDetailTab =
  | "actions"
  | "health"
  | "settings"
  | "account"
  | "usage"
  | "pending";

export type StoreIntegrityState = "healthy" | "warning" | "broken" | "unknown";
export type StoreIntegrityIssueCode =
  | "organization_missing" | "owner_missing" | "owner_ambiguous"
  | "owner_inactive" | "owner_profile_missing" | "subscription_missing"
  | "subscription_multiple";
export type StoreIntegrity = {
  state: StoreIntegrityState;
  issues: Array<{ code: StoreIntegrityIssueCode; severity: "warning" | "error"; scope: "store" | "organization" | "owner" | "subscription" }>;
  organization: { state: "present" | "missing" | "unknown" };
  owner: { state: "valid" | "missing" | "inactive" | "ambiguous" | "unknown"; count: number | null };
  subscription: { state: "single" | "missing" | "multiple" | "unknown"; status: string | null };
};

export type StoreAccountIdentityState = "valid" | "broken";
export type StoreAccountIdentityIssueCode =
  | "owner_missing"
  | "owner_ambiguous"
  | "auth_user_missing"
  | "owner_profile_missing";
export type StoreAccountIdentity = {
  state: StoreAccountIdentityState;
  issues: Array<{ code: StoreAccountIdentityIssueCode }>;
  owner: {
    state: "resolved" | "missing" | "ambiguous";
    membershipId: string | null;
    userId: string | null;
  };
  authUser: {
    state: "present" | "missing" | "unresolved";
    userId: string | null;
  };
  profile: {
    state: "present" | "missing" | "unresolved";
    userId: string | null;
  };
};

export type StoreOperationalHealthState =
  | "healthy"
  | "warning"
  | "broken"
  | "unknown";

export type StoreAiOperationalHealthState =
  | StoreOperationalHealthState
  | "idle";

export type StoreOperationalHealthIssue = {
  code: string;
  severity: "warning" | "error";
  scope: "whatsapp" | "ai" | "assistant" | "commercial" | "schedule" | "followup";
  count: number;
};

export type StoreCommercialOperationalHealth = {
  state: StoreOperationalHealthState;
  sourceAvailability: "available" | "partial" | "unavailable";
  processingErrors: number | null;
  pendingUnconfirmed: number | null;
  processedRecorded: number | null;
  invalid: number | null;
  noActionsObserved: boolean;
};

export type StoreOperationalHealth = {
  state: StoreOperationalHealthState;
  issues: StoreOperationalHealthIssue[];
  whatsapp: {
    state: StoreOperationalHealthState;
    liveConnectivity: "unverified";
  };
  ai: {
    state: StoreAiOperationalHealthState;
  };
  assistant: {
    state: StoreOperationalHealthState;
  };
  commercial?: StoreCommercialOperationalHealth | null;
  operations: {
    state: StoreOperationalHealthState;
  };
  observability: {
    workerHeartbeatAvailable: false;
  };
};
const STORE_INTEGRITY_STATE_LABELS: Record<StoreIntegrityState, string> = {
  healthy: "Saudável", warning: "Atenção", broken: "Problema", unknown: "Não verificada",
};
const STORE_INTEGRITY_ISSUE_LABELS: Record<StoreIntegrityIssueCode, string> = {
  organization_missing: "Organização não encontrada", owner_missing: "Loja sem proprietário",
  owner_ambiguous: "Mais de um proprietário encontrado", owner_inactive: "Proprietário inativo",
  owner_profile_missing: "Perfil do proprietário ausente", subscription_missing: "Assinatura não encontrada",
  subscription_multiple: "Mais de uma assinatura encontrada",
};
const STORE_ACCOUNT_IDENTITY_STATE_LABELS: Record<StoreAccountIdentityState, string> = {
  valid: "Válida",
  broken: "Problema",
};
const STORE_ACCOUNT_IDENTITY_ISSUE_LABELS: Record<StoreAccountIdentityIssueCode, string> = {
  owner_missing: "Conta proprietária não encontrada",
  owner_ambiguous: "Mais de uma conta proprietária encontrada",
  auth_user_missing: "Usuário de autenticação ausente",
  owner_profile_missing: "Perfil da conta proprietária ausente",
};
const STORE_ACCOUNT_IDENTITY_OWNER_STATE_LABELS: Record<StoreAccountIdentity["owner"]["state"], string> = {
  resolved: "Resolvido",
  missing: "Ausente",
  ambiguous: "Ambíguo",
};
const STORE_ACCOUNT_IDENTITY_COMPONENT_STATE_LABELS: Record<StoreAccountIdentity["authUser"]["state"], string> = {
  present: "Presente",
  missing: "Ausente",
  unresolved: "Não resolvido",
};
export function getStoreAccountIdentityStateLabel(
  identity: StoreAccountIdentity | null | undefined,
) {
  return identity
    ? STORE_ACCOUNT_IDENTITY_STATE_LABELS[identity.state]
    : "Não verificada";
}
export function getStoreAccountIdentityIssueLabels(
  identity: StoreAccountIdentity | null | undefined,
) {
  return (identity?.issues ?? []).map(
    (issue) => STORE_ACCOUNT_IDENTITY_ISSUE_LABELS[issue.code],
  );
}
export function getStoreAccountIdentityOwnerStateLabel(
  identity: StoreAccountIdentity | null | undefined,
) {
  return identity
    ? STORE_ACCOUNT_IDENTITY_OWNER_STATE_LABELS[identity.owner.state]
    : "Não verificada";
}
export function getStoreAccountIdentityComponentStateLabel(
  state: StoreAccountIdentity["authUser"]["state"] | undefined,
) {
  return state ? STORE_ACCOUNT_IDENTITY_COMPONENT_STATE_LABELS[state] : "Não verificada";
}
export function getStoreIntegrityStateLabel(integrity: StoreIntegrity | null | undefined) {
  return STORE_INTEGRITY_STATE_LABELS[integrity?.state ?? "unknown"];
}
export function getStoreIntegrityIssueLabels(integrity: StoreIntegrity | null | undefined) {
  return (integrity?.issues ?? []).map((issue) => STORE_INTEGRITY_ISSUE_LABELS[issue.code]);
}
export function getStoreIntegritySummary(
  stores: Array<{ integrity?: StoreIntegrity | null }>,
  orphanStores: Array<{ integrity?: StoreIntegrity | null }>,
) {
  const summary: Record<StoreIntegrityState, number> = { broken: 0, warning: 0, unknown: 0, healthy: 0 };
  for (const store of [...stores, ...orphanStores]) summary[store.integrity?.state ?? "unknown"] += 1;
  return summary;
}

export type ZionAdminOverview = {
  admin: {
    role: string;
  };
  totals: {
    organizations: number | null;
    stores: number | null;
    storesActive?: number | null;
    storesTrial?: number | null;
    storesInactive?: number | null;
    leads: number | null;
    conversations: number | null;
    messages: number | null;
    salesAiMessages?: number | null;
    appointments: number | null;
    assistantThreads: number | null;
    assistantMessages: number | null;
    aiRuns?: number | null;
    successfulAiRuns?: number | null;
    failedAiRuns?: number | null;
    totalTokensPrompt?: number | null;
    totalTokensCompletion?: number | null;
    totalTokens?: number | null;
    tokensPromptToday?: number | null;
    tokensCompletionToday?: number | null;
    tokensToday?: number | null;
    tokensPromptLast7Days?: number | null;
    tokensCompletionLast7Days?: number | null;
    tokensLast7Days?: number | null;
    tokensPromptMonth?: number | null;
    tokensCompletionMonth?: number | null;
    tokensMonth?: number | null;
    tokenBreakdownTotal?: TokenUsageBreakdown | null;
    tokenBreakdownToday?: TokenUsageBreakdown | null;
    tokenBreakdownLast7Days?: TokenUsageBreakdown | null;
    tokenBreakdownMonth?: TokenUsageBreakdown | null;
    totalCostUsd?: number | string | null;
    costUsdToday?: number | string | null;
    costUsdLast7Days?: number | string | null;
    costUsdMonth?: number | string | null;
    costBreakdownTotal?: AiUsageBreakdown | null;
    costBreakdownToday?: AiUsageBreakdown | null;
    costBreakdownLast7Days?: AiUsageBreakdown | null;
    costBreakdownMonth?: AiUsageBreakdown | null;
    costCompletenessTotal?: AiUsageCompleteness;
    costCompletenessToday?: AiUsageCompleteness;
    costCompletenessLast7Days?: AiUsageCompleteness;
    costCompletenessMonth?: AiUsageCompleteness;
    tokenCompletenessTotal?: AiUsageCompleteness;
    tokenCompletenessToday?: AiUsageCompleteness;
    tokenCompletenessLast7Days?: AiUsageCompleteness;
    tokenCompletenessMonth?: AiUsageCompleteness;
    pendingAiRuns?: number | null;
    aiRunQueueErrors?: number | null;
    pendingSalesActions?: number | null;
    salesActionErrors?: number | null;
    configurationIssues?: number | null;
    pendingWhatsappEvents?: number | null;
    whatsappErrors?: number | null;
    totalOperationalIssues?: number | null;
  };
  countErrors: Record<string, string | null>;
  dataAvailability?: {
    counts?: {
      leads?: OverviewDataAvailability;
      messages?: OverviewDataAvailability;
      assistantMessages?: OverviewDataAvailability;
      appointments?: OverviewDataAvailability;
    };
    whatsapp?: OverviewDataAvailability;
    ai?: {
      runs?: OverviewDataAvailability;
      queue?: OverviewDataAvailability;
      diagnostics?: OverviewDataAvailability;
      overall?: OverviewDataAvailability;
    };
    commercial?: {
      queue?: OverviewDataAvailability;
      diagnostics?: OverviewDataAvailability;
      overall?: OverviewDataAvailability;
    };
  };
  integrity?: {
    orphanStoresCount: number;
    orphanStores: Array<{
      id: string;
      name: string;
      organizationId: string;
      organizationName: string;
      createdAt: string | null;
      integrity?: StoreIntegrity | null;
    }>;
  };
  stores: ZionAdminStore[];
  future: {
    billing: string;
    paymentStatus: string;
    aiCost: string;
    tokens: string;
    workersHealth: string;
    integrationErrors: string;
  };
};

type AiRunEvent = {
  id: string;
  model: string | null;
  status: string | null;
  error: string | null;
  createdAt: string | null;
  finishedAt: string | null;
  storeId?: string;
  storeName?: string;
};

type PendingIssueDetail = {
  id: string;
  source: string;
  label: string;
  error: string | null;
  occurredAt: string | null;
  queueKey?: string | null;
  externalEventId?: string | null;
  conversationId?: string | null;
  leadId?: string | null;
  aiRunId?: string | null;
  nextAction?: string | null;
  actionKey?: string | null;
  provider?: string | null;
  inputPreview?: string | null;
  payloadPreview?: string | null;
};

type AiUsageBreakdown = {
  salesChatUsd?: number | string | null;
  assistantChatUsd?: number | string | null;
  imageGenerationUsd?: number | string | null;
  visualCatalogUsd?: number | string | null;
  unclassifiedUsd?: number | string | null;
};

type TokenUsageBreakdown = {
  salesChatTokens?: number | string | null;
  assistantChatTokens?: number | string | null;
  imageGenerationTokens?: number | string | null;
  visualCatalogTokens?: number | string | null;
  unclassifiedTokens?: number | string | null;
};

export type AiUsageCompleteness = "complete" | "incomplete" | "no_runs";

export type StoreSettingsReadinessState =
  | "ready"
  | "attention"
  | "blocked"
  | "unknown";

export type StoreSettingsReadinessFamily =
  | "operation"
  | "payment"
  | "discount"
  | "channel"
  | "commercial_ai"
  | "strategy";

export type StoreSettingsReadinessFamilyIssue = {
  code: string;
  message: string;
};

export type StoreSettingsReadiness = {
  overall: StoreSettingsReadinessState;
  counts: Record<StoreSettingsReadinessState, number>;
  families: Array<{
    family: StoreSettingsReadinessFamily;
    state: StoreSettingsReadinessState;
    issues: StoreSettingsReadinessFamilyIssue[];
  }>;
  issues: Array<
    StoreSettingsReadinessFamilyIssue & {
      family: StoreSettingsReadinessFamily;
      state: Exclude<StoreSettingsReadinessState, "ready">;
    }
  >;
};
export type ZionAdminStore = {
  id: string;
  name: string;
  organizationId: string;
  organizationName: string;
  subscriptionStatus: string;
  createdAt: string | null;
  integrity?: StoreIntegrity | null;
  operationalHealth?: StoreOperationalHealth | null;
  dataAvailability?: ZionAdminOverview["dataAvailability"];
  settingsReadiness?: StoreSettingsReadiness | null;
  totalLeads?: number | null;
  totalMessages?: number | null;
  totalSalesAiMessages?: number | null;
  totalAppointments?: number | null;
  totalAssistantThreads?: number | null;
  totalAssistantMessages?: number | null;
  totalAiRuns?: number | null;
  successfulAiRuns?: number | null;
  failedAiRuns?: number | null;
  totalTokensPrompt?: number | null;
  totalTokensCompletion?: number | null;
  totalTokens?: number | null;
  tokensPromptToday?: number | null;
  tokensCompletionToday?: number | null;
  tokensToday?: number | null;
  tokensPromptLast7Days?: number | null;
  tokensCompletionLast7Days?: number | null;
  tokensLast7Days?: number | null;
  tokensPromptMonth?: number | null;
  tokensCompletionMonth?: number | null;
  tokensMonth?: number | null;
  tokenBreakdownTotal?: TokenUsageBreakdown | null;
  tokenBreakdownToday?: TokenUsageBreakdown | null;
  tokenBreakdownLast7Days?: TokenUsageBreakdown | null;
  tokenBreakdownMonth?: TokenUsageBreakdown | null;
  totalCostUsd?: number | string | null;
  costUsdToday?: number | string | null;
  costUsdLast7Days?: number | string | null;
  costUsdMonth?: number | string | null;
  costBreakdownTotal?: AiUsageBreakdown | null;
  costBreakdownToday?: AiUsageBreakdown | null;
  costBreakdownLast7Days?: AiUsageBreakdown | null;
  costBreakdownMonth?: AiUsageBreakdown | null;
  costCompletenessTotal?: AiUsageCompleteness;
  costCompletenessToday?: AiUsageCompleteness;
  costCompletenessLast7Days?: AiUsageCompleteness;
  costCompletenessMonth?: AiUsageCompleteness;
  tokenCompletenessTotal?: AiUsageCompleteness;
  tokenCompletenessToday?: AiUsageCompleteness;
  tokenCompletenessLast7Days?: AiUsageCompleteness;
  tokenCompletenessMonth?: AiUsageCompleteness;
  lastAiRunAt?: string | null;
  pendingAiRuns?: number | null;
  aiRunQueueErrors?: number | null;
  pendingSalesActions?: number | null;
  salesActionErrors?: number | null;
  configurationIssues?: number | null;
  pendingWhatsappEvents?: number | null;
  whatsappErrors?: number | null;
  totalOperationalIssues?: number | null;
  recentAiErrors?: AiRunEvent[];
  recentAiSuccesses?: AiRunEvent[];
  pendingIssueDetails?: PendingIssueDetail[];
  accountAccess?: StoreAccountAccess | null;
  accountIdentity?: StoreAccountIdentity | null;
};

type AccountAccessHistoryStatus = "available" | "unavailable";

type Props = {
  adminRole: string;
  canManageWhatsappPins: boolean;
  whatsappPinRecoveryMetaEnabled: boolean;
  whatsappPinRotationEnabled: boolean;
  whatsappPinRotationExecutionEnabled: boolean;
  initialData: ZionAdminOverview | null;
  initialError: string | null;
};

type ZionAdminWhatsappPin = {
  secret_id: string;
  organization_id: string;
  store_id: string;
  store_name: string;
  phone_number_id_masked: string;
  secret_status: "pending" | "active" | "invalidated" | string;
  created_at: string | null;
  activated_at: string | null;
  invalidated_at: string | null;
  can_reveal: boolean;
};

type AdminAccountProvisioning = {
  membershipRole: "owner";
};

const DEFAULT_ADMIN_ACCOUNT_PROVISIONING: AdminAccountProvisioning = {
  membershipRole: "owner",
};

function normalizeEmail(value: string) {
  return String(value || "").trim().toLowerCase();
}

function safeNumber(value: number | string | null | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;

  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function numberValue(value: number | string | null | undefined) {
  return safeNumber(value) ?? 0;
}

function formatNumber(value: number | string | null | undefined) {
  const parsed = safeNumber(value);

  if (parsed == null) {
    return "Sem dados";
  }

  return new Intl.NumberFormat("pt-BR").format(parsed);
}

function formatOverviewMetric(value: unknown, availability: unknown): string {
  return formatAvailableOverviewValue(value, availability, (current) =>
    formatNumber(current as number | string | null | undefined),
  );
}

export function formatOverviewPercent(
  numerator: number | string | null | undefined,
  denominator: number | string | null | undefined,
  availability: unknown,
): string {
  const state = normalizeOverviewDataAvailability(availability);
  if (state === "partial") return "Parcial";
  if (state === "unavailable") return "Indisponível";

  const parsedNumerator = safeNumber(numerator);
  const parsedDenominator = safeNumber(denominator);
  if (parsedNumerator == null || parsedDenominator == null) {
    return "Indisponível";
  }
  if (
    !Number.isInteger(parsedNumerator) ||
    !Number.isInteger(parsedDenominator) ||
    parsedNumerator < 0 ||
    parsedDenominator < 0 ||
    parsedNumerator > parsedDenominator
  ) {
    return "Indisponível";
  }
  if (parsedDenominator === 0) {
    return parsedNumerator === 0 ? "Sem atividade" : "Indisponível";
  }

  return formatPercent(parsedNumerator, parsedDenominator);
}

export function formatOverviewCompletionLabel(
  numerator: number | string | null | undefined,
  denominator: number | string | null | undefined,
  availability: unknown,
): string {
  const value = formatOverviewPercent(numerator, denominator, availability);
  return value.endsWith("%") ? `${value} concluídas` : value;
}

function getStoreAiAvailability(
  store: ZionAdminStore,
  source: "runs" | "queue" | "diagnostics" | "overall",
) {
  if (source === "queue") {
    return getOverviewQueueAvailability(store.dataAvailability?.ai);
  }
  if (source === "diagnostics") {
    return getOverviewDiagnosticsAvailability(store.dataAvailability?.ai);
  }
  return normalizeOverviewDataAvailability(store.dataAvailability?.ai?.[source]);
}

function getStoreCommercialAvailability(
  store: ZionAdminStore,
  source: "queue" | "diagnostics" | "overall",
) {
  if (source === "queue") {
    return getOverviewQueueAvailability(store.dataAvailability?.commercial);
  }
  if (source === "diagnostics") {
    return getOverviewDiagnosticsAvailability(store.dataAvailability?.commercial);
  }
  return normalizeOverviewDataAvailability(store.dataAvailability?.commercial?.[source]);
}

function getStoreWhatsappAvailability(store: ZionAdminStore) {
  return normalizeOverviewDataAvailability(store.dataAvailability?.whatsapp);
}

function getStoreCountAvailability(
  store: ZionAdminStore,
  source: "leads" | "messages" | "assistantMessages" | "appointments",
) {
  return normalizeOverviewDataAvailability(store.dataAvailability?.counts?.[source]);
}

function getGlobalCountAvailability(
  data: ZionAdminOverview | null,
  source: "leads" | "messages" | "assistantMessages" | "appointments",
) {
  return normalizeOverviewDataAvailability(data?.dataAvailability?.counts?.[source]);
}

function getGlobalAiAvailability(
  data: ZionAdminOverview | null,
  source: "runs" | "queue" | "diagnostics" | "overall",
) {
  if (source === "queue") {
    return getOverviewQueueAvailability(data?.dataAvailability?.ai);
  }
  if (source === "diagnostics") {
    return getOverviewDiagnosticsAvailability(data?.dataAvailability?.ai);
  }
  return normalizeOverviewDataAvailability(data?.dataAvailability?.ai?.[source]);
}

function getStorePendingAvailability(store: ZionAdminStore): OverviewDataAvailability {
  return getOverviewOperationalAvailability({
    ai: store.dataAvailability?.ai,
    commercial: store.dataAvailability?.commercial,
    hasUnverifiedOtherAreas: true,
    hasOtherAreaEvidence:
      numberValue(store.configurationIssues) > 0 ||
      numberValue(store.pendingWhatsappEvents) > 0 ||
      numberValue(store.whatsappErrors) > 0,
  });
}

function getGlobalPendingAvailability(
  data: ZionAdminOverview | null,
): OverviewDataAvailability {
  return getOverviewOperationalAvailability({
    ai: data?.dataAvailability?.ai,
    commercial: data?.dataAvailability?.commercial,
    hasUnverifiedOtherAreas: true,
    hasOtherAreaEvidence:
      numberValue(data?.totals.configurationIssues) > 0 ||
      numberValue(data?.totals.pendingWhatsappEvents) > 0 ||
      numberValue(data?.totals.whatsappErrors) > 0,
  });
}

function availabilityHelp(value: unknown) {
  return getOverviewAvailabilityLabel(value);
}

function formatCompactNumber(value: number | string | null | undefined) {
  const parsed = safeNumber(value);

  if (parsed == null) {
    return "Sem dados";
  }

  return new Intl.NumberFormat("pt-BR", {
    notation: parsed >= 10000 ? "compact" : "standard",
    maximumFractionDigits: 1,
  }).format(parsed);
}

function formatUsd(value: number | string | null | undefined) {
  const parsed = safeNumber(value);

  if (parsed == null) {
    return "Sem dados";
  }

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: parsed > 0 && parsed < 1 ? 6 : 2,
    maximumFractionDigits: parsed > 0 && parsed < 1 ? 6 : 2,
  }).format(parsed);
}

export function formatAiUsageValue(
  value: number | string | null | undefined,
  availability: OverviewDataAvailability | string | null | undefined,
  completeness: AiUsageCompleteness | string | null | undefined,
  formatter: (current: number | string | null | undefined) => string,
) {
  if (availability === "unavailable") {
    return "Indisponível";
  }

  if (availability === "partial") {
    return "Parcial";
  }

  if (availability !== "available") {
    return "Indisponível";
  }

  if (completeness === "no_runs") {
    return "Sem execuções";
  }

  if (completeness === "incomplete") {
    return "Incompleto";
  }

  if (completeness === "complete") {
    return formatter(value);
  }

  return "Incompleto";
}

function formatAiCost(
  value: number | string | null | undefined,
  availability: OverviewDataAvailability,
  completeness: AiUsageCompleteness | undefined,
) {
  return formatAiUsageValue(value, availability, completeness, formatUsd);
}

function formatAiTokens(
  value: number | string | null | undefined,
  availability: OverviewDataAvailability,
  completeness: AiUsageCompleteness | undefined,
) {
  return formatAiUsageValue(value, availability, completeness, formatCompactNumber);
}

function CostPeriodBlocks({
  today,
  week,
  month,
  availability,
  todayCompleteness,
  weekCompleteness,
  monthCompleteness,
}: {
  today: number | string | null | undefined;
  week: number | string | null | undefined;
  month: number | string | null | undefined;
  availability: OverviewDataAvailability;
  todayCompleteness?: AiUsageCompleteness;
  weekCompleteness?: AiUsageCompleteness;
  monthCompleteness?: AiUsageCompleteness;
}) {
  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
      <DetailItem label="Hoje" value={formatAiCost(today, availability, todayCompleteness)} help="Gasto do dia atual" />
      <DetailItem
        label="Últimos 7 dias"
        value={formatAiCost(week, availability, weekCompleteness)}
        help="Janela móvel: hoje e os seis dias anteriores"
      />
      <DetailItem label="Mês" value={formatAiCost(month, availability, monthCompleteness)} help="Do dia 1 até hoje" />
    </div>
  );
}

function CostBreakdownGrid({
  breakdown,
  availability,
  completeness,
}: {
  breakdown?: AiUsageBreakdown | null;
  availability: OverviewDataAvailability;
  completeness?: AiUsageCompleteness;
}) {
  const safeBreakdown = breakdown ?? {};

  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      <DetailItem
        label="IA vendedora"
        value={formatAiCost(safeBreakdown.salesChatUsd, availability, completeness)}
        help="Atendimento comercial e decisões de venda identificadas"
      />
      <DetailItem
        label="IA assistente"
        value={formatAiCost(safeBreakdown.assistantChatUsd, availability, completeness)}
        help="Chat operacional identificado"
      />
      <DetailItem
        label="Geração de imagem"
        value={formatAiCost(safeBreakdown.imageGenerationUsd, availability, completeness)}
        help="Montagem visual / foto do local quando houver base"
      />
      <DetailItem
        label="Catálogo visual"
        value={formatAiCost(safeBreakdown.visualCatalogUsd, availability, completeness)}
        help="Leitura visual de documentos/catálogos"
      />
      <DetailItem
        label="Outros / não classificado"
        value={formatAiCost(safeBreakdown.unclassifiedUsd, availability, completeness)}
        help="Custo sem marcação confiável de origem"
      />
    </div>
  );
}

function TokenPeriodBlocks({
  today,
  week,
  month,
  todayPrompt,
  todayCompletion,
  weekPrompt,
  weekCompletion,
  monthPrompt,
  monthCompletion,
  availability,
  todayCompleteness,
  weekCompleteness,
  monthCompleteness,
}: {
  today: number | string | null | undefined;
  week: number | string | null | undefined;
  month: number | string | null | undefined;
  todayPrompt?: number | string | null | undefined;
  todayCompletion?: number | string | null | undefined;
  weekPrompt?: number | string | null | undefined;
  weekCompletion?: number | string | null | undefined;
  monthPrompt?: number | string | null | undefined;
  monthCompletion?: number | string | null | undefined;
  availability: OverviewDataAvailability;
  todayCompleteness?: AiUsageCompleteness;
  weekCompleteness?: AiUsageCompleteness;
  monthCompleteness?: AiUsageCompleteness;
}) {
  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
      <DetailItem
        label="Hoje"
        value={formatAiTokens(today, availability, todayCompleteness)}
        help={`${formatAiTokens(todayPrompt, availability, todayCompleteness)} entrada · ${formatAiTokens(todayCompletion, availability, todayCompleteness)} saída`}
      />
      <DetailItem
        label="Últimos 7 dias"
        value={formatAiTokens(week, availability, weekCompleteness)}
        help={`${formatAiTokens(weekPrompt, availability, weekCompleteness)} entrada · ${formatAiTokens(weekCompletion, availability, weekCompleteness)} saída`}
      />
      <DetailItem
        label="Mês"
        value={formatAiTokens(month, availability, monthCompleteness)}
        help={`${formatAiTokens(monthPrompt, availability, monthCompleteness)} entrada · ${formatAiTokens(monthCompletion, availability, monthCompleteness)} saída`}
      />
    </div>
  );
}

function TokenBreakdownGrid({
  breakdown,
  availability,
  completeness,
}: {
  breakdown?: TokenUsageBreakdown | null;
  availability: OverviewDataAvailability;
  completeness?: AiUsageCompleteness;
}) {
  const safeBreakdown = breakdown ?? {};

  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      <DetailItem
        label="IA vendedora"
        value={formatAiTokens(safeBreakdown.salesChatTokens, availability, completeness)}
        help="Tokens do atendimento comercial e decisões de venda"
      />
      <DetailItem
        label="IA assistente"
        value={formatAiTokens(safeBreakdown.assistantChatTokens, availability, completeness)}
        help="Tokens do chat operacional quando houver marcação"
      />
      <DetailItem
        label="Geração de imagem"
        value={formatAiTokens(safeBreakdown.imageGenerationTokens, availability, completeness)}
        help="Tokens/imagem quando o módulo registrar uso confiável"
      />
      <DetailItem
        label="Catálogo visual"
        value={formatAiTokens(safeBreakdown.visualCatalogTokens, availability, completeness)}
        help="Leitura visual de documentos e catálogos"
      />
      <DetailItem
        label="Outros / não classificado"
        value={formatAiTokens(safeBreakdown.unclassifiedTokens, availability, completeness)}
        help="Uso sem marcação confiável de origem"
      />
    </div>
  );
}

function formatPercent(
  part: number | string | null | undefined,
  total: number | string | null | undefined,
) {
  const parsedPart = numberValue(part);
  const parsedTotal = numberValue(total);

  if (parsedTotal <= 0) {
    return "0%";
  }

  return `${Math.round((parsedPart / parsedTotal) * 100)}%`;
}

function formatAccountAccessDateTime(
  value: string | null | undefined,
  historyStatus: AccountAccessHistoryStatus | null | undefined = "available",
) {
  if (historyStatus === "unavailable") {
    return "Histórico não disponível";
  }

  if (!value) {
    return "Sem atividade";
  }

  const parsed = new Date(value);

  if (Number.isNaN(parsed.getTime()) || parsed.getFullYear() <= 1971) {
    return "Sem atividade";
  }

  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed);
}

function formatDateTime(value: string | null | undefined) {
  return formatAccountAccessDateTime(value);
}

function getAiRunEventDate(event: AiRunEvent) {
  return formatDateTime(event.createdAt || event.finishedAt);
}

function getReadableAiError(error: string | null | undefined) {
  const value = String(error || "").trim();

  if (!value) {
    return "Erro sem detalhe registrado.";
  }

  return value;
}

function getPendingIssueResolutionHelp(issue: PendingIssueDetail) {
  const label = String(issue.label || "").toLowerCase();
  const source = String(issue.source || "").toLowerCase();
  const error = String(issue.error || "").toLowerCase();

  if (source === "store_configuration") {
    if (label.includes("onboarding")) {
      return "Como resolver: abrir o Onboarding da loja e concluir as etapas obrigatórias. Sem isso, a loja pode ficar com configurações mínimas incompletas.";
    }

    if (label.includes("responsável") || label.includes("responsavel")) {
      return "Como resolver: cadastrar pelo menos um responsável da loja nas Configurações para receber alertas e acompanhar a operação.";
    }

    if (label.includes("agenda")) {
      return "Como resolver: configurar dias de atendimento, horários, regras de capacidade e janela operacional da agenda da loja.";
    }

    if (label.includes("desconto")) {
      return "Como resolver: preencher as regras de desconto/negociação da loja para a IA não operar sem limite comercial claro.";
    }

    if (label.includes("acesso") || label.includes("autenticação") || label.includes("autenticacao")) {
      return "Como resolver: revisar as configurações de acesso/autenticação da loja e deixar a configuração ativa.";
    }

    if (label.includes("catálogo") || label.includes("catalogo")) {
      return "Como resolver: cadastrar ou importar itens no catálogo da loja e manter pelo menos um item ativo.";
    }

    return "Como resolver: abrir as Configurações da loja e completar a configuração indicada nesta pendência.";
  }

  if (source.includes("whatsapp") || error.includes("conversation") || error.includes("payload")) {
    return "Como resolver: revisar o evento de entrada do WhatsApp, confirmar se o payload tem conversa/lead válido e reprocessar quando existir ação segura. Se for erro antigo de teste, deve entrar futuramente em arquivar/ignorar pendência.";
  }

  if (source.includes("ai_run") || error.includes("ai_run") || error.includes("output")) {
    return "Como resolver: verificar a execução/fila da IA, confirmar se houve resposta gerada e reprocessar somente se ainda for relevante. Se for teste antigo, futuramente deve poder ser arquivado sem apagar o histórico.";
  }

  if (source.includes("sales") || label.includes("ação") || label.includes("acao")) {
    return "Como resolver: revisar a ação comercial pendente, conferir se ainda precisa ser executada e reprocessar/cancelar com segurança conforme o contexto da conversa.";
  }

  return "Como resolver: revisar a origem da pendência, confirmar se ainda é atual e tratar manualmente até existir ação automática segura no Dashboard ADM.";
}

function AiRunEventList({
  title,
  emptyText,
  events,
  variant,
  availability,
}: {
  title: string;
  emptyText: string;
  events: AiRunEvent[] | undefined;
  variant: "error" | "success";
  availability?: unknown;
}) {
  const safeEvents = events ?? [];
  const availabilityState = normalizeOverviewDataAvailability(availability);

  return (
    <section>
      <h3 className="text-sm font-semibold text-zinc-200">{title}</h3>

      {availabilityState === "partial" ? (
        <div className="mt-2 rounded-xl border border-amber-400/20 bg-amber-500/[0.06] p-3 text-xs text-amber-100">
          Consulta parcial; a lista pode não conter todas as ocorrências do recorte.
        </div>
      ) : null}

      <div className="mt-3 space-y-2">
        {availabilityState === "unavailable" ? (
          <div className="rounded-2xl border border-dashed border-white/10 p-4 text-sm text-zinc-500">
            Fonte de execuções indisponível; não é possível confirmar a ausência de erros.
          </div>
        ) : safeEvents.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/10 p-4 text-sm text-zinc-500">
            {emptyText}
          </div>
        ) : (
          safeEvents.map((event) => (
            <div
              key={event.id}
              className={[
                "rounded-2xl border p-3 text-sm",
                variant === "error"
                  ? "border-red-500/25 bg-red-500/5"
                  : "border-emerald-500/20 bg-emerald-500/5",
              ].join(" ")}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-zinc-100">
                  {variant === "error" ? "Erro da IA" : "Execução concluída"}
                </div>
                <div className="text-xs text-zinc-500">
                  {getAiRunEventDate(event)}
                </div>
              </div>

              <div className="mt-2 grid gap-2 text-xs text-zinc-400 sm:grid-cols-2">
                <div>
                  <span className="text-zinc-500">Modelo:</span>{" "}
                  {event.model || "Sem modelo"}
                </div>
                <div>
                  <span className="text-zinc-500">Status:</span>{" "}
                  {event.status || "Sem status"}
                </div>
                {event.storeName ? (
                  <div>
                    <span className="text-zinc-500">Loja:</span>{" "}
                    {event.storeName}
                  </div>
                ) : null}
              </div>

              {(() => {
                const classification = classifyAiRunEvent(event);
                const guidance = getAiRunGuidance(classification, availabilityState);

                return (
                  <div className="mt-2 space-y-2 text-xs">
                    <div className="rounded-xl border border-white/10 bg-zinc-950/40 p-2 leading-5 text-zinc-200">
                      <span className="text-zinc-500">Situação observada:</span>{" "}
                      {classification.situationLabel}
                    </div>
                    {shouldShowAiRunCause(classification) ? (
                      <div className="rounded-xl border border-white/10 bg-zinc-950/40 p-2 leading-5 text-zinc-300">
                        <span className="text-zinc-500">Causa específica:</span>{" "}
                        {classification.causeLabel}
                      </div>
                    ) : null}
                    <div className="rounded-xl border border-sky-400/20 bg-sky-500/[0.06] p-2 leading-5 text-sky-100">
                      <span className="text-sky-200/70">Orientação:</span>{" "}
                      {guidance.statement}
                    </div>
                    {variant === "error" ? (
                      <div className="rounded-xl border border-white/10 bg-zinc-950/40 p-2 leading-5 text-red-100">
                        {getReadableAiError(event.error)}
                      </div>
                    ) : null}
                  </div>
                );
              })()}
            </div>
          ))
        )}
      </div>
    </section>
  );
}

function GlobalAlertsSection({
  stores,
  availability,
  orphanStores = [],
}: {
  stores: ZionAdminStore[];
  availability?: unknown;
  orphanStores?: NonNullable<ZionAdminOverview["integrity"]>["orphanStores"];
}) {
  const [category, setCategory] = useState<"critical" | "ai" | "whatsapp" | "settings" | "structural">("critical");
  const [showAll, setShowAll] = useState(false);
  const [schedulerAccess, setSchedulerAccess] = useState<SchedulerAccess>("checking");
  const storesWithOperationalIssues = stores.filter((store) => getOperationalSummary(store).hasPotentialPending);
  const aiErrors = selectRecentAiErrors(stores);
  const whatsappRecords = stores.flatMap((store) =>
    (store.pendingIssueDetails ?? []).filter((item) => item.source === "channel_whatsapp_inbox")
      .map((issue) => ({ store, issue })),
  );
  const whatsappStores = stores.filter((store) => Number(store.whatsappErrors) > 0);
  const configurationStores = stores.filter((store) => store.settingsReadiness?.overall === "blocked" || store.settingsReadiness?.overall === "attention");
  const categories = [
    { key: "critical", label: "Críticos e pendências", count: storesWithOperationalIssues.length },
    { key: "ai", label: "IA", count: aiErrors.length },
    { key: "whatsapp", label: "WhatsApp", count: whatsappRecords.length || whatsappStores.length },
    { key: "settings", label: "Configurações", count: configurationStores.length },
    { key: "structural", label: "Estruturais", count: orphanStores.length },
  ] as const;
  const limit = showAll ? 60 : 5;

  return (
    <section id="alerts" className="zion-alerts space-y-3 scroll-mt-4">
      <header className="zion-alert-monitor">
        <div className="zion-alert-monitor-head flex flex-wrap items-start justify-between gap-3">
          <div><h2>Monitoramento operacional</h2><p>Selecione uma categoria para consultar as ocorrências.</p></div>
          <span className="zion-alert-attention">{storesWithOperationalIssues.length} loja(s) com atenção no recorte</span>
        </div>
        <nav aria-label="Categorias de alertas" className="zion-alert-categories grid gap-3">
          {categories.map((tab)=>{const icons: Record<typeof tab.key,AlertIconKind>={critical:"warning",ai:"brain",whatsapp:"whatsapp",settings:"settings",structural:"layers"};return <button key={tab.key} type="button" aria-pressed={category===tab.key}
            onClick={()=>{setCategory(tab.key);setShowAll(false);}} className="zion-alert-category">
            <span className="zion-alert-category-title"><span className="zion-alert-icon"><AlertIcon kind={icons[tab.key]}/></span><strong>{tab.label}</strong></span>
            <span className="zion-alert-count">{tab.count}</span><span className="zion-alert-category-foot">{tab.key==="structural"?"Estruturas no recorte":tab.key==="ai"?"Registros no recorte":tab.key==="whatsapp"?(whatsappRecords.length?"Registros no recorte":"Lojas no recorte"):"Lojas no recorte"}<AlertIcon kind="chevron"/></span>
          </button>})}
        </nav>
      </header>
      <div className="zion-alert-sections">
        <ZionAdminDiagnosticIncidents stores={stores} onSchedulerAccess={setSchedulerAccess} />
        {category === "critical" ? <div className="zion-alert-operational space-y-2">
          <h3 className="text-sm font-semibold text-[#0C1730]">Lojas que exigem verificação</h3>
          <p className="text-[11px] text-[#475569]">Uma pendência não significa necessariamente interrupção. Consulte os registros antes de agir.</p>
          {storesWithOperationalIssues.length === 0 ? <p className="rounded-lg border border-[#DCE2EB] p-3 text-xs text-[#475569]">Nenhuma loja sinalizada neste recorte.</p> :
            storesWithOperationalIssues.slice(0,limit).map((store)=><AlertDetails key={store.id} kind="warning" title={store.name} summary={<><span className="font-semibold">{store.name} <span className="font-normal text-[#475569]">· {getOperationalSummary(store).label}</span></span></>}>
              <div className="mt-3 space-y-2 border-t border-[#DCE2EB] pt-3 text-xs text-[#475569]">
                <p><strong className="text-[#475569]">Local:</strong> {store.organizationName} / loja {store.name}</p>
                <p><strong className="text-[#475569]">Identificador:</strong> <code className="break-all">{store.id}</code></p>
                <p><strong className="text-[#475569]">O que foi observado:</strong> {getOperationalSummary(store).details}</p>
                <p><strong className="text-[#475569]">Saúde:</strong> {getStoreOperationalHealthStateLabel(store.operationalHealth)}</p>
                <p><strong className="text-[#475569]">Onde verificar:</strong> aba Lojas → abrir esta loja → Saúde operacional ou Pendências.</p>
              </div>
            </AlertDetails>)}
        </div> : null}
        {category === "ai" ? <div className="zion-alert-operational space-y-2">
          <h3 className="text-sm font-semibold text-[#0C1730]">Erros registrados nas execuções de IA</h3>
          {normalizeOverviewDataAvailability(availability) !== "available" ? <p className="rounded-lg border border-[#DCE2EB] bg-[#FFF7E8] p-2 text-xs text-[#92400E]">A consulta pode estar parcial ou indisponível; não é possível concluir que os registros estejam completos.</p> : null}
          {aiErrors.length === 0 ? <p className="text-xs text-[#475569]">Nenhuma ocorrência retornada nas fontes consultadas.</p> : aiErrors.slice(0,limit).map((event)=>{
            const classification=classifyAiRunEvent(event);
            const guidance=getAiRunGuidance(classification,normalizeOverviewDataAvailability(availability));
            return <AlertDetails key={event.id} kind="brain" title={"Falha de IA"} summary={<><span><span className="font-semibold text-[#174C85]">Falha de IA</span> · {event.storeName || "Loja não identificada"} · {event.model || "modelo não registrado"}</span><span className="text-[#475569]">{formatDateTime(event.createdAt || event.finishedAt)}</span></>}>
              <div className="mt-3 space-y-2 border-t border-[#DCE2EB] pt-3 text-xs leading-5 text-[#475569]">
                <p><strong className="text-[#0C1730]">Onde aconteceu:</strong> loja {event.storeName || "não identificada"}, execução <code className="break-all">{event.id}</code></p>
                <p><strong className="text-[#0C1730]">Qual IA:</strong> {event.model || "modelo não informado"}</p>
                <p><strong className="text-[#0C1730]">O que aconteceu:</strong> {classification.situationLabel}</p>
                <p><strong className="text-[#0C1730]">Causa:</strong> {shouldShowAiRunCause(classification) ? classification.causeLabel : "Não identificada pelos dados disponíveis; não é seguro deduzi-la."}</p>
                <p><strong className="text-[#0C1730]">Detalhe registrado:</strong> {getReadableAiError(event.error)}</p>
                <p className="rounded-lg border border-[#DCE2EB] bg-[#EDF4FF] p-2"><strong className="text-[#174C85]">O que verificar:</strong> {guidance.statement}</p>
              </div>
            </AlertDetails>;
          })}
        </div> : null}
        {category === "whatsapp" ? <div className="zion-alert-operational space-y-2">
          <h3 className="text-sm font-semibold text-[#0C1730]">Ocorrências relacionadas ao WhatsApp</h3>
          <p className="text-[11px] text-[#475569]">Registros de erros locais; não são prova de falha na entrega externa ou indisponibilidade da Meta.</p>
          {whatsappRecords.length > 0 ? whatsappRecords.slice(0,limit).map(({store,issue})=><AlertDetails key={`${store.id}-${issue.id}`} kind="whatsapp" title={store.name} summary={<><strong>{store.name}</strong> · {issue.label || "Evento WhatsApp com erro"} · {formatDateTime(issue.occurredAt)}</>}>
            <div className="mt-3 space-y-2 border-t border-[#DCE2EB] pt-3 text-xs text-[#475569]">
              <p><strong className="text-[#0C1730]">Origem:</strong> fila de entrada WhatsApp, loja {store.name}, organização {store.organizationName}</p>
              <p><strong className="text-[#0C1730]">Local técnico:</strong> <code className="break-all">{issue.id}</code>{issue.externalEventId ? ` · evento externo ${issue.externalEventId}` : ""}</p>
              <p><strong className="text-[#0C1730]">Problema:</strong> {issue.error || "Há ocorrência registrada, sem causa técnica identificada."}</p>
              <p><strong className="text-[#0C1730]">Ação:</strong> {getPendingIssueResolutionHelp(issue)}</p>
            </div>
          </AlertDetails>) : whatsappStores.length > 0 ? whatsappStores.slice(0,limit).map((store)=><AlertDetails key={store.id} kind="whatsapp" title={store.name} summary={<>{store.name} · {formatNumber(store.whatsappErrors)} erro(s) locais</>}><p className="mt-2 text-xs text-[#475569]">Os detalhes individuais não vieram nesta consulta. Abra Lojas → {store.name} → Pendências para verificar a fonte.</p></AlertDetails>) : <p className="text-xs text-[#475569]">Nenhum erro do WhatsApp retornado neste recorte. A conectividade externa não foi verificada.</p>}
        </div> : null}
        {category === "settings" ? <div className="zion-alert-operational space-y-2">
          <h3 className="text-sm font-semibold text-[#0C1730]">Configurações que exigem ação</h3>
          {configurationStores.length === 0 ? <p className="text-xs text-[#475569]">Nenhuma configuração bloqueada ou em atenção nas lojas consultadas.</p> : configurationStores.slice(0,limit).map((store)=><AlertDetails key={store.id} kind="settings" title={store.name} summary={<>{store.name} · {STORE_SETTINGS_READINESS_STATE_LABELS[store.settingsReadiness?.overall ?? "unknown"]}</>}><div className="mt-2 space-y-1 text-xs text-[#475569]"><p>Loja: {store.organizationName} / {store.name}</p>{(store.settingsReadiness?.issues ?? []).map((item)=><p key={`${item.family}-${item.code}`}>• {STORE_SETTINGS_READINESS_FAMILY_LABELS[item.family]}: {item.message}</p>)}<p>Onde corrigir: Lojas → abrir loja → Configurações.</p></div></AlertDetails>)}
        </div> : null}
        {category === "structural" ? <div className="zion-alert-operational space-y-2">
          <h3 className="text-sm font-semibold text-[#0C1730]">Integridade estrutural</h3>
          <p className="text-[11px] text-[#475569]">Estruturas incompletas permanecem fora dos indicadores operacionais normais, mas são mostradas aqui para investigação.</p>
          {orphanStores.length === 0 ? <p className="text-xs text-[#475569]">Nenhuma estrutura fora da lista operacional neste recorte.</p> : orphanStores.slice(0,limit).map((orphan)=><AlertDetails key={orphan.id} kind="layers" title={orphan.name} summary={<>{orphan.name} · {getStoreIntegrityStateLabel(orphan.integrity)}</>}><div className="mt-2 space-y-1 text-xs text-[#475569]"><p>Organização: {orphan.organizationName}</p><p>Store ID: <code className="break-all">{orphan.id}</code></p><p>Problema(s): {getStoreIntegrityIssueLabels(orphan.integrity).join(" · ") || "A integridade não pôde ser completamente verificada."}</p><p>Ação: confirmar proprietário, organização e assinatura antes de liberar operação.</p></div></AlertDetails>)}
        </div> : null}
        {((category === "ai" && aiErrors.length > 5) || (category === "critical" && storesWithOperationalIssues.length > 5) || (category === "whatsapp" && (whatsappRecords.length || whatsappStores.length) > 5) || (category === "settings" && configurationStores.length > 5) || (category === "structural" && orphanStores.length > 5)) ? <button className="zion-alert-action zion-alert-more" onClick={()=>setShowAll((previous)=>!previous)} type="button">{showAll?"Mostrar menos":"Ver mais ocorrências"}</button>:null}
        <div className="zion-alert-operational zion-alert-scheduler-panel">
          {schedulerAccess === "available" ? <ZionAdminSchedulerFailures /> : <section aria-label="Falhas de agendamento" className="zion-alert-scheduler space-y-2">
            <h5 className="zion-alert-scheduler-title"><AlertIcon kind="calendar"/> Falhas de agendamento</h5>
            <p>Histórico de tarefas automáticas, incluindo processamento do WhatsApp, IA e outras rotinas.</p>
            <p role="status" className="zion-alert-scheduler-unavailable">{schedulerAccess === "checking" ? "Verificando disponibilidade do leitor de diagnósticos…" : schedulerAccess === "legacy" ? "Leitor anterior de IA ativo. O histórico de agendamentos exige o leitor unificado. Atualize os diagnósticos para verificar novamente." : "Leitor de diagnósticos indisponível. Não foi possível verificar os agendamentos. Atualize os diagnósticos para tentar novamente."}</p>
          </section>}
        </div>
      </div>
    </section>
  );
}


function normalizeStatus(value: string | null | undefined) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function getStoreStatusLabel(status: string | null | undefined) {
  const normalized = normalizeStatus(status);

  if (normalized === "active") return "Ativa";
  if (normalized === "trial") return "Teste";
  if (normalized === "past_due") return "Pagamento em atraso";
  if (normalized === "suspended") return "Desativada";
  if (normalized === "canceled" || normalized === "cancelled")
    return "Cancelada";
  if (normalized === "inactive" || normalized === "disabled") return "Inativa";
  if (normalized === "unavailable") return "Status indisponivel";

  return status || "Sem status";
}

function getStoreSubscriptionAction(store: ZionAdminStore) {
  const normalized = normalizeStatus(store.subscriptionStatus);

  if (normalized === "active") return "suspend" as const;
  if (normalized === "suspended") return "reactivate" as const;

  return null;
}

function isStoreActive(store: ZionAdminStore) {
  const normalized = normalizeStatus(store.subscriptionStatus);
  return normalized === "active" || normalized === "trial";
}

const STORE_OPERATIONAL_HEALTH_STATE_LABELS: Record<
  StoreOperationalHealthState,
  string
> = {
  healthy: "Saudável",
  warning: "Atenção",
  broken: "Problema",
  unknown: "Não foi possível verificar",
};

const STORE_AI_OPERATIONAL_HEALTH_STATE_LABELS: Record<
  StoreAiOperationalHealthState,
  string
> = {
  ...STORE_OPERATIONAL_HEALTH_STATE_LABELS,
  idle: "Sem atividade de IA",
};

const STORE_OPERATIONAL_HEALTH_ISSUE_LABELS: Record<string, string> = {
  whatsapp_inbound_stale: "Entrada do WhatsApp aguardando processamento além do esperado",
  whatsapp_inbound_error: "Erro no processamento de entrada do WhatsApp",
  whatsapp_outbound_failed: "Falha no envio de mensagem pelo WhatsApp",
  whatsapp_outbound_uncertain: "Envio pelo WhatsApp com resultado incerto",
  whatsapp_outbound_stale: "Envio do WhatsApp aguardando ou processando além do esperado",
  ai_latest_run_failed: "Última execução da IA falhou",
  ai_run_queue_stale: "Execução da IA aguardando além do esperado",
  assistant_task_failed: "Tarefa da Assistente falhou",
  assistant_task_stale_processing: "Tarefa da Assistente acima do intervalo monitorado",
  assistant_task_stale_pending: "Tarefa da Assistente aguardando além do esperado",
  responsible_notification_failed: "Notificação ao responsável falhou",
  responsible_notification_uncertain: "Notificação ao responsável com resultado incerto",
  commercial_action_processing_error: "Erro registrado no processamento de a\u00e7\u00e3o comercial",
  commercial_action_invalid: "Evid\u00eancia inv\u00e1lida de a\u00e7\u00e3o comercial",
  commercial_action_source_partial: "Verifica\u00e7\u00e3o parcial das a\u00e7\u00f5es comerciais",
  commercial_action_source_unavailable: "Fonte de a\u00e7\u00f5es comerciais indispon\u00edvel",
  responsible_notification_stale_processing:
    "Notificação ao responsável acima do intervalo monitorado",
  appointment_overdue: "Compromisso permaneceu aberto após o horário previsto",
  post_appointment_followup_overdue:
    "Acompanhamento pós-compromisso está atrasado",
};

export function getStoreOperationalHealthStateLabel(
  health: StoreOperationalHealth | null | undefined,
) {
  return STORE_OPERATIONAL_HEALTH_STATE_LABELS[health?.state ?? "unknown"];
}

function getStoreAiOperationalHealthStateLabel(
  health: StoreOperationalHealth | null | undefined,
) {
  return STORE_AI_OPERATIONAL_HEALTH_STATE_LABELS[
    health?.ai?.state ?? "unknown"
  ];
}

export function getStoreOperationalHealthIssueLabels(
  health: StoreOperationalHealth | null | undefined,
) {
  return (health?.issues ?? []).map((issue) => {
    return formatOperationalHealthIssueLabel(issue, STORE_OPERATIONAL_HEALTH_ISSUE_LABELS);
  });
}

function getOperationalHealthStateClassName(
  state: StoreOperationalHealthState | StoreAiOperationalHealthState,
) {
  if (state === "broken") {
    return "border-red-500/30 bg-red-500/10 text-red-100";
  }

  if (state === "warning") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-100";
  }

  if (state === "healthy") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-100";
  }

  if (state === "idle") {
    return "border-white/10 bg-zinc-900 text-zinc-300";
  }

  return "border-white/10 bg-zinc-900 text-zinc-400";
}
function getInactiveReason(store: ZionAdminStore) {
  const normalized = normalizeStatus(store.subscriptionStatus);

  if (normalized === "past_due") {
    return "Possível atraso de pagamento conforme status atual. Confirmar quando o billing real estiver conectado.";
  }

  if (normalized === "suspended") {
    return "Loja desativada no momento.";
  }

  if (normalized === "canceled" || normalized === "cancelled") {
    return "Loja cancelada ou inativa.";
  }

  if (normalized === "inactive" || normalized === "disabled") {
    return "Loja inativa no momento.";
  }

  return "Status da loja indisponível no momento.";

}

function PendingIssueRootCauseList({ store }: { store: ZionAdminStore }) {
  const issueDetails = store.pendingIssueDetails ?? [];
  const operationalDetails = getOperationalDetails(store);
  const detailNotices = getPendingDetailsAvailabilityNotices({
    ai: store.dataAvailability?.ai,
    commercial: store.dataAvailability?.commercial,
  });

  if (issueDetails.length === 0) {
    return (
      <section>
        <h3 className="text-sm font-semibold text-zinc-200">
          Detalhes das pendências
        </h3>

        <div className="mt-3 space-y-2">
          {detailNotices.map((notice) => (
            <div
              key={notice}
              className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4 text-sm text-amber-50"
            >
              {notice}
            </div>
          ))}
          {operationalDetails.length === 0 && detailNotices.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 p-5 text-sm text-zinc-500">
              Nenhum detalhe de IA ou comercial foi retornado no recorte consultado. Isso não comprova ausência de pendências nas respectivas filas. O contrato atual não informa disponibilidade individual explícita para WhatsApp e configurações.
            </div>
          ) : null}
          {operationalDetails.length > 0 ? (
            operationalDetails.map((item) => (
              <div
                key={item}
                className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4 text-sm text-amber-50"
              >
                {item}
              </div>
            ))
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <section>
      <h3 className="text-sm font-semibold text-zinc-200">
        Detalhes das pendências
      </h3>

      <div className="mt-3 space-y-2.5">
        {detailNotices.map((notice) => (
          <div
            key={notice}
            className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4 text-sm text-amber-50"
          >
            {notice}
          </div>
        ))}
        {issueDetails.map((issue) => {
          const identifiers = [
            issue.queueKey ? `Queue key: ${issue.queueKey}` : null,
            issue.externalEventId ? `Evento externo: ${issue.externalEventId}` : null,
            issue.conversationId ? `Conversa: ${issue.conversationId}` : null,
            issue.leadId ? `Lead: ${issue.leadId}` : null,
            issue.aiRunId ? `AI run: ${issue.aiRunId}` : null,
            issue.nextAction ? `Ação: ${issue.nextAction}` : null,
            issue.actionKey ? `Action key: ${issue.actionKey}` : null,
            issue.provider ? `Provider: ${issue.provider}` : null,
          ].filter(Boolean) as string[];

          const preview = issue.inputPreview || issue.payloadPreview || null;

          return (
            <div
              key={`${issue.source}-${issue.id}`}
              className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4 text-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-amber-50">
                    {issue.label || issue.source || "Pendência"}
                  </div>

                  <div className="mt-1 break-words text-xs leading-5 text-amber-100/80">
                    {issue.error || "Erro sem detalhe registrado."}
                  </div>
                </div>

                <div className="shrink-0 rounded-full border border-white/10 bg-zinc-950/40 px-3 py-1 text-xs text-zinc-400">
                  {formatDateTime(issue.occurredAt)}
                </div>
              </div>

              {identifiers.length > 0 ? (
                <div className="mt-3 grid grid-cols-1 gap-2 text-xs text-zinc-400">
                  {identifiers.map((identifier) => (
                    <div
                      key={identifier}
                      className="break-words rounded-xl border border-white/10 bg-zinc-950/35 px-3 py-2"
                    >
                      {identifier}
                    </div>
                  ))}
                </div>
              ) : null}

              {preview ? (
                <div className="mt-3 rounded-xl border border-white/10 bg-zinc-950/50 p-3">
                  <div className="mb-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
                    Preview técnico
                  </div>

                  <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-words text-xs leading-5 text-zinc-400">
                    {preview}
                  </pre>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function matchesSearch(store: ZionAdminStore, term: string) {
  const normalizedTerm = term.trim().toLowerCase();

  if (!normalizedTerm) return true;

  return [
    store.name,
    store.organizationName,
    store.id,
    store.organizationId,
    store.subscriptionStatus,
  ]
    .filter(Boolean)
    .some((value) => String(value).toLowerCase().includes(normalizedTerm));
}

type AdminIconName =
  | "overview" | "costs" | "alerts" | "stores" | "comparisons" | "search" | "plus" | "arrow"
  | "check" | "warning" | "settings" | "brain" | "calendar" | "whatsapp" | "shield" | "key" | "user" | "info";

function AdminIcon({ name, className = "h-4 w-4" }: { name: AdminIconName; className?: string }) {
  const paths: Record<AdminIconName, React.ReactNode> = {
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4M17 3v4M3 10h18" /></>,
    costs: <><rect x="4" y="6" width="16" height="14" rx="2" /><path d="M4 10h16" /><path d="M15 15h2" /></>,
    overview: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
    alerts: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
    stores: <><path d="M3 10h18" /><path d="M5 10v10h14V10" /><path d="M3 10 5 4h14l2 6" /><path d="M9 20v-6h6v6" /></>,
    comparisons: <><path d="M4 19V5" /><path d="M4 19h16" /><path d="m7 15 3-4 3 2 4-6" /></>,
    search: <><circle cx="11" cy="11" r="6" /><path d="m16 16 4 4" /></>,
    plus: <><path d="M12 5v14" /><path d="M5 12h14" /></>,
    arrow: <><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></>,
    check: <><path d="m5 12 4 4L19 6" /></>,
    warning: <><path d="m12 4 9 16H3L12 4Z" /><path d="M12 9v4" /><path d="M12 17h.01" /></>,
    settings: <><path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z" /><path d="M4.9 4.9 7 7" /><path d="m17 17 2.1 2.1" /><path d="M4 12H1" /><path d="M23 12h-3" /><path d="m4.9 19.1 2.1-2.1" /><path d="M17 7l2.1-2.1" /></>,
    brain: <><path d="M9 4a3 3 0 0 0-3 3v1a3 3 0 0 0-2 5.2A3 3 0 0 0 7 18h2V4Z" /><path d="M15 4a3 3 0 0 1 3 3v1a3 3 0 0 1 2 5.2A3 3 0 0 1 17 18h-2V4Z" /><path d="M12 4v16" /></>,
    whatsapp: <><path d="M20 11.5a8 8 0 0 1-11.8 7L4 20l1.5-4.1A8 8 0 1 1 20 11.5Z" /><path d="M8.5 8.5c.3 2 1.5 3.5 3.5 4.5 1 .5 1.8.7 2.5.4" /></>,
    shield: <><path d="M12 3 19 6v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3Z" /><path d="m9 12 2 2 4-4" /></>,
    key: <><circle cx="8" cy="15" r="3" /><path d="m10.5 12.5 8-8" /><path d="m16 6 2 2" /><path d="m14 8 2 2" /></>,
    user: <><circle cx="12" cy="8" r="3" /><path d="M5 21a7 7 0 0 1 14 0" /></>,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 8h.01" /></>,
  };

  return (
    <svg aria-hidden="true" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

function DashboardMetricCard({ label, value, helper, tone = "cyan", icon = "overview" }: { label: string; value: string; helper: string; tone?: "cyan" | "green" | "red" | "amber" | "blue"; icon?: AdminIconName }) {

  return (
    <div className="zion-adm-kpi min-w-0 rounded-xl border border-[#DCE2EB] bg-white">
      <div className="flex items-center gap-2">
        <span className="zion-adm-kpi-icon" data-tone={tone}>
          {icon === "whatsapp" ? (
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3Z" />
              <path d="M8.3 7.1c-.8 0-1.5.8-1.5 1.8 0 3.1 4.6 7.7 7.7 7.7 1 0 1.8-.7 1.8-1.5 0-.4-.2-.6-.6-.8l-2.1-1.1-.9 1a7.8 7.8 0 0 1-3.1-3.1l1-1-1.1-2.1c-.2-.5-.5-.9-1.2-.9Z" fill="currentColor" stroke="none" />
            </svg>
          ) : <AdminIcon name={icon} className="h-5 w-5" />}
        </span>
        <div className="min-w-0 text-[13px] font-semibold leading-[17px] text-[#0F172A]">{label}</div>
      </div>
      <div className="mt-1.5 text-[29px] font-bold leading-8 tracking-tight text-[#0C1730]">{value}</div>
      <div className="mt-1 text-[12px] leading-4 text-[#475569]" title={helper}>{helper}</div>
    </div>
  );
}

const STORE_SETTINGS_READINESS_STATE_LABELS: Record<
  StoreSettingsReadinessState,
  string
> = {
  ready: "Pronta",
  attention: "Atenção",
  blocked: "Bloqueada",
  unknown: "Não verificada",
};

const STORE_SETTINGS_READINESS_FAMILY_LABELS: Record<
  StoreSettingsReadinessFamily,
  string
> = {
  operation: "Operação",
  payment: "Pagamento",
  discount: "Desconto",
  channel: "Canal",
  commercial_ai: "IA comercial",
  strategy: "Estratégia",
};

const STORE_SETTINGS_READINESS_FAMILIES: StoreSettingsReadinessFamily[] = [
  "operation",
  "payment",
  "discount",
  "channel",
  "commercial_ai",
  "strategy",
];

function getSettingsReadinessStateClassName(
  state: StoreSettingsReadinessState,
) {
  if (state === "ready") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-200";
  }

  if (state === "attention") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-200";
  }

  if (state === "blocked") {
    return "border-red-500/30 bg-red-500/10 text-red-200";
  }

  return "border-white/10 bg-zinc-950/60 text-zinc-400";
}

function getSettingsReadinessFamilyState(
  readiness: StoreSettingsReadiness | null | undefined,
  family: StoreSettingsReadinessFamily,
): StoreSettingsReadinessState {
  return (
    readiness?.families.find((item) => item.family === family)?.state ??
    "unknown"
  );
}
// R5: dedicated store-detail glyphs; never shared with overview/navigation.
const STORE_DETAIL_GLYPHS = {
  user: <><circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></>,
  users: <><circle cx="9" cy="7" r="3.5"/><path d="M2 21v-2a7 7 0 0 1 14 0v2M16 4a3.5 3.5 0 0 1 0 7M22 21v-2a7 7 0 0 0-4-6"/></>,
  messages: <><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l2-4a8.5 8.5 0 1 1 15-4.5Z"/><path d="M9 10h7M9 14h5"/></>,
  whatsapp: <><path d="M20.5 11.7a8.7 8.7 0 0 1-12.9 7.7L3 21l1.6-4.5a8.7 8.7 0 1 1 15.9-4.8Z"/><path d="M9 7.5c-.6-.5-2 .4-2 1.6 0 3.1 4 7.1 7.1 7.1 1.2 0 2.1-1.4 1.6-2l-2-1.3-1.2 1.1c-1.6-.8-2.7-1.9-3.5-3.5l1.1-1.2Z"/></>,
  brain: <><path d="M12 5a3 3 0 0 0-5.8-1A4 4 0 0 0 4 11a4 4 0 0 0 2 7 3 3 0 0 0 6 1V5Zm0 0a3 3 0 0 1 5.8-1A4 4 0 0 1 20 11a4 4 0 0 1-2 7 3 3 0 0 1-6 1"/><path d="M6 9c0 2 1 3 3 3m-2 6c0-2 1-3 2-3m9-6c0 2-1 3-3 3m2 6c0-2-1-3-2-3"/></>,
  bot: <><rect x="4" y="7" width="16" height="13" rx="3"/><path d="M12 7V3m-2 0h4M1 12v4m22-4v4M9 16h6"/><circle cx="8.5" cy="12" r=".8"/><circle cx="15.5" cy="12" r=".8"/></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 4h2m4 0h2m-8 4h2"/></>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  zap: <><path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z"/></>,
  check: <><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></>,
  warning: <><path d="M10.3 4.5a2 2 0 0 1 3.4 0l7.5 13A2 2 0 0 1 19.5 21h-15a2 2 0 0 1-1.7-3.5Z"/><path d="M12 9v4m0 4h.01"/></>,
  settings: <><path d="m10 3-.6 2.5-2 .9-2.3-1.3-2 2 1.3 2.3-.9 2L1 12l.6 2.5 2.5.6.9 2-1.3 2.3 2 2 2.3-1.3 2 .9.6 2.5h2.8l.6-2.5 2-.9 2.3 1.3 2-2-1.3-2.3.9-2 2.5-.6V12l-2.5-.6-.9-2 1.3-2.3-2-2-2.3 1.3-2-.9L13.4 3Z" transform="translate(1 0) scale(.92)"/><circle cx="12" cy="12" r="3"/></>,
  payment: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/></>,
  discount: <><path d="M3 3h8l10 10-8 8L3 11Z"/><circle cx="7.5" cy="7.5" r="1"/></>,
  channel: <><path d="M3 5h18v12H9l-5 4v-4H3Z"/><path d="M7 9h10m-10 4h6"/></>,
  strategy: <><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v5m0 12v5M1 12h5m12 0h5"/></>,
  store: <><path d="M3 9 5 4h14l2 5v3a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0V9Zm0 0h18M5 15v6h14v-6m-10 6v-5h6v5"/></>,
  chart: <><path d="M3 3v18h18M7 15l5-5 3 3 6-7m-5 0h5v5"/></>,
  wallet: <><rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18m0 4h-6v4h6"/><path d="M16 15h.01"/></>,
  layers: <><path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/></>,
  arrows: <><path d="M3 8h17m-4-4 4 4-4 4M21 16H4m4-4-4 4 4 4"/></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></>,
  key: <><circle cx="8" cy="8" r="5"/><path d="m11.5 11.5 9 9m-3-3 3-3m-6 0 3-3"/></>,
  shield: <><path d="m12 3 8 3v6c0 4-4 7-8 9-4-2-8-5-8-9V6Z"/><path d="m8 12 3 3 5-6"/></>,
  list: <><path d="M9 6h12M9 12h12M9 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></>,
  info: <><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></>,
};
type StoreDetailIconName = keyof typeof STORE_DETAIL_GLYPHS;

function StoreDetailIcon({ name }: { name: StoreDetailIconName }) {
  return (
    <span className="zion-adm-r5-icon" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" focusable="false">
        {STORE_DETAIL_GLYPHS[name]}
      </svg>
    </span>
  );
}

const STORE_SETTINGS_DETAIL_ICONS: Record<StoreSettingsReadinessFamily, StoreDetailIconName> = {
  operation: "settings", payment: "payment", discount: "discount",
  channel: "channel", commercial_ai: "bot", strategy: "strategy",
};

function DetailItem({
  label,
  value,
  help,
  tone,
  icon,
}: {
  label: string;
  value: string;
  help?: string;
  tone?: "success" | "danger" | "warning" | "neutral";
  icon?: StoreDetailIconName;
}) {
  return (
    <div className="zion-adm-detail-item rounded-xl border border-white/10 bg-zinc-950/35 p-2.5" data-tone={tone} data-detail-icon={icon ? "true" : undefined}>
      <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
        {label}
      </div>
      <div className="mt-1 break-words text-base font-semibold text-zinc-50">
        {value}
      </div>
      {help ? (
        <div className="mt-0.5 text-[11px] leading-4 text-zinc-500">{help}</div>
      ) : null}
      {icon ? <StoreDetailIcon name={icon} /> : null}
    </div>
  );
}

function ClickableDetailItem({
  label,
  value,
  help,
  onClick,
}: {
  label: string;
  value: string;
  help?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-xl border border-white/10 bg-zinc-950/35 p-2.5 text-left transition hover:border-white/25 hover:bg-white/[0.06]"
    >
      <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
        {label}
      </div>
      <div className="mt-1 break-words text-base font-semibold text-zinc-50">
        {value}
      </div>
      {help ? (
        <div className="mt-0.5 text-[11px] leading-4 text-zinc-500">{help}</div>
      ) : null}
      <div className="mt-2 text-[11px] font-semibold text-zinc-400">
        Ver detalhes →
      </div>
    </button>
  );
}

function DetailModal({
  title,
  description,
  children,
  onClose,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="zion-adm-mobile-detail-modal fixed inset-0 z-[60] flex items-center justify-center bg-black/60 px-4 backdrop-blur-sm">
      <div className="max-h-[82vh] w-full max-w-2xl overflow-hidden rounded-3xl border border-white/10 bg-zinc-950 text-zinc-50 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-4 py-4">
          <div className="min-w-0">
            <div className="text-[9px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
              Detalhes
            </div>
            <h3 className="mt-1 text-lg font-semibold leading-tight">{title}</h3>
            {description ? (
              <p className="mt-1 text-[11px] leading-4 text-zinc-500">{description}</p>
            ) : null}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-zinc-300 hover:bg-white/[0.08]"
          >
            Fechar
          </button>
        </div>

        <div className="max-h-[66vh] overflow-y-auto px-4 py-4">{children}</div>
      </div>
    </div>
  );
}

function getAccountAccessStatusHelp(access: StoreAccountAccess | null | undefined) {
  if (!access) return "Conta de loja indisponivel.";
  if (access.status === "first_access_pending") {
    return "Aguardando definicao da primeira senha.";
  }
  if (access.status === "first_access_completed") {
    return "Acesso configurado.";
  }
  if (access.status === "provisioning_pending") {
    return "Provisionamento estrutural ainda pendente.";
  }
  if (access.status === "provisioning_failed") {
    return "Provisionamento exige revisao interna.";
  }
  if (access.status === "invalid_account") {
    return "Marcadores administrativos invalidos.";
  }
  if (access.status === "ambiguous") {
    return "Existe mais de uma conta owner candidata para esta loja.";
  }
  return "Conta de loja nao encontrada.";
}

function AdminCreateAccountModal({
  onClose,
  onSubmit,
  busy,
  error,
  success,
}: {
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  busy: boolean;
  error: string | null;
  success:
    | {
        email: string;
        membershipRole: string;
      }
    | null;
}) {
  const [email, setEmail] = useState("");
  const [storeName, setStoreName] = useState("");
  const [responsibleName, setResponsibleName] = useState("");

  return (
    <DetailModal
      title="Criar nova conta"
      description="Envia o convite inicial da conta da loja e conclui o provisionamento estrutural do primeiro acesso."
      onClose={onClose}
    >
      {success ? (
        <div className="mb-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-100">
          Convite enviado para <span className="font-semibold">{success.email}</span>. A conta nasceu com papel{" "}
          <span className="font-semibold">{success.membershipRole}</span> e seguirá para o onboarding no primeiro acesso.
        </div>
      ) : null}

      {error ? (
        <div className="mb-4 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-100">
          {error}
        </div>
      ) : null}

      <form
        onSubmit={(event) => {
          const form = event.currentTarget;
          form.dataset.email = email;
          form.dataset.storeName = storeName;
          form.dataset.responsibleName = responsibleName;
          void onSubmit(event);
        }}
        className="space-y-4"
      >
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">
              E-mail
            </label>
            <input
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              type="email"
              autoComplete="email"
              placeholder="cliente@loja.com"
              className="mt-1 w-full rounded-2xl border border-white/10 bg-zinc-950/50 px-4 py-3 text-sm text-zinc-50 outline-none transition focus:border-white/30"
            />
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">
              Nome da Loja
            </label>
            <input
              value={storeName}
              onChange={(event) => setStoreName(event.target.value)}
              placeholder="Loja do cliente"
              className="mt-1 w-full rounded-2xl border border-white/10 bg-zinc-950/50 px-4 py-3 text-sm text-zinc-50 outline-none transition focus:border-white/30"
            />
          </div>

          <div>
            <label className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">
              Nome do Responsável
            </label>
            <input
              value={responsibleName}
              onChange={(event) => setResponsibleName(event.target.value)}
              placeholder="Pessoa principal"
              className="mt-1 w-full rounded-2xl border border-white/10 bg-zinc-950/50 px-4 py-3 text-sm text-zinc-50 outline-none transition focus:border-white/30"
            />
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-zinc-950/40 p-4">
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
            Como funciona
          </div>
          <div className="mt-2 text-sm text-zinc-200">
            O cliente receberá um convite por e-mail e criará a própria senha.
          </div>
          <div className="mt-1 text-xs leading-5 text-zinc-500">
            O primeiro acesso vai direto para o onboarding da loja. O CRM só será liberado depois que o vínculo inicial estiver válido e o onboarding for concluído.
          </div>
          <div className="mt-2 text-xs leading-5 text-zinc-500">
            Durante o piloto, a conta nasce com papel {DEFAULT_ADMIN_ACCOUNT_PROVISIONING.membershipRole} e acesso integral centralizado no backend, sem senha definida pelo administrador.
          </div>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-2xl border border-white/10 px-4 py-3 text-sm font-semibold text-zinc-200 transition hover:bg-white/10"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-2xl bg-white px-4 py-3 text-sm font-bold text-black transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? "Criando conta..." : "Criar conta"}
          </button>
        </div>
      </form>
    </DetailModal>
  );
}


function DrawerShell({
  title,
  subtitle,
  children,
  onClose,
  headerActions,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  onClose: () => void;
  headerActions?: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-sm">
      <button
        type="button"
        aria-label="Fechar detalhes"
        className="hidden flex-1 md:block"
        onClick={onClose}
      />

      <aside className="flex h-full w-full flex-col overflow-hidden border-l border-white/10 bg-zinc-950 text-zinc-50 shadow-2xl md:max-w-[88vw] xl:max-w-[1120px]">
        <div className="shrink-0 border-b border-white/10 bg-zinc-950 px-4 py-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="text-xs font-semibold uppercase tracking-[0.24em] text-zinc-500">
                ZION Administrador
              </div>
              <h2 className="mt-2 break-words text-xl font-semibold leading-tight">
                {title}
              </h2>
              {subtitle ? (
                <p className="mt-2 break-words text-sm leading-5 text-zinc-400">
                  {subtitle}
                </p>
              ) : null}
            </div>

            <div className="flex shrink-0 flex-col items-end gap-2">
              <div className="flex flex-wrap items-start justify-end gap-2">
                {headerActions}
                <button
                  type="button"
                  onClick={onClose}
                  className="shrink-0 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-2 text-sm font-semibold text-zinc-200 hover:bg-white/[0.08]"
                >
                  Fechar
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {children}
        </div>
      </aside>
    </div>
  );
}

function StoreDetailsDrawer({
  store,
  canManageAccounts,
  canManageWhatsappPins,
  whatsappPinRecoveryMetaEnabled,
  whatsappPinRotationEnabled,
  whatsappPinRotationExecutionEnabled,
  onClose,
  onResendFirstAccess,
  onToggleAccountAccess,
  onToggleStoreSubscription,
  accessState,
  resendState,
  storeState,
}: {
  store: ZionAdminStore | null;
  canManageAccounts: boolean;
  canManageWhatsappPins: boolean;
  whatsappPinRecoveryMetaEnabled: boolean;
  whatsappPinRotationEnabled: boolean;
  whatsappPinRotationExecutionEnabled: boolean;
  onClose: () => void;
  onResendFirstAccess: (store: ZionAdminStore) => Promise<void>;
  onToggleAccountAccess: (store: ZionAdminStore) => Promise<void>;
  onToggleStoreSubscription: (store: ZionAdminStore) => Promise<void>;
  accessState: {
    busyMembershipId: string | null;
    error: string | null;
    success: string | null;
  };
  resendState: {
    busyStoreId: string | null;
    error: string | null;
    success: string | null;
  };
  storeState: {
    busyStoreId: string | null;
    error: string | null;
    success: string | null;
  };
}) {
  const [activeStoreTab, setActiveStoreTab] = useState<StoreDetailTab>("actions");

  if (!store) return null;

  const operational = getOperationalSummary(store);
  const operationalDetails = getOperationalDetails(store);
  const aiRuns = numberValue(store.totalAiRuns);
  const successfulRuns = numberValue(store.successfulAiRuns);
  const failedRuns = numberValue(store.failedAiRuns);
  const accountAccess = store.accountAccess ?? null;
  const accountIdentity = store.accountIdentity ?? null;
  const accountIdentityIssueLabels = getStoreAccountIdentityIssueLabels(accountIdentity);
  const firstAccessControl = getFirstAccessControlState({
    accountAccess,
    canManageAccounts,
    isBusy: resendState.busyStoreId === store.id,
  });
  const accessAction =
    accountAccess?.accessState === "active"
      ? "block"
      : accountAccess?.accessState === "blocked"
        ? "reactivate"
        : null;
  const storeAction = getStoreSubscriptionAction(store);
  const accessActionLabel =
    accessAction === "block" ? "Bloquear acesso" : "Reativar acesso";
  const storeActionLabel =
    storeAction === "suspend" ? "Desativar loja" : "Reativar loja";
  const accessDisabled =
    !canManageAccounts ||
    !accountAccess?.membershipId ||
    !accessAction ||
    accessState.busyMembershipId === accountAccess.membershipId;
  const storeActionDisabled =
    !canManageAccounts || !storeAction || storeState.busyStoreId === store.id;
  const integrityState = store.integrity?.state ?? "unknown";
  const integrityIssueLabels = getStoreIntegrityIssueLabels(store.integrity);
  const operationalHealth = store.operationalHealth ?? null;
  const operationalHealthState = operationalHealth?.state ?? "unknown";
  const operationalHealthIssueLabels =
    getStoreOperationalHealthIssueLabels(operationalHealth);
  const commercialEvidenceText =
    getOperationalHealthCommercialEvidenceText(operationalHealth?.commercial);
  const settingsReadiness = store.settingsReadiness ?? null;
  const settingsReadinessState =
    settingsReadiness?.overall ?? "unknown";
  const settingsReadinessIssues = settingsReadiness?.issues ?? [];

  const storeTabIcons: Record<StoreDetailTab, AdminIconName> = { actions: "settings", health: "shield", settings: "settings", account: "user", usage: "brain", pending: "warning" };

  return (
    <section className="zion-admin-light-detail min-w-0">
      <div className="pb-2">
        <div className="mb-3 flex items-center gap-2 text-xs text-[#8e98aa]">
          <button type="button" onClick={onClose} className="transition hover:text-cyan-200">
            Lojas
          </button>
          <span aria-hidden="true">/</span>
          <span className="truncate text-[#f4f6fb]">{store.name}</span>
        </div>
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0">
            <div className="sr-only">Central da loja</div>
            <h2 className="mt-1 flex items-center gap-2 break-words text-2xl font-bold leading-tight text-[#f4f6fb]"><AdminIcon name="stores" className="h-5 w-5 text-[#67D5E1]" />{store.name}<span className="text-[11px] font-normal text-[#8e98aa]">{store.organizationName}</span></h2>

          </div>
          <div className="flex max-w-[260px] flex-col items-end gap-1">
          <button
            type="button"
            disabled={firstAccessControl.disabled}
            aria-label={firstAccessControl.label}
            title={firstAccessControl.reason || undefined}
            onClick={() => {
              if (
                firstAccessControl.confirmMessage &&
                window.confirm(firstAccessControl.confirmMessage)
              ) {
                void onResendFirstAccess(store);
              }
            }}
            className="rounded-xl bg-[#56C7D8] px-4 py-2 text-sm font-semibold text-[#090c11] transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {resendState.busyStoreId === store.id
              ? "Enviando..."
              : firstAccessControl.label}
          </button>
          {firstAccessControl.reason ? (
            <div className="text-right text-[11px] leading-4 text-[#8e98aa]">
              {firstAccessControl.reason}
            </div>
          ) : null}
          </div>
        </div>
      </div>
      <div className="pt-1">
      <div className="mb-2 mt-0 flex flex-wrap gap-2">
        <span className="rounded-full border border-white/10 bg-zinc-900 px-3 py-1 text-xs text-zinc-300">
          {getStoreStatusLabel(store.subscriptionStatus)}
        </span>
        <span className="rounded-full border border-white/10 bg-zinc-900 px-3 py-1 text-xs text-zinc-300">
          Última IA: {formatDateTime(store.lastAiRunAt)}
        </span>
      </div>

      <nav
        aria-label="Seções da loja"
        className="mb-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-6"
      >
        {([
          ["actions", "Ações"],
          ["health", "Saúde operacional"],
          ["settings", "Configurações"],
          ["account", "Conta"],
          ["usage", "Uso e IA"],
          ["pending", "Pendências"],
        ] as const).map(([tab, label]) => (
          <button
            key={tab}
            type="button"
            aria-current={activeStoreTab === tab ? "page" : undefined}
            onClick={() => setActiveStoreTab(tab)}
            className={[
              "zion-adm-detail-tab rounded-lg border px-2 py-2 text-[11px] font-medium transition",
              activeStoreTab === tab
                ? "border-[#56C7D8]/45 bg-[#173843] text-[#a6eef3]"
                : "border-[#29323a] bg-[#10151c] text-[#b3c0cc] hover:bg-[#1a2932] hover:text-zinc-100",
            ].join(" ")}
          >
            <AdminIcon name={storeTabIcons[tab]} className="h-4 w-4" />{label}
          </button>
        ))}
      </nav>

      <div className="space-y-4">
        {activeStoreTab === "health" ? <section>
          <h4 className="text-sm font-semibold text-zinc-200">Integridade estrutural</h4>
          <div className="mt-3 rounded-2xl border border-white/10 bg-white/[0.035] p-3">
            <div className="text-sm font-semibold text-zinc-100">
              {getStoreIntegrityStateLabel(store.integrity)}
            </div>
            {integrityState === "healthy" ? (
              <p className="mt-1 text-xs leading-5 text-zinc-500">Nenhum problema estrutural detectado.</p>
            ) : integrityState === "unknown" ? (
              <p className="mt-1 text-xs leading-5 text-amber-200">Não foi possível verificar completamente a integridade desta loja.</p>
            ) : integrityIssueLabels.length > 0 ? (
              <ul className="mt-2 space-y-1 text-xs leading-5 text-zinc-400">
                {integrityIssueLabels.map((issue) => <li key={issue}>• {issue}</li>)}
              </ul>
            ) : null}
          </div>
        </section> : null}
        {activeStoreTab === "settings" ? <section>
          <h4 className="text-sm font-semibold text-zinc-200">
            Prontidão das configurações
          </h4>

          <div className="mt-3 rounded-2xl border border-white/10 bg-white/[0.035] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-zinc-100">
                {STORE_SETTINGS_READINESS_STATE_LABELS[settingsReadinessState]}
              </div>

              <span
                className={[
                  "rounded-full border px-2.5 py-1 text-[10px] font-semibold",
                  getSettingsReadinessStateClassName(settingsReadinessState),
                ].join(" ")}
              >
                Estado geral
              </span>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {STORE_SETTINGS_READINESS_FAMILIES.map((family) => {
                const familyState = getSettingsReadinessFamilyState(
                  settingsReadiness,
                  family,
                );

                return (
                  <DetailItem
                    key={family}
                    label={STORE_SETTINGS_READINESS_FAMILY_LABELS[family]}
                    tone={familyState === "ready" ? "success" : familyState === "blocked" ? "danger" : familyState === "attention" ? "warning" : "neutral"}
                    icon={STORE_SETTINGS_DETAIL_ICONS[family]}
                    value={STORE_SETTINGS_READINESS_STATE_LABELS[familyState]}
                  />
                );
              })}
            </div>

            {settingsReadinessState === "ready" ? (
              <p className="mt-3 text-xs leading-5 text-zinc-500">
                As seis famílias de configuração estão prontas.
              </p>
            ) : settingsReadinessState === "unknown" &&
              settingsReadinessIssues.length === 0 ? (
              <p className="mt-3 text-xs leading-5 text-amber-200">
                Não foi possível verificar completamente as configurações desta loja.
              </p>
            ) : settingsReadinessIssues.length > 0 ? (
              <ul className="mt-3 space-y-1 text-xs leading-5 text-zinc-400">
                {settingsReadinessIssues.map((issue) => (
                  <li key={`${issue.family}:${issue.code}`}>
                    • {STORE_SETTINGS_READINESS_FAMILY_LABELS[issue.family]}:{" "}
                    {issue.message}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </section> : null}
        {activeStoreTab === "health" ? <section>
          <h4 className="text-sm font-semibold text-zinc-200">
            Saúde operacional
          </h4>

          <div className="mt-3 rounded-2xl border border-white/10 bg-white/[0.035] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-zinc-100">
                {getStoreOperationalHealthStateLabel(operationalHealth)}
              </div>

              <span
                className={[
                  "rounded-full border px-2.5 py-1 text-[10px] font-semibold",
                  getOperationalHealthStateClassName(operationalHealthState),
                ].join(" ")}
              >
                Estado geral
              </span>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-5">
              <DetailItem
                label="WhatsApp"
                icon="whatsapp"
                tone={operationalHealth?.whatsapp?.state === "healthy" ? "success" : operationalHealth?.whatsapp?.state === "broken" ? "danger" : operationalHealth?.whatsapp?.state === "warning" ? "warning" : "neutral"}
                value={STORE_OPERATIONAL_HEALTH_STATE_LABELS[
                  operationalHealth?.whatsapp?.state ?? "unknown"
                ]}
              />
              <DetailItem
                label="IA"
                icon="brain"
                tone={operationalHealth?.ai?.state === "healthy" ? "success" : operationalHealth?.ai?.state === "broken" ? "danger" : operationalHealth?.ai?.state === "warning" ? "warning" : "neutral"}
                value={getStoreAiOperationalHealthStateLabel(operationalHealth)}
              />
              <DetailItem
                label="Assistente"
                icon="bot"
                tone={operationalHealth?.assistant?.state === "healthy" ? "success" : operationalHealth?.assistant?.state === "broken" ? "danger" : operationalHealth?.assistant?.state === "warning" ? "warning" : "neutral"}
                value={STORE_OPERATIONAL_HEALTH_STATE_LABELS[
                  operationalHealth?.assistant?.state ?? "unknown"
                ]}
              />
              <DetailItem
                label="Operação"
                icon="store"
                tone={operationalHealth?.operations?.state === "healthy" ? "success" : operationalHealth?.operations?.state === "broken" ? "danger" : operationalHealth?.operations?.state === "warning" ? "warning" : "neutral"}
                value={STORE_OPERATIONAL_HEALTH_STATE_LABELS[
                  operationalHealth?.operations?.state ?? "unknown"
                ]}
              />
              <DetailItem
                label="Ações comerciais"
                icon="chart"
                tone={operationalHealth?.commercial?.state === "healthy" ? "success" : operationalHealth?.commercial?.state === "broken" ? "danger" : operationalHealth?.commercial?.state === "warning" ? "warning" : "neutral"}
                value={STORE_OPERATIONAL_HEALTH_STATE_LABELS[
                  operationalHealth?.commercial?.state ?? "unknown"
                ]}
              />
            </div>

            <p className="mt-3 text-xs leading-5 text-zinc-500">
              {commercialEvidenceText}
            </p>

            {operationalHealthIssueLabels.length > 0 ? (
              <>
                <ul className="mt-3 space-y-1 text-xs leading-5 text-zinc-400">
                  {(operationalHealth?.issues ?? []).map((issue, index) => (
                    <li key={`${issue.code}-${issue.scope}`}>
                      <div>
                        • {operationalHealthIssueLabels[index]}
                      </div>
                      {(issue.scope === "assistant" || issue.scope === "commercial") && (
                        <div className="pl-3 text-zinc-500">
                          {getOperationalHealthIssueGuidance(issue)}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                {operationalHealthState === "unknown" && (
                  <p className="mt-3 text-xs leading-5 text-amber-200">
                    Não foi possível verificar completamente a saúde operacional desta loja.
                  </p>
                )}
              </>
            ) : operationalHealthState === "healthy" ? (
              <p className="mt-3 text-xs leading-5 text-zinc-500">
                Nenhum problema operacional persistido foi detectado nas fontes monitoradas.
              </p>
            ) : operationalHealthState === "unknown" ? (
              <p className="mt-3 text-xs leading-5 text-amber-200">
                Não foi possível verificar completamente a saúde operacional desta loja.
              </p>
            ) : (
              <p className="mt-3 text-xs leading-5 text-zinc-500">
                {getOperationalHealthEmptyGuidance({
                  healthState: operationalHealthState,
                  assistantState: operationalHealth?.assistant?.state ?? "unknown",
                })}
              </p>
            )}

            <div className="mt-3 rounded-xl border border-white/10 bg-zinc-950/35 p-3 text-[11px] leading-5 text-zinc-500">
              <div>
                Conectividade ao vivo do WhatsApp:{" "}
                {operationalHealth?.whatsapp?.liveConnectivity === "unverified"
                  ? "não verificada"
                  : "não informada"}
              </div>
              <div>
                Heartbeat dos workers:{" "}
                {operationalHealth?.observability?.workerHeartbeatAvailable === false
                  ? "não disponível"
                  : "não informado"}
              </div>
              <div className="mt-1">
                Este painel identifica problemas pelos registros persistidos e não afirma que
                serviços externos ou workers estejam online em tempo real. Os limites de tempo
                são critérios de monitoramento e não comprovam que uma tarefa esteja travada.
              </div>
            </div>
          </div>
        </section> : null}
        {activeStoreTab === "actions" ? <section>
          <h3 className="text-[16px] font-semibold text-zinc-100">1. Ações</h3>
          <p className="mt-0.5 text-[11px] text-[#8e98aa]">Ações administrativas e operações importantes para esta loja.</p>
          <div className="zion-adm-actions-stack mt-3 grid grid-cols-1 gap-3">
            <div className="zion-adm-action-card zion-adm-action-row zion-adm-action-operation min-w-0 rounded-xl border border-[#29313b] bg-[#10141b] p-3 text-sm text-zinc-300">
              <div className="zion-adm-action-heading flex items-start gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#143540] text-[#67D5E1]"><AdminIcon name="stores" className="h-5 w-5" /></span>
                <div><h4 className="text-[12px] font-semibold text-zinc-100">Operação da loja</h4>
                <p className="mt-1 text-xs leading-5 text-zinc-500">
                  Gerencie o funcionamento desta loja no ZION.
                </p></div>
              </div>
              <div className="zion-adm-action-metrics grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <DetailItem
                  label="Status"
                  value={getStoreStatusLabel(store.subscriptionStatus)}
                />
                <DetailItem
                  label="Última IA"
                  value={formatDateTime(store.lastAiRunAt)}
                />
              </div>

            {storeState.error ? (
              <div className="zion-adm-action-notice mt-3 rounded-2xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-100">
                {storeState.error}
              </div>
            ) : null}

            {storeState.success ? (
              <div className="zion-adm-action-notice mt-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-100">
                {storeState.success}
              </div>
            ) : null}

            {storeAction ? (
              <button
                type="button"
                disabled={storeActionDisabled}
                onClick={() => {
                  if (
                    window.confirm(
                      storeAction === "suspend"
                        ? `Desativar a loja ${store.name}? O WhatsApp sera desligado antes da suspension e nao volta automaticamente na reativacao.`
                        : `Reativar a loja ${store.name}? O WhatsApp continuara desligado ate reconfiguracao manual.`,
                    )
                  ) {
                    void onToggleStoreSubscription(store);
                  }
                }}
                data-action-tone={storeAction === "suspend" ? "danger" : "restore"}
                className="mt-3 w-full rounded-lg border border-red-500/30 bg-red-600/75 px-3 py-2 text-[11px] font-semibold text-white transition hover:bg-red-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {storeState.busyStoreId === store.id
                  ? storeAction === "suspend"
                    ? "Desativando loja..."
                    : "Reativando loja..."
                  : storeActionLabel}
              </button>
            ) : null}
            </div>

            <div className="zion-adm-action-card zion-adm-action-row zion-adm-action-account min-w-0 rounded-xl border border-[#29313b] bg-[#10141b] p-3 text-sm text-zinc-300">
              <div className="zion-adm-action-heading flex items-start gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#18313c] text-[#7bd9e2]"><AdminIcon name="user" className="h-[19px] w-[19px]" /></span>
                <div><h4 className="text-[12px] font-semibold text-zinc-100">Conta responsável</h4><p className="mt-0.5 text-[10px] leading-4 text-[#8e98aa]">Gerencie o acesso do responsável à loja.</p></div>
              </div>
              <div className="zion-adm-action-metrics grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <DetailItem label="Acesso" value={accountAccess?.accessState === "active" ? "Ativo" : accountAccess?.accessState === "blocked" ? "Bloqueado" : "Indisponível"} />
                <DetailItem label="Responsável" value={accountAccess?.responsibleName || "Não informado"} />
              </div>
              <details className="zion-adm-action-identity my-2 rounded-lg border border-[#26343d] bg-[#0b1218] px-2 py-1.5">
                <summary className="cursor-pointer text-[10px] text-[#9bcbd3]">Detalhes da identidade e do acesso</summary>
              <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.025] p-3">
                <div className="text-sm font-semibold text-zinc-200">Identidade da conta</div>
                <p className="mt-1 text-xs leading-5 text-zinc-500">
                  Valida o vínculo entre a conta proprietária, o usuário de autenticação e o perfil.
                </p>
                <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                  <DetailItem
                    label="Identidade"
                    value={getStoreAccountIdentityStateLabel(accountIdentity)}
                  />
                  <DetailItem
                    label="Conta proprietária"
                    value={getStoreAccountIdentityOwnerStateLabel(accountIdentity)}
                  />
                  <DetailItem
                    label="Usuário de autenticação"
                    value={getStoreAccountIdentityComponentStateLabel(accountIdentity?.authUser.state)}
                  />
                  <DetailItem
                    label="Perfil"
                    value={getStoreAccountIdentityComponentStateLabel(accountIdentity?.profile.state)}
                  />
                </div>
                {!accountIdentity ? (
                  <p className="mt-3 text-xs leading-5 text-amber-200">
                    Não foi possível verificar a identidade canônica desta conta.
                  </p>
                ) : accountIdentity.state === "broken" && accountIdentityIssueLabels.length > 0 ? (
                  <ul className="mt-3 space-y-1 text-xs leading-5 text-red-200">
                    {accountIdentityIssueLabels.map((label) => (
                      <li key={label}>• {label}</li>
                    ))}
                  </ul>
                ) : accountIdentity.state === "broken" && accountIdentityIssueLabels.length === 0 ? (
                  <p className="mt-3 text-xs leading-5 text-red-200">
                    A identidade canônica da conta apresenta um problema sem detalhes disponíveis.
                  </p>
                ) : accountIdentity.state === "valid" ? (
                  <p className="mt-3 text-xs leading-5 text-emerald-200">
                    Os vínculos canônicos da conta estão consistentes.
                  </p>
                ) : null}
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                <DetailItem
                  label="Responsável"
                  value={accountAccess?.responsibleName || "Não informado"}
                />
                <DetailItem
                  label="E-mail"
                  value={accountAccess?.emailMasked || "E-mail indisponível"}
                />
                <DetailItem
                  label="Acesso"
                  value={
                    accountAccess?.accessState === "blocked"
                      ? "Acesso bloqueado"
                      : accountAccess?.accessState === "active"
                        ? "Acesso ativo"
                        : accountAccess?.accessStateLabel || "Acesso indisponível"
                  }
                />
                <DetailItem
                  label="Status"
                  value={accountAccess?.statusLabel || "Conta indisponível"}
                  help={getAccountAccessStatusHelp(accountAccess)}
                />
                <DetailItem
                  label="Último envio"
                  value={formatAccountAccessDateTime(
                    accountAccess?.lastInviteSentAt,
                    accountAccess?.lastInviteHistoryStatus,
                  )}
                />
                <DetailItem
                  label="Primeiro acesso"
                  value={formatAccountAccessDateTime(
                    accountAccess?.firstAccessCompletedAt,
                    accountAccess?.firstAccessHistoryStatus,
                  )}
                />
              </div>

            {resendState.error ? (
              <div className="mt-3 rounded-2xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-100">
                {resendState.error}
              </div>
            ) : null}

            {resendState.success ? (
              <div className="mt-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-100">
                {resendState.success}
              </div>
            ) : null}

            {accessState.error ? (
              <div className="mt-3 rounded-2xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-100">
                {accessState.error}
              </div>
            ) : null}

            {accessState.success ? (
              <div className="mt-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-100">
                {accessState.success}
              </div>
            ) : null}

              </details>
            {accessAction ? (
              <button
                type="button"
                disabled={accessDisabled}
                onClick={() => {
                  if (
                    window.confirm(
                      `${accessAction === "block" ? "Bloquear" : "Reativar"} o acesso de ${accountAccess?.emailMasked || "esta conta"}?`,
                    )
                  ) {
                    void onToggleAccountAccess(store);
                  }
                }}
                data-action-tone={accessAction === "block" ? "danger" : "restore"}
                className="mt-3 w-full rounded-lg border border-red-500/30 bg-red-600/75 px-3 py-2 text-[11px] font-semibold text-white transition hover:bg-red-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {accessState.busyMembershipId === accountAccess?.membershipId
                  ? accessAction === "block"
                    ? "Bloqueando..."
                    : "Reativando..."
                  : accessActionLabel}
              </button>
            ) : null}

            </div>

            <div className="zion-adm-action-card zion-adm-action-row zion-adm-action-whatsapp min-w-0 rounded-xl border border-[#29313b] bg-[#10141b] p-3 text-sm text-zinc-300">
              <div className="zion-adm-action-heading flex items-start gap-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#18313c] text-[#7bd9e2]"><AdminIcon name="whatsapp" className="h-[19px] w-[19px]" /></span>
                <div>
                  <h4 className="text-sm font-semibold text-zinc-100">Regularização do WhatsApp</h4>
                  <p className="mt-1 text-xs leading-5 text-zinc-500">Gerencie a conexão e o número comercial da loja.</p>
                </div>
              </div>
              <div className="zion-adm-whatsapp-content min-w-0 space-y-2">
                <ZionAdminWhatsappNumberChange
                organizationId={store.organizationId}
                storeId={store.id}
                storeName={store.name}
                emailMasked={accountAccess?.emailMasked || ""}
                canAccess={canManageAccounts}
                />
                {!isWhatsappPinRecoveryTargetStore(store) ? <div className="rounded-xl border border-[#29313b] bg-[#0b1218] p-3 text-sm text-zinc-300">
                  <div className="flex items-start gap-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-zinc-400/10 text-zinc-300"><AdminIcon name="whatsapp" className="h-4 w-4" /></span>
                    <div>
                      <h4 className="text-[12px] font-semibold text-zinc-100">Recuperar conexão existente</h4>
                      <p className="mt-1 text-[10px] leading-4 text-zinc-500">Recuperação não disponível para esta loja no contrato autorizado.</p>
                    </div>
                  </div>
                  <p className="mt-3 text-xs leading-5 text-zinc-500">O alvo de recuperação não está vinculado a esta loja; nenhuma operação será iniciada.</p>
                </div> : null}
                {isWhatsappPinRecoveryTargetStore(store) ? <div className="rounded-xl border border-[#29313b] bg-[#0b1218] p-3 text-sm text-zinc-300">
                  <div className="flex items-start gap-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-400/10 text-emerald-300"><AdminIcon name="whatsapp" className="h-4 w-4" /></span>
                    <div>
                      <h4 className="text-[12px] font-semibold text-zinc-100">Recuperar conexão existente</h4>
                      <p className="mt-1 text-[10px] leading-4 text-zinc-500">Recuperação controlada para o telefone autorizado da loja.</p>
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-1.5">
                    <DetailItem label="WABA do contrato" value="Vinculada" />
                    <DetailItem label="Phone ID do contrato" value="Vinculado" />
                  </div>
                  <details className="mt-2 rounded-lg border border-[#26343d] bg-[#0b1218] px-2 py-1.5">
                    <summary className="cursor-pointer text-[10px] text-[#9bcbd3]">Ver detalhes do telefone autorizado</summary>
                    <DetailItem label="WABA" value={WHATSAPP_PIN_RECOVERY_TARGET.wabaId} />
                    <DetailItem label="Phone ID" value={maskWhatsappRecoveryPhoneNumberId(WHATSAPP_PIN_RECOVERY_TARGET.phoneNumberId)} />
                  </details>
                  <details className="mt-auto rounded-lg border border-[#325d68] bg-[#153440] px-2 py-1.5">
                    <summary className="cursor-pointer text-xs font-semibold text-emerald-200">Preparar recuperação</summary>
                    <WhatsappPinRecoverySection canAccess={canManageWhatsappPins} metaExecutionEnabled={whatsappPinRecoveryMetaEnabled} />
                  </details>
                </div> : null}
              </div>
            </div>

            <div className="zion-adm-action-pin-wrap min-w-0">
              <WhatsappPinsSection
                key={store.id}
                canAccess={canManageWhatsappPins}
                metaExecutionEnabled={whatsappPinRecoveryMetaEnabled}
                rotationEnabled={whatsappPinRotationEnabled}
                rotationExecutionEnabled={whatsappPinRotationExecutionEnabled}
                organizationId={store.organizationId}
                storeId={store.id}
                compact
              />
            </div>


          </div>
          <div className="mt-3 flex items-start gap-2 rounded-2xl border border-sky-400/20 bg-sky-500/[0.08] p-3 text-xs leading-5 text-sky-100">
            <AdminIcon name="info" className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
            <div><span className="font-semibold">Importante</span><p className="mt-0.5 text-[10px] text-sky-100/80">As ações acima afetam diretamente a operação desta loja. Utilize apenas quando necessário.</p></div>
          </div>
        </section> : null}

        {activeStoreTab === "usage" ? <section>
          <h3 className="text-sm font-semibold text-zinc-200">Uso da loja</h3>
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            <DetailItem label="Leads" icon="users" value={formatOverviewMetric(store.totalLeads, getStoreCountAvailability(store, "leads"))} />
            <DetailItem
              label="Mensagens" icon="messages"
              value={formatOverviewMetric(store.totalMessages, getStoreCountAvailability(store, "messages"))}
              help="Total de registros ativos em messages"
            />
            <DetailItem
              label="Mensagens da IA registradas" icon="brain"
              value={formatOverviewMetric(store.totalSalesAiMessages, getStoreCountAvailability(store, "messages"))}
              help="Mensagens da IA registradas localmente"
            />
            <DetailItem
              label="Mensagens IA assistente" icon="bot"
              value={formatOverviewMetric(store.totalAssistantMessages, getStoreCountAvailability(store, "assistantMessages"))}
              help="Mensagens do chat operacional interno"
            />
            <DetailItem
              label="Compromissos" icon="calendar"
              value={formatOverviewMetric(store.totalAppointments, getStoreCountAvailability(store, "appointments"))}
            />
          </div>
        </section> : null}

        {activeStoreTab === "usage" ? <section>
          <h3 className="text-sm font-semibold text-zinc-200">
            Trabalho da IA
          </h3>
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            <DetailItem
              label="Execuções" icon="zap"
              value={formatOverviewMetric(aiRuns, getStoreAiAvailability(store, "runs"))}
              help={formatOverviewCompletionLabel(successfulRuns, aiRuns, getStoreAiAvailability(store, "runs"))}
            />
            <DetailItem label="Execuções concluídas" icon="check" value={formatOverviewMetric(successfulRuns, getStoreAiAvailability(store, "runs"))} />
            <DetailItem label="Erros" icon="warning" value={formatOverviewMetric(failedRuns, getStoreAiAvailability(store, "runs"))} />
            <DetailItem
              label="Última IA" icon="clock"
              value={formatDateTime(store.lastAiRunAt)}
            />
          </div>
        </section> : null}

        {activeStoreTab === "usage" ? <section>
          <h3 className="text-sm font-semibold text-zinc-200">
            Custo e tokens
          </h3>
          <div className="mt-3 grid grid-cols-1 gap-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <DetailItem label="Hoje" icon="wallet" value={formatAiCost(store.costUsdToday, getStoreAiAvailability(store, "runs"), store.costCompletenessToday)} />
              <DetailItem
                label="Últimos 7 dias" icon="calendar"
                value={formatAiCost(store.costUsdLast7Days, getStoreAiAvailability(store, "runs"), store.costCompletenessLast7Days)}
              />
              <DetailItem label="Mês" icon="calendar" value={formatAiCost(store.costUsdMonth, getStoreAiAvailability(store, "runs"), store.costCompletenessMonth)} />
            </div>
            <DetailItem
              label="Custo total registrado" icon="wallet"
              value={formatAiCost(store.totalCostUsd, getStoreAiAvailability(store, "runs"), store.costCompletenessTotal)}
              help="Custo real em dólar salvo em ai_runs para execuções monitoradas."
            />
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
              <DetailItem
                label="Tokens totais" icon="layers"
                value={formatAiTokens(store.totalTokens, getStoreAiAvailability(store, "runs"), store.tokenCompletenessTotal)}
              />
              <DetailItem
                label="Entrada / saída" icon="arrows"
                value={`${formatAiTokens(store.totalTokensPrompt, getStoreAiAvailability(store, "runs"), store.tokenCompletenessTotal)} / ${formatAiTokens(store.totalTokensCompletion, getStoreAiAvailability(store, "runs"), store.tokenCompletenessTotal)}`}
              />
            </div>
          </div>
        </section> : null}

        {activeStoreTab === "pending" ? <section>
          <h3 className="text-sm font-semibold text-zinc-200">
            Pendências da loja
          </h3>
          <div className="mt-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3">
            <div className="zion-adm-r5-inline text-2xl font-semibold"><StoreDetailIcon name="layers" />{operational.label}</div>
            <p className="mt-2 text-xs leading-5 text-zinc-400">
              {operational.details}
            </p>

            {operationalDetails.length > 0 ? (
              <div className="mt-4 space-y-2">
                {operationalDetails.map((item) => (
                  <div
                    key={item}
                    className="zion-adm-r5-inline rounded-2xl border border-white/10 bg-zinc-950/40 p-3 text-sm text-zinc-300"
                  >
                    <StoreDetailIcon name="info" />
                    <span className="min-w-0">{item}</span>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <DetailItem
                label="IA pendente" icon="bot"
                value={formatOverviewMetric(store.pendingAiRuns, getStoreAiAvailability(store, "queue"))}
              />
              <DetailItem
                label="Erro fila IA" icon="list"
                value={formatOverviewMetric(store.aiRunQueueErrors, getStoreAiAvailability(store, "queue"))}
              />
              <DetailItem
                label="Ações pendentes" icon="layers"
                value={formatOverviewMetric(store.pendingSalesActions, getStoreCommercialAvailability(store, "queue"))}
              />
              <DetailItem
                label="Erro WhatsApp" icon="whatsapp"
                value={formatOverviewMetric(store.whatsappErrors, getStoreWhatsappAvailability(store))}
              />
            </div>
          </div>
        </section> : null}

        {activeStoreTab === "account" ? (
          <section>
            <h3 className="text-sm font-semibold text-zinc-200">Conta responsável</h3>
            <div className="mt-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
                <DetailItem label="Responsável" icon="user" value={accountAccess?.responsibleName || "Não informado"} />
                <DetailItem label="E-mail" icon="mail" value={accountAccess?.emailMasked || "E-mail indisponível"} />
                <DetailItem
                  label="Acesso" icon="key"
                  value={
                    accountAccess?.accessState === "blocked"
                      ? "Acesso bloqueado"
                      : accountAccess?.accessState === "active"
                        ? "Acesso ativo"
                        : accountAccess?.accessStateLabel || "Acesso indisponível"
                  }
                />
                <DetailItem label="Status" icon="shield" value={accountAccess?.statusLabel || "Conta indisponível"} />
                <DetailItem
                  label="Primeiro acesso" icon="clock"
                  value={formatAccountAccessDateTime(accountAccess?.firstAccessCompletedAt, accountAccess?.firstAccessHistoryStatus)}
                />
              </div>
              <p className="mt-3 text-xs leading-5 text-zinc-500">
                As ações de bloqueio e reativação permanecem na aba Ações.
              </p>
            </div>
            <section className="zion-adm-identification mt-4" aria-label="Identificação da loja">
          <h3 className="text-sm font-semibold text-zinc-200">Identificação</h3>
          <div className="mt-3 grid min-w-0 gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-sm leading-6 text-zinc-400 md:grid-cols-2 xl:grid-cols-[1fr_1fr_auto]">
            <div className="zion-adm-r5-ident-field min-w-0 break-all">
              <span className="text-zinc-500">Store ID:</span> {store.id}
              <StoreDetailIcon name="store" />
            </div>
            <div className="zion-adm-r5-ident-field min-w-0 break-all">
              <span className="text-zinc-500">Organization ID:</span>{" "}
              {store.organizationId}
              <StoreDetailIcon name="layers" />
            </div>
            <div className="zion-adm-r5-ident-field min-w-0 break-all">
              <span className="text-zinc-500">Criada em:</span>{" "}
              {formatDateTime(store.createdAt)}
              <StoreDetailIcon name="calendar" />
            </div>
            {!isStoreActive(store) ? (
              <div className="zion-adm-r5-ident-field rounded-2xl border border-white/10 bg-zinc-950/40 p-3 md:col-span-2 xl:col-span-3">
                <span className="text-zinc-500">Motivo:</span>{" "}
                {getInactiveReason(store)}
                <StoreDetailIcon name="info" />
              </div>
            ) : null}
          </div>
            </section>
          </section>
        ) : null}
      </div>
      </div>
    </section>
  );
}

export function OverviewDetailsDrawer({
  type,
  data,
  stores,
  onClose,
}: {
  type: OverviewPanelKey | null;
  data: ZionAdminOverview | null;
  stores: ZionAdminStore[];
  onClose: () => void;
}) {
  const [selectedAiStore, setSelectedAiStore] = useState<ZionAdminStore | null>(
    null,
  );
  const [selectedPendingStore, setSelectedPendingStore] =
    useState<ZionAdminStore | null>(null);
  const [pendingSearch, setPendingSearch] = useState("");
  if (!type) return null;

  const titleMap: Record<OverviewPanelKey, string> = {
    ia: "Trabalho da IA",
    cost: "Custo total da IA",
    tokens: "Tokens usados",
    pending: "Pendências gerais",
    compare: "Comparar lojas",
    conversations: "Conversas",
    messages: "Mensagens registradas",
    leads: "Leads",
    appointments: "Compromissos",
    assistant: "Assistente operacional",
  };

  const subtitleMap: Record<OverviewPanelKey, string> = {
    ia: "Uso da IA vendedora e da IA assistente separado por loja.",
    cost: "Custo real registrado em dólar por loja.",
    tokens: "Tokens de entrada e saída por loja.",
    pending: "Lojas com pendências ou erros monitorados.",
    compare: "Comparação lado a lado entre duas lojas.",
    conversations:
      "Visão de conversas comerciais por loja quando houver base confiável.",
    messages: "Mensagens ativas registradas por loja.",
    leads: "Leads cadastrados por loja.",
    appointments: "Compromissos na agenda por loja.",
    assistant: "Uso da IA assistente operacional por loja.",
  };

  if (type === "ia" && selectedAiStore) {
    const aiRuns = numberValue(selectedAiStore.totalAiRuns);
    const successfulRuns = numberValue(selectedAiStore.successfulAiRuns);
    const failedRuns = numberValue(selectedAiStore.failedAiRuns);

    return (
      <DrawerShell
        title={`Trabalho da IA · ${selectedAiStore.name}`}
        subtitle={selectedAiStore.organizationName}
        onClose={onClose}
      >
        <button
          type="button"
          onClick={() => setSelectedAiStore(null)}
          className="mb-4 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-2 text-sm font-semibold text-zinc-200 hover:bg-white/[0.08]"
        >
          ← Voltar para lojas
        </button>

        <div className="space-y-4">
          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              Resumo da IA nesta loja
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <DetailItem
                label="Execuções"
              value={formatOverviewMetric(aiRuns, getStoreAiAvailability(selectedAiStore, "runs"))}
                help={formatOverviewCompletionLabel(successfulRuns, aiRuns, getStoreAiAvailability(selectedAiStore, "runs"))}
              />
              <DetailItem label="Execuções concluídas" value={formatOverviewMetric(successfulRuns, getStoreAiAvailability(selectedAiStore, "runs"))} />
              <DetailItem label="Erros" value={formatOverviewMetric(failedRuns, getStoreAiAvailability(selectedAiStore, "runs"))} />
              <DetailItem
                label="Última IA"
                value={formatDateTime(selectedAiStore.lastAiRunAt)}
              />
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              IA vendedora
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <DetailItem
                label="Mensagens da IA registradas"
                value={formatOverviewMetric(selectedAiStore.totalSalesAiMessages, getStoreCountAvailability(selectedAiStore, "messages"))}
                help="Mensagens da IA registradas localmente"
              />
              <DetailItem
                label="Execuções comerciais"
                value={formatOverviewMetric(selectedAiStore.totalAiRuns, getStoreAiAvailability(selectedAiStore, "runs"))}
                help="Execuções registradas em ai_runs para esta loja"
              />
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              IA assistente operacional
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <DetailItem
                label="Conversas internas"
                value={formatNumber(selectedAiStore.totalAssistantThreads)}
                help="Threads da assistente operacional nesta loja"
              />
              <DetailItem
                label="Mensagens da assistente"
                value={formatOverviewMetric(selectedAiStore.totalAssistantMessages, getStoreCountAvailability(selectedAiStore, "assistantMessages"))}
                help="Mensagens trocadas no chat operacional"
              />
              <DetailItem
                label="Custo identificado"
                value={formatAiCost(selectedAiStore.costBreakdownTotal?.assistantChatUsd, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.costCompletenessTotal)}
                help="Só aparece quando o fluxo da assistente registrar custo com marcação confiável"
              />
              <DetailItem
                label="Tokens identificados"
                value={formatAiTokens(selectedAiStore.tokenBreakdownTotal?.assistantChatTokens, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.tokenCompletenessTotal)}
                help="Só aparece quando o fluxo da assistente registrar tokens com marcação confiável"
              />
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              Custo e tokens da IA
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <DetailItem
                label="Custo total"
                value={formatAiCost(selectedAiStore.totalCostUsd, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.costCompletenessTotal)}
              help={`Hoje ${formatAiCost(selectedAiStore.costUsdToday, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.costCompletenessToday)} · últimos 7 dias ${formatAiCost(selectedAiStore.costUsdLast7Days, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.costCompletenessLast7Days)} · mês ${formatAiCost(selectedAiStore.costUsdMonth, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.costCompletenessMonth)}`}
              />
              <DetailItem
                label="Tokens"
                value={formatAiTokens(selectedAiStore.totalTokens, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.tokenCompletenessTotal)}
                help={`${formatAiTokens(selectedAiStore.totalTokensPrompt, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.tokenCompletenessTotal)} entrada · ${formatAiTokens(selectedAiStore.totalTokensCompletion, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.tokenCompletenessTotal)} saída`}
              />
            </div>
          </section>
        </div>
      </DrawerShell>
    );
  }


  if (type === "cost" && selectedAiStore) {
    return (
      <DrawerShell
        title={`Custo da IA · ${selectedAiStore.name}`}
        subtitle={selectedAiStore.organizationName}
        onClose={onClose}
      >
        <button
          type="button"
          onClick={() => setSelectedAiStore(null)}
          className="mb-4 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-2 text-sm font-semibold text-zinc-200 hover:bg-white/[0.08]"
        >
          ← Voltar para lojas
        </button>

        <div className="space-y-4">
          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              Custo por período nesta loja
            </h3>
            <div className="mt-3">
              <CostPeriodBlocks
                today={selectedAiStore.costUsdToday}
                week={selectedAiStore.costUsdLast7Days}
                month={selectedAiStore.costUsdMonth}
                availability={getStoreAiAvailability(selectedAiStore, "runs")}
                todayCompleteness={selectedAiStore.costCompletenessToday}
                weekCompleteness={selectedAiStore.costCompletenessLast7Days}
                monthCompleteness={selectedAiStore.costCompletenessMonth}
              />
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              No que essa loja gastou
            </h3>
            <p className="mt-1 text-[11px] leading-4 text-zinc-500">
              A separação usa as marcações registradas em ai_runs. O que ainda não tiver marcação confiável aparece como não classificado.
            </p>
            <div className="mt-3">
              <CostBreakdownGrid
                breakdown={selectedAiStore.costBreakdownTotal}
                availability={getStoreAiAvailability(selectedAiStore, "runs")}
                completeness={selectedAiStore.costCompletenessTotal}
              />
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              Resumo de uso ligado ao custo
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <DetailItem label="Custo total" value={formatAiCost(selectedAiStore.totalCostUsd, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.costCompletenessTotal)} />
              <DetailItem label="Tokens" value={formatAiTokens(selectedAiStore.totalTokens, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.tokenCompletenessTotal)} help={`${formatAiTokens(selectedAiStore.totalTokensPrompt, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.tokenCompletenessTotal)} entrada · ${formatAiTokens(selectedAiStore.totalTokensCompletion, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.tokenCompletenessTotal)} saída`} />
              <DetailItem label="Execuções" value={formatNumber(selectedAiStore.totalAiRuns)} />
              <DetailItem label="Erros" value={formatNumber(selectedAiStore.failedAiRuns)} />
            </div>
          </section>
        </div>
      </DrawerShell>
    );
  }


  if (type === "tokens" && selectedAiStore) {
    return (
      <DrawerShell
        title={`Tokens usados · ${selectedAiStore.name}`}
        subtitle={selectedAiStore.organizationName}
        onClose={onClose}
      >
        <button
          type="button"
          onClick={() => setSelectedAiStore(null)}
          className="mb-4 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-2 text-sm font-semibold text-zinc-200 hover:bg-white/[0.08]"
        >
          ← Voltar para lojas
        </button>

        <div className="space-y-4">
          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              Tokens por período nesta loja
            </h3>
            <div className="mt-3">
              <TokenPeriodBlocks
                today={selectedAiStore.tokensToday}
                week={selectedAiStore.tokensLast7Days}
                month={selectedAiStore.tokensMonth}
                todayPrompt={selectedAiStore.tokensPromptToday}
                todayCompletion={selectedAiStore.tokensCompletionToday}
                weekPrompt={selectedAiStore.tokensPromptLast7Days}
                weekCompletion={selectedAiStore.tokensCompletionLast7Days}
                monthPrompt={selectedAiStore.tokensPromptMonth}
                monthCompletion={selectedAiStore.tokensCompletionMonth}
                availability={getStoreAiAvailability(selectedAiStore, "runs")}
                todayCompleteness={selectedAiStore.tokenCompletenessToday}
                weekCompleteness={selectedAiStore.tokenCompletenessLast7Days}
                monthCompleteness={selectedAiStore.tokenCompletenessMonth}
              />
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              No que essa loja usou tokens
            </h3>
            <p className="mt-1 text-[11px] leading-4 text-zinc-500">
              A separação usa a mesma marcação confiável do custo em ai_runs. O que ainda não tiver origem clara aparece como não classificado.
            </p>
            <div className="mt-3">
              <TokenBreakdownGrid
                breakdown={selectedAiStore.tokenBreakdownTotal}
                availability={getStoreAiAvailability(selectedAiStore, "runs")}
                completeness={selectedAiStore.tokenCompletenessTotal}
              />
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              Entrada e saída
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <DetailItem label="Total" value={formatAiTokens(selectedAiStore.totalTokens, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.tokenCompletenessTotal)} />
              <DetailItem label="Entrada" value={formatAiTokens(selectedAiStore.totalTokensPrompt, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.tokenCompletenessTotal)} />
              <DetailItem label="Saída" value={formatAiTokens(selectedAiStore.totalTokensCompletion, getStoreAiAvailability(selectedAiStore, "runs"), selectedAiStore.tokenCompletenessTotal)} />
              <DetailItem label="Execuções" value={formatNumber(selectedAiStore.totalAiRuns)} />
            </div>
          </section>
        </div>
      </DrawerShell>
    );
  }

  if (type === "pending" && selectedPendingStore) {
    const operational = getOperationalSummary(selectedPendingStore);

    return (
      <DrawerShell
        title={`Pendências · ${selectedPendingStore.name}`}
        subtitle={selectedPendingStore.organizationName}
        onClose={onClose}
      >
        <button
          type="button"
          onClick={() => setSelectedPendingStore(null)}
          className="mb-4 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-2 text-sm font-semibold text-zinc-200 hover:bg-white/[0.08]"
        >
          ← Voltar para lojas
        </button>

        <div className="space-y-4">
          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              Resumo das pendências
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <DetailItem
                label="Total de pendências"
                value={operational.displayTotal}
                help={operational.details}
              />
              <DetailItem
                label="Status da loja"
                value={getStoreStatusLabel(selectedPendingStore.subscriptionStatus)}
                help="Status atual registrado para esta loja"
              />
            </div>
          </section>

          <PendingIssueRootCauseList store={selectedPendingStore} />

          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              Contagem por área monitorada
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <DetailItem
                label="IA pendente"
                value={formatOverviewMetric(selectedPendingStore.pendingAiRuns, getStoreAiAvailability(selectedPendingStore, "queue"))}
              />
              <DetailItem
                label="Erro na fila de IA"
                value={formatOverviewMetric(selectedPendingStore.aiRunQueueErrors, getStoreAiAvailability(selectedPendingStore, "queue"))}
              />
              <DetailItem
                label="Ações comerciais pendentes"
                value={formatOverviewMetric(selectedPendingStore.pendingSalesActions, getStoreCommercialAvailability(selectedPendingStore, "queue"))}
              />
              <DetailItem
                label="Erro em ações comerciais"
                value={formatOverviewMetric(selectedPendingStore.salesActionErrors, getStoreCommercialAvailability(selectedPendingStore, "queue"))}
              />
              <DetailItem
                label="Eventos WhatsApp pendentes"
                value={formatOverviewMetric(selectedPendingStore.pendingWhatsappEvents, getStoreWhatsappAvailability(selectedPendingStore))}
              />
              <DetailItem
                label="Erros no WhatsApp"
                value={formatOverviewMetric(selectedPendingStore.whatsappErrors, getStoreWhatsappAvailability(selectedPendingStore))}
              />
            </div>
          </section>
        </div>
      </DrawerShell>
    );
  }

  const sortedStores = [...stores].sort((a, b) => {
    if (type === "pending")
      return compareOperationalStores(a, b);
    if (type === "cost")
      return numberValue(b.totalCostUsd) - numberValue(a.totalCostUsd);
    if (type === "tokens")
      return numberValue(b.totalTokens) - numberValue(a.totalTokens);
    if (type === "ia")
      return (
        numberValue(b.totalAiRuns) +
        numberValue(b.totalAssistantMessages) -
        (numberValue(a.totalAiRuns) + numberValue(a.totalAssistantMessages))
      );
    if (type === "messages")
      return numberValue(b.totalMessages) - numberValue(a.totalMessages);
    if (type === "leads")
      return numberValue(b.totalLeads) - numberValue(a.totalLeads);
    if (type === "appointments")
      return (
        numberValue(b.totalAppointments) - numberValue(a.totalAppointments)
      );
    if (type === "assistant")
      return (
        numberValue(b.totalAssistantMessages) -
        numberValue(a.totalAssistantMessages)
      );
    return 0;
  });

  function renderStoreLine(store: ZionAdminStore) {
    const operational = getOperationalSummary(store);
    const operationalDetails = getOperationalDetails(store);

    let main = "";
    let help = "";

    if (type === "pending") {
      main = operational.label;
      help =
        operationalDetails.length > 0
          ? operationalDetails.join(" · ")
          : operational.details;
    } else if (type === "cost") {
      main = formatAiCost(store.totalCostUsd, getStoreAiAvailability(store, "runs"), store.costCompletenessTotal);
      help = `Hoje ${formatAiCost(store.costUsdToday, getStoreAiAvailability(store, "runs"), store.costCompletenessToday)} · últimos 7 dias ${formatAiCost(store.costUsdLast7Days, getStoreAiAvailability(store, "runs"), store.costCompletenessLast7Days)} · mês ${formatAiCost(store.costUsdMonth, getStoreAiAvailability(store, "runs"), store.costCompletenessMonth)}`;
    } else if (type === "tokens") {
      main = formatAiTokens(store.totalTokens, getStoreAiAvailability(store, "runs"), store.tokenCompletenessTotal);
      help = `${formatAiTokens(store.totalTokensPrompt, getStoreAiAvailability(store, "runs"), store.tokenCompletenessTotal)} entrada · ${formatAiTokens(store.totalTokensCompletion, getStoreAiAvailability(store, "runs"), store.tokenCompletenessTotal)} saída`;
    } else if (type === "ia") {
      main = `${formatOverviewMetric(store.totalAiRuns, getStoreAiAvailability(store, "runs"))} execuções`;
      help = availabilityHelp(getStoreAiAvailability(store, "runs"));
    } else if (type === "messages") {
      main = `${formatOverviewMetric(store.totalMessages, getStoreCountAvailability(store, "messages"))} mensagens`;
      help = `${formatOverviewMetric(store.totalLeads, getStoreCountAvailability(store, "leads"))} leads relacionados`;
    } else if (type === "leads") {
      main = `${formatOverviewMetric(store.totalLeads, getStoreCountAvailability(store, "leads"))} leads`;
      help = `${formatOverviewMetric(store.totalMessages, getStoreCountAvailability(store, "messages"))} mensagens registradas`;
    } else if (type === "appointments") {
      main = `${formatOverviewMetric(store.totalAppointments, getStoreCountAvailability(store, "appointments"))} compromissos`;
      help = "Visitas, instalações, medições e outros agendamentos.";
    } else if (type === "assistant") {
      main = `${formatOverviewMetric(store.totalAssistantMessages, getStoreCountAvailability(store, "assistantMessages"))} mensagens`;
      help = `${formatNumber(store.totalAssistantThreads)} conversa(s) internas`;
    } else {
      main = `${formatNumber(data?.totals.conversations)} conversas`;
      help =
        "Total global. Separação por loja depende de base confiável em conversations.";
    }

    const content = (
      <>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="truncate font-semibold text-zinc-100">
              {store.name}
            </div>
            <div className="mt-1 truncate text-xs text-zinc-500">
              {store.organizationName}
            </div>
          </div>
          <span className="shrink-0 rounded-full border border-white/10 bg-zinc-950/50 px-2 py-0.5 text-[10px] text-zinc-400">
            {getStoreStatusLabel(store.subscriptionStatus)}
          </span>
        </div>
        <div className="mt-4 text-lg font-semibold text-zinc-50">{main}</div>
        <div className="mt-1 text-[11px] leading-4 text-zinc-500">{help}</div>
        {type === "ia" ? (
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="rounded-xl border border-white/10 bg-zinc-950/35 px-3 py-2">
              <div className="text-[11px] text-zinc-500">IA vendedora</div>
              <div className="mt-1 text-sm font-semibold text-zinc-100">
                {formatOverviewMetric(store.totalAiRuns, getStoreAiAvailability(store, "runs"))} execuções
              </div>
              <div className="mt-0.5 text-xs text-zinc-500">
                {formatOverviewMetric(store.successfulAiRuns, getStoreAiAvailability(store, "runs"))} concluídas · {formatOverviewMetric(store.failedAiRuns, getStoreAiAvailability(store, "runs"))} erro(s)
              </div>
              <div className="mt-0.5 text-xs text-zinc-500">
                {formatOverviewMetric(store.totalSalesAiMessages, getStoreCountAvailability(store, "messages"))} mensagens da IA registradas
              </div>
            </div>
            <div className="rounded-xl border border-white/10 bg-zinc-950/35 px-3 py-2">
              <div className="text-[11px] text-zinc-500">IA assistente</div>
              <div className="mt-1 text-sm font-semibold text-zinc-100">
                {formatOverviewMetric(store.totalAssistantMessages, getStoreCountAvailability(store, "assistantMessages"))} mensagens
              </div>
              <div className="mt-0.5 text-xs text-zinc-500">
                {formatNumber(store.totalAssistantThreads)} conversa(s) internas
              </div>
            </div>
          </div>
        ) : null}
      </>
    );

    if (type === "ia" || type === "cost" || type === "tokens") {
      return (
        <button
          key={store.id}
          type="button"
          onClick={() => setSelectedAiStore(store)}
          className="w-full rounded-2xl border border-white/10 bg-white/[0.035] p-4 text-left transition hover:border-white/25 hover:bg-white/[0.06]"
        >
          {content}
          <div className="mt-3 text-xs font-semibold text-zinc-400">
            {type === "ia"
              ? "Ver IA vendedora e assistente →"
              : type === "cost"
                ? "Ver detalhes do custo →"
                : "Ver detalhes dos tokens →"}
          </div>
        </button>
      );
    }

    return (
      <div
        key={store.id}
        className="rounded-2xl border border-white/10 bg-white/[0.035] p-4"
      >
        {content}
      </div>
    );
  }

  if (type === "pending") {
    const storesWithPending = sortedStores.filter(
      (store) => getOperationalSummary(store).hasPotentialPending,
    );
    const filteredPendingStores = storesWithPending.filter((store) =>
      matchesSearch(store, pendingSearch),
    );

    return (
      <DrawerShell
        title={titleMap[type]}
        subtitle={subtitleMap[type]}
        onClose={onClose}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <DetailItem
              label="Total de pendências"
              value={formatOverviewMetric(data?.totals.totalOperationalIssues, getGlobalPendingAvailability(data))}
              help="Soma das pendências e erros nas filas monitoradas"
            />
            <DetailItem
              label="Lojas com pendência"
              value={formatNumber(storesWithPending.length)}
              help="Lojas com ao menos uma ocorrência crítica"
            />
          </div>

          <div className="rounded-xl border border-white/10 bg-zinc-950/40 px-3 py-1.5">
            <div className="flex items-center gap-2">
              <span className="text-zinc-500">⌕</span>
              <input
                value={pendingSearch}
                onChange={(event) => setPendingSearch(event.target.value)}
                placeholder="Procurar loja com pendência"
                className="w-full bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-600"
              />
            </div>
          </div>

          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              Lojas com pendências
            </h3>
            <div className="mt-3 space-y-2.5">
              {filteredPendingStores.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/10 p-6 text-center text-sm text-zinc-500">
                  Nenhuma loja com pendência encontrada.
                </div>
              ) : (
                filteredPendingStores.map((store) => {
                  const operational = getOperationalSummary(store);
                  return (
                    <button
                      key={store.id}
                      type="button"
                      onClick={() => setSelectedPendingStore(store)}
                      className="w-full rounded-2xl border border-white/10 bg-white/[0.035] p-4 text-left transition hover:border-white/25 hover:bg-white/[0.06]"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-zinc-100">
                            {store.name}
                          </div>
                          <div className="mt-1 truncate text-xs text-zinc-500">
                            {store.organizationName}
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full border border-white/10 bg-zinc-950/50 px-2 py-0.5 text-[10px] text-zinc-400">
                          {getStoreStatusLabel(store.subscriptionStatus)}
                        </span>
                      </div>
                      <div className="mt-4 text-lg font-semibold text-zinc-50">
                        {operational.label}
                      </div>
                      <div className="mt-1 text-[11px] leading-4 text-zinc-500">
                        {operational.details}
                      </div>
                      <div className="mt-3 text-xs font-semibold text-zinc-400">
                        Ver onde estão as pendências →
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </DrawerShell>
    );
  }

  if (type === "conversations") {
    return (
      <DrawerShell
        title={titleMap[type]}
        subtitle={subtitleMap[type]}
        onClose={onClose}
      >
        <div className="rounded-2xl border border-white/10 bg-white/[0.035] p-4">
          <div className="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-500">
            Total global
          </div>
          <div className="mt-2 text-2xl font-semibold text-zinc-50">
            {formatNumber(data?.totals.conversations)} conversas
          </div>
          <p className="mt-2 text-sm leading-6 text-zinc-400">
            Hoje esse número vem da tabela conversations como total geral. Para
            separar com segurança por loja, a API precisa ter uma ligação
            confiável por loja nessa tabela ou uma regra oficial usando
            lead/conversa.
          </p>
        </div>
      </DrawerShell>
    );
  }

  return (
    <DrawerShell
      title={titleMap[type]}
      subtitle={subtitleMap[type]}
      onClose={onClose}
    >
      {type === "cost" ? (
        <div className="mb-5 space-y-4">
          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              Total de todas as lojas
            </h3>
            <div className="mt-3">
              <CostPeriodBlocks
                today={data?.totals.costUsdToday}
                week={data?.totals.costUsdLast7Days}
                month={data?.totals.costUsdMonth}
                availability={getGlobalAiAvailability(data, "runs")}
                todayCompleteness={data?.totals.costCompletenessToday}
                weekCompleteness={data?.totals.costCompletenessLast7Days}
                monthCompleteness={data?.totals.costCompletenessMonth}
              />
            </div>
          </section>
          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              No que o ZION está gastando IA
            </h3>
            <div className="mt-3">
              <CostBreakdownGrid
                breakdown={data?.totals.costBreakdownTotal}
                availability={getGlobalAiAvailability(data, "runs")}
                completeness={data?.totals.costCompletenessTotal}
              />
            </div>
          </section>
        </div>
      ) : null}

      {type === "tokens" ? (
        <div className="mb-5 space-y-4">
          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              Total de todas as lojas
            </h3>
            <div className="mt-3">
              <TokenPeriodBlocks
                today={data?.totals.tokensToday}
                week={data?.totals.tokensLast7Days}
                month={data?.totals.tokensMonth}
                todayPrompt={data?.totals.tokensPromptToday}
                todayCompletion={data?.totals.tokensCompletionToday}
                weekPrompt={data?.totals.tokensPromptLast7Days}
                weekCompletion={data?.totals.tokensCompletionLast7Days}
                monthPrompt={data?.totals.tokensPromptMonth}
                monthCompletion={data?.totals.tokensCompletionMonth}
                availability={getGlobalAiAvailability(data, "runs")}
                todayCompleteness={data?.totals.tokenCompletenessToday}
                weekCompleteness={data?.totals.tokenCompletenessLast7Days}
                monthCompleteness={data?.totals.tokenCompletenessMonth}
              />
            </div>
          </section>
          <section>
            <h3 className="text-sm font-semibold text-zinc-200">
              No que o ZION está usando tokens
            </h3>
            <div className="mt-3">
              <TokenBreakdownGrid
                breakdown={data?.totals.tokenBreakdownTotal}
                availability={getGlobalAiAvailability(data, "runs")}
                completeness={data?.totals.tokenCompletenessTotal}
              />
            </div>
          </section>
        </div>
      ) : null}

      <div className="space-y-2.5">
        {sortedStores.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/10 p-6 text-center text-sm text-zinc-500">
            Nenhuma loja encontrada.
          </div>
        ) : (
          sortedStores.map(renderStoreLine)
        )}
      </div>
    </DrawerShell>
  );
}

function OverviewInlineDetails({
  type,
  data,
  stores,
  onClose,
}: {
  type: OverviewPanelKey | null;
  data: ZionAdminOverview | null;
  stores: ZionAdminStore[];
  onClose: () => void;
}) {
  const [pendingSearch, setPendingSearch] = useState("");
  const [selectedPendingStoreId, setSelectedPendingStoreId] = useState("");
  const [selectedAiDetail, setSelectedAiDetail] = useState<
    "executions" | "errors" | "messages" | "cost" | "tokens" | null
  >(null);
  const [compareLeftStoreId, setCompareLeftStoreId] = useState("");
  const [compareRightStoreId, setCompareRightStoreId] = useState("");
  const [compareLeftSearch, setCompareLeftSearch] = useState("");
  const [compareRightSearch, setCompareRightSearch] = useState("");

  if (!type) return null;

  const totalAiRuns = numberValue(data?.totals.aiRuns);
  const successfulAiRuns = numberValue(data?.totals.successfulAiRuns);
  const failedAiRuns = numberValue(data?.totals.failedAiRuns);
  const storesWithPending = stores.filter(
    (store) => getOperationalSummary(store).hasPotentialPending,
  );
  const filteredPendingStores = storesWithPending.filter((store) =>
    matchesSearch(store, pendingSearch),
  );
  const selectedPendingStore =
    storesWithPending.find((store) => store.id === selectedPendingStoreId) ?? null;
  const compareLeftStore =
    stores.find((store) => store.id === compareLeftStoreId) ?? null;
  const compareRightStore =
    stores.find((store) => store.id === compareRightStoreId) ?? null;

  if (type === "compare") {
    function renderComparisonColumn(side: "left" | "right") {
      const selectedStore = side === "left" ? compareLeftStore : compareRightStore;
      const selectedId = side === "left" ? compareLeftStoreId : compareRightStoreId;
      const otherSelectedId = side === "left" ? compareRightStoreId : compareLeftStoreId;
      const searchValue = side === "left" ? compareLeftSearch : compareRightSearch;
      const setSearch =
        side === "left" ? setCompareLeftSearch : setCompareRightSearch;
      const setSelectedId =
        side === "left" ? setCompareLeftStoreId : setCompareRightStoreId;

      const normalizedSearch = searchValue.trim().toLowerCase();
      const filteredOptions = stores
        .filter((store) => store.id !== otherSelectedId)
        .filter((store) => {
          if (!normalizedSearch) return true;

          return [store.name, store.organizationName, store.id]
            .filter(Boolean)
            .some((value) =>
              String(value).toLowerCase().includes(normalizedSearch),
            );
        })
        .slice(0, 8);

      function chooseStore(store: ZionAdminStore) {
        setSelectedId(store.id);
        setSearch(`${store.name} · ${store.organizationName}`);
      }

      return (
        <div className="rounded-xl border border-[#2c5261] bg-[#101d26] p-3">
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-cyan-200/80">
            {side === "left" ? "Loja A" : "Loja B"}
          </div>

          <div className="mt-2 rounded-lg border border-[#345665] bg-[#09151e] px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="text-zinc-500">⌕</span>
              <input
                value={searchValue}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setSelectedId("");
                }}
                placeholder="Procurar loja pelo nome"
                className="w-full bg-transparent text-xs text-zinc-100 outline-none placeholder:text-zinc-600"
              />
            </div>
          </div>

          <div className="mt-2 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-[#304553] bg-[#0c1720] p-1">
            {filteredOptions.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/10 px-3 py-2 text-xs text-zinc-500">
                Nenhuma loja encontrada.
              </div>
            ) : (
              filteredOptions.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => chooseStore(option)}
                  className={[
                    "w-full rounded-xl border px-3 py-2 text-left text-xs transition",
                    selectedId === option.id
                      ? "border-cyan-400/40 bg-[#174551] text-cyan-100"
                      : "border-[#293b45] bg-[#121d26] hover:border-cyan-400/35 hover:bg-[#19323d]",
                  ].join(" ")}
                >
                  <div className="truncate font-semibold text-zinc-100">
                    {option.name}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-zinc-500">
                    {option.organizationName}
                  </div>
                </button>
              ))
            )}
          </div>

          {selectedStore ? (
            <div className="mt-3 space-y-2">
              <div>
                <div className="text-sm font-semibold text-zinc-100">
                  {selectedStore.name}
                </div>
                <div className="text-[11px] text-zinc-500">
                  {selectedStore.organizationName}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <DetailItem
                  label="Msg IA registradas"
                  value={formatOverviewMetric(selectedStore.totalSalesAiMessages, getStoreCountAvailability(selectedStore, "messages"))}
                />
                <DetailItem
                  label="Msg assist."
                  value={formatOverviewMetric(selectedStore.totalAssistantMessages, getStoreCountAvailability(selectedStore, "assistantMessages"))}
                />
                <DetailItem
                  label="Execuções"
                  value={formatNumber(selectedStore.totalAiRuns)}
                />
                <DetailItem
                  label="Concluídas"
                  value={formatNumber(selectedStore.successfulAiRuns)}
                />
                <DetailItem
                  label="Erros"
                  value={formatOverviewMetric(selectedStore.failedAiRuns, getStoreAiAvailability(selectedStore, "runs"))}
                />
                <DetailItem
                  label="Pendências"
                  value={formatOverviewMetric(selectedStore.totalOperationalIssues, getStorePendingAvailability(selectedStore))}
                />
                <DetailItem
                  label="Custo"
                  value={formatAiCost(selectedStore.totalCostUsd, getStoreAiAvailability(selectedStore, "runs"), selectedStore.costCompletenessTotal)}
                />
                <DetailItem
                  label="Tokens"
                  value={formatAiTokens(selectedStore.totalTokens, getStoreAiAvailability(selectedStore, "runs"), selectedStore.tokenCompletenessTotal)}
                />
                <DetailItem
                  label="Leads"
                  value={formatOverviewMetric(selectedStore.totalLeads, getStoreCountAvailability(selectedStore, "leads"))}
                />
                <DetailItem
                  label="Compromissos"
                  value={formatOverviewMetric(selectedStore.totalAppointments, getStoreCountAvailability(selectedStore, "appointments"))}
                />
              </div>
            </div>
          ) : (
            <div className="mt-3 rounded-xl border border-dashed border-white/10 p-4 text-xs text-zinc-500">
              Procure e escolha uma loja para comparar.
            </div>
          )}
        </div>
      );
    }

    return (
      <section className="mt-3 rounded-xl border border-[#315060] bg-[#101b24] p-4">
        <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
          <div>
            <h3 className="text-lg font-semibold text-[#e7f9fc]">Comparar lojas</h3>
            <p className="mt-0.5 text-xs leading-5 text-[#98b1bf]">
              Procure duas lojas pelo nome e compare os dados lado a lado.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-fit rounded-lg border border-[#3c7b89] bg-[#123a45] px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-[#1c4b55]"
          >
            Ocultar
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
          {renderComparisonColumn("left")}
          {renderComparisonColumn("right")}
        </div>
      </section>
    );
  }

  if (type === "pending") {
    function renderIssueTechnicalDetails(issue: PendingIssueDetail) {
      const identifiers = [
        issue.queueKey ? `Queue key: ${issue.queueKey}` : null,
        issue.externalEventId ? `Evento externo: ${issue.externalEventId}` : null,
        issue.conversationId ? `Conversa: ${issue.conversationId}` : null,
        issue.leadId ? `Lead: ${issue.leadId}` : null,
        issue.aiRunId ? `AI run: ${issue.aiRunId}` : null,
        issue.nextAction ? `Ação: ${issue.nextAction}` : null,
        issue.actionKey ? `Action key: ${issue.actionKey}` : null,
        issue.provider ? `Provider: ${issue.provider}` : null,
      ].filter(Boolean) as string[];

      return identifiers;
    }

    const selectedPendingDetailNotices = selectedPendingStore
      ? getPendingDetailsAvailabilityNotices({
          ai: selectedPendingStore.dataAvailability?.ai,
          commercial: selectedPendingStore.dataAvailability?.commercial,
        })
      : [];

    return (
      <section className="mt-4 rounded-2xl border border-white/10 bg-white/[0.035] p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div>
            <h3 className="text-lg font-semibold text-zinc-50">Pendências</h3>
            <p className="mt-1 text-xs leading-5 text-zinc-500">
              Lojas em lista. Clique em uma loja para ver as pendências, detalhes e sugestão de resolução.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-fit rounded-xl border border-white/10 bg-zinc-950/50 px-3 py-1.5 text-xs font-semibold text-zinc-300 hover:bg-white/[0.06]"
          >
            Ocultar detalhes
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <DetailItem
            label="Total de pendências"
            value={formatOverviewMetric(data?.totals.totalOperationalIssues, getGlobalPendingAvailability(data))}
            help="Soma das pendências e erros nas filas monitoradas"
          />
          <DetailItem
            label="Configuração"
            value={formatNumber(data?.totals.configurationIssues)}
            help="Onboarding, responsável, agenda, acesso, desconto ou catálogo"
          />
          <DetailItem
            label="Lojas com pendência"
            value={formatNumber(storesWithPending.length)}
            help="Lojas com ao menos uma ocorrência crítica"
          />
        </div>

        <div className="mt-4 rounded-xl border border-white/10 bg-zinc-950/40 px-3 py-1.5">
          <div className="flex items-center gap-2">
            <span className="text-zinc-500">⌕</span>
            <input
              value={pendingSearch}
              onChange={(event) => {
                setPendingSearch(event.target.value);
                setSelectedPendingStoreId("");
              }}
              placeholder="Procurar loja com pendência"
              className="w-full bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-600"
            />
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[0.9fr_1.35fr]">
          <div className="rounded-2xl border border-white/10 bg-zinc-950/30 p-3">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
              Lojas com pendência
            </div>
            <div className="max-h-[330px] space-y-2 overflow-y-auto pr-1">
              {filteredPendingStores.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 p-4 text-center text-xs text-zinc-500">
                  Nenhuma loja com pendência encontrada.
                </div>
              ) : (
                filteredPendingStores.map((store) => {
                  const operational = getOperationalSummary(store);
                  const selected = selectedPendingStoreId === store.id;

                  return (
                    <button
                      key={store.id}
                      type="button"
                      onClick={() => setSelectedPendingStoreId(store.id)}
                      className={[
                        "w-full rounded-xl border px-3 py-2 text-left transition",
                        selected
                          ? "border-white/35 bg-white/[0.08]"
                          : "border-white/10 bg-white/[0.025] hover:border-white/25 hover:bg-white/[0.055]",
                      ].join(" ")}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-zinc-100">
                            {store.name}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-zinc-500">
                            {store.organizationName}
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full border border-white/10 bg-zinc-950/60 px-2 py-0.5 text-[11px] font-semibold text-zinc-200">
                          {operational.displayTotal}
                        </span>
                      </div>
                      <div className="mt-1 line-clamp-1 text-[11px] text-zinc-500">
                        {operational.details}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-zinc-950/30 p-3">
            {selectedPendingStore ? (
              <div>
                <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-zinc-100">
                      {selectedPendingStore.name}
                    </div>
                    <div className="mt-0.5 text-xs text-zinc-500">
                      {selectedPendingStore.organizationName}
                    </div>
                  </div>
                  <span className="w-fit rounded-full border border-white/10 bg-zinc-950/60 px-2 py-0.5 text-[10px] text-zinc-400">
                    {getOperationalSummary(selectedPendingStore).label}
                  </span>
                </div>

                <div className="mt-3 max-h-[430px] space-y-2 overflow-y-auto pr-1">
                  {selectedPendingDetailNotices.map((notice) => (
                    <div
                      key={notice}
                      className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 text-xs text-amber-50"
                    >
                      {notice}
                    </div>
                  ))}
                  {(selectedPendingStore.pendingIssueDetails ?? []).length === 0 ? (
                    <div className="rounded-xl border border-dashed border-white/10 p-4 text-xs text-zinc-500">
                      {selectedPendingDetailNotices.length > 0
                        ? "Não é possível confirmar a ausência de detalhes enquanto as fontes correspondentes estiverem indisponíveis ou parciais."
                        : "Nenhum detalhe de IA ou comercial foi retornado no recorte consultado. Isso não comprova ausência de pendências nas respectivas filas. O contrato atual não informa disponibilidade individual explícita para WhatsApp e configurações."}
                    </div>
                  ) : (
                    (selectedPendingStore.pendingIssueDetails ?? []).map((issue) => {
                      const isConfigurationIssue = issue.source === "store_configuration";
                      const identifiers = renderIssueTechnicalDetails(issue);
                      const preview = issue.inputPreview || issue.payloadPreview || null;

                      return (
                        <div
                          key={`${issue.source}-${issue.id}`}
                          className={[
                            "rounded-xl border p-3 text-xs leading-5",
                            isConfigurationIssue
                              ? "border-sky-500/20 bg-sky-500/5 text-sky-50"
                              : "border-amber-500/20 bg-amber-500/5 text-amber-50",
                          ].join(" ")}
                        >
                          <div className="flex flex-col gap-1 md:flex-row md:items-start md:justify-between">
                            <div className="font-semibold">
                              {issue.label || issue.source || "Pendência"}
                            </div>
                            <div className="shrink-0 text-[11px] text-zinc-500">
                              {formatDateTime(issue.occurredAt)}
                            </div>
                          </div>

                          <div className="mt-1 text-zinc-300">
                            {issue.error || "Erro sem detalhe registrado."}
                          </div>

                          <div className="mt-2 rounded-xl border border-white/10 bg-black/20 p-2 text-zinc-300">
                            {getPendingIssueResolutionHelp(issue)}
                          </div>

                          {identifiers.length > 0 ? (
                            <div className="mt-2 grid grid-cols-1 gap-1">
                              {identifiers.map((identifier) => (
                                <div
                                  key={identifier}
                                  className="break-words rounded-lg border border-white/10 bg-black/20 px-2 py-1 text-[11px] text-zinc-400"
                                >
                                  {identifier}
                                </div>
                              ))}
                            </div>
                          ) : null}

                          {preview ? (
                            <pre className="mt-2 max-h-24 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-white/10 bg-black/25 p-2 text-[11px] text-zinc-400">
                              {preview}
                            </pre>
                          ) : null}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
              <div className="flex min-h-[240px] items-center justify-center rounded-xl border border-dashed border-white/10 p-4 text-center text-sm text-zinc-500">
                Selecione uma loja na lista para ver as pendências, detalhes técnicos e sugestão de resolução.
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }

  if (type === "ia") {
    const detailModal = selectedAiDetail ? (
      <DetailModal
        title={
          selectedAiDetail === "executions"
            ? "Execuções da IA"
            : selectedAiDetail === "errors"
              ? "Erros da IA"
              : selectedAiDetail === "messages"
                ? "Mensagens por IA"
                : selectedAiDetail === "cost"
                  ? "Custo da IA"
                  : "Tokens usados"
        }
        description={
          selectedAiDetail === "executions"
            ? "Total de execuções de IA registradas em ai_runs, incluindo quantas concluíram sem erro técnico."
            : selectedAiDetail === "errors"
              ? "Execuções que falharam ou registraram erro técnico."
              : selectedAiDetail === "messages"
                ? "Separação entre mensagens da IA vendedora e mensagens da IA assistente."
                : selectedAiDetail === "cost"
                  ? "Custo real salvo em ai_runs, separado por período e origem."
                  : "Tokens de entrada e saída salvos em ai_runs, separados por período e origem."
        }
        onClose={() => setSelectedAiDetail(null)}
      >
        {selectedAiDetail === "executions" ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <DetailItem label="Total" value={formatOverviewMetric(totalAiRuns, getGlobalAiAvailability(data, "runs"))} />
            <DetailItem
              label="Taxa concluída"
              value={formatOverviewPercent(successfulAiRuns, totalAiRuns, getGlobalAiAvailability(data, "runs"))}
              help="Percentual de execuções sem erro técnico"
            />
            <DetailItem label="Concluídas" value={formatOverviewMetric(successfulAiRuns, getGlobalAiAvailability(data, "runs"))} />
            <DetailItem label="Erros" value={formatOverviewMetric(failedAiRuns, getGlobalAiAvailability(data, "runs"))} />
          </div>
        ) : null}


        {selectedAiDetail === "errors" ? (
          <div className="space-y-2.5">
            <DetailItem
              label="Erros"
              value={formatOverviewMetric(failedAiRuns, getGlobalAiAvailability(data, "runs"))}
              help="Execuções registradas com falha técnica"
            />
            <AiRunEventList
              title="Erros recentes por loja"
              emptyText="Nenhum erro recente disponível no recorte carregado."
              events={selectRecentAiErrors(stores)}
              variant="error"
              availability={getGlobalAiAvailability(data, "runs")}
            />
          </div>
        ) : null}

        {selectedAiDetail === "messages" ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <DetailItem
              label="IA vendedora (registros)"
              value={formatOverviewMetric(data?.totals.salesAiMessages, getGlobalCountAvailability(data, "messages"))}
              help="Mensagens da IA registradas localmente"
            />
            <DetailItem
              label="IA assistente"
              value={formatOverviewMetric(data?.totals.assistantMessages, getGlobalCountAvailability(data, "assistantMessages"))}
              help="Mensagens do chat operacional interno"
            />
          </div>
        ) : null}

        {selectedAiDetail === "cost" ? (
          <div className="space-y-4">
            <CostPeriodBlocks
              today={data?.totals.costUsdToday}
              week={data?.totals.costUsdLast7Days}
              month={data?.totals.costUsdMonth}
              availability={getGlobalAiAvailability(data, "runs")}
              todayCompleteness={data?.totals.costCompletenessToday}
              weekCompleteness={data?.totals.costCompletenessLast7Days}
              monthCompleteness={data?.totals.costCompletenessMonth}
            />
            <CostBreakdownGrid
              breakdown={data?.totals.costBreakdownTotal}
              availability={getGlobalAiAvailability(data, "runs")}
              completeness={data?.totals.costCompletenessTotal}
            />
          </div>
        ) : null}

        {selectedAiDetail === "tokens" ? (
          <div className="space-y-4">
            <TokenPeriodBlocks
              today={data?.totals.tokensToday}
              week={data?.totals.tokensLast7Days}
              month={data?.totals.tokensMonth}
              todayPrompt={data?.totals.tokensPromptToday}
              todayCompletion={data?.totals.tokensCompletionToday}
              weekPrompt={data?.totals.tokensPromptLast7Days}
              weekCompletion={data?.totals.tokensCompletionLast7Days}
              monthPrompt={data?.totals.tokensPromptMonth}
              monthCompletion={data?.totals.tokensCompletionMonth}
              availability={getGlobalAiAvailability(data, "runs")}
              todayCompleteness={data?.totals.tokenCompletenessToday}
              weekCompleteness={data?.totals.tokenCompletenessLast7Days}
              monthCompleteness={data?.totals.tokenCompletenessMonth}
            />
            <TokenBreakdownGrid
              breakdown={data?.totals.tokenBreakdownTotal}
              availability={getGlobalAiAvailability(data, "runs")}
              completeness={data?.totals.tokenCompletenessTotal}
            />
          </div>
        ) : null}
      </DetailModal>
    ) : null;

    return (
      <section className="mt-3 rounded-2xl border border-white/10 bg-white/[0.035] p-4">
        <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
          <div>
            <h3 className="text-lg font-semibold text-zinc-50">
              Trabalho da IA
            </h3>
            <p className="mt-0.5 text-xs leading-5 text-zinc-500">
              Soma das execuções, mensagens, custo e tokens das lojas monitoradas.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-fit rounded-xl border border-white/10 bg-zinc-950/50 px-3 py-1.5 text-xs font-semibold text-zinc-300 hover:bg-white/[0.06]"
          >
            Ocultar
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <ClickableDetailItem
            label="Execuções"
            value={formatOverviewMetric(totalAiRuns, getGlobalAiAvailability(data, "runs"))}
            help={formatOverviewCompletionLabel(successfulAiRuns, totalAiRuns, getGlobalAiAvailability(data, "runs"))}
            onClick={() => setSelectedAiDetail("executions")}
          />
          <ClickableDetailItem
            label="Erros"
            value={formatOverviewMetric(failedAiRuns, getGlobalAiAvailability(data, "runs"))}
            help="Chamadas de IA com falha"
            onClick={() => setSelectedAiDetail("errors")}
          />
          <ClickableDetailItem
            label="Mensagens por IA"
            value={`${formatOverviewMetric(data?.totals.salesAiMessages, getGlobalCountAvailability(data, "messages"))} / ${formatOverviewMetric(data?.totals.assistantMessages, getGlobalCountAvailability(data, "assistantMessages"))}`}
            help="Vendedora / assistente"
            onClick={() => setSelectedAiDetail("messages")}
          />
        </div>

        {detailModal}
      </section>
    );
  }

  return null;
}


type StoreListFilter = "all" | "active" | "problem" | "blocked" | "inactive";

function StoreListSection({
  title,
  stores,
  search,
  onSearch,
  onSelectStore,
}: {
  title: string;
  stores: ZionAdminStore[];
  search: string;
  onSearch: (value: string) => void;
  selectedStoreId?: string;
  onSelectStore: (store: ZionAdminStore) => void;
  inactive?: boolean;
}) {
  const [filter, setFilter] = useState<StoreListFilter>("all");
  const [organizationId, setOrganizationId] = useState("");
  const [subscriptionStatus, setSubscriptionStatus] = useState("");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(5);
  const hasProblem = (store: ZionAdminStore) => store.operationalHealth?.state === "broken" || store.integrity?.state === "broken";
  const isBlocked = (store: ZionAdminStore) => store.settingsReadiness?.overall === "blocked";
  const availableOrganizations = Array.from(new Map(stores.map((store) => [store.organizationId, store.organizationName])).entries());
  const availableStatuses = Array.from(new Set(stores.map((store) => store.subscriptionStatus))).filter(Boolean);
  const counts: Record<StoreListFilter, number> = {
    all: stores.length,
    active: stores.filter(isStoreActive).length,
    problem: stores.filter(hasProblem).length,
    blocked: stores.filter(isBlocked).length,
    inactive: stores.filter((store) => !isStoreActive(store)).length,
  };
  const filteredStores = stores.filter((store) =>
    matchesSearch(store, search) &&
    (!organizationId || store.organizationId === organizationId) &&
    (!subscriptionStatus || store.subscriptionStatus === subscriptionStatus) &&
    (filter === "all" ||
      (filter === "active" && isStoreActive(store)) ||
      (filter === "problem" && hasProblem(store)) ||
      (filter === "blocked" && isBlocked(store)) ||
      (filter === "inactive" && !isStoreActive(store)))
  );
  const { rows: visibleStores, currentPage, pageCount, first, last, pages } = getAdminStorePage(filteredStores, page, pageSize);
  const filters: Array<[StoreListFilter, string]> = [
    ["all", "Todas"], ["active", "Ativas"], ["problem", "Com problema"],
    ["blocked", "Bloqueadas"], ["inactive", "Inativas"],
  ];

  return (
    <section className="zion-admin-light-list min-w-0 overflow-hidden rounded-[13px] border border-[#DCE2EB] bg-white shadow-[0_2px_6px_#0C17300D]">
      <div className="flex flex-wrap items-center gap-3 px-4 pt-3">
        <h2 className="flex items-center gap-2 text-[21px] font-bold text-[#f4f6fb]"><AdminIcon name="stores" className="zion-adm-title-icon h-6 w-6" />{title}</h2>
        <span className="rounded-full border border-[#303943] bg-[#151a22] px-2 py-0.5 text-[11px] text-[#b7c4d2]">{formatNumber(stores.length)} lojas</span>
      </div>
      <div className="flex flex-col gap-3 px-4 pb-3 pt-3 xl:flex-row xl:items-center xl:justify-between">
        <div role="group" aria-label="Filtrar lojas" className="flex flex-wrap gap-1.5">
          {filters.map(([id, label]) => (
            <button type="button" key={id} aria-pressed={filter === id} onClick={() => { setFilter(id); setPage(0); }}
              className={`zion-adm-filter rounded-lg border px-2.5 py-[7px] text-[11px] font-medium transition ${filter === id
                ? "border-[#56C7D8]/50 bg-[#173843] text-[#a6eef3]"
                : "border-[#29313a] bg-[#12171e] text-[#b2bbc8] hover:border-[#56C7D8]/35 hover:text-white"}`}>
              {label} ({counts[id]})
            </button>
          ))}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <label className="flex min-w-[155px] flex-1 items-center gap-1.5 rounded-lg border border-[#29313a] bg-[#0b1016] px-2.5 py-1.5 lg:w-[190px] lg:flex-none">
            <AdminIcon name="search" className="h-3.5 w-3.5 shrink-0 text-[#8e98aa]" />
            <input aria-label="Buscar lojas" value={search} onChange={(event) => { setPage(0); onSearch(event.target.value); }}
              placeholder="Buscar lojas..." className="w-full min-w-0 bg-transparent text-[11px] text-[#f4f6fb] outline-none placeholder:text-[#7e8b9e]" />
          </label>
          <select aria-label="Filtrar organização" value={organizationId} onChange={(event) => { setOrganizationId(event.target.value); setPage(0); }}
            className="max-w-[145px] rounded-lg border border-[#29313a] bg-[#12171e] px-2 py-[7px] text-[11px] text-[#bac6d3]">
            <option value="">Organização</option>
            {availableOrganizations.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <select aria-label="Filtrar status" value={subscriptionStatus} onChange={(event) => { setSubscriptionStatus(event.target.value); setPage(0); }}
            className="max-w-[120px] rounded-lg border border-[#29313a] bg-[#12171e] px-2 py-[7px] text-[11px] text-[#bac6d3]">
            <option value="">Status</option>
            {availableStatuses.map((status) => <option key={status} value={status}>{getStoreStatusLabel(status)}</option>)}
          </select>
        </div>
      </div>
      <div className="w-full overflow-x-auto">
        <table className="zion-adm-mobile-store-table w-full min-w-[900px] border-collapse text-left text-[12px] leading-4">
          <thead className="bg-[#151920] text-[11px] uppercase tracking-[0.04em] text-[#8e98aa]">
            <tr>{["Loja", "Organização", "Status", "Saúde", "Configuração", "IA", "Uso", "Pendências", "Última IA", "Ações"].map((heading) =>
              <th key={heading} className="border-y border-[#252b35] px-2 py-2 font-medium">{heading}</th>)}</tr>
          </thead>
          <tbody>
            {visibleStores.map((store) => {
              const operational = getOperationalSummary(store);
              const healthState = store.operationalHealth?.state ?? "unknown";
              const readinessState = store.settingsReadiness?.overall ?? "unknown";
              return (
                <tr key={store.id} role="button" tabIndex={0} aria-label={`Abrir loja ${store.name}`}
                  onClick={() => onSelectStore(store)}
                  onKeyDown={(event) => {
                    if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                      event.preventDefault();
                      onSelectStore(store);
                    }
                  }}
                  className="group cursor-pointer border-b border-[#222a33] transition last:border-0 hover:bg-[#12303a]/65 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#56C7D8]">
                  <td data-mobile-label="Loja" className="px-2 py-2 font-semibold text-[#f4f6fb]">
                    <span className="flex min-w-0 items-center gap-2"><span className="zion-adm-store-icon grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#12313c] text-[#6bd1de]"><AdminIcon name="stores" className="h-[18px] w-[18px]" /></span><span className="max-w-[138px] truncate" title={store.name}>{store.name}</span></span>
                  </td>
                  <td data-mobile-label="Organização" className="max-w-[120px] truncate px-2 py-2 text-[#b0bccb]" title={store.organizationName}>{store.organizationName}</td>
                  <td data-mobile-label="Status" className="px-2 py-2"><span className={`zion-adm-status whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[11px] ${isStoreActive(store) ? "border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-200" : "border-[#424b56] bg-[#252b33] text-[#bac4d0]"}`}>{isStoreActive(store) ? <AdminIcon name="check" className="mr-1 inline h-3 w-3" /> : null}{getStoreStatusLabel(store.subscriptionStatus)}</span></td>
                  <td data-mobile-label="Saúde" className="px-2 py-2"><span className={`zion-adm-status inline-block max-w-[120px] rounded-lg border px-1.5 py-0.5 text-[11px] leading-4 ${getOperationalHealthStateClassName(healthState)}`}><AdminIcon name={healthState === "broken" || healthState === "warning" ? "warning" : healthState === "healthy" ? "check" : "info"} className="mr-1 inline h-3 w-3" />{getStoreOperationalHealthStateLabel(store.operationalHealth)}</span></td>
                  <td data-mobile-label="Configuração" className="px-2 py-2"><span className={`zion-adm-status whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[11px] ${getSettingsReadinessStateClassName(readinessState)}`}><AdminIcon name={readinessState === "ready" ? "check" : readinessState === "unknown" ? "info" : "warning"} className="mr-1 inline h-3 w-3" />{STORE_SETTINGS_READINESS_STATE_LABELS[readinessState]}</span></td>
                  <td data-mobile-label="IA" className="whitespace-nowrap px-2 py-2 text-[#d8e0e9]">{formatOverviewMetric(store.totalAiRuns, getStoreAiAvailability(store, "runs"))}</td>
                  <td data-mobile-label="Uso" className="whitespace-nowrap px-2 py-2 text-[#d8e0e9]">{formatOverviewMetric(store.totalMessages, getStoreCountAvailability(store, "messages"))} msg</td>
                  <td data-mobile-label="Pendências" className="max-w-[130px] px-2 py-2 text-[#b7c4d2]"><span className="line-clamp-2" title={operational.label}>{operational.label}</span></td>
                  <td data-mobile-label="Última IA" className="max-w-[114px] px-2 py-2 text-[11px] text-[#a7b6c8]">{formatDateTime(store.lastAiRunAt)}</td>
                  <td data-mobile-label="Ações" className="px-2 py-2"><button type="button" onClick={(event) => { event.stopPropagation(); onSelectStore(store); }}
                    className="zion-adm-primary whitespace-nowrap rounded-lg bg-[#073B66] px-2.5 py-2 text-[12px] font-semibold text-white transition hover:bg-[#052D50]">Abrir loja <AdminIcon name="arrow" className="ml-1 inline h-3 w-3" /></button></td>
                </tr>
              );
            })}
            {visibleStores.length === 0 ? <tr><td colSpan={10} className="px-4 py-5 text-center text-xs text-[#8e98aa]">Nenhuma loja encontrada neste filtro.</td></tr> : null}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DCE2EB] bg-[#F8FAFD] px-4 py-3 text-xs text-[#475569]">
        <span aria-live="polite">Exibindo {first} a {last} de {formatNumber(filteredStores.length)} lojas</span>
        <nav aria-label="Paginação das lojas" className="flex flex-wrap items-center gap-1.5">
          <button type="button" aria-label="Página anterior" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} className="zion-adm-page-button">‹</button>
          {pages.map(item => typeof item === "number" ? (
            <button key={item} type="button" aria-label={`Página ${item + 1}`} aria-current={currentPage === item ? "page" : undefined} onClick={() => setPage(item)} className="zion-adm-page-button">{item + 1}</button>
          ) : <span key={item} aria-hidden="true" className="px-1">…</span>)}
          <button type="button" aria-label="Próxima página" disabled={currentPage + 1 >= pageCount} onClick={() => setPage(currentPage + 1)} className="zion-adm-page-button">›</button>
        </nav>
        <label className="flex items-center gap-2">Itens por página:
          <select value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setPage(0); }} className="rounded-lg border border-[#DCE2EB] bg-white px-2 py-2 text-[#0C1730]">
            {[5, 10, 20, 50].map(size => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
      </div>
    </section>
  );
}

const WHATSAPP_PIN_RECOVERY_TARGET = {
  organizationId: "fbd4afaa-4958-4663-9234-98589ab322c7",
  storeId: "54fb81f4-92e5-463a-af6c-fc1544ea4b04",
  wabaId: "1642288770859048",
  phoneNumberId: "1322472314288518",
} as const;

function isWhatsappPinRecoveryTargetStore(
  store: Pick<ZionAdminStore, "organizationId" | "id">,
) {
  return (
    store.organizationId === WHATSAPP_PIN_RECOVERY_TARGET.organizationId &&
    store.id === WHATSAPP_PIN_RECOVERY_TARGET.storeId
  );
}

type WhatsappPinRecoveryPhase =
  | "idle"
  | "preparing"
  | "prepared"
  | "authorizing_execute"
  | "executing"
  | "remote_confirmed"
  | "authorizing_materialize"
  | "materializing"
  | "completed"
  | "remote_rejected"
  | "remote_uncertain"
  | "failed";

type WhatsappPinRecoveryAttempt = {
  attemptId: string;
  operationId: string;
  expiresAt: string;
};

function mapWhatsappPinRecoveryError(payload: unknown, status: number) {
  const error =
    payload && typeof payload === "object" && !Array.isArray(payload) &&
    typeof (payload as Record<string, unknown>).error === "string"
      ? String((payload as Record<string, unknown>).error)
      : "";

  switch (error) {
    case "WHATSAPP_PIN_RECOVERY_META_EXECUTION_DISABLED":
      return "A recuperação Meta está desabilitada por configuração.";
    case "WHATSAPP_PIN_RECOVERY_OAUTH_CODE_REQUIRED":
    case "WHATSAPP_PIN_RECOVERY_FRESH_OAUTH_CODE_REQUIRED":
      return "A autorização Meta não foi recebida. Reinicie a autorização.";
    case "WHATSAPP_PIN_RECOVERY_EXPLICIT_CONSENT_REQUIRED":
      return "Confirme o consentimento administrativo antes de preparar a recuperação.";
    case "WHATSAPP_PIN_RECOVERY_REMOTE_RESULT_RETURN_INVALID":
      return "A Meta respondeu, mas o resultado não pôde ser confirmado com segurança.";
    case "WHATSAPP_PIN_RECOVERY_MATERIALIZATION_AUTHORIZATION_INVALID":
      return "A autorização para concluir a integração não corresponde à tentativa preparada.";
    case "WHATSAPP_PIN_RECOVERY_BEGIN_RETURN_INVALID":
      return "A autorização local da recuperação não pôde ser confirmada.";
    default:
      return status === 401 || status === 403
        ? "Sua sessão administrativa não está autorizada para esta recuperação."
        : "Não foi possível concluir a etapa da recuperação. Nenhum PIN foi exibido.";
  }
}

function maskWhatsappRecoveryPhoneNumberId(value: string) {
  return value.length > 8
    ? `${value.slice(0, 4)}••••${value.slice(-4)}`
    : "••••••••";
}

function WhatsappPinRecoverySection({
  canAccess,
  metaExecutionEnabled,
}: {
  canAccess: boolean;
  metaExecutionEnabled: boolean;
}) {
  const [recoveryConsent, setRecoveryConsent] = useState(false);
  const [recoveryPhase, setRecoveryPhase] = useState<WhatsappPinRecoveryPhase>("idle");
  const [recoveryAttempt, setRecoveryAttempt] = useState<WhatsappPinRecoveryAttempt | null>(null);
  const [recoveryCode, setRecoveryCode] = useState("");
  const [recoverySession, setRecoverySession] = useState<MetaEmbeddedSignupSession | null>(null);
  const [recoveryOAuthPurpose, setRecoveryOAuthPurpose] = useState<"execute" | "materialize" | null>(null);
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const recoveryBusyRef = useRef(false);
  const recoveryMountedRef = useRef(true);
  const recoveryOAuthTimerRef = useRef<number | null>(null);
  const recoveryAttemptRef = useRef<WhatsappPinRecoveryAttempt | null>(null);
  const recoveryOAuthSequenceRef = useRef(0);
  const recoveryResumeSequenceRef = useRef(0);
  const recoveryResumeLoadingRef = useRef(false);
  const recoveryOAuthFlowRef = useRef<{
    id: number;
    purpose: "execute" | "materialize";
    code: string;
    session: MetaEmbeddedSignupSession | null;
    status: "authorizing" | "submitting" | "closed";
  } | null>(null);
  const recoveryOAuthCoordinatorRef = useRef<ReturnType<typeof createMetaEmbeddedSignupFlowCoordinator> | null>(null);
  const recoveryMessageListenerRef = useRef<((event: MessageEvent) => void) | null>(null);
  const metaEmbeddedSignupConfig = useMemo(() => getMetaEmbeddedSignupConfig(), []);

  useEffect(() => {
    recoveryAttemptRef.current = recoveryAttempt;
  }, [recoveryAttempt]);

  useEffect(() => {
    if (!canAccess || !metaExecutionEnabled || recoveryAttempt) return;

    const requestId = recoveryResumeSequenceRef.current + 1;
    recoveryResumeSequenceRef.current = requestId;
    recoveryResumeLoadingRef.current = true;
    recoveryBusyRef.current = true;
    void Promise.resolve().then(() => {
      if (
        recoveryMountedRef.current &&
        recoveryResumeLoadingRef.current &&
        recoveryResumeSequenceRef.current === requestId
      ) setRecoveryBusy(true);
    });
    const controller = new AbortController();
    void fetch("/api/zion-admin/whatsapp-pins/recovery", {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (
          !recoveryMountedRef.current ||
          !recoveryResumeLoadingRef.current ||
          recoveryResumeSequenceRef.current !== requestId
        ) return;
        const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
        if (!response.ok || payload?.ok !== true) {
          throw new Error(mapWhatsappPinRecoveryError(payload, response.status));
        }
        if (payload.resumable !== true) return;
        if (
          payload.status !== "remote_confirmed" ||
          typeof payload.attemptId !== "string" ||
          typeof payload.operationId !== "string" ||
          typeof payload.authorizationExpiresAt !== "string" ||
          typeof payload.createdAt !== "string" ||
          typeof payload.remoteResultAt !== "string"
        ) {
          throw new Error("A retomada retornou dados inválidos e foi bloqueada.");
        }
        const target = payload.target;
        if (!target || typeof target !== "object" || Array.isArray(target)) {
          throw new Error("A retomada retornou um alvo inválido e foi bloqueada.");
        }
        const targetRecord = target as Record<string, unknown>;
        if (
          targetRecord.organizationId !== WHATSAPP_PIN_RECOVERY_TARGET.organizationId ||
          targetRecord.storeId !== WHATSAPP_PIN_RECOVERY_TARGET.storeId ||
          targetRecord.wabaId !== WHATSAPP_PIN_RECOVERY_TARGET.wabaId ||
          targetRecord.phoneNumberId !== WHATSAPP_PIN_RECOVERY_TARGET.phoneNumberId
        ) {
          throw new Error("A retomada retornou um alvo divergente e foi bloqueada.");
        }
        setRecoveryAttempt({
          attemptId: payload.attemptId,
          operationId: payload.operationId,
          expiresAt: payload.authorizationExpiresAt,
        });
        setRecoveryPhase("remote_confirmed");
        setRecoveryMessage("Recuperação remota confirmada localizada. Autorize novamente na Meta para materializar.");
      })
      .catch((reason) => {
        if (
          !controller.signal.aborted &&
          recoveryMountedRef.current &&
          recoveryResumeLoadingRef.current &&
          recoveryResumeSequenceRef.current === requestId
        ) {
          setRecoveryError(reason instanceof Error ? reason.message : "Não foi possível consultar a retomada segura.");
        }
      })
      .finally(() => {
        if (
          !recoveryMountedRef.current ||
          recoveryResumeSequenceRef.current !== requestId
        ) return;
        recoveryResumeLoadingRef.current = false;
        recoveryBusyRef.current = false;
        setRecoveryBusy(false);
      });

    return () => {
      recoveryResumeSequenceRef.current += 1;
      recoveryResumeLoadingRef.current = false;
      controller.abort();
    };
  }, [canAccess, metaExecutionEnabled, recoveryAttempt]);

  const removeRecoveryMessageListener = useCallback(() => {
    const listener = recoveryMessageListenerRef.current;
    if (!listener || typeof window === "undefined") return;
    window.removeEventListener("message", listener);
    recoveryMessageListenerRef.current = null;
  }, []);

  const handleRecoveryEmbeddedSignupMessage = useCallback((flowId: number, event: MessageEvent) => {
    const flow = recoveryOAuthFlowRef.current;
    if (!flow || !isMetaEmbeddedSignupFlowActive({ expectedFlowId: flowId, currentFlowId: flow.id, status: flow.status })) return;
    recoveryOAuthCoordinatorRef.current?.acceptMessage(event);

    const diagnostic = classifyMetaEmbeddedSignupMessage(event);
    if (diagnostic === "origin_rejected") {
      setRecoveryMessage("Evento Meta rejeitado por origem não autorizada.");
      return;
    }
    if (diagnostic === "ignored_message") return;
    if (diagnostic === "other_event") {
      setRecoveryMessage("Evento Meta recebido; aguardando FINISH validado.");
      return;
    }
    if (diagnostic === "cancelled" || isMetaEmbeddedSignupCancellation(event)) {
      flow.status = "closed";
      if (recoveryOAuthTimerRef.current !== null) window.clearTimeout(recoveryOAuthTimerRef.current);
      recoveryOAuthFlowRef.current = null;
      recoveryOAuthCoordinatorRef.current?.close();
      recoveryOAuthCoordinatorRef.current = null;
      removeRecoveryMessageListener();
      setRecoveryCode("");
      setRecoverySession(null);
      setRecoveryOAuthPurpose(null);
      setRecoveryPhase(recoveryAttemptRef.current ? "prepared" : "idle");
      setRecoveryMessage("A autorização Meta foi cancelada antes da conclusão.");
      return;
    }
    if (diagnostic === "finish_missing_context" || diagnostic === "finish_missing_ids") {
      setRecoveryMessage("FINISH recebido sem contexto Meta completo; aguardando confirmação válida.");
      return;
    }

    const session = extractMetaEmbeddedSignupSession(event);
    if (!session) {
      setRecoveryMessage("FINISH Meta rejeitado por formato ou identificadores inválidos.");
      return;
    }
    if (
      session.whatsappBusinessAccountId !== WHATSAPP_PIN_RECOVERY_TARGET.wabaId ||
      session.phoneNumberId !== WHATSAPP_PIN_RECOVERY_TARGET.phoneNumberId
    ) {
      setRecoverySession(null);
      setRecoveryMessage("FINISH Meta rejeitado: WABA ou Phone ID não corresponde ao alvo autorizado.");
      return;
    }

    flow.session = session;
    setRecoverySession(session);
    setRecoveryMessage("Contexto Meta FINISH recebido. Aguardando o código OAuth seguro.");
  }, [removeRecoveryMessageListener]);

  const ensureRecoveryMessageListener = useCallback((flowId: number) => {
    if (typeof window === "undefined" || recoveryMessageListenerRef.current) return;
    const listener = (event: MessageEvent) => handleRecoveryEmbeddedSignupMessage(flowId, event);
    recoveryMessageListenerRef.current = listener;
    window.addEventListener("message", listener);
  }, [handleRecoveryEmbeddedSignupMessage]);

  useEffect(() => {
    return () => {
      recoveryMountedRef.current = false;
      if (recoveryOAuthTimerRef.current !== null) window.clearTimeout(recoveryOAuthTimerRef.current);
      recoveryOAuthFlowRef.current = null;
      recoveryOAuthCoordinatorRef.current = null;
      removeRecoveryMessageListener();
    };
  }, [removeRecoveryMessageListener]);

  const runRecoveryAction = useCallback(async (action: "execute" | "materialize", oauthCode: string) => {
    if (!recoveryAttempt || recoveryBusyRef.current || !oauthCode) return;

    recoveryBusyRef.current = true;
    setRecoveryBusy(true);
    setRecoveryError(null);
    setRecoveryMessage(action === "execute" ? "Executando a autorização remota..." : "Materializando a integração confirmada...");
    setRecoveryPhase(action === "execute" ? "executing" : "materializing");

    try {
      const response = await fetch("/api/zion-admin/whatsapp-pins/recovery", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        cache: "no-store",
        body: JSON.stringify({
          action,
          attemptId: recoveryAttempt.attemptId,
          operationId: recoveryAttempt.operationId,
          oauthCode,
        }),
      });
      const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
      const status = typeof payload?.status === "string" ? payload.status : "";

      if (action === "execute" && status === "remote_uncertain") {
        setRecoveryPhase("remote_uncertain");
        setRecoveryMessage("O resultado remoto ficou incerto. Não repita a operação automaticamente.");
        return;
      }
      if (action === "execute" && status === "remote_rejected") {
        setRecoveryPhase("remote_rejected");
        setRecoveryMessage("A Meta rejeitou a operação de recuperação.");
        return;
      }
      if (action === "execute" && response.ok && status === "remote_confirmed") {
        setRecoveryPhase("remote_confirmed");
        setRecoveryMessage("A Meta confirmou a operação. É necessária uma nova autorização para materializar.");
        return;
      }
      if (action === "materialize" && response.ok && status === "completed") {
        setRecoveryPhase("completed");
        setRecoveryMessage("Recuperação concluída e integração materializada pelo backend.");
        return;
      }

      throw new Error(mapWhatsappPinRecoveryError(payload, response.status));
    } catch (reason) {
      setRecoveryPhase("failed");
      setRecoveryError(reason instanceof Error ? reason.message : "Não foi possível concluir a recuperação.");
    } finally {
      setRecoveryCode("");
      setRecoverySession(null);
      setRecoveryOAuthPurpose(null);
      recoveryBusyRef.current = false;
      setRecoveryBusy(false);
      if (recoveryOAuthTimerRef.current !== null) {
        window.clearTimeout(recoveryOAuthTimerRef.current);
        recoveryOAuthTimerRef.current = null;
      }
      recoveryOAuthFlowRef.current = null;
      recoveryOAuthCoordinatorRef.current?.close();
      recoveryOAuthCoordinatorRef.current = null;
      removeRecoveryMessageListener();
    }
  }, [recoveryAttempt, removeRecoveryMessageListener]);

  useEffect(() => {
    const flow = recoveryOAuthFlowRef.current;
    if (
      !flow ||
      flow.status !== "authorizing" ||
      !recoveryCode ||
      !recoverySession ||
      !recoveryOAuthPurpose ||
      flow.code !== recoveryCode ||
      flow.session !== recoverySession ||
      flow.purpose !== recoveryOAuthPurpose ||
      recoveryBusyRef.current
    ) return;
    flow.status = "submitting";
    recoveryOAuthCoordinatorRef.current?.markSubmitting();
    void runRecoveryAction(recoveryOAuthPurpose, recoveryCode);
  }, [recoveryCode, recoveryOAuthPurpose, recoverySession, runRecoveryAction]);

  async function startRecoveryOAuth(purpose: "execute" | "materialize") {
    if (
      !metaExecutionEnabled ||
      !recoveryAttempt ||
      recoveryBusyRef.current ||
      (purpose === "execute" && recoveryPhase !== "prepared") ||
      (purpose === "materialize" && recoveryPhase !== "remote_confirmed")
    ) return;

    setRecoveryError(null);
    setRecoveryMessage("Carregando a autorização oficial da Meta...");
    setRecoveryCode("");
    setRecoverySession(null);
    setRecoveryOAuthPurpose(purpose);
    setRecoveryPhase(purpose === "execute" ? "authorizing_execute" : "authorizing_materialize");
    const flowId = recoveryOAuthSequenceRef.current + 1;
    recoveryOAuthSequenceRef.current = flowId;
    recoveryOAuthFlowRef.current = {
      id: flowId,
      purpose,
      code: "",
      session: null,
      status: "authorizing",
    };
    recoveryOAuthCoordinatorRef.current = createMetaEmbeddedSignupFlowCoordinator({
      wabaId: WHATSAPP_PIN_RECOVERY_TARGET.wabaId,
      phoneNumberId: WHATSAPP_PIN_RECOVERY_TARGET.phoneNumberId,
    });
    ensureRecoveryMessageListener(flowId);

    try {
      await ensureFacebookSdkLoaded(metaEmbeddedSignupConfig.appId);
      if (!window.FB?.login) throw new Error("FACEBOOK_SDK_LOGIN_UNAVAILABLE");

      window.FB.login(
        (response: FacebookLoginResponse) => {
          const flow = recoveryOAuthFlowRef.current;
          if (!flow || !isMetaEmbeddedSignupFlowActive({ expectedFlowId: flowId, currentFlowId: flow.id, status: flow.status })) return;
          const code = typeof response.authResponse?.code === "string"
            ? response.authResponse.code.trim()
            : "";
          if (!code) {
            flow.status = "closed";
            recoveryOAuthFlowRef.current = null;
            removeRecoveryMessageListener();
            setRecoveryCode("");
            setRecoverySession(null);
            setRecoveryOAuthPurpose(null);
            setRecoveryPhase(recoveryAttemptRef.current ? "prepared" : "idle");
            setRecoveryError("A autorização Meta foi cancelada ou não retornou código.");
            return;
          }
          if (!recoveryOAuthCoordinatorRef.current?.acceptOAuthCode(code)) return;
          flow.code = code;
          setRecoveryCode(code);
          setRecoveryMessage("Código OAuth recebido em memória. Aguardando o FINISH validado da Meta.");
        },
        {
          config_id: metaEmbeddedSignupConfig.configId,
          response_type: "code",
          override_default_response_type: true,
          extras: {
            version: "v4",
            featureType: "whatsapp_business_app_onboarding",
            sessionInfoVersion: "3",
          },
        },
      );

      if (recoveryOAuthTimerRef.current !== null) window.clearTimeout(recoveryOAuthTimerRef.current);
      recoveryOAuthTimerRef.current = window.setTimeout(() => {
        const flow = recoveryOAuthFlowRef.current;
        if (!recoveryMountedRef.current || recoveryBusyRef.current || !flow || !isMetaEmbeddedSignupFlowActive({ expectedFlowId: flowId, currentFlowId: flow.id, status: flow.status })) return;
        flow.status = "closed";
        recoveryOAuthFlowRef.current = null;
        removeRecoveryMessageListener();
        setRecoveryCode("");
        setRecoverySession(null);
        setRecoveryOAuthPurpose(null);
        setRecoveryPhase(recoveryAttemptRef.current ? "prepared" : "idle");
        setRecoveryError("O tempo seguro para receber código e contexto Meta terminou. A janela não foi classificada como fechada.");
      }, 4 * 60_000);
    } catch {
      const flow = recoveryOAuthFlowRef.current;
      if (!flow || flow.id !== flowId) return;
      flow.status = "closed";
      recoveryOAuthFlowRef.current = null;
      removeRecoveryMessageListener();
      setRecoveryCode("");
      setRecoverySession(null);
      setRecoveryOAuthPurpose(null);
      setRecoveryPhase(recoveryAttemptRef.current ? "prepared" : "idle");
      setRecoveryError("Não foi possível iniciar a autorização oficial da Meta.");
    }
  }

  async function prepareRecovery() {
    if (!metaExecutionEnabled || !recoveryConsent || recoveryBusyRef.current) return;

    recoveryResumeSequenceRef.current += 1;
    recoveryResumeLoadingRef.current = false;
    recoveryBusyRef.current = true;
    setRecoveryBusy(true);
    setRecoveryPhase("preparing");
    setRecoveryError(null);
    setRecoveryMessage("Preparando a tentativa administrativa...");

    try {
      const response = await fetch("/api/zion-admin/whatsapp-pins/recovery", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        cache: "no-store",
        body: JSON.stringify({
          action: "prepare",
          consent: true,
          target: WHATSAPP_PIN_RECOVERY_TARGET,
        }),
      });
      const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
      if (
        !response.ok ||
        payload?.ok !== true ||
        typeof payload.attemptId !== "string" ||
        typeof payload.operationId !== "string" ||
        typeof payload.expiresAt !== "string"
      ) {
        throw new Error(mapWhatsappPinRecoveryError(payload, response.status));
      }

      setRecoveryAttempt({
        attemptId: payload.attemptId,
        operationId: payload.operationId,
        expiresAt: payload.expiresAt,
      });
      setRecoveryPhase("prepared");
      setRecoveryMessage("Tentativa preparada. Use uma nova autorização oficial da Meta para continuar.");
    } catch (reason) {
      setRecoveryPhase("failed");
      setRecoveryError(reason instanceof Error ? reason.message : "Não foi possível preparar a recuperação.");
    } finally {
      recoveryBusyRef.current = false;
      setRecoveryBusy(false);
    }
  }

  if (!canAccess) {
    return (
      <p className="mt-3 text-xs leading-5 text-amber-100">
        Recuperação indisponível: a permissão administrativa necessária não está presente.
      </p>
    );
  }

  return (
    <section className="mt-4 w-full min-w-0 rounded-2xl border border-amber-400/20 bg-amber-500/[0.06] p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="text-xs font-semibold uppercase tracking-[0.24em] text-amber-200/70">
            Recuperação controlada
          </div>
          <h2 className="mt-1 text-sm font-semibold text-zinc-100">
            Recuperar conexão existente
          </h2>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-zinc-400">
            A Meta registra este telefone, mas ele ainda não está vinculado à integração do ZION.
            Esta operação nunca exibe o PIN original.
          </p>
        </div>
        <span className="w-fit rounded-full border border-amber-400/20 bg-zinc-950/50 px-3 py-1 text-xs text-amber-100">
          {metaExecutionEnabled ? "Disponibilidade controlada" : "Bloqueada por padrão"}
        </span>
      </div>

      <div className="mt-3 grid gap-2 text-xs text-zinc-300 sm:grid-cols-2">
        <div className="rounded-xl border border-white/10 bg-zinc-950/40 p-3">
          <div className="text-zinc-500">WABA autorizada</div>
          <code className="mt-1 block text-zinc-200">{WHATSAPP_PIN_RECOVERY_TARGET.wabaId}</code>
        </div>
        <div className="rounded-xl border border-white/10 bg-zinc-950/40 p-3">
          <div className="text-zinc-500">Phone ID autorizado</div>
          <code className="mt-1 block text-zinc-200">
            {maskWhatsappRecoveryPhoneNumberId(WHATSAPP_PIN_RECOVERY_TARGET.phoneNumberId)}
          </code>
        </div>
      </div>

      <ol className="mt-3 flex min-w-0 flex-col gap-2 text-xs text-zinc-400">
        {[
          ["1", "Preparar", "consentimento e autorização local"],
          ["2", "Autorizar na Meta", "novo OAuth, sem reutilizar código"],
          ["3", "Executar", "operação remota com resultado explícito"],
          ["4", "Materializar", "somente após confirmação remota"],
        ].map(([number, title, description]) => (
          <li key={number} className="min-w-0 rounded-xl border border-white/10 bg-zinc-950/40 p-3">
            <span className="font-semibold text-zinc-200">{number}. {title}</span>
            <span className="mt-1 block leading-5">{description}</span>
          </li>
        ))}
      </ol>

      {metaExecutionEnabled ? (
        <div className="mt-3 rounded-xl border border-white/10 bg-zinc-950/40 p-3">
          <label className="flex items-start gap-2 text-xs leading-5 text-zinc-300">
            <input
              type="checkbox"
              checked={recoveryConsent}
              disabled={recoveryBusy || recoveryAttempt !== null}
              onChange={(event) => setRecoveryConsent(event.target.checked)}
              className="mt-1 accent-amber-400"
            />
            <span>
              Confirmo que esta é uma operação administrativa explícita para a loja Meta autorizada e
              que a execução externa só poderá ocorrer após nova autorização na Meta.
            </span>
          </label>

          <div className="mt-3 flex flex-wrap gap-2">
            {!recoveryAttempt ? (
              <button
                type="button"
                disabled={!recoveryConsent || recoveryPhase === "preparing" || recoveryBusy}
                onClick={() => void prepareRecovery()}
                className="rounded-lg bg-amber-300 px-3 py-2 text-xs font-semibold text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {recoveryPhase === "preparing" ? "Preparando..." : "Preparar recuperação"}
              </button>
            ) : null}

            {recoveryPhase === "prepared" ? (
              <button
                type="button"
                disabled={recoveryBusy}
                onClick={() => void startRecoveryOAuth("execute")}
                className="rounded-lg bg-[#56C7D8] px-3 py-2 text-xs font-semibold text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Autorizar na Meta e executar
              </button>
            ) : null}

            {recoveryPhase === "remote_confirmed" ? (
              <button
                type="button"
                disabled={recoveryBusy}
                onClick={() => void startRecoveryOAuth("materialize")}
                className="rounded-lg bg-emerald-300 px-3 py-2 text-xs font-semibold text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Autorizar novamente e materializar
              </button>
            ) : null}
          </div>

          {recoveryAttempt ? (
            <div className="mt-2 text-[11px] text-zinc-500">
              Tentativa preparada. A validade é controlada pelo backend; não reutilize esta operação em outra sessão.
            </div>
          ) : null}
        </div>
      ) : null}

      {recoveryMessage ? (
        <div className="mt-3 rounded-xl border border-blue-400/20 bg-blue-400/10 p-3 text-xs leading-5 text-blue-100">
          {recoveryMessage}
        </div>
      ) : null}
      {recoveryError ? (
        <div className="mt-3 rounded-xl border border-red-400/20 bg-red-400/10 p-3 text-xs leading-5 text-red-100">
          {recoveryError}
        </div>
      ) : null}

      <div className="mt-3 rounded-xl border border-amber-400/20 bg-amber-400/10 p-3 text-xs leading-5 text-amber-100">
        {metaExecutionEnabled
          ? "A autorização usa o mecanismo Embedded Signup compartilhado com o onboarding. O backend valida o alvo, a sessão, a tentativa e o código antes de qualquer operação externa."
          : "A execução Meta está desabilitada por configuração. Nenhuma operação, chamada OAuth ou chamada externa está disponível neste painel."}
      </div>
    </section>
  );
}

function WhatsappPinsSection({
  canAccess,
  metaExecutionEnabled,
  rotationEnabled,
  rotationExecutionEnabled,
  organizationId,
  storeId,
  compact = false,
}: {
  canAccess: boolean;
  metaExecutionEnabled: boolean;
  rotationEnabled: boolean;
  rotationExecutionEnabled: boolean;
  organizationId: string;
  storeId: string;
  compact?: boolean;
}) {
  const [pins, setPins] = useState<ZionAdminWhatsappPin[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revealedPins, setRevealedPins] = useState<Record<string, string>>({});
  const [revealBusyId, setRevealBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!canAccess || loaded) return;

    const controller = new AbortController();
    void fetch(
      `/api/zion-admin/whatsapp-pins?organization_id=${encodeURIComponent(organizationId)}&store_id=${encodeURIComponent(storeId)}`,
      {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
      },
    )
      .then(async (response) => {
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload?.ok || !Array.isArray(payload.pins)) {
          throw new Error(payload?.message || "Nao foi possivel carregar os PINs.");
        }
        setPins(payload.pins as ZionAdminWhatsappPin[]);
        setLoaded(true);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : "Nao foi possivel carregar os PINs.");
        }
      })
      .finally(() => {
        // The loaded/error state determines the terminal UI state.
      });

    return () => controller.abort();
  }, [canAccess, loaded, organizationId, storeId]);

  useEffect(() => {
    const timers = Object.keys(revealedPins).map((secretId) =>
      window.setTimeout(() => {
        setRevealedPins((current) => {
          const next = { ...current };
          delete next[secretId];
          return next;
        });
      }, 15_000),
    );

    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [revealedPins]);

  async function revealPin(pin: ZionAdminWhatsappPin) {
    if (!pin.can_reveal || pin.secret_status === "pending" || revealBusyId) return;

    setRevealBusyId(pin.secret_id);
    setError(null);

    try {
      const response = await fetch("/api/zion-admin/whatsapp-pins/reveal", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        cache: "no-store",
        body: JSON.stringify({
          secretId: pin.secret_id,
          organizationId: pin.organization_id,
          storeId: pin.store_id,
        }),
      });
      const payload = await response.json().catch(() => null);

      if (!response.ok || !payload?.ok || typeof payload.pin !== "string") {
        throw new Error(payload?.message || "Nao foi possivel revelar este PIN.");
      }

      setRevealedPins((current) => ({ ...current, [pin.secret_id]: payload.pin }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Nao foi possivel revelar este PIN.");
    } finally {
      setRevealBusyId(null);
    }
  }

  const [historyOpen, setHistoryOpen] = useState(false);
  if (!canAccess) {
    // Mantem o espaco do card sem consultar, revelar ou modificar segredos.
    // A API continua exigindo manage_whatsapp_pins, independentemente da UI.
    return compact ? (
      <section className="zion-adm-action-card zion-adm-action-row zion-adm-action-pin min-w-0 rounded-xl border border-[#29313b] bg-[#10141b] p-3 text-zinc-300">
        <div className="zion-adm-action-heading flex items-start gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-400/10 text-amber-300">
            <AdminIcon name="key" className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h4 className="text-[12px] font-semibold text-zinc-100">PIN do WhatsApp</h4>
            <p className="mt-0.5 text-[10px] leading-4 text-[#8e98aa]">Gerencie o PIN para verificação na Meta.</p>
          </div>
        </div>
        <div className="zion-adm-action-metrics grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <DetailItem label="Status" value="Acesso restrito" />
          <DetailItem label="Telefone" value="Indisponível" />
        </div>
        <p className="zion-adm-action-notice mt-2 text-[10px] leading-4 text-[#8e98aa]">
          A consulta e a revelação exigem autorização administrativa para PINs.
        </p>
        <div className="zion-adm-pin-buttons flex gap-1.5">
          <button type="button" disabled className="min-w-0 flex-1 rounded-lg bg-[#56C7D8] px-2 py-2 text-[10px] font-semibold text-[#09212a] opacity-50">
            Revelar PIN
          </button>
          <button type="button" disabled className="min-w-0 flex-1 rounded-lg border border-[#397788] bg-[#132d37] px-2 py-2 text-[10px] font-semibold text-[#a6eef3] opacity-50">
            Histórico de PINs
          </button>
        </div>
      </section>
    ) : (
      <section className="rounded-2xl border border-cyan-400/20 bg-cyan-500/[0.06] p-4">
        <h2 className="text-lg font-semibold text-zinc-100">PINs do WhatsApp</h2>
        <p className="mt-2 text-xs leading-5 text-zinc-400">
          A consulta e a revelação exigem autorização administrativa para PINs.
        </p>
      </section>
    );
  }

  const loading = !loaded && !error;
  const currentPin = pins.find((pin) => pin.secret_status === "active") ?? pins[0] ?? null;

  if (compact) {
    const revealed = currentPin ? revealedPins[currentPin.secret_id] : null;
    return (
      <section className="zion-adm-action-card zion-adm-action-row zion-adm-action-pin min-w-0 rounded-xl border border-[#29313b] bg-[#10141b] p-3 text-zinc-300">
        <div className="zion-adm-action-heading flex items-start gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-400/10 text-amber-300"><AdminIcon name="key" className="h-5 w-5" /></span>
          <div className="min-w-0"><h4 className="text-[12px] font-semibold text-zinc-100">PIN do WhatsApp</h4><p className="mt-0.5 text-[10px] leading-4 text-[#8e98aa]">Gerencie o PIN para verificação na Meta.</p></div>
        </div>
        <div className="zion-adm-action-metrics grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <DetailItem label="Status" value={loading ? "Carregando" : currentPin ? currentPin.secret_status : "Sem PIN"} />
          <DetailItem label="Telefone" value={currentPin?.phone_number_id_masked || "Indisponível"} />
        </div>
        {error ? <p role="alert" className="zion-adm-action-notice mt-2 text-[10px] text-red-200">{error}</p> : null}
        {revealed ? <div className="zion-adm-action-notice mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/[0.07] px-2 py-1.5"><span className="text-[10px] text-amber-200">PIN revelado por 15 segundos</span><code className="text-sm tracking-widest text-white">{revealed}</code></div> : null}
        <div className="zion-adm-pin-controls min-w-0">
        <div className="zion-adm-pin-buttons flex gap-1.5">
          <button type="button" disabled={!currentPin || currentPin.secret_status === "pending" || !currentPin.can_reveal || revealBusyId !== null}
            onClick={() => currentPin && (revealed ? setRevealedPins((current) => { const next = { ...current }; delete next[currentPin.secret_id]; return next; }) : void revealPin(currentPin))}
            className="min-w-0 flex-1 rounded-lg bg-[#56C7D8] px-2 py-2 text-[10px] font-semibold text-[#09212a] hover:bg-[#84E0E8] disabled:cursor-not-allowed disabled:opacity-50">
            {revealed ? "Ocultar PIN" : revealBusyId ? "Revelando..." : "Revelar PIN"}
          </button>
          <button type="button" aria-expanded={historyOpen} onClick={() => setHistoryOpen((value) => !value)}
            className="min-w-0 flex-1 rounded-lg border border-[#397788] bg-[#132d37] px-2 py-2 text-[10px] font-semibold text-[#a6eef3] hover:bg-[#1c4350]">Histórico de PINs</button>
        </div>
        {historyOpen ? <div className="mt-2 max-h-52 space-y-2 overflow-y-auto rounded-lg border border-[#26343d] p-2">
          {pins.length === 0 ? <p className="text-[10px] text-[#8e98aa]">Nenhum registro encontrado.</p> : pins.map((pin) =>
            <div key={pin.secret_id} className="rounded-lg border border-[#26343d] bg-[#0b1218] p-2 text-[10px]">
              <p className="font-semibold text-zinc-200">{pin.secret_status} · {pin.phone_number_id_masked}</p>
              {pin.secret_status === "invalidated" ? <p className="text-amber-200">PIN invalidado localmente; validade na Meta não confirmada.</p> : null}
              {revealedPins[pin.secret_id] ? <code className="block py-1 tracking-widest text-white">{revealedPins[pin.secret_id]}</code> : null}
              <button type="button" disabled={!pin.can_reveal || pin.secret_status === "pending" || revealBusyId !== null}
                onClick={() => void revealPin(pin)} className="mt-1 rounded-md border border-[#397788] px-2 py-1 text-[#a6eef3] disabled:opacity-50">Revelar PIN</button>
            </div>)}
        </div> : null}
        <ZionAdminPinRotationControls
          canAccess={canAccess}
          rotationEnabled={rotationEnabled}
          executionEnabled={rotationExecutionEnabled}
          organizationId={organizationId}
          storeId={storeId}
          activeSecretId={currentPin?.secret_status === "active" ? currentPin.secret_id : null}
          onCompleted={() => { setRevealedPins({}); setLoaded(false); }}
        />
        </div>
      </section>
    );
  }

  return (
    <>
    <section className="rounded-2xl border border-cyan-400/20 bg-cyan-500/[0.06] p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="text-xs font-semibold uppercase tracking-[0.24em] text-cyan-200/70">
            Segurança operacional
          </div>
          <h2 className="mt-1 text-lg font-semibold text-zinc-100">PINs</h2>
          <p className="mt-1 text-xs leading-5 text-zinc-400">
            Segredos armazenados para a verificação em duas etapas do WhatsApp.
          </p>
        </div>
        <span className="w-fit rounded-full border border-white/10 bg-zinc-950/50 px-3 py-1 text-xs text-zinc-400">
          {loading ? "Carregando..." : `${formatNumber(pins.length)} PIN(s)`}
        </span>
      </div>

      {error ? (
        <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-100">
          {error}
        </div>
      ) : null}

      {!loading && !error && pins.length === 0 ? (
        <div className="mt-3 rounded-xl border border-dashed border-white/10 p-4 text-sm text-zinc-500">
          Nenhum PIN armazenado foi encontrado.
        </div>
      ) : null}

      <div className="mt-3 space-y-2">
        {pins.map((pin) => {
          const revealed = revealedPins[pin.secret_id];
          const invalidated = pin.secret_status === "invalidated";
          const pending = pin.secret_status === "pending";

          return (
            <div
              key={pin.secret_id}
              className="rounded-xl border border-white/10 bg-zinc-950/50 p-3"
            >
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-zinc-100">{pin.store_name}</span>
                    <span
                      className={[
                        "rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase",
                        invalidated
                          ? "border-amber-400/30 bg-amber-400/10 text-amber-200"
                          : pending
                            ? "border-zinc-500/30 bg-zinc-500/10 text-zinc-300"
                            : "border-emerald-400/30 bg-emerald-400/10 text-emerald-200",
                      ].join(" ")}
                    >
                      {pin.secret_status}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-zinc-500">
                    Telefone: {pin.phone_number_id_masked}
                  </div>
                  {invalidated ? (
                    <div className="mt-2 text-xs leading-5 text-amber-200">
                      PIN historico invalidado. Sua validade atual na Meta nao esta confirmada.
                    </div>
                  ) : null}
                </div>

                <div className="flex items-center gap-2">
                  <code className="min-w-[92px] rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-center text-sm tracking-[0.28em] text-zinc-200">
                    {revealed || "••••••"}
                  </code>
                  {revealed ? (
                    <button
                      type="button"
                      onClick={() =>
                        setRevealedPins((current) => {
                          const next = { ...current };
                          delete next[pin.secret_id];
                          return next;
                        })
                      }
                      className="rounded-lg border border-white/10 px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/[0.08]"
                    >
                      Ocultar PIN
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={pending || !pin.can_reveal || revealBusyId !== null}
                      onClick={() => void revealPin(pin)}
                      className="rounded-lg bg-[#56C7D8] px-3 py-2 text-xs font-semibold text-zinc-950 hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {revealBusyId === pin.secret_id ? "Revelando..." : "Revelar PIN"}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {!compact ? (
        <details className="mt-3 rounded-xl border border-white/10 bg-zinc-950/30 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-cyan-200">Histórico e recuperação</summary>
          <WhatsappPinRecoverySection
            canAccess={canAccess}
            metaExecutionEnabled={metaExecutionEnabled}
          />
        </details>
      ) : null}
    </section>
    </>
  );
}

export default function ZionAdminDashboardClient({
  adminRole,
  canManageWhatsappPins,
  whatsappPinRecoveryMetaEnabled,
  whatsappPinRotationEnabled,
  whatsappPinRotationExecutionEnabled,
  initialData,
  initialError,
}: Props) {
  const router = useRouter();
  const [selectedStore, setSelectedStore] = useState<ZionAdminStore | null>(
    null,
  );
  const [activeGlobalSection, setActiveGlobalSection] = useState<
    "overview" | "costs" | "alerts" | "stores" | "comparisons" | "intelligence" | "agenda"
  >("overview");
  const [activeSearch, setActiveSearch] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuButton = useRef<HTMLButtonElement>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isCreateAccountOpen, setIsCreateAccountOpen] = useState(false);
  const [isCreatingAccount, setIsCreatingAccount] = useState(false);
  const [createAccountError, setCreateAccountError] = useState<string | null>(null);
  const [createAccountSuccess, setCreateAccountSuccess] = useState<{
    email: string;
    membershipRole: string;
  } | null>(null);
  const [resendBusyStoreId, setResendBusyStoreId] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const [resendSuccess, setResendSuccess] = useState<string | null>(null);
  const [accessBusyMembershipId, setAccessBusyMembershipId] = useState<string | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [accessSuccess, setAccessSuccess] = useState<string | null>(null);
  const [storeBusyId, setStoreBusyId] = useState<string | null>(null);
  const [storeActionError, setStoreActionError] = useState<string | null>(null);
  const [storeActionSuccess, setStoreActionSuccess] = useState<string | null>(null);
  const [data, setData] = useState<ZionAdminOverview | null>(initialData);
  const [overviewError, setOverviewError] = useState<string | null>(initialError);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function refreshOverview() {
      try {
        const response = await fetch("/api/zion-admin/overview", {
          method: "GET",
          credentials: "include",
          cache: "no-store",
          signal: controller.signal,
        });

        const payload = await response.json().catch(() => null);

        if (!response.ok || !payload || !Array.isArray(payload.stores)) {
          throw new Error(
            payload?.error || "Não foi possível atualizar os dados internos do ZION.",
          );
        }

        if (!active) {
          return;
        }

        const nextData = payload as ZionAdminOverview;

        setData(nextData);
        setOverviewError(null);

        setSelectedStore((current) => {
          if (!current) {
            return null;
          }

          return nextData.stores.find((store) => store.id === current.id) ?? null;
        });
      } catch (error) {
        if (!active || controller.signal.aborted) {
          return;
        }

        console.error(
          "[ZionAdminDashboardClient] overview refresh error:",
          error,
        );

        setOverviewError(
          error instanceof Error
            ? error.message
            : "Não foi possível atualizar os dados internos do ZION.",
        );
      }
    }

    void refreshOverview();

    return () => {
      active = false;
      controller.abort();
    };
  }, [initialData, initialError]);

  const stores = data?.stores ?? [];
  const activeStores = stores.filter(isStoreActive);
  const integrityOrphanStores = data?.integrity?.orphanStores ?? [];

  const countErrors = data?.countErrors ?? {};
  const hasCountErrors = Object.values(countErrors).some(Boolean);

  const globalAiRunsAvailability = getGlobalAiAvailability(data, "runs");
  const storesWithProblems = stores.filter(
    (store) => store.operationalHealth?.state === "broken" || store.integrity?.state === "broken",
  ).length;
  const storesWithBlockedConfiguration = stores.filter(
    (store) => store.settingsReadiness?.overall === "blocked",
  ).length;
  const canManageAccounts = useMemo(() => {
    const normalized = String(adminRole || "").trim().toLowerCase();
    return normalized === "owner" || normalized === "admin" || normalized === "super_admin";
  }, [adminRole]);

  async function handleSignOut() {
    if (isSigningOut) return;

    setIsSigningOut(true);

    try {
      await supabase.auth.signOut();
    } catch (error) {
      console.error("[ZionAdminDashboardClient] signOut error:", error);
    } finally {
      if (typeof window !== "undefined") {
        const loginUrl = `${window.location.origin}/zion-admin/login`;
        window.location.replace(loginUrl);
        window.setTimeout(() => {
          window.location.assign(loginUrl);
        }, 50);
      } else {
        router.replace("/zion-admin/login");
        router.refresh();
      }
    }
  }

  async function handleCreateAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateAccountError(null);
    setCreateAccountSuccess(null);

    const form = event.currentTarget;
    const email = normalizeEmail(form.dataset.email || "");
    const storeName = String(form.dataset.storeName || "").trim();
    const responsibleName = String(form.dataset.responsibleName || "").trim();

    if (!email) {
      setCreateAccountError("Preencha o e-mail da nova conta.");
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setCreateAccountError("Digite um e-mail válido.");
      return;
    }

    if (!storeName) {
      setCreateAccountError("Preencha o nome da loja.");
      return;
    }

    if (!responsibleName) {
      setCreateAccountError("Preencha o nome do responsável.");
      return;
    }

    setIsCreatingAccount(true);

    try {
      const response = await fetch("/api/zion-admin/accounts/create", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          email,
          storeName,
          responsibleName,
        }),
      });

      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(payload?.error || "Não foi possível criar a conta.");
      }

      setCreateAccountSuccess({
        email,
        membershipRole: String(payload?.membershipRole || DEFAULT_ADMIN_ACCOUNT_PROVISIONING.membershipRole),
      });

      router.refresh();
    } catch (error: unknown) {
      const message =
        error &&
        typeof error === "object" &&
        "message" in error &&
        typeof (error as { message?: unknown }).message === "string"
          ? (error as { message: string }).message
          : "Não foi possível criar a conta.";

      setCreateAccountError(message);
    } finally {
      setIsCreatingAccount(false);
    }
  }

  async function handleResendFirstAccess(store: ZionAdminStore) {
    if (!store.id) {
      return;
    }

    setResendBusyStoreId(store.id);
    setResendError(null);
    setResendSuccess(null);

    try {
      const response = await fetch("/api/zion-admin/accounts/resend-first-access", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          storeId: store.id,
        }),
      });
      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(payload?.error || "Nao foi possivel reenviar o link.");
      }

      setResendSuccess("Novo link enviado com sucesso.");
      router.refresh();
    } catch (error: unknown) {
      setResendError(
        error &&
          typeof error === "object" &&
          "message" in error &&
          typeof (error as { message?: unknown }).message === "string"
          ? (error as { message: string }).message
          : "Nao foi possivel reenviar o link.",
      );
    } finally {
      setResendBusyStoreId(null);
    }
  }

  async function handleToggleAccountAccess(store: ZionAdminStore) {
    const membershipId = store.accountAccess?.membershipId ?? null;
    const action =
      store.accountAccess?.accessState === "active"
        ? "block"
        : store.accountAccess?.accessState === "blocked"
          ? "reactivate"
          : null;

    if (!membershipId || !action) {
      return;
    }

    setAccessBusyMembershipId(membershipId);
    setAccessError(null);
    setAccessSuccess(null);

    try {
      const response = await fetch("/api/zion-admin/accounts/access-state", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          membershipId,
          action,
        }),
      });
      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(payload?.error || "Nao foi possivel atualizar o acesso.");
      }

      setAccessSuccess(
        action === "block"
          ? "Acesso bloqueado com sucesso."
          : "Acesso reativado com sucesso.",
      );
      router.refresh();
    } catch (error: unknown) {
      setAccessError(
        error &&
          typeof error === "object" &&
          "message" in error &&
          typeof (error as { message?: unknown }).message === "string"
          ? (error as { message: string }).message
          : "Nao foi possivel atualizar o acesso.",
      );
    } finally {
      setAccessBusyMembershipId(null);
    }
  }

  async function handleToggleStoreSubscription(store: ZionAdminStore) {
    const action = getStoreSubscriptionAction(store);

    if (!store.id || !action) {
      return;
    }

    setStoreBusyId(store.id);
    setStoreActionError(null);
    setStoreActionSuccess(null);

    try {
      const response = await fetch("/api/zion-admin/stores/subscription-state", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          storeId: store.id,
          action,
        }),
      });
      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(payload?.error || "Nao foi possivel atualizar o estado da loja.");
      }

      setStoreActionSuccess(
        action === "suspend"
          ? "Loja desativada com sucesso."
          : "Loja reativada com sucesso.",
      );
      router.refresh();
    } catch (error: unknown) {
      setStoreActionError(
        error &&
          typeof error === "object" &&
          "message" in error &&
          typeof (error as { message?: unknown }).message === "string"
          ? (error as { message: string }).message
          : "Nao foi possivel atualizar o estado da loja.",
      );
    } finally {
      setStoreBusyId(null);
    }
  }

  return (
    <main className={`min-h-screen overflow-x-clip ${selectedStore || activeGlobalSection === "overview" || activeGlobalSection === "stores" || activeGlobalSection === "agenda" || activeGlobalSection === "comparisons" || activeGlobalSection === "alerts" || activeGlobalSection === "intelligence" ? "bg-[#F4F6FA] text-[#0F172A]" : "bg-[#080b10] text-[#f4f6fb]"}`}>
      <div className="mx-auto grid min-h-screen max-w-none gap-0 lg:grid-cols-[218px_minmax(0,1fr)]">
        <aside className="zion-adm-sidebar border-b border-[#DCE2EB] bg-white p-4 text-[#0C1730] lg:sticky lg:top-0 lg:h-dvh lg:overflow-y-auto lg:self-start lg:border-b-0 lg:border-r lg:px-3 lg:py-5" data-mobile-menu={mobileMenuOpen ? "open" : "closed"} onKeyDown={(event) => { if (event.key === "Escape" && mobileMenuOpen) { setMobileMenuOpen(false); mobileMenuButton.current?.focus(); } }}>
          <div className="flex items-center gap-2.5 px-2 py-1">
            <span className="h-10 w-10 shrink-0"><ZionMark /></span>
            <div className="min-w-0">
              <div className="text-[16px] font-bold tracking-[0.02em] text-[#0C1730]">ZION ADM</div>
              <div className="mt-0.5 text-xs text-[#475569]">Administrador</div>
            </div>
          </div>
          <div className="zion-adm-mobile-controls">
            {canManageAccounts ? <button type="button" className="zion-adm-mobile-create" onClick={() => { setMobileMenuOpen(false); setCreateAccountError(null); setCreateAccountSuccess(null); setIsCreateAccountOpen(true); }}><AdminIcon name="plus" /> Nova conta</button> : null}
            <button ref={mobileMenuButton} type="button" className="zion-adm-mobile-toggle" aria-label={mobileMenuOpen ? "Fechar menu" : "Abrir menu"} aria-expanded={mobileMenuOpen} aria-controls="zion-adm-navigation" onClick={() => setMobileMenuOpen(current => !current)}>
              <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">{mobileMenuOpen ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 6h16M4 12h16M4 18h16" />}</svg>
            </button>
          </div>
          <nav aria-label="Seções administrativas" id="zion-adm-navigation" className="mt-6 grid grid-cols-2 gap-2 lg:grid-cols-1">
            {([
              ["overview", "Visão geral", "overview"],
              ["costs", "Custos", "costs"],
              ["alerts", "Alertas", "alerts"],
              ["intelligence", "Inteligência", "brain"],
              ["comparisons", "Comparações", "comparisons"],
              ["agenda", "Agenda", "calendar"],
            ] as const).filter(([section]) => (section !== "intelligence" || canManageAccounts) && (section !== "agenda" || canManageAccounts)).map(([section, label, icon]) => (
              <button
                key={section}
                type="button"
                aria-current={activeGlobalSection === section ? "page" : undefined}
                onClick={() => {
                  setActiveGlobalSection(section);
                  setSelectedStore(null);
                  setMobileMenuOpen(false);
                  if (mobileMenuOpen) mobileMenuButton.current?.focus();
                }}
                className={[
                  "zion-adm-nav-button flex min-h-12 items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0563E8]",
                  activeGlobalSection === section
                    ? "border border-[#CFDCF0] bg-[#DCE9FB] font-semibold text-[#073B66] shadow-sm"
                    : "border border-transparent text-[#334155] hover:bg-[#E8EFF9] hover:text-[#0C1730]",
                ].join(" ")}
              >
                <span className="zion-adm-nav-icon"><AdminIcon name={icon} className="h-[19px] w-[19px] shrink-0" /></span>
                {label}
              </button>
            ))}
            <div className="zion-adm-mobile-menu-account">
              <span>Acesso: <strong>{adminRole}</strong></span>
              <button type="button" onClick={() => { setMobileMenuOpen(false); void handleSignOut(); }} disabled={isSigningOut}>{isSigningOut ? "Saindo..." : "Sair"}</button>
            </div>
          </nav>
        </aside>

        <div className="zion-adm-mobile-content flex min-w-0 flex-col gap-3 px-4 py-4 sm:px-5 lg:px-5 lg:py-5">
        {!selectedStore ? <header className="zion-adm-header flex flex-col gap-3 rounded-xl bg-[#F4F6FA] pb-2 text-[#0C1730] md:flex-row md:items-center md:justify-between">
          {activeGlobalSection === "agenda" ? <h1 className="self-start text-[26px] font-bold leading-tight tracking-tight text-[#0C1730] md:self-auto">Agenda</h1> : <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#64748B]">ZION ADMINISTRADOR</div>
            <h1 className="mt-1 text-[26px] font-bold leading-tight tracking-tight text-[#0C1730]">{activeGlobalSection === "alerts" ? "Central de alertas" : activeGlobalSection === "intelligence" ? "Central de inteligência" : activeGlobalSection === "comparisons" ? "Central de comparações" : "Dashboard de lojas"}</h1>
            <p className="mt-1 text-xs text-[#475569]">{activeGlobalSection === "alerts" ? "Monitoramento e diagnóstico das operações do ZION." : activeGlobalSection === "intelligence" ? "Indicadores, análises e histórico administrativo do ZION." : activeGlobalSection === "comparisons" ? "Compare lojas, períodos e indicadores da operação." : "Visão geral da operação de todas as lojas do ZION"}</p>
          </div>}

          <div className={activeGlobalSection === "agenda" ? "ml-auto flex flex-wrap items-center justify-end gap-2 self-end" : "flex items-center gap-2 self-start md:self-auto"}>
            {canManageAccounts ? (
              <button
                type="button"
                onClick={() => {
                  setCreateAccountError(null);
                  setCreateAccountSuccess(null);
                  setIsCreateAccountOpen(true);
                }}
                className="zion-adm-primary flex min-h-10 items-center gap-1.5 rounded-xl bg-[#073B66] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#052D50]"
              >
                <AdminIcon name="plus" className="h-4 w-4" />
                Nova conta
              </button>
            ) : null}
            <div className="hidden rounded-xl border border-[#DCE2EB] bg-white px-3 py-2.5 text-xs text-[#475569] sm:block">
              Acesso:{" "}
              <span className="font-semibold text-[#0C1730]">{adminRole}</span>
            </div>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={isSigningOut}
              className="min-h-10 rounded-xl border border-[#DCE2EB] bg-white px-3 py-2 text-xs font-semibold text-[#0C1730] transition hover:bg-[#E8EFF9] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSigningOut ? "Saindo..." : "Sair"}
            </button>
          </div>
        </header> : null}

        {!selectedStore && overviewError ? (
          <div className="rounded-2xl border border-red-500/30 bg-[#FDECEC] p-4 text-sm text-[#991B1B]">
            {overviewError}
          </div>
        ) : null}

        {!selectedStore && hasCountErrors ? (
          <div className={activeGlobalSection === "alerts" ? "zion-alert-overview-warning" : "rounded-2xl border border-amber-500/30 bg-[#FFF3DB] p-4 text-sm text-[#92400E]"}>
            Alguns indicadores não puderam ser carregados. A tela mostrou
            somente dados com origem confiável.
          </div>
        ) : null}

        {!selectedStore && activeGlobalSection === "overview" ? (
        <div id="overview" className="zion-admin-light-overview space-y-5">
                <section>


          <div className="zion-adm-mobile-kpis grid gap-2.5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
            <DashboardMetricCard label="Total de lojas" value={formatNumber(data?.totals.stores)} helper="Lojas no recorte" icon="stores" tone="blue" />
            <DashboardMetricCard label="Lojas ativas" value={formatNumber(activeStores.length)} helper="Ativas no recorte" icon="check" tone="green" />
            <DashboardMetricCard label="Com problema" value={formatNumber(storesWithProblems)} helper="Saúde ou integridade quebrada" icon="warning" tone="red" />
            <DashboardMetricCard label="Config. bloqueada" value={formatNumber(storesWithBlockedConfiguration)} helper="Prontidão bloqueada" icon="settings" tone="amber" />
            <DashboardMetricCard label="Incidentes IA" value={formatOverviewMetric(data?.totals.failedAiRuns, globalAiRunsAvailability)} helper="Falhas em execuções registradas" icon="brain" tone="cyan" />
            <DashboardMetricCard label="Incidentes WhatsApp" value={formatNumber(data?.totals.whatsappErrors)} helper="Erros locais observados" icon="whatsapp" tone="green" />
          </div>

          <div className="mt-3">
            <StoreListSection
              title="Lojas"
              stores={stores}
              search={activeSearch}
              onSearch={setActiveSearch}
              onSelectStore={setSelectedStore}
            />
          </div>

        </section>

        </div>
        ) : null}

        {!selectedStore && activeGlobalSection === "costs" ? <ZionAdminCostsSection /> : null}

        {!selectedStore && activeGlobalSection === "alerts" ? (
          <GlobalAlertsSection
            stores={stores}
            availability={getGlobalAiAvailability(data, "runs")}
            orphanStores={integrityOrphanStores}
          />
        ) : null}

        {!selectedStore && activeGlobalSection === "comparisons" ? (
          <div id="comparisons" className="scroll-mt-4 min-w-0">
            <ZionAdminComparisonsSection
              stores={stores}
              onClose={() => {
                setActiveGlobalSection("overview");
              }}
            />
          </div>
        ) : null}

        {!selectedStore && canManageAccounts && activeGlobalSection === "intelligence" ? (
          <div id="intelligence" className="scroll-mt-4 min-w-0">
            <ZionAdminIntelligenceSection stores={stores} onClose={() => setActiveGlobalSection("overview")} />
          </div>
        ) : null}


        {!selectedStore && canManageAccounts && activeGlobalSection === "agenda" ? <ZionAdminAgendaSection /> : null}

        {!selectedStore && activeGlobalSection === "stores" ? (
          <div id="stores" className="min-w-0">
            <StoreListSection
              title="Lojas"
              stores={stores}
              search={activeSearch}
              onSearch={setActiveSearch}
              onSelectStore={setSelectedStore}
            />
          </div>
        ) : null}
      <StoreDetailsDrawer
        key={selectedStore?.id ?? "closed"}
        store={selectedStore}
        canManageAccounts={canManageAccounts}
        canManageWhatsappPins={canManageWhatsappPins}
        whatsappPinRecoveryMetaEnabled={whatsappPinRecoveryMetaEnabled}
        whatsappPinRotationEnabled={whatsappPinRotationEnabled}
        whatsappPinRotationExecutionEnabled={whatsappPinRotationExecutionEnabled}
        onClose={() => setSelectedStore(null)}
        onResendFirstAccess={handleResendFirstAccess}
        onToggleAccountAccess={handleToggleAccountAccess}
        onToggleStoreSubscription={handleToggleStoreSubscription}
        accessState={{
          busyMembershipId: accessBusyMembershipId,
          error: accessError,
          success: accessSuccess,
        }}
        resendState={{
          busyStoreId: resendBusyStoreId,
          error: resendError,
          success: resendSuccess,
        }}
        storeState={{
          busyStoreId: storeBusyId,
          error: storeActionError,
          success: storeActionSuccess,
        }}
      />
        </div>
      </div>



      {isCreateAccountOpen ? (
        <div className="zion-admin-light-detail"><AdminCreateAccountModal
          onClose={() => setIsCreateAccountOpen(false)}
          onSubmit={handleCreateAccount}
          busy={isCreatingAccount}
          error={createAccountError}
          success={createAccountSuccess}
        /></div>
      ) : null}
    </main>
  );
}
