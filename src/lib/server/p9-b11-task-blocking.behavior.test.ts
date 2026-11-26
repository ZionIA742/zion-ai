import { strict as assert } from "node:assert";
import {
  classifyAssistantOperationalTask,
  detectOpenAssistantOperationalFlow,
} from "./generate-and-save-ai-sales-reply";

function supabaseFor(tasks: Array<Record<string, unknown>>, queue: Record<string, unknown> | null) {
  const tables: string[] = [];
  return {
    tables,
    from(table: string) {
      tables.push(table);
      const builder: any = {
        select() { return builder; },
        eq() { return builder; },
        in() { return builder; },
        order() { return builder; },
        limit() {
          if (table === "store_assistant_operational_tasks") return { data: tasks, error: null };
          return { data: queue ? [queue] : [], error: null };
        },
        async maybeSingle() {
          return { data: queue, error: null };
        },
      };
      return builder;
    },
  };
}

const commercial = classifyAssistantOperationalTask({
  id: "commercial-1",
  task_type: "commercial_quote_request",
  status: "open",
  task_payload: { allow_sales_ai_while_pending: true },
});
assert.deepEqual(commercial, {
  kind: "human_action",
  blocksSalesAi: false,
  reason: "commercial_handoff_allows_sales_ai_while_pending",
});

assert.equal(
  classifyAssistantOperationalTask({
    id: "human-1",
    task_type: "customer_human_handoff_request",
    status: "open",
    task_payload: {},
  }).blocksSalesAi,
  true,
);
assert.equal(
  classifyAssistantOperationalTask({
    id: "appointment-1",
    task_type: "appointment_create_with_customer",
    status: "waiting_customer_response",
    task_payload: {},
  }).blocksSalesAi,
  false,
);

const commercialQueueSupabase = supabaseFor([
  {
    id: "commercial-1",
    organization_id: "org-1",
    store_id: "store-1",
    related_conversation_id: "conv-1",
    commercial_opportunity_id: "opp-1",
    task_type: "commercial_quote_request",
    status: "open",
    task_payload: { allow_sales_ai_while_pending: true },
  },
], { id: "queue-1", task_id: "commercial-1", conversation_id: "conv-1", status: "pending" });
const commercialQueueResult = await detectOpenAssistantOperationalFlow({
  supabase: commercialQueueSupabase,
  organizationId: "org-1",
  storeId: "store-1",
  conversationId: "conv-1",
});
assert.deepEqual(commercialQueueResult, { blocked: false });

const appointmentQueueResult = await detectOpenAssistantOperationalFlow({
  supabase: supabaseFor([
    {
      id: "appointment-1",
      organization_id: "org-1",
      store_id: "store-1",
      related_conversation_id: "conv-1",
      task_type: "appointment_create_with_customer",
      status: "open",
      task_payload: {},
    },
  ], { id: "queue-2", task_id: "appointment-1", conversation_id: "conv-1", status: "processing" }),
  organizationId: "org-1",
  storeId: "store-1",
  conversationId: "conv-1",
});
assert.equal(appointmentQueueResult.blocked, false);

assert.equal(
  classifyAssistantOperationalTask({
    id: "contradictory-human-1",
    task_type: "customer_human_handoff_request",
    status: "open",
    task_payload: { handoff_origin: "ai_sales", allow_sales_ai_while_pending: true },
  }).blocksSalesAi,
  true,
);
assert.equal(
  classifyAssistantOperationalTask({
    id: "commercial-false-1",
    task_type: "commercial_quote_request",
    status: "open",
    task_payload: { allow_sales_ai_while_pending: false },
  }).blocksSalesAi,
  true,
);
assert.equal(
  classifyAssistantOperationalTask({
    id: "unknown-1",
    task_type: "future_task_type",
    status: "open",
    task_payload: { handoff_origin: "ai_sales", allow_sales_ai_while_pending: true },
  }).blocksSalesAi,
  true,
);

const multipleQueues = supabaseFor([
  {
    id: "commercial-2",
    organization_id: "org-1",
    store_id: "store-1",
    related_conversation_id: "conv-1",
    commercial_opportunity_id: "opp-2",
    task_type: "commercial_quote_request",
    status: "open",
    task_payload: { allow_sales_ai_while_pending: true },
  },
], null);
multipleQueues.from = ((originalFrom) => (table: string) => {
  if (table === "store_assistant_operational_task_queue") {
    return {
      select() { return this; }, eq() { return this; }, in() { return this; }, order() { return this; },
      limit() { return { data: [
        { id: "queue-commercial", task_id: "commercial-2", conversation_id: "conv-1", status: "pending" },
        { id: "queue-blocking", task_id: "missing-blocking-task", conversation_id: "conv-1", status: "processing" },
      ], error: null }; },
    } as any;
  }
  return originalFrom(table);
})(multipleQueues.from);
const multipleQueueResult = await detectOpenAssistantOperationalFlow({
  supabase: multipleQueues,
  organizationId: "org-1", storeId: "store-1", conversationId: "conv-1",
});
assert.equal(multipleQueueResult.blocked, true);
assert.equal(multipleQueueResult.taskId, "missing-blocking-task");

const missingTask = supabaseFor([], {
  id: "queue-missing", task_id: "not-found", conversation_id: "conv-1", status: "pending",
});
const missingTaskResult = await detectOpenAssistantOperationalFlow({
  supabase: missingTask,
  organizationId: "org-1", storeId: "store-1", conversationId: "conv-1",
});
assert.equal(missingTaskResult.blocked, true);

const mismatchedQueue = supabaseFor([
  {
    id: "commercial-3",
    organization_id: "org-1",
    store_id: "store-1",
    related_conversation_id: "conv-1",
    commercial_opportunity_id: "opp-3",
    task_type: "commercial_quote_request",
    status: "open",
    task_payload: { allow_sales_ai_while_pending: true },
  },
], { id: "queue-mismatch", task_id: "commercial-3", conversation_id: "other-conv", status: "pending" });
const mismatchedQueueResult = await detectOpenAssistantOperationalFlow({
  supabase: mismatchedQueue,
  organizationId: "org-1", storeId: "store-1", conversationId: "conv-1",
});
assert.equal(mismatchedQueueResult.blocked, true);
assert.equal(mismatchedQueueResult.queueId, "queue-mismatch");

const failingQuery = supabaseFor([], null);
failingQuery.from = () => ({
  select() { return this; }, eq() { return this; }, in() { return this; }, order() { return this; },
  limit() { return { data: null, error: { message: "queue unavailable" } }; },
} as any);
await assert.rejects(
  () => detectOpenAssistantOperationalFlow({ supabase: failingQuery, organizationId: "org-1", storeId: "store-1", conversationId: "conv-1" }),
  /Falha ao verificar tarefas operacionais abertas: queue unavailable/,
);

console.log("p9-b11-task-blocking.behavior: PASS");
