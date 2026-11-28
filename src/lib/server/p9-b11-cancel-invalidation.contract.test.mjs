import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261126230000_p9_b11_cancel_invalidates_correlated_operational_tasks.sql", "utf8");
const worker = readFileSync("src/lib/server/process-assistant-operational-tasks.ts", "utf8");

test("P9 B11 2.4 migration is atomic and fail-closed", () => {
  assert.match(migration, /BEGIN;[\s\S]*create or replace function/i);
  assert.match(migration, /COMMIT;\s*$/);
  assert.doesNotMatch(migration, /pg_catalog\.nullif\s*\(/i);
  assert.match(migration, /NULLIF\s*\(/i);
  assert.match(migration, /v_request_role\s+IS DISTINCT FROM 'service_role'/i);
  assert.match(migration, /v_request_role\s+IS DISTINCT FROM 'postgres'/i);
  assert.match(migration, /set search_path = pg_catalog, public, pg_temp/);
  assert.match(migration, /alter function public\.cancel_store_appointment[\s\S]*owner to postgres/);
  assert.match(migration, /'skipped', queue_row\.status = 'pending' and coalesce\(queue_row\.attempts, 0\) = 0/);
  assert.match(migration, /'sideEffectStatus', case[\s\S]*'not_started'[\s\S]*'may_have_started'/);
  assert.match(migration, /'sideEffectStatus', case[\s\S]*coalesce\(evidence_queue\.attempts, 0\) > 0/);
});

test("P9 B11 cancellation evidence distinguishes never-executed from started work", () => {
  const classify = (status, attempts) => {
    const mayHaveStarted = status === "processing" || (attempts ?? 0) > 0;
    return {
      skipped: !mayHaveStarted,
      sideEffectStatus: mayHaveStarted ? "may_have_started" : "not_started",
    };
  };

  assert.deepEqual(classify("pending", 0), { skipped: true, sideEffectStatus: "not_started" });
  assert.deepEqual(classify("pending", 2), { skipped: false, sideEffectStatus: "may_have_started" });
  assert.deepEqual(classify("processing", 0), { skipped: false, sideEffectStatus: "may_have_started" });
  assert.deepEqual(classify("processing", 1), { skipped: false, sideEffectStatus: "may_have_started" });
});

test("worker validates commercial identity before appointment-task invalidation", () => {
  const opportunityCheck = worker.indexOf("Divergencia de oportunidade comercial entre task e compromisso.");
  const invalidation = worker.indexOf('invalidation_reason: "linked_appointment_not_active"');
  assert.ok(opportunityCheck >= 0 && invalidation > opportunityCheck);
  assert.match(worker, /\.in\("status", \["open", "waiting_customer_response", "waiting_user_choice", "ready_to_execute", "in_progress"\]\)\s*\.select\("id"\)/);
  assert.match(worker, /reason: "queue_cancelled_during_processing"/);
  assert.match(worker, /sideEffectStatus: "may_have_started"/);
  assert.match(worker, /\.eq\("status", "processing"\)[\s\S]*?\.select\("id"\)/);
  assert.match(worker, /\.eq\("locked_by", args\.queue\.locked_by \|\| ""\)/);
  assert.match(worker, /reason: "queue_cancelled_during_processing",\s*sideEffectStatus: "may_have_started"/);
  assert.doesNotMatch(worker, /reason: "queue_cancelled_during_processing",\s*skipped: true/);
  assert.match(worker, /\.eq\("locked_at", row\.locked_at \|\| ""\)[\s\S]*\.eq\("locked_by", row\.locked_by \|\| ""\)/);
  assert.match(worker, /Task de criacao deixou de estar sob autoridade ativa; patch nao aplicado\./);
  assert.match(worker, /reason: "task_terminal_no_retry"/);
});

