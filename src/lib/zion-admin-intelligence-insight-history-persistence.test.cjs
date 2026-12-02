"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const migration = path.resolve(
  __dirname,
  "../../supabase/migrations/",
  "20261202230000_zion_admin_insight_history_v1.sql",
);

const sql = fs.readFileSync(migration,"utf8");

const source = sql.replace(
  /^\s*--.*$/gm,"",
);

const names = [
  "apply_zion_admin_insight_history_by_system",
  "read_zion_admin_insight_history_heads_by_system",
  "read_zion_admin_insight_history_events_by_system",
];

function body(name) {
  const pattern = new RegExp(
    "CREATE FUNCTION public\\." + name +
    "\\([\\s\\S]*?AS \\$function\\$" +
    "([\\s\\S]*?)\\$function\\$;",
  );

  const match = source.match(pattern);

  assert.ok(match,name);

  return match[1];
}

function contains(text,patterns) {
  for(const pattern of patterns) {
    assert.match(text,pattern);
  }
}

test("01 migration is isolated with exact two tables and three authorities",()=>{
  assert.match(source,/^\s*BEGIN;/);
  assert.match(source,/COMMIT;\s*$/);

  assert.deepEqual(
    [...source.matchAll(
      /CREATE TABLE public\.(\w+)/g,
    )].map(m=>m[1]),
    [
      "zion_admin_insight_history_heads",
      "zion_admin_insight_history_events",
    ],
  );

  assert.deepEqual(
    [...source.matchAll(
      /CREATE FUNCTION public\.(\w+)/g,
    )].map(m=>m[1]),
    names,
  );

  assert.doesNotMatch(
    source,
    /CREATE OR REPLACE|DROP TABLE|DROP FUNCTION/i,
  );
});

test("02 semantic identity and immutable event uniqueness",()=>{
  contains(source,[
    /identity text COLLATE "C" PRIMARY KEY/,
    /CREATE UNIQUE INDEX zion_insight_head_semantic_identity_uq/,
    /\(\(identity::jsonb\)\)/,
    /PRIMARY KEY \(identity, observed_at\)/,
    /ON DELETE RESTRICT/,
    /CREATE INDEX zion_insight_head_store_identity_idx/,
    /America\/Sao_Paulo/,
  ]);

  assert.doesNotMatch(
    source,
    /ON DELETE CASCADE|ON CONFLICT[\s\S]*?DO NOTHING/i,
  );
});

test("03 private tables and service-only protected functions",()=>{
  assert.equal(
    [...source.matchAll(
      /ENABLE ROW LEVEL SECURITY;/g,
    )].length,
    2,
  );

  assert.equal(
    [...source.matchAll(
      /SECURITY DEFINER/g,
    )].length,
    3,
  );

  assert.equal(
    [...source.matchAll(
      /SET search_path = ''/g,
    )].length,
    3,
  );

  for(const name of names) {
    const fn = body(name);

    assert.match(
      fn,
      /IF auth\.role\(\) IS DISTINCT FROM 'service_role'/,
    );

    assert.match(
      fn,
      /USING ERRCODE = '42501'/,
    );
  }

  contains(source,[
    /REVOKE ALL ON TABLE[\s\S]*?FROM PUBLIC, anon, authenticated, service_role;/,
    /REVOKE ALL ON FUNCTION[\s\S]*?FROM PUBLIC, anon, authenticated, service_role;/,
    /GRANT EXECUTE ON FUNCTION[\s\S]*?TO service_role;/,
  ]);

  assert.equal(
    [...source.matchAll(/\bOWNER TO postgres;/g)].length,
    5,
  );

  assert.doesNotMatch(
    source,
    /CREATE POLICY|GRANT\s+(SELECT|INSERT|UPDATE|DELETE|ALL)/i,
  );
});

test("04 writer checks identity scope clock and expected version",()=>{
  const writer = body(names[0]);

  contains(writer,[
    /pg_advisory_xact_lock/,
    /FOR UPDATE;/,
    /ZION_INSIGHT_VERSION_CONFLICT/,
    /ZION_INSIGHT_STALE_OBSERVATION/,
    /ZION_INSIGHT_CONFLICTING_REPLAY/,
    /ZION_INSIGHT_REPLAY_EVENT_MISMATCH/,
    /ZION_INSIGHT_DUPLICATE_PLAN_IDENTITY/,
    /ZION_INSIGHT_IDENTITY_MISMATCH/,
    /ZION_INSIGHT_SCOPE_LEAK/,
    /ZION_INSIGHT_UNKNOWN_STORE/,
    /FROM public\.stores AS s/,
    /ZION_INSIGHT_DAY_MISMATCH/,
    /HH24:MI:SS\.US/,
    /v_clock > clock_timestamp\(\)/,
    /latest_observed_at = v_old\.latest_observed_at/,
  ]);

  assert.ok(
    writer.indexOf("pg_advisory_xact_lock") <
    writer.indexOf("FOR v_change IN"),
  );
});

