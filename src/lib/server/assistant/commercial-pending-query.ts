import type { AppointmentRow, PendingNotificationRow, PostAppointmentFollowupRow, StoreAssistantOperationalTaskRow } from "./types";

export type CommercialPendingCategory = "human_response" | "appointment" | "followup" | "operational_task" | "quote" | "contract" | "payment";
export type CommercialPendingItem = {
  key: string;
  relationKeys?: string[];
  category: CommercialPendingCategory;
  action: "human_action" | "operational_info";
  title: string;
  detail: string;
  organizationId: string;
  storeId: string;
  leadId: string | null;
  conversationId: string | null;
  commercialOpportunityId: string | null;
  customerName: string | null;
  sourceId: string;
  sourceKind: string;
  occurredAt: string | null;
};

type CommercialPendingQuery = { categories: Set<CommercialPendingCategory> | null; customer: string | null; from: Date | null; to: Date | null };
type HumanResponseRow = { id: string; organization_id: string; store_id: string; conversation_id: string; source_message_id: string | null; status: string | null; due_at: string | null };
type MessageRow = { id: string; created_at: string | null; metadata?: Record<string, unknown> | null };
type OpportunityRow = { id: string; organization_id: string; store_id: string; lifecycle_cycle: number | null; current_quote_id: string | null; current_quote_version_id: string | null; origin_lead_id: string | null; primary_conversation_id: string | null; stage: string | null };
type ProposalRow = { commercial_opportunity_id: string; proposal_state: string | null; current_quote_id: string | null; quote_number: string | null; lead_id: string | null; conversation_id: string | null; version_sent_at?: string | null };
type ProgressRow = { progress_state?: string | null; reason_code?: string | null };
type Row = Record<string, any>;
type CommercialPendingSupabase = { rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>; from: (table: string) => any };

const OPEN_COMMITMENT_STATUSES = new Set(["active", "open", "pending"]);
const OPEN_TASK_STATUSES = new Set(["open", "waiting_user_choice", "waiting_customer_response", "ready_to_execute", "in_progress"]);
const OPEN_CONTRACT_STATUSES = new Set(["draft", "pending_review", "approved", "sent", "sent_to_customer", "customer_signed"]);
const TERMINAL_OPPORTUNITY_STAGES = new Set(["perdido", "concluido_sem_mais_acoes"]);
const CATEGORY_TERMS: Array<[CommercialPendingCategory, string[]]> = [
  ["human_response", ["resposta", "aguardando cliente", "cliente aguardando"]],
  ["appointment", ["compromisso", "agendamento", "visita"]],
  ["followup", ["follow up", "follow-up", "retorno", "acompanhamento"]],
  ["quote", ["orcamento", "orçamento", "cotacao", "cotação", "proposta"]],
  ["contract", ["contrato"]],
  ["payment", ["pagamento", "financeiro"]],
  ["operational_task", ["tarefa", "aviso", "notificacao", "notificação"]],
];

function normalize(value: unknown) { return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); }
function includesCustomer(item: CommercialPendingItem, customer: string | null) { return !customer || normalize([item.customerName, item.detail, item.title].join(" ")).includes(customer); }
function inPeriod(item: CommercialPendingItem, query: CommercialPendingQuery) {
  if (!query.from && !query.to) return true;
  if (!item.occurredAt) return false;
  const date = new Date(item.occurredAt);
  return (!query.from || date >= query.from) && (!query.to || date <= query.to);
}
function selected(item: CommercialPendingItem, query: CommercialPendingQuery) { return (!query.categories || query.categories.has(item.category)) && includesCustomer(item, query.customer) && inPeriod(item, query); }

