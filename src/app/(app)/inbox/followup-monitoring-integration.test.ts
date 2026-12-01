
import assert from "node:assert/strict";

import {
  parseFollowupMonitoringSnapshot,
  summarizeFollowupMonitoringForDisplay,
  followupMonitoringTimeline
} from "./followup-monitoring-evidence";

let passed = 0;

function check(name: string, run: () => void) {
  run();
  passed++;
  console.log("ok - " + name);
}

const org = "org-a";
const store = "store-a";

function cycle(overrides: Record<string, unknown> = {}) {
  return {
    organizationId: org,
    storeId: store,
    opportunityId: "op-a",
    followupId: "followup-a",
    cycle: 1,
    canonicalIdentityConfirmed: true,
    active: true,
    delivery: "none",
    preparationEvidence: "absent",
    sendAuthorization: "unknown",
    acceptedAt: null,
    replyEvidence: "unknown",
    replyAt: null,
    ...overrides
  };
}

function response(
  cycles: unknown[] = [],
  legacyMessages = 0,
  complete = true
) {
  return {
    contractVersion: 1,
    organizationId: org,
    storeId: store,
    coverageComplete: complete,
    coverage: {
      scope: "canonical_followup_cycles",
      legacyHistoryIncluded: false,
      preparationEvidenceSupported: true,
      positiveSendAuthorizationSupported: false,
      positiveReplyCorrelationSupported: true,
      replyCorrelationMethod: "unambiguous_contextual_return_v2",
      legacyMessages
    },
    cycles,
    historyRequested: false,
    historyOpportunityId: null,
    historyComplete: null,
    history: []
  };
}

function parse(raw: unknown) {
  const parsed = parseFollowupMonitoringSnapshot(
    raw, org, store, null
  );

  assert.ok(parsed);
  return parsed;
}

const acceptance = "2026-12-01T10:00:00Z";
const reply = "2026-12-01T10:05:00Z";

check("real zero on complete canonical coverage", () => {
  const metrics = summarizeFollowupMonitoringForDisplay(
    parse(response())
  );

  assert.equal(metrics.ready.value, 0);
  assert.equal(metrics.unanswered.value, 0);
  assert.equal(metrics.responded.value, 0);
});

check("legacy history does not become a false zero", () => {
  const metrics = summarizeFollowupMonitoringForDisplay(
    parse(response([], 14))
  );

  assert.equal(metrics.ready.value, 0);
  assert.equal(metrics.unanswered.value, null);
  assert.equal(metrics.responded.value, null);
});

check("prepared is not final send authorization", () => {
  const metrics = summarizeFollowupMonitoringForDisplay(
    parse(response([cycle({
      delivery: "prepared",
      preparationEvidence: "confirmed"
    })]))
  );

  assert.equal(metrics.ready.value, 1);
  assert.equal(metrics.unanswered.value, 0);
  assert.equal(metrics.responded.value, 0);
});

check("accepted without identified reply", () => {
  const metrics = summarizeFollowupMonitoringForDisplay(
    parse(response([cycle({
      delivery: "accepted",
      acceptedAt: acceptance,
      replyEvidence: "absent"
    })]))
  );

  assert.equal(metrics.ready.value, 0);
  assert.equal(metrics.unanswered.value, 1);
  assert.equal(metrics.responded.value, 0);
});

check("confirmed contextual response", () => {
  const metrics = summarizeFollowupMonitoringForDisplay(
    parse(response([cycle({
      delivery: "accepted",
      acceptedAt: acceptance,
      replyEvidence: "confirmed",
      replyAt: reply
    })]))
  );

  assert.equal(metrics.unanswered.value, 0);
  assert.equal(metrics.responded.value, 1);
});

check("partial coverage preserves confirmed lower bounds", () => {
  const metrics = summarizeFollowupMonitoringForDisplay(
    parse(response([cycle({
      delivery: "accepted",
      acceptedAt: acceptance,
      replyEvidence: "confirmed",
      replyAt: reply
    })], 14))
  );

  assert.equal(metrics.responded.value, "\u2265 1");
  assert.equal(metrics.unanswered.value, null);
});

