import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL("../../../supabase/migrations/20261130040000_p19a_f12_14_k_trusted_webhook_echo_ingress.sql", import.meta.url);
const rollbackUrl = new URL("../../../supabase/homologation/20261130050001_p19a_f12_14_n3_production_schema_compatibility_runner.sql", import.meta.url);
const iUrl = new URL("../../../supabase/migrations/20261130030000_p19a_f12_14_i_pending_human_echo_concurrency_fence.sql", import.meta.url);

test("F12.14-K preserves I then adds the trusted atomic ingress contract", async () => {
  const [i, k, rollback] = await Promise.all([
    readFile(iUrl, "utf8"),
    readFile(migrationUrl, "utf8"),
    readFile(rollbackUrl, "utf8"),
  ]);
  assert.ok(i.includes("conversation_pending_human_echoes"));
  assert.ok(k.includes("persist_human_echo_at_trusted_ingress_by_system"));
  assert.ok(k.includes("insert_message"));
  assert.ok(k.includes("channel_whatsapp_inbox"));
  assert.ok(k.includes("for update"));
  assert.ok(k.includes("released_at"));
  assert.ok(k.includes("claim_whatsapp_status_event_by_system"));
  assert.match(k, /event_kind','message_echo_historical/);
  assert.match(k, /select \* into v_message from public\.insert_message/);
  assert.equal((k.match(/perform public\.human_takeover_conversation\(/g) || []).length, 1);
  assert.match(k, /v_insert_message_prorettype oid/);
  assert.match(k, /v_insert_message_prorettype is distinct from v_messages_type/);
  assert.doesNotMatch(k, /pg_get_function_result\(v_insert_message\)/);
  assert.match(k, /human_release_conversation_to_ai\(uuid,text,text\)/);
  assert.match(k, /panel_release_conversation_to_ai_scoped\(uuid,uuid,text,text\)/);
  assert.match(k, /e\.conversation_id = v_thread\.conversation_id/);
  assert.doesNotMatch(k, /supabase\.test|missing.*rpc/i);
  assert.match(rollback, /create table if not exists public\.conversation_pending_human_echoes/i);
  assert.match(rollback, /persist_human_echo_at_trusted_ingress_by_system/);
  assert.match(rollback, /claim_whatsapp_status_event_by_system/);
  assert.match(rollback, /SET LOCAL ROLE service_role/);
  assert.match(rollback, /request\.jwt\.claim\.role/);
  assert.match(rollback, /ROLLBACK;/i);
  assert.doesNotMatch(rollback, /\\(?:ir|i)\s/);
  assert.doesNotMatch(rollback, /conversations\s+[^;]*updated_at/i);
  assert.doesNotMatch(rollback, /COMMIT\s*;/i);
  assert.doesNotMatch(rollback, /COMMIT\s*FOLLOWS/i);
  assert.doesNotMatch(rollback, /ORDER BY c\.id DESC[\s\S]*LIMIT 1/);
  assert.doesNotMatch(rollback, /ORDER BY m\.id DESC[\s\S]*LIMIT 1/);
});
