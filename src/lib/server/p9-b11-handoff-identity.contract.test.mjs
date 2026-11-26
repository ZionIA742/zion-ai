import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(
  new URL("./generate-and-save-ai-sales-reply.ts", import.meta.url),
  "utf8",
);
const migration = readFileSync(
  new URL("../../../supabase/migrations/20261126210000_p9_b11_operational_handoff_identity.sql", import.meta.url),
  "utf8",
);
const runner = readFileSync(
  new URL("../../../supabase/homologation/20261126210001_p9_b11_handoff_identity_rollback.sql", import.meta.url),
  "utf8",
);

test("P9 B11 handoff identity contract is scoped and fail-closed", () => {
  const migrationBody = migration.slice(
    migration.indexOf("select pg_advisory_xact_lock"),
    migration.lastIndexOf("\ncommit;"),
  );
  const runnerBody = runner.slice(
    runner.indexOf("select pg_advisory_xact_lock"),
    runner.indexOf("\n\n-- Functional checks"),
  );
  assert.equal(
    migrationBody.replace(/\s+/g, " ").trim(),
    runnerBody.replace(/\s+/g, " ").trim(),
    "runner must contain the exact migration body",
  );

  for (const taskType of [
    "commercial_visit_request",
    "commercial_quote_request",
    "customer_human_handoff_request",
  ]) {
    assert.match(migration, new RegExp(taskType));
    assert.match(runner, new RegExp(taskType));
  }
  assert.match(migration, /create unique index store_assistant_operational_tasks_handoff_operation_key_uidx/i);
  assert.match(migration, /nullif\(btrim\(task_payload ->> 'operation_key'\), ''\) is not null/i);
  assert.match(source, /buildCommercialHandoffOperationKey/);
  assert.match(source, /isUniqueViolation\(error\)/);
  assert.match(source, /findHandoffTaskByOperationKey/);
  assert.match(source, /sourceMessageId: generationAnchorMessageId/);
  assert.match(source, /same_handoff_operation_already_exists/);
  assert.match(source, /const exactTaskNotification = exactTask/);
  assert.match(source, /notificationResult = await deps\.enqueueNotification/);
  assert.match(source, /sourceIdentity =\s*sourceObjectId\s*\|\|/);
  assert.doesNotMatch(migration, /p9_10_4_d_guard_recovery_row_write/);
  assert.doesNotMatch(runner, /tgname = 'p9_10_4_d_guard_recovery_row_write'/);
  assert.match(runner, /trg_p9_10_4_d_i4_store_assistant_operational_tasks/);
  assert.match(runner, /p9_10_4_d_guard_recovery_row_write/);
  assert.match(runner, /P9_B11_DUPLICATE_WRONG_SQLSTATE/);
  assert.match(runner, /P9_B11_ROLLBACK_FIXTURE_RESIDUE/);
  assert.match(runner, /rollback;/i);
  assert.match(runner, /P9_B11_ROLLBACK_INDEX_RESIDUE/);
  assert.match(runner, /P9_B11_ROLLBACK_FIXTURE_RESIDUE/);
});
