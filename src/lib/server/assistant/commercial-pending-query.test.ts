import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCommercialPendingReply,
  deduplicateCommercialPendingItems,
  isCommercialPendingQuery,
  loadCommercialPendingItems,
  type CommercialPendingItem,
} from "./commercial-pending-query";

const item = (overrides: Partial<CommercialPendingItem> = {}): CommercialPendingItem => ({
  key: "human-response:1",
  category: "human_response",
  action: "human_action",
  title: "Cliente aguardando resposta",
  detail: "resposta humana pendente",
  organizationId: "org-1",
  storeId: "store-1",
  leadId: "lead-1",
  conversationId: "conversation-1",
  commercialOpportunityId: "opp-1",
  customerName: "Cliente A",
  sourceId: "1",
  sourceKind: "human-response",
  occurredAt: "2026-11-28T10:00:00.000Z",
  ...overrides,
});

function fakeSupabase(options: { opportunities?: unknown[]; rpc?: Record<string, unknown>; errors?: Record<string, { message: string }> } = {}) {
  const calls: string[] = [];
  const query = (table: string) => {
    const fullData = table === "commercial_opportunities" ? options.opportunities || [] : [];
    const state: any = { data: fullData, error: options.errors?.[table] || null };
    const chain: any = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      order: () => chain,
      limit: () => chain,
      range: (start: number, end: number) => { state.data = fullData.slice(start, end + 1); return chain; },
      maybeSingle: () => chain,
      then: (resolve: any, reject: any) => Promise.resolve({ data: state.data, error: state.error }).then(resolve, reject),
    };
    if (table === "sales_quotes") state.data = [];
    if (table === "sales_contracts") state.data = [];
    if (table === "messages") state.data = [];
    return chain;
  };
  return {
    calls,
    from: (table: string) => { calls.push(`from:${table}`); return query(table); },
    rpc: async (name: string) => { calls.push(`rpc:${name}`); return options.errors?.[name] ? { data: null, error: options.errors[name] } : { data: options.rpc?.[name] || [], error: null }; },
  } as any;
}

test("reconhece consulta natural de pendências e não intercepta ação comercial", () => {
  assert.equal(isCommercialPendingQuery("Quais pendências comerciais temos na loja?"), true);
  assert.equal(isCommercialPendingQuery("Quais pendências comerciais temos?"), true);
  assert.equal(isCommercialPendingQuery("Quem está aguardando resposta?"), true);
  assert.equal(isCommercialPendingQuery("Agende uma visita para amanhã"), false);
});

test("deduplica a mesma origem e mantém ação humana sobre informação", () => {
  const result = deduplicateCommercialPendingItems([
    item({ action: "operational_info" }),
    item({ action: "human_action" }),
    item({ key: "appointment:2", sourceId: "2", sourceKind: "appointment", category: "appointment", title: "Visita", detail: "cliente B" }),
  ]);
  assert.equal(result.length, 2);
  assert.equal(result.find((entry) => entry.key === "human-response:1")?.action, "human_action");
});

test("apresenta ação humana e informação operacional sem repetir a pendência", () => {
  const reply = buildCommercialPendingReply([
    item(),
    item({ key: "quote:q1", sourceId: "q1", sourceKind: "quote", category: "quote", action: "operational_info", title: "Orçamento Q1", detail: "proposta canônica enviada e aguardando evolução" }),
  ]);
  assert.match(reply, /Ação humana necessária/);
  assert.match(reply, /Informação operacional/);
  assert.equal(reply.match(/Cliente aguardando resposta/g)?.length, 1);
});

test("não declara completude quando uma autoridade somente leitura falha", () => {
  const reply = buildCommercialPendingReply([item()], true);
  assert.match(reply, /consulta foi limitada/);
  assert.match(reply, /não vou inferir/);
});

