import assert from "node:assert/strict";
import test from "node:test";
import { planHumanResponseAlerts, scanHumanResponseAlerts, type ExistingHumanResponseAlert } from "./human-response-alert-scanner";

const base = {
  id: "commitment-1",
  organization_id: "org-1",
  store_id: "store-1",
  conversation_id: "conversation-1",
  source_message_id: "message-1",
  due_at: "2026-11-24T10:00:00.000Z",
  status: "active",
};
const source = [{ id: "message-1", conversation_id: "conversation-1", created_at: "2026-11-24T09:00:00.000Z" }];
const authority = [{ conversation_id: "conversation-1", released_at: null }];

function scannerSupabase(options: { enqueue: (call: number) => { error: { code?: string } | null } }) {
  const queued: ExistingHumanResponseAlert[] = [];
  let enqueueCalls = 0;
  const query = (result: { data: unknown; error: null }) => {
    const chain = {
      select() { return chain; },
      eq() { return chain; },
      in() { return chain; },
      limit() { return chain; },
      then(resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) {
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return chain;
  };
  const supabase = {
    rpc(name: string) {
      if (name === "read_human_response_commitments_by_system") return Promise.resolve({ data: [{ ...base, due_at: "2026-11-24T09:01:00.000Z" }], error: null });
      if (name === "transition_human_response_commitment_by_system") return Promise.resolve({ data: null, error: null });
      const result = options.enqueue(enqueueCalls++);
      if (!result.error) queued.push({ status: "sent", context: { reason: "human_response_pending", event_key: "human-response:commitment-1" } });
      return Promise.resolve({ data: null, error: result.error });
    },
    from(table: string) {
      if (table === "messages") {
        return query({
          data: [{ id: "message-1", conversation_id: "conversation-1", created_at: "2026-11-24T09:00:00.000Z" }],
          error: null,
        });
      }
      if (table === "conversation_human_takeover_leases") return query({ data: authority, error: null });
      return query({ data: queued, error: null });
    },
  };
  return supabase;
}

test("does not alert before the future A0 commitment deadline", () => {
  assert.deepEqual(planHumanResponseAlerts({ commitments: [base], sourceMessages: source, authorities: authority, existingAlerts: [], now: new Date("2026-11-24T09:20:00.000Z") }), []);
});

test("alerts at ten minutes and keeps the source clock fixed", () => {
  const plans = planHumanResponseAlerts({ commitments: [{ ...base, due_at: "2026-11-24T09:01:00.000Z" }], sourceMessages: source, authorities: authority, existingAlerts: [], now: new Date("2026-11-24T09:15:00.000Z") });
  assert.equal(plans.length, 1);
  assert.equal(plans[0]?.thresholdMinutes, 10);
  assert.equal(plans[0]?.eventKey, "human-response:commitment-1");
});

test("does not repeat the notification at thirty minutes; escalation is internal priority only", () => {
  const plans = planHumanResponseAlerts({ commitments: [{ ...base, due_at: "2026-11-24T09:01:00.000Z" }], sourceMessages: source, authorities: authority, existingAlerts: [{ status: "sent", context: { reason: "human_response_pending", event_key: "human-response:commitment-1:10" } }], now: new Date("2026-11-24T09:31:00.000Z") });
  assert.deepEqual(plans, []);
});

test("new customer messages without an intermediate response stay in the same episode", () => {
  const plans = planHumanResponseAlerts({
    commitments: [{ ...base, source_message_id: "message-2", due_at: "2026-11-24T09:01:00.000Z" }],
    sourceMessages: [{ ...source[0], id: "message-2", created_at: "2026-11-24T09:20:00.000Z" }],
    authorities: authority,
    existingAlerts: [{ status: "sent", context: { reason: "human_response_pending", event_key: "human-response:commitment-1" } }],
    now: new Date("2026-11-24T10:00:00.000Z"),
  });
  assert.deepEqual(plans, []);
});

test("does not let an unrelated alert suppress the human-response episode", () => {
  const plans = planHumanResponseAlerts({
    commitments: [{ ...base, due_at: "2026-11-24T09:01:00.000Z" }],
    sourceMessages: source,
    authorities: authority,
    existingAlerts: [{ status: "sent", context: { reason: "commercial_followup", event_key: "human-response:commitment-1" } }],
    now: new Date("2026-11-24T09:15:00.000Z"),
  });
  assert.equal(plans.length, 1);
  assert.equal(plans[0]?.eventKey, "human-response:commitment-1");
});

test("does not alert when human-state authority is unavailable or released", () => {
  assert.deepEqual(planHumanResponseAlerts({ commitments: [base], sourceMessages: source, authorities: [], existingAlerts: [], now: new Date("2026-11-24T10:31:00.000Z") }), []);
  assert.deepEqual(planHumanResponseAlerts({ commitments: [base], sourceMessages: source, authorities: [{ conversation_id: "conversation-1", released_at: "2026-11-24T09:30:00.000Z" }], existingAlerts: [], now: new Date("2026-11-24T10:31:00.000Z") }), []);
});

test("concurrent scans derive one stable event key and a fulfilled commitment revalidates to no alert", async () => {
  const args = {
    commitments: [{ ...base, due_at: "2026-11-24T09:01:00.000Z" }],
    sourceMessages: source,
    authorities: authority,
    existingAlerts: [],
    now: new Date("2026-11-24T09:15:00.000Z"),
  };
  const [first, second] = await Promise.all([
    Promise.resolve(planHumanResponseAlerts(args)),
    Promise.resolve(planHumanResponseAlerts(args)),
  ]);
  assert.equal(first[0]?.eventKey, "human-response:commitment-1");
  assert.equal(second[0]?.eventKey, first[0]?.eventKey);
  assert.deepEqual(
    planHumanResponseAlerts({
      ...args,
      commitments: [{ ...args.commitments[0], status: "fulfilled" }],
    }),
    [],
  );
});

test("a transient enqueue failure is retryable without changing the episode key", async () => {
  const supabase = scannerSupabase({
    enqueue: (call) => call === 0 ? { error: { code: "57014" } } : { error: null },
  });
  const first = await scanHumanResponseAlerts({ supabase: supabase as never, organizationId: "org-1", storeId: "store-1", now: new Date("2026-11-24T09:15:00.000Z") });
  const second = await scanHumanResponseAlerts({ supabase: supabase as never, organizationId: "org-1", storeId: "store-1", now: new Date("2026-11-24T09:15:00.000Z") });
  assert.equal(first.reason, "notification_enqueue_failed");
  assert.equal(first.alerted, 0);
  assert.equal(second.alerted, 1);
});

test("concurrent enqueue conflict is a successful single-notification outcome", async () => {
  const supabase = scannerSupabase({
    enqueue: (call) => call === 0 ? { error: null } : { error: { code: "23505" } },
  });
  const results = await Promise.all([
    scanHumanResponseAlerts({ supabase: supabase as never, organizationId: "org-1", storeId: "store-1", now: new Date("2026-11-24T09:15:00.000Z") }),
    scanHumanResponseAlerts({ supabase: supabase as never, organizationId: "org-1", storeId: "store-1", now: new Date("2026-11-24T09:15:00.000Z") }),
  ]);
  assert.deepEqual(results.map((result) => result.ok), [true, true]);
  assert.equal(results.reduce((total, result) => total + result.alerted, 0), 1);
});
