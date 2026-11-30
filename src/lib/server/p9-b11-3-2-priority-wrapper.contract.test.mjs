import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";

const migration = fs.readFileSync(
  "supabase/migrations/20261130020000_p9_b11_3_2_priority_system_wrapper_projection.sql",
  "utf8",
);
const homologation = fs.readFileSync(
  "supabase/homologation/20261130020001_p9_b11_3_2_priority_system_wrapper_transactional.sql",
  "utf8",
);
const source = fs.readFileSync(
  "supabase/migrations/20261115030000_p9_10_5_abc_runtime_authority_and_lock_order.sql",
  "utf8",
);

test("B11 3.2 identifies and corrects the historical SELECT-star mismatch", () => {
  assert.match(source, /create or replace function public\.p9_10_5_resolve_commercial_opportunity_priority_by_system/);
  assert.match(source, /select \*\s+from public\.p9_resolve_commercial_opportunity_priority_internal/);
  assert.match(migration, /engine_row\.organization_id/);
  assert.match(migration, /engine_row\.evaluated_as_of/);
  assert.doesNotMatch(migration, /select \*\s+from public\.p9_resolve_commercial_opportunity_priority_internal/);
});

test("B11 3.2 keeps the reader service-only and scoped", () => {
  assert.match(migration, /auth\.role\(\) is distinct from 'service_role'/);
  assert.match(migration, /revoke all on function public\.p9_10_5_resolve_commercial_opportunity_priority_by_system/);
  assert.match(migration, /grant execute on function public\.p9_10_5_resolve_commercial_opportunity_priority_by_system[\s\S]*to service_role/);
  assert.match(migration, /p9_resolve_commercial_opportunity_priority_internal/);
  assert.match(homologation, /INVALID_SCOPE_ACCEPTED/);
  assert.match(homologation, /state/);
  assert.match(homologation, /msg/);
  assert.match(homologation, /null_organization/);
  assert.match(homologation, /null_store/);
  assert.match(homologation, /null_opportunity/);
  assert.match(homologation, /null_as_of/);
  assert.match(homologation, /sqlstate\s+is distinct from\s+t\.state/i);
  assert.match(homologation, /sqlerrm\s+is distinct from\s+t\.msg/i);
  assert.match(homologation, /rollback;/i);
  assert.match(homologation, /set local role service_role/i);
  assert.match(homologation, /request\.jwt\.claims/);
  assert.match(homologation, /ENGINE_RETURN_COUNT_INVALID/);
  assert.match(homologation, /WRAPPER_METADATA_INVALID/);
  assert.match(homologation, /WRAPPER_ACL_INVALID/);
  assert.match(homologation, /UNEXPECTED_EXECUTE_GRANT/);
  assert.match(homologation, /PROTECTED_ACL_CHANGED/);
  assert.match(homologation, /NINE_COLUMN_MISMATCH/);
  assert.match(homologation, /SCOPE_OR_AS_OF_MISMATCH/);
  assert.match(homologation, /'opportunity'/);
  assert.match(homologation, /'followups'/);
  assert.match(homologation, /'messages'/);
  assert.match(homologation, /PASS_BEFORE_ROLLBACK/);
});

test("B11 3.2 preserves the approved migration and the nine-column TS contract", () => {
  const migrationHash = crypto.createHash("sha256").update(migration).digest("hex").toUpperCase();
  assert.equal(
    migrationHash,
    "72BF555E7FDD5C0040E019E0AC37DDFF99FBDA84DD615F2591C0B9CE604D64D5",
  );
  for (const column of [
    "organization_id", "store_id", "commercial_opportunity_id", "lifecycle_cycle",
    "opportunity_stage", "priority_band", "reason_codes", "authority_basis", "evaluated_as_of",
  ]) {
    assert.match(migration, new RegExp(`\\b${column}\\b`));
    assert.match(homologation, new RegExp(`\\b${column}\\b`));
  }
  const consumer = fs.readFileSync("src/lib/server/contextual-reconstruction-aggregator.ts", "utf8");
  assert.match(consumer, /p9_10_5_resolve_commercial_opportunity_priority_by_system/);
  assert.match(consumer, /row\.opportunity_stage/);
  assert.match(consumer, /row\.lifecycle_cycle/);
  assert.match(consumer, /row\.organization_id/);
  assert.match(consumer, /row\.store_id/);
  assert.match(consumer, /row\.commercial_opportunity_id/);
});

test("B11 3.2 runner embeds the migration body without its original transaction commands", () => {
  const normalizeLineEndings = (value) => value.replace(/\r\n?/g, "\n");
  const migrationText = normalizeLineEndings(migration);
  const homologationText = normalizeLineEndings(homologation);
  const migrationBody = migrationText.slice(
    migrationText.indexOf("create or replace function public.p9_10_5_resolve_commercial_opportunity_priority_by_system"),
    migrationText.lastIndexOf("commit;"),
  ).trim();
  const runnerStart = homologationText.indexOf(
    "create or replace function public.p9_10_5_resolve_commercial_opportunity_priority_by_system",
  );
  const runnerEnd = homologationText.indexOf("$postcondition$;", runnerStart) + "$postcondition$;".length;
  assert.notEqual(runnerStart, -1);
  assert.notEqual(runnerEnd, "$postcondition$;".length - 1);
  const runnerBody = homologationText.slice(runnerStart, runnerEnd).trim();
  assert.equal(runnerBody, migrationBody);
  assert.equal((homologation.match(/\bcommit\s*;/gi) || []).length, 0);
  assert.match(homologation, /rollback\s*;/i);
});