test("executa o loader com filtro de categoria, preserva escopo e não consulta pagamento desnecessariamente", async () => {
  const supabase = fakeSupabase({
    opportunities: [{ id: "opp-1", organization_id: "org-1", store_id: "store-1", lifecycle_cycle: 1, current_quote_id: null, current_quote_version_id: null, origin_lead_id: "lead-1", primary_conversation_id: "conversation-1", stage: "orcamento" }],
    rpc: { read_human_response_commitments_by_system: [{ id: "hr-1", organization_id: "org-1", store_id: "store-1", conversation_id: "conversation-1", source_message_id: null, status: "active", due_at: "2026-11-28T12:00:00Z" }] },
  });
  const result = await loadCommercialPendingItems({ supabase, organizationId: "org-1", storeId: "store-1", queryText: "Quais orçamentos pendentes?", appointments: [], followups: [], notifications: [], operationalTasks: [] });
  assert.equal(result.incomplete, false);
  assert.deepEqual(result.items, []);
  assert.equal(supabase.calls.includes("rpc:p9_resolve_payment_progress_internal"), false);
  assert.equal(supabase.calls.includes("rpc:read_current_commercial_proposal_by_system"), true);
});

test("propaga fonte falha mesmo quando a lista filtrada está vazia", async () => {
  const supabase = fakeSupabase({ errors: { read_human_response_commitments_by_system: { message: "reader unavailable" } } });
  const result = await loadCommercialPendingItems({ supabase, organizationId: "org-1", storeId: "store-1", queryText: "Quais contratos pendentes?", appointments: [], followups: [], notifications: [], operationalTasks: [], sourceErrors: ["LOAD_PENDING_NOTIFICATIONS_FAILED"] });
  assert.equal(result.items.length, 0);
  assert.equal(result.incomplete, true);
  assert.match(buildCommercialPendingReply(result.items, result.incomplete, result.query), /consulta foi limitada/);
});

test("deduplica notificação do mesmo compromisso, mas preserva notificação independente", async () => {
  const supabase = fakeSupabase();
  const result = await loadCommercialPendingItems({
    supabase,
    organizationId: "org-1",
    storeId: "store-1",
    queryText: "Quais pendências comerciais?",
    appointments: [{ id: "appointment-1", title: "Visita", appointment_type: "technical_visit", status: "scheduled", scheduled_start: "2026-11-28T14:00:00Z", scheduled_end: "2026-11-28T15:00:00Z", customer_name: "Cliente A", customer_phone: null, address_text: null, notes: null, lead_id: "lead-1", conversation_id: "conversation-1", commercial_opportunity_id: null }],
    followups: [],
    operationalTasks: [],
    notifications: [
      { id: "n-1", notification_type: "appointment_pending", priority: "normal", title: "mesmo compromisso", body: "duplicado", created_at: null, related_lead_id: "lead-1", related_conversation_id: "conversation-1", related_appointment_id: "appointment-1", commercial_opportunity_id: null },
      { id: "n-2", notification_type: "independent", priority: "normal", title: "outro aviso", body: "independente", created_at: null, related_lead_id: null, related_conversation_id: null, related_appointment_id: null, commercial_opportunity_id: null },
    ],
  });
  assert.equal(result.items.filter((entry) => entry.sourceId === "appointment-1").length, 1);
  assert.equal(result.items.some((entry) => entry.sourceId === "n-2"), true);
});

test("pagina oportunidades e não descarta a página seguinte ao atingir cem", async () => {
  const opportunities = Array.from({ length: 101 }, (_, index) => ({ id: `opp-${index}`, organization_id: "org-1", store_id: "store-1", lifecycle_cycle: 1, current_quote_id: null, current_quote_version_id: null, origin_lead_id: null, primary_conversation_id: null, stage: "orcamento" }));
  const supabase = fakeSupabase({ opportunities });
  const result = await loadCommercialPendingItems({ supabase, organizationId: "org-1", storeId: "store-1", queryText: "Quais compromissos pendentes?", appointments: [], followups: [], notifications: [], operationalTasks: [] });
  assert.equal(result.incomplete, false);
  assert.equal(supabase.calls.filter((call) => call === "from:commercial_opportunities").length, 2);
});
