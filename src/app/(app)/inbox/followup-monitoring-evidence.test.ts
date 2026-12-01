import assert from "node:assert/strict";

import {
    classifyFollowupCycle,
    summarizeFollowupMonitoring,
    type FollowupCycleEvidence
} from "./followup-monitoring-evidence";

const base: FollowupCycleEvidence = {
    organizationId: "org-a",
    storeId: "store-a",
    opportunityId: "op-a",
    followupId: "followup-a",
    cycle: 1,
    canonicalIdentityConfirmed: true,
    active: true,
    delivery: "none",
    sendAuthorization: "unknown",
    acceptedAt: null,
    replyEvidence: "unknown",
    replyAt: null
};

const ready: FollowupCycleEvidence = {
    ...base,
    delivery: "prepared",
    sendAuthorization: "confirmed"
};

const sent: FollowupCycleEvidence = {
    ...base,
    opportunityId: "op-b",
    followupId: "followup-b",
    delivery: "accepted",
    acceptedAt: "2026-12-01T12:00:00Z",
    replyEvidence: "absent"
};

const responded: FollowupCycleEvidence = {
    ...sent,
    opportunityId: "op-c",
    followupId: "followup-c",
    replyEvidence: "confirmed",
    replyAt: "2026-12-01T13:00:00Z"
};

const scope = {
    organizationId: "org-a",
    storeId: "store-a"
};

function check(name: string, fn: () => void) {
    fn();
    console.log("PASS | " + name);
}

check("activation is not preparation", () => {
    assert.equal(classifyFollowupCycle(base), "not_counted");
});

check("prepared and authorized", () => {
    assert.equal(classifyFollowupCycle(ready), "ready");
});

check("prepared but blocked", () => {
    assert.equal(classifyFollowupCycle({
        ...ready, sendAuthorization: "absent"
    }), "not_counted");
});

check("preparation without authorization evidence", () => {
    assert.equal(classifyFollowupCycle({
        ...ready, sendAuthorization: "unknown"
    }), "unknown");
});

check("inactive cycle cannot be ready", () => {
    assert.equal(classifyFollowupCycle({
        ...ready, active: false
    }), "not_counted");
});

check("uncertain delivery is not accepted", () => {
    assert.equal(classifyFollowupCycle({
        ...base, delivery: "uncertain"
    }), "unknown");
});

check("accepted without reply", () => {
    assert.equal(classifyFollowupCycle(sent), "unanswered");
});

check("correlated reply after acceptance", () => {
    assert.equal(classifyFollowupCycle(responded), "responded");
});

check("reply before acceptance is not a response", () => {
    assert.equal(classifyFollowupCycle({
        ...responded,
        replyAt: "2026-12-01T11:00:00Z"
    }), "unknown");
});

check("acceptance date is required", () => {
    assert.equal(classifyFollowupCycle({
        ...sent, acceptedAt: null
    }), "unknown");
});

check("missing reply evidence is not absence", () => {
    assert.equal(classifyFollowupCycle({
        ...sent, replyEvidence: "unknown"
    }), "unknown");
});

check("legacy identity is unavailable", () => {
    assert.equal(classifyFollowupCycle({
        ...sent, canonicalIdentityConfirmed: false
    }), "unknown");
});

check("three distinct classified cycles", () => {
    const result = summarizeFollowupMonitoring(
        [ready, sent, responded], scope, true
    );

    assert.equal(result.available, true);
    assert.equal(result.ready, 1);
    assert.equal(result.unanswered, 1);
    assert.equal(result.responded, 1);
});

check("confirmed empty scope", () => {
    const result = summarizeFollowupMonitoring([], scope, true);

    assert.equal(result.available, true);
    assert.equal(result.ready, 0);
    assert.equal(result.unanswered, 0);
    assert.equal(result.responded, 0);
});

check("incomplete coverage cannot become zero", () => {
    const result = summarizeFollowupMonitoring([], scope, false);

    assert.equal(result.available, false);
    assert.equal(result.ready, null);
    assert.equal(result.unanswered, null);
    assert.equal(result.responded, null);
});

check("duplicate cycle cannot inflate totals", () => {
    const result = summarizeFollowupMonitoring(
        [ready, ready], scope, true
    );

    assert.equal(result.duplicateIdentity, true);
    assert.equal(result.confirmed, null);
    assert.equal(result.ready, null);
});

check("cross-store input fails closed", () => {
    const result = summarizeFollowupMonitoring([
        ready,
        { ...sent, storeId: "store-b" }
    ], scope, true);

    assert.equal(result.invalidScope, true);
    assert.equal(result.confirmed, null);
    assert.equal(result.available, false);
});

check("cross-organization input fails closed", () => {
    const result = summarizeFollowupMonitoring([
        { ...ready, organizationId: "org-b" }
    ], scope, true);

    assert.equal(result.invalidScope, true);
    assert.equal(result.confirmed, null);
});

check("unknown historical cycle preserves uncertainty", () => {
    const result = summarizeFollowupMonitoring([
        ready,
        { ...sent, canonicalIdentityConfirmed: false }
    ], scope, true);

    assert.equal(result.unknownCycles, 1);
    assert.equal(result.ready, null);
    assert.equal(result.confirmed?.ready, 1);
});

console.log("FOLLOWUP_MONITORING_CONTRACT | 19/19 PASS");