check("ambiguous reply cannot become a false zero", () => {
  const metrics = summarizeFollowupMonitoringForDisplay(
    parse(response([cycle({
      delivery: "accepted",
      acceptedAt: acceptance,
      replyEvidence: "unknown"
    })]))
  );

  assert.equal(metrics.ready.value, 0);
  assert.equal(metrics.unanswered.value, null);
  assert.equal(metrics.responded.value, null);
});

check("unknown preparation does not block delivery metrics", () => {
  const metrics = summarizeFollowupMonitoringForDisplay(
    parse(response([cycle({
      delivery: "prepared",
      preparationEvidence: "unknown"
    })]))
  );

  assert.equal(metrics.ready.value, null);
  assert.equal(metrics.unanswered.value, 0);
  assert.equal(metrics.responded.value, 0);
});

check("uncertain delivery is not a sent message", () => {
  const metrics = summarizeFollowupMonitoringForDisplay(
    parse(response([cycle({
      delivery: "uncertain",
      preparationEvidence: "unknown"
    })]))
  );

  assert.equal(metrics.unanswered.value, null);
  assert.equal(metrics.responded.value, null);
});

check("incomplete canonical coverage cannot become zero", () => {
  const metrics = summarizeFollowupMonitoringForDisplay(
    parse(response([], 0, false))
  );

  assert.equal(metrics.ready.value, null);
  assert.equal(metrics.unanswered.value, null);
  assert.equal(metrics.responded.value, null);
});

check("reject wrong organization", () => {
  assert.equal(
    parseFollowupMonitoringSnapshot(
      response(), "org-b", store, null
    ),
    null
  );
});

check("reject cross-store cycle", () => {
  assert.equal(
    parseFollowupMonitoringSnapshot(
      response([cycle({storeId: "store-b"})]),
      org, store, null
    ),
    null
  );
});

check("reject duplicate cycle identity", () => {
  assert.equal(
    parseFollowupMonitoringSnapshot(
      response([cycle(), cycle()]),
      org, store, null
    ),
    null
  );
});

check("reject invalid acceptance chronology", () => {
  assert.equal(
    parseFollowupMonitoringSnapshot(
      response([cycle({
        delivery: "accepted",
        acceptedAt: acceptance,
        replyEvidence: "confirmed",
        replyAt: acceptance
      })]),
      org, store, null
    ),
    null
  );
});

check("reject unauthorized positive send assertion", () => {
  assert.equal(
    parseFollowupMonitoringSnapshot(
      response([cycle({sendAuthorization: "confirmed"})]),
      org, store, null
    ),
    null
  );
});

check("history is opportunity scoped", () => {
  const raw = {
    ...response([
      cycle({
        delivery: "accepted",
        acceptedAt: acceptance,
        replyEvidence: "confirmed",
        replyAt: reply
      }),
      cycle({
        opportunityId: "op-b",
        followupId: "followup-b",
        delivery: "accepted",
        acceptedAt: acceptance,
        replyEvidence: "absent"
      })
    ]),
    historyRequested: true,
    historyOpportunityId: "op-a",
    historyComplete: true,
    history: [{
      eventId: "event-a",
      followupId: "followup-a",
      cycle: 1,
      eventType: "attempt_recorded",
      actorType: "system",
      createdAt: "2026-12-01T09:59:00Z"
    }]
  };

  const parsed = parseFollowupMonitoringSnapshot(
    raw, org, store, "op-a"
  );

  assert.ok(parsed);

  const items = followupMonitoringTimeline(
    parsed, "op-a"
  );

  assert.equal(items.length, 3);
  assert.equal(items[0].date, reply);
  assert.ok(
    items.every(item => !item.id.includes("followup-b"))
  );

  assert.deepEqual(
    followupMonitoringTimeline(parsed, "op-b"), []
  );

  assert.equal(
    parseFollowupMonitoringSnapshot(
      raw, org, store, "op-b"
    ),
    null
  );
});

assert.equal(passed, 16);
console.log("FOLLOWUP_R512_INTEGRATION_TESTS: 16/16 PASS");