test("05 historical transitions and same-day dedup remain bounded",()=>{
  const writer = body(names[0]);

  contains(writer,[
    /ZION_INSIGHT_FIRST_IDENTIFICATION_CHANGED/,
    /ZION_INSIGHT_UNAUTHORIZED_RESOLUTION/,
    /ZION_INSIGHT_INVALID_INITIAL_HEAD/,
    /ZION_INSIGHT_REDUNDANT_EVENT/,
    /ZION_INSIGHT_INVALID_EVENT_CONTRACT/,
    /v_evolution := 'aggravated'/,
    /v_evolution := 'improved'/,
    /v_evolution := 'persistent'/,
    /'evidence_insufficient'/,
    /'condition_not_met'/,
    /v_old\.head->'latestObservation' =/,
    /v_next->'lastTriggeredSeverity'/,
    /v_next->'lastTriggeredAt'/,
  ]);

  assert.doesNotMatch(
    writer,
    /'normalized'|'recurring'|'resolved'/,
  );
});

test("06 writes are restricted to the two history tables",()=>{
  const writer = body(names[0]);

  assert.deepEqual(
    [...writer.matchAll(
      /INSERT INTO public\.(\w+)/g,
    )].map(m=>m[1]),
    [
      "zion_admin_insight_history_heads",
      "zion_admin_insight_history_events",
    ],
  );

  assert.deepEqual(
    [...writer.matchAll(
      /UPDATE public\.(\w+)/g,
    )].map(m=>m[1]),
    ["zion_admin_insight_history_heads"],
  );

  assert.doesNotMatch(
    writer,
    /\bDELETE FROM\b|\bTRUNCATE\b|\bEXECUTE\b|\bEXCEPTION\s+WHEN\b/i,
  );

  assert.doesNotMatch(
    source,
    /cron\.schedule|net\.http|http_post|pg_notify|CREATE TRIGGER/i,
  );
});

test("07 readers paginate without cross-store data leakage",()=>{
  const heads = body(names[1]);
  const events = body(names[2]);

  for(const reader of [heads,events]) {
    contains(reader,[
      /p_limit NOT BETWEEN 1 AND 250/,
      /h\.store_id = p_store_id/,
      /LIMIT \(p_limit \+ 1\)/,
      /v_rows := v_rows - p_limit/,
    ]);

    assert.doesNotMatch(
      reader,
      /\bINSERT INTO\b|\bUPDATE public\b|\bDELETE FROM\b/i,
    );
  }

  contains(heads,[
    /h\.identity > p_after_identity COLLATE "C"/,
    /'nextAfterIdentity'/,
    /'heads',v_rows/,
  ]);

  contains(events,[
    /ON h\.identity = e\.identity/,
    /e\.identity = p_identity/,
    /e\.observed_at < p_before/,
    /ORDER BY e\.observed_at DESC/,
    /'nextBefore'/,
  ]);
});

test("08 exact historical result contract and non-operational safeguards",()=>{
  const writer = body(names[0]);

  contains(writer,[
    /'createdIdentities',v_created/,
    /'updatedHeads',v_updated/,
    /'appendedEvents',v_appended/,
    /'exactReplays',v_replayed/,
    /'sameDayEventsSuppressed',v_suppressed/,
    /ZION_INSIGHT_PLAN_TOO_LARGE/,
    /ZION_INSIGHT_SELECTED_EVIDENCE_MISSING/,
    /recommendation,automaticExecution/,
    /recommendation,humanDecisionRequired/,
    /v_decision->>'ruleId' = 'M03'/,
  ]);

  console.log(
    "EVIDENCE|PERSISTENCE_STATIC_CONTRACT|PASS",
  );

  console.log(
    "LIMITATION|POSTGRES_RUNTIME_NOT_EXECUTED",
  );

  console.log(
    "LIMITATION|REAL_CONCURRENCY_NOT_EXECUTED",
  );
});