export function parseCommercialPendingQuery(text: string, now = new Date()): CommercialPendingQuery {
  const normalized = normalize(text);
  const categories = new Set<CommercialPendingCategory>();
  for (const [category, terms] of CATEGORY_TERMS) if (terms.some((term) => normalized.includes(normalize(term)))) categories.add(category);
  const customerMatch = normalized.match(/(?:cliente|do cliente|para)\s+([a-z0-9][a-z0-9 .'-]{1,60}?)(?=\s+(?:aguardando|pendente|em aberto|sobre|no dia|em|$))/i);
  let from: Date | null = null;
  let to: Date | null = null;
  if (normalized.includes("hoje")) { from = new Date(now); from.setHours(0, 0, 0, 0); to = new Date(from); to.setHours(23, 59, 59, 999); }
  if (normalized.includes("amanha")) { from = new Date(now); from.setDate(from.getDate() + 1); from.setHours(0, 0, 0, 0); to = new Date(from); to.setHours(23, 59, 59, 999); }
  if (normalized.includes("esta semana") || normalized.includes("nessa semana")) { from = new Date(now); from.setDate(from.getDate() - from.getDay()); from.setHours(0, 0, 0, 0); to = new Date(from); to.setDate(to.getDate() + 6); to.setHours(23, 59, 59, 999); }
  return { categories: categories.size ? categories : null, customer: customerMatch?.[1]?.trim() || null, from, to };
}

export function isCommercialPendingQuery(text: string): boolean {
  const normalized = normalize(text);
  const pending = /(pendenc|pendente|em aberto|aguardando|o que falta|radar)/.test(normalized);
  const commercial = /(comercial|cliente|resposta|compromisso|agendamento|orcamento|cotacao|contrato|pagamento|visita|follow.?up|retorno|loja|geral|quais|temos)/.test(normalized);
  const readOnlyQuestion = !/(agende|cancele|cancela|marque|crie|envie|mande|confirme|reagende|responda)/.test(normalized);
  return pending && commercial && readOnlyQuestion;
}

function scopedBase(args: { organizationId: string; storeId: string; sourceId: string; sourceKind: string; category: CommercialPendingCategory; action: CommercialPendingItem["action"]; title: string; detail: string; leadId?: string | null; conversationId?: string | null; commercialOpportunityId?: string | null; customerName?: string | null; occurredAt?: string | null; relationKeys?: string[] }): CommercialPendingItem {
  return { key: `${args.sourceKind}:${args.sourceId}`, relationKeys: args.relationKeys, organizationId: args.organizationId, storeId: args.storeId, sourceId: args.sourceId, sourceKind: args.sourceKind, category: args.category, action: args.action, title: args.title, detail: args.detail, leadId: args.leadId || null, conversationId: args.conversationId || null, commercialOpportunityId: args.commercialOpportunityId || null, customerName: args.customerName || null, occurredAt: args.occurredAt || null };
}

export function deduplicateCommercialPendingItems(items: CommercialPendingItem[]): CommercialPendingItem[] {
  const result: CommercialPendingItem[] = [];
  const identities = new Map<string, number>();
  for (const item of items) {
    const keys = [item.key, ...(item.relationKeys || [])];
    const existingIndex = keys.map((key) => identities.get(key)).find((index) => index != null);
    if (existingIndex == null) { const index = result.push(item) - 1; for (const key of keys) identities.set(key, index); continue; }
    const previous = result[existingIndex];
    if (previous.action === "operational_info" && item.action === "human_action") { result[existingIndex] = item; for (const key of keys) identities.set(key, existingIndex); }
  }
  return result;
}

export function buildCommercialPendingReply(items: CommercialPendingItem[], incomplete = false, query?: CommercialPendingQuery): string {
  const unique = deduplicateCommercialPendingItems(query ? items.filter((item) => selected(item, query)) : items);
  const lines: string[] = [];
  if (!unique.length) lines.push("Não encontrei pendências comerciais abertas confirmadas para o filtro solicitado.");
  else {
    lines.push(`Encontrei ${unique.length} pendência(s) comercial(is) aberta(s):`);
    const human = unique.filter((item) => item.action === "human_action");
    const operational = unique.filter((item) => item.action === "operational_info");
    if (human.length) { lines.push("Ação humana necessária:"); human.forEach((item, index) => lines.push(`${index + 1}. ${item.title} — ${item.detail}.`)); }
    if (operational.length) { lines.push("Informação operacional:"); operational.forEach((item, index) => lines.push(`${index + 1}. ${item.title} — ${item.detail}.`)); }
  }
  if (incomplete) lines.push("A consulta foi limitada porque uma fonte somente leitura não respondeu; não vou inferir pendências ausentes.");
  return lines.join("\n");
}

export async function loadCommercialPendingItems(args: { supabase: CommercialPendingSupabase; organizationId: string; storeId: string; queryText?: string; now?: Date; appointments: AppointmentRow[]; followups: PostAppointmentFollowupRow[]; notifications: PendingNotificationRow[]; operationalTasks: StoreAssistantOperationalTaskRow[]; sourceErrors?: string[] }): Promise<{ items: CommercialPendingItem[]; incomplete: boolean; query: CommercialPendingQuery }> {
  const items: CommercialPendingItem[] = [];
  let incomplete = Boolean(args.sourceErrors?.length);
  const query = parseCommercialPendingQuery(args.queryText || "", args.now);
  const { organizationId, storeId } = args;
  for (const row of args.appointments.filter((item) => ["scheduled", "rescheduled"].includes(normalize(item.status)))) items.push(scopedBase({ organizationId, storeId, sourceId: row.id, sourceKind: "appointment", category: "appointment", action: "human_action", title: row.title || "Compromisso comercial", detail: [row.customer_name || "cliente não identificado", row.scheduled_start || "data não informada", row.status || "aberto"].join(" — "), leadId: row.lead_id, conversationId: row.conversation_id, commercialOpportunityId: row.commercial_opportunity_id, customerName: row.customer_name, occurredAt: row.scheduled_start, relationKeys: [`appointment:${row.id}`] }));
  for (const row of args.followups.filter((item) => !item.resolved_at)) items.push(scopedBase({ organizationId, storeId, sourceId: row.id, sourceKind: "followup", category: "followup", action: "human_action", title: "Follow-up pós-compromisso pendente", detail: row.notes || "aguarda acompanhamento humano", leadId: row.lead_id, conversationId: row.conversation_id, occurredAt: row.scheduled_end }));
  for (const row of args.operationalTasks.filter((item) => OPEN_TASK_STATUSES.has(normalize(item.status)))) items.push(scopedBase({ organizationId, storeId, sourceId: row.id, sourceKind: "operational-task", category: "operational_task", action: "human_action", title: row.title || "Tarefa operacional pendente", detail: row.description || String(row.status || "aberta"), leadId: row.related_lead_id, conversationId: row.related_conversation_id, commercialOpportunityId: row.commercial_opportunity_id, customerName: row.customer_name, occurredAt: row.updated_at, relationKeys: row.related_appointment_id ? [`appointment:${row.related_appointment_id}`] : undefined }));

  const commitments = await args.supabase.rpc("read_human_response_commitments_by_system", { p_organization_id: organizationId, p_store_id: storeId, p_conversation_id: null });
  if (commitments.error || !Array.isArray(commitments.data)) incomplete = true;
  const commitmentRows = (Array.isArray(commitments.data) ? commitments.data : []) as HumanResponseRow[];
  const sourceMessageIds = commitmentRows.map((row) => row.source_message_id).filter(Boolean) as string[];
  const messages = sourceMessageIds.length ? await args.supabase.from("messages").select("id, created_at, metadata").eq("organization_id", organizationId).eq("store_id", storeId).in("id", sourceMessageIds) : { data: [], error: null };
  if (messages.error) incomplete = true;
  const messageMap = new Map<string, MessageRow>((Array.isArray(messages.data) ? messages.data : []).map((row: MessageRow) => [row.id, row]));
  for (const row of commitmentRows) {
    if (!OPEN_COMMITMENT_STATUSES.has(normalize(row.status)) || row.organization_id !== organizationId || row.store_id !== storeId) continue;
    const sourceMessage = row.source_message_id ? messageMap.get(row.source_message_id) : null;
    const metadata = sourceMessage?.metadata || {};
    const customerName = String(metadata.customer_name || metadata.customerName || metadata.lead_name || "").trim() || null;
    const startedAt = sourceMessage?.created_at || null;
    items.push(scopedBase({ organizationId, storeId, sourceId: row.id, sourceKind: "human-response", category: "human_response", action: "human_action", title: customerName ? `${customerName} aguardando resposta` : "Cliente aguardando resposta", detail: ["aguarda resposta humana", startedAt ? `desde ${startedAt}` : null, row.due_at ? `prazo ${row.due_at}` : null].filter(Boolean).join(" — "), conversationId: row.conversation_id, customerName, occurredAt: startedAt, relationKeys: [`human-response:${row.conversation_id}`] }));
  }

  let offset = 0;
  const opportunities: OpportunityRow[] = [];
  while (true) {
    const page = await args.supabase.from("commercial_opportunities").select("id, organization_id, store_id, lifecycle_cycle, current_quote_id, current_quote_version_id, origin_lead_id, primary_conversation_id, stage").eq("organization_id", organizationId).eq("store_id", storeId).order("updated_at", { ascending: false }).range(offset, offset + 99);
    if (page.error || !Array.isArray(page.data)) { incomplete = true; break; }
    opportunities.push(...(page.data as OpportunityRow[]));
    if (page.data.length < 100) break;
    offset += 100;
  }
  const activeOpportunities = opportunities.filter((row) => row.organization_id === organizationId && row.store_id === storeId && !TERMINAL_OPPORTUNITY_STAGES.has(normalize(row.stage)));
  const quoteIds = activeOpportunities.map((row) => row.current_quote_id).filter(Boolean) as string[];
  const quoteResult = quoteIds.length ? await args.supabase.from("sales_quotes").select("id, organization_id, store_id, commercial_opportunity_id, status, quote_number, lead_id, conversation_id, customer_name, updated_at").eq("organization_id", organizationId).eq("store_id", storeId).in("id", quoteIds) : { data: [], error: null };
  if (quoteResult.error) incomplete = true;
  const quotes = new Map<string, Row>((Array.isArray(quoteResult.data) ? quoteResult.data : []).map((row: Row) => [String(row.id), row]));
  const opportunityIds = activeOpportunities.map((row) => row.id);
  const contractResult = opportunityIds.length ? await args.supabase.from("sales_contracts").select("id, organization_id, store_id, commercial_opportunity_id, status, contract_number, lead_id, conversation_id, customer_name, updated_at").eq("organization_id", organizationId).eq("store_id", storeId).in("commercial_opportunity_id", opportunityIds).limit(1000) : { data: [], error: null };
  if (contractResult.error) incomplete = true;
  for (const opportunity of activeOpportunities) {
    const quote = opportunity.current_quote_id ? quotes.get(opportunity.current_quote_id) : null;
    if (quote && quote.commercial_opportunity_id === opportunity.id && ["draft", "pending_review", "approved"].includes(normalize(quote.status))) items.push(scopedBase({ organizationId, storeId, sourceId: String(quote.id), sourceKind: "quote", category: "quote", action: "human_action", title: `Orçamento ${quote.quote_number || quote.id}`, detail: `status ${quote.status}`, leadId: quote.lead_id || opportunity.origin_lead_id, conversationId: quote.conversation_id || opportunity.primary_conversation_id, commercialOpportunityId: opportunity.id, customerName: quote.customer_name, occurredAt: quote.updated_at }));
    if (query.categories?.has("quote") || !query.categories) {
      const proposal = await args.supabase.rpc("read_current_commercial_proposal_by_system", { p_organization_id: organizationId, p_store_id: storeId, p_commercial_opportunity_id: opportunity.id });
      if (proposal.error) incomplete = true;
      const row = Array.isArray(proposal.data) ? proposal.data[0] as ProposalRow | undefined : undefined;
      if (row?.proposal_state === "available" && row.commercial_opportunity_id === opportunity.id) items.push(scopedBase({ organizationId, storeId, sourceId: row.current_quote_id || opportunity.id, sourceKind: "quote", category: "quote", action: "operational_info", title: `Orçamento ${row.quote_number || "atual"}`, detail: "proposta canônica enviada e aguardando evolução", leadId: row.lead_id || opportunity.origin_lead_id, conversationId: row.conversation_id || opportunity.primary_conversation_id, commercialOpportunityId: opportunity.id, customerName: quote?.customer_name, occurredAt: row.version_sent_at }));
    }
    if (query.categories?.has("payment") || !query.categories) {
      const payment = await args.supabase.rpc("p9_resolve_payment_progress_internal", { p_organization_id: organizationId, p_store_id: storeId, p_commercial_opportunity_id: opportunity.id });
      if (payment.error) incomplete = true;
      const row = Array.isArray(payment.data) ? payment.data[0] as ProgressRow | undefined : undefined;
      if (row && ["not_started", "in_progress"].includes(normalize(row.progress_state)) && normalize(opportunity.stage) === "fechamento_pagamento") items.push(scopedBase({ organizationId, storeId, sourceId: opportunity.id, sourceKind: "payment", category: "payment", action: "human_action", title: "Pagamento pendente", detail: row.reason_code || "pagamento ainda não concluído", leadId: opportunity.origin_lead_id, conversationId: opportunity.primary_conversation_id, commercialOpportunityId: opportunity.id }));
    }
  }
  if (!contractResult.error) for (const row of (contractResult.data || []) as Row[]) {
    if (row.organization_id !== organizationId || row.store_id !== storeId || !activeOpportunities.some((opportunity) => opportunity.id === row.commercial_opportunity_id)) continue;
    if (OPEN_CONTRACT_STATUSES.has(normalize(row.status))) items.push(scopedBase({ organizationId, storeId, sourceId: String(row.id), sourceKind: "contract", category: "contract", action: ["draft", "pending_review", "approved"].includes(normalize(row.status)) ? "human_action" : "operational_info", title: `Contrato ${row.contract_number || row.id}`, detail: `status ${row.status}`, leadId: row.lead_id, conversationId: row.conversation_id, commercialOpportunityId: row.commercial_opportunity_id, customerName: row.customer_name, occurredAt: row.updated_at }));
  }
  for (const row of args.notifications) {
    const relationKeys: string[] = [];
    if (row.related_appointment_id && ["appointment_pending", "appointment", "schedule"].includes(normalize(row.notification_type))) relationKeys.push(`appointment:${row.related_appointment_id}`);
    if (row.related_conversation_id && normalize(row.notification_type) === "human_response_pending") relationKeys.push(`human-response:${row.related_conversation_id}`);
    items.push(scopedBase({ organizationId, storeId, sourceId: row.id, sourceKind: "notification", category: "operational_task", action: "human_action", title: row.title || "Aviso operacional pendente", detail: row.body || row.notification_type || "aviso pendente", leadId: row.related_lead_id, conversationId: row.related_conversation_id, commercialOpportunityId: row.commercial_opportunity_id, relationKeys }));
  }
  return { items: deduplicateCommercialPendingItems(items.filter((item) => selected(item, query))), incomplete, query };
}
