import { strict as assert } from "node:assert";
import { createCommercialAssistantHandoff, createHumanAssistantHandoff } from "./generate-and-save-ai-sales-reply";

function handoff(overrides: Record<string, unknown> = {}) {
  return {
    taskType: "commercial_quote_request",
    intent: "quote_request",
    reason: "direct_quote_request",
    shouldCreateTask: true,
    replyOverride: "ok",
    customerName: "Cliente",
    customerPhone: "5511999999999",
    lastCustomerMessage: "Quero um orcamento",
    conversationSummary: "Pedido comercial",
    spaceText: "quintal",
    requestedAreaM2: 24,
    locationText: "Campinas",
    preferredPeriodText: "manha",
    recommendedModel: "Modelo X",
    relevantObjection: "prazo",
    customerPreferences: "instalacao",
    adModelOrRequestedModel: "Modelo X",
    commercialOpportunityId: "opp-1",
    nextStep: "Retorno da loja",
    ...overrides,
  };
}

function mockSupabase(options: {
  exactTask?: Record<string, unknown> | null;
  insertError?: Record<string, unknown> | null;
  inserted?: Array<Record<string, unknown>>;
}) {
  const inserted = options.inserted || [];
  let lookupCalls = 0;
  const supabase = {
    from(table: string) {
      assert.equal(table, "store_assistant_operational_tasks");
      return {
        select() {
          const filters: Record<string, unknown> = {};
          const query = {
            eq(column: string, value: unknown) {
              filters[column] = value;
              return query;
            },
            async limit() {
              lookupCalls += 1;
              const row = options.exactTask &&
                ((options.insertError && lookupCalls > 1) ||
                  filters["task_payload->>operation_key"] ===
                    (options.exactTask.task_payload as Record<string, unknown>)?.operation_key)
                ? options.exactTask
                : null;
              return {
                data: row
                  ? [{
                      ...row,
                      task_payload: {
                        ...(row.task_payload as Record<string, unknown>),
                        operation_key: filters["task_payload->>operation_key"],
                      },
                    }]
                  : [],
                error: null,
              };
            },
          };
          return query;
        },
        insert(row: Record<string, unknown>) {
          inserted.push(row);
          return {
            select() {
              return {
                async maybeSingle() {
                  return options.insertError
                    ? { data: null, error: options.insertError }
                    : { data: { id: `task-${inserted.length}` }, error: null };
                },
              };
            },
          };
        },
      };
    },
  };
  return { supabase, inserted };
}

const deps = (notifications: Array<Record<string, unknown>>) => ({
  findExistingTask: async () => null,
  enqueueNotification: async (args: Record<string, unknown>) => {
    notifications.push(args);
    return { created: false, error: null, reason: "similar_notification_already_exists" };
  },
  autoProgressBudgetFromQuote: async () => ({ attempted: false, progressed: false, reason: "not_tested" }),
});

const baseArgs = {
  organizationId: "org-1",
  storeId: "store-1",
  conversationId: "conv-1",
  leadId: "lead-1",
};

const first = mockSupabase({});
const notifications: Array<Record<string, unknown>> = [];
const firstResult = await createCommercialAssistantHandoff({
  supabase: first.supabase,
  ...baseArgs,
  handoff: handoff(),
  generationAnchorMessageId: "source-1",
}, deps(notifications));
assert.equal(firstResult.created, true);
const operationKey = (first.inserted[0]?.task_payload as Record<string, unknown>).operation_key;
assert.equal(typeof operationKey, "string");

const replay = mockSupabase({
  exactTask: {
    id: "task-closed",
    status: "closed",
    related_lead_id: "lead-1",
    related_conversation_id: "conv-1",
    commercial_opportunity_id: "opp-1",
    task_payload: { operation_key: operationKey },
  },
});
const replayNotifications: Array<Record<string, unknown>> = [];
const replayResult = await createCommercialAssistantHandoff({
  supabase: replay.supabase,
  ...baseArgs,
  handoff: handoff(),
  generationAnchorMessageId: "source-1",
}, deps(replayNotifications));
assert.equal(replayResult.created, false);
assert.equal(replayResult.reason, "same_handoff_operation_already_exists");
assert.equal(replayNotifications.length, 1);
assert.equal(replayResult.notificationCreated, false);

const raced = mockSupabase({
  exactTask: {
    id: "task-raced",
    status: "open",
    related_lead_id: "lead-1",
    related_conversation_id: "conv-1",
    commercial_opportunity_id: "opp-1",
    task_payload: { operation_key: "race-key" },
  },
  insertError: { code: "23505", message: "duplicate key" },
});
const racedNotifications: Array<Record<string, unknown>> = [];
const racedResult = await createCommercialAssistantHandoff({
  supabase: raced.supabase,
  ...baseArgs,
  handoff: handoff(),
  generationAnchorMessageId: "race-source",
}, deps(racedNotifications));
assert.equal(racedResult.reason, "same_handoff_operation_already_exists");
assert.equal(raced.inserted.length, 1);
assert.equal(racedNotifications.length, 1);

const distinct = mockSupabase({});
await createCommercialAssistantHandoff({
  supabase: distinct.supabase,
  ...baseArgs,
  handoff: handoff({ lastCustomerMessage: "Pedido A" }),
}, deps([]));
await createCommercialAssistantHandoff({
  supabase: distinct.supabase,
  ...baseArgs,
  handoff: handoff({ lastCustomerMessage: "Pedido B" }),
}, deps([]));
assert.notEqual(
  (distinct.inserted[0].task_payload as Record<string, unknown>).operation_key,
  (distinct.inserted[1].task_payload as Record<string, unknown>).operation_key,
);

const human = mockSupabase({});
const humanNotifications: Array<Record<string, unknown>> = [];
const humanResult = await createHumanAssistantHandoff({
  supabase: human.supabase,
  ...baseArgs,
  humanHandoff: {
    requested: true,
    enabled: true,
    shouldCreateTask: true,
    taskType: "customer_human_handoff_request",
    reason: "explicit_customer_request",
    replyOverride: "Vou chamar uma pessoa da loja.",
    lastCustomerMessage: "Quero falar com uma pessoa.",
  },
  sourceMessageId: "human-source-1",
}, {
  findExistingTask: async () => null,
  enqueueNotification: async (args: Record<string, unknown>) => {
    humanNotifications.push(args);
    return { created: false, error: null, reason: "similar_notification_already_exists" };
  },
});
assert.equal(humanResult.created, true);
assert.equal(
  (human.inserted[0].task_payload as Record<string, unknown>).handoff_type,
  "customer_human_handoff_request",
);
assert.equal(humanNotifications.length, 1);

console.log("p9-b11-handoff-identity.behavior: PASS");
