import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const source = fs.readFileSync(
    path.join(process.cwd(), "src/app/(app)/inbox/page.tsx"),
    "utf8"
);

const tree = ts.createSourceFile(
    "page.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX
);

const nodes: ts.Node[] = [];

function visit(node: ts.Node) {
    nodes.push(node);
    ts.forEachChild(node, visit);
}

visit(tree);

function compile(code: string) {
    return ts.transpileModule(code, {
        compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.CommonJS
        }
    }).outputText;
}

function getFunction(name: string) {
    const node = nodes.find(
        (n): n is ts.FunctionDeclaration =>
            ts.isFunctionDeclaration(n) && n.name?.text === name
    );

    assert.ok(node, name);
    return compile(node.getText(tree));
}

const summarize = new Function(
    getFunction("summarizeFollowupSnapshot") +
    "\nreturn summarizeFollowupSnapshot;"
)();

const matches = new Function(
    getFunction("matchesFollowupPresentationFilters") +
    "\nreturn matchesFollowupPresentationFilters;"
)();

const unavailable = {
    registered: null, attempted: null, nextAction: null
};

const a = {
    commercial_opportunity_id: "a",
    followup_id: "f-a",
    attempt_count: 2,
    next_action_at: "2026-12-05T14:00:00Z"
};

const b = {
    commercial_opportunity_id: "b",
    followup_id: "f-b",
    attempt_count: 0,
    next_action_at: null
};

const c = {
    commercial_opportunity_id: "c",
    followup_id: null
};

assert.deepEqual(summarize([a, b, c], 3, true), {
    registered: 2, attempted: 1, nextAction: 1
});
console.log("ok - canonical record summaries");

assert.deepEqual(summarize([], 0, true), {
    registered: 0, attempted: 0, nextAction: 0
});
console.log("ok - confirmed zero");

assert.deepEqual(summarize([], 0, false), unavailable);
assert.deepEqual(summarize([a], 2, true), unavailable);
assert.deepEqual(summarize([{}], 1, true), unavailable);
console.log("ok - unavailable and incomplete snapshots");

assert.deepEqual(summarize([a, { ...a }], 2, true), {
    registered: 1, attempted: 1, nextAction: 1
});

assert.deepEqual(
    summarize([a, { ...a, attempt_count: 3 }], 2, true),
    unavailable
);
console.log("ok - record identity and conflict protection");

assert.deepEqual(
    summarize([{ ...a, attempt_count: null }], 1, true),
    { registered: 1, attempted: null, nextAction: 1 }
);

assert.deepEqual(
    summarize([{ ...a, next_action_at: undefined }], 1, true),
    { registered: 1, attempted: 1, nextAction: null }
);
console.log("ok - missing fields do not become zero");

assert.equal(matches("offer", "urgent", "offer", "urgent"), true);
assert.equal(matches("visit", "urgent", "offer", "urgent"), false);
assert.equal(matches("offer", "low", "offer", "urgent"), false);
assert.equal(matches(null, null, "all", "all"), true);
assert.equal(matches(null, null, "unknown", "unknown"), true);
assert.equal(matches("visit", "high", "unknown", "all"), false);
assert.equal(matches("offer", "unknown", "all", "unknown"), true);
console.log("ok - type and priority filters");

const calls: string[] = [];
const toggle = new Function(
    "setOpenSection",
    getFunction("toggleSection") + "\nreturn toggleSection;"
)((value: string) => calls.push(value));

toggle("messages");
toggle("followup");
toggle("followup");

assert.deepEqual(calls, ["messages", "followup", "followup"]);
console.log("ok - direct section navigation");

assert.ok(source.includes(
    'useState<"followup" | "messages" | null>("followup")'
));
assert.ok(!source.includes("data-zion-kpi="));
assert.ok(!source.includes("selectAttentionKpi"));
assert.ok(source.includes("data-zion-followup-summary"));
assert.ok(source.includes("data-zion-followup-details"));
assert.ok(source.includes('id="followup-type-filter"'));
assert.ok(source.includes('id="followup-priority-filter"'));
assert.ok(source.includes('data-zion-icon="followup-contact"'));
assert.ok(source.includes("presentationFollowupRows.has(row)"));
assert.ok(source.includes("{followupCountLabel} oportunidades"));
console.log("ok - approved layout and canonical total");

assert.ok(source.includes(
    '  function toggleSection(section: "followup" | "messages")'
));
console.log("ok - legacy commercial test boundary preserved");

const declarations = [
    "attentionScope",
    "messageKpiAvailable",
    "commercialKpiAvailable",
    "followupKpiAvailable",
    "followupSnapshotVisible",
    "messageSnapshotVisible"
].map(name => {
    const node = nodes.find(
        (n): n is ts.VariableStatement =>
            ts.isVariableStatement(n) &&
            n.declarationList.declarations.some(
                d => d.name.getText(tree) === name
            )
    );

    assert.ok(node, name);
    return node.getText(tree);
});

const compiled = compile(declarations.join("\n"));
const scope = JSON.stringify(["org", "store"]);

const fixture = {
    organizationId: "org",
    activeStoreId: "store",
    canLoadInbox: true,
    loading: false,
    storeLoading: false,
    errorText: null,
    followupErrorText: null,
    followupHasLoadedSuccessfully: true,
    messageKpiScope: scope,
    commercialKpiScope: scope,
    followupKpiScope: scope
};

function readiness(overrides: Record<string, unknown> = {}) {
    const input = { ...fixture, ...overrides };
    return new Function(
        ...Object.keys(input),
        compiled +
        "\nreturn [messageKpiAvailable, commercialKpiAvailable, followupKpiAvailable, messageSnapshotVisible, followupSnapshotVisible];"
    )(...Object.values(input));
}

assert.deepEqual(readiness(), [true, true, true, true, true]);

assert.deepEqual(
    readiness({ activeStoreId: "other" }),
    [false, false, false, false, false]
);

assert.deepEqual(
    readiness({ commercialKpiScope: null }),
    [true, false, true, true, true]
);

assert.deepEqual(
    readiness({ followupErrorText: "reader failed" }),
    [true, true, false, true, true]
);

assert.deepEqual(
    readiness({ loading: true }),
    [false, false, false, true, true]
);

console.log("ok - availability, stale scope and snapshot retention");

console.log("FOLLOWUP_REDESIGN_R2: PASS");


// R3: distinct client counts and scoped detail navigation.

const eligibleClients = new Function(
    "getFollowupBucket",
    getFunction("countEligibleFollowupClients") +
    "\nreturn countEligibleFollowupClients;"
)((row: { bucket: string }) => row.bucket);

const detailKey = new Function(
    getFunction("getFollowupDetailKey") +
    "\nreturn getFollowupDetailKey;"
)();

const resolveDetail = new Function(
    "getFollowupDetailKey",
    getFunction("resolveFollowupDetailKey") +
    "\nreturn resolveFollowupDetailKey;"
)(detailKey);

const eligibleA = {
    lead_id: "client-a",
    commercial_opportunity_id: "op-a",
    conversation_id: "conv-a",
    followup_id: null,
    bucket: "ready"
};

const eligibleB = {
    ...eligibleA,
    commercial_opportunity_id: "op-b"
};

const blockedC = {
    ...eligibleA,
    lead_id: "client-c",
    commercial_opportunity_id: "op-c",
    bucket: "blocked"
};

const r3Totals = {
    all: 3, ready: 2, blocked: 1, waiting: 0
};

assert.equal(
    eligibleClients([eligibleA, eligibleB, blockedC], r3Totals, true),
    1
);

assert.equal(
    eligibleClients([eligibleA], r3Totals, true),
    null
);

assert.equal(
    eligibleClients([eligibleA, eligibleB, blockedC], r3Totals, false),
    null
);

assert.equal(
    eligibleClients([], { all: 0, ready: 0 }, true),
    0
);

assert.equal(
    eligibleClients(
        [{ ...eligibleA, lead_id: null }],
        { all: 1, ready: 1 },
        true
    ),
    null
);

console.log("ok - eligible clients counted by distinct identity");

const r3Key = detailKey(eligibleA);

assert.equal(resolveDetail(
    [eligibleA, eligibleB],
    { scope: "scope-a", key: r3Key },
    "scope-a",
    true
), r3Key);

assert.equal(resolveDetail(
    [eligibleA],
    { scope: "scope-a", key: r3Key },
    "scope-b",
    true
), null);

assert.equal(resolveDetail(
    [eligibleA, eligibleA],
    { scope: "scope-a", key: r3Key },
    "scope-a",
    true
), null);

assert.equal(resolveDetail(
    [],
    { scope: "scope-a", key: r3Key },
    "scope-a",
    true
), null);

assert.equal(resolveDetail(
    [eligibleA],
    { scope: "scope-a", key: r3Key },
    "scope-a",
    false
), null);

console.log("ok - unique scoped detail resolution");

assert.ok(source.includes("data-zion-segmented-navigation"));
assert.ok(source.includes("data-zion-compact-followup-row"));
assert.ok(source.includes("data-zion-individual-followup-view"));
assert.ok(source.includes("data-zion-compact-message-filters"));
assert.ok(source.includes('id="followup-status-filter"'));
assert.ok(source.includes('id="message-status-filter"'));

assert.ok(!source.includes(">Acompanhamento comercial</h1>"));
assert.ok(!source.includes("Organize as retomadas e acompanhe suas oportunidades."));

const pendingMetrics = [
    "Prontos para envio",
    "Enviados sem resposta",
    "Respondidos"
];

for (const label of pendingMetrics) {
    const matches = source.includes(
        'label: "' + label + '",'
    );

    assert.ok(matches, label);
}

console.log("ok - reference structure and explicit metric placeholders");
console.log("FOLLOWUP_REFERENCE_R3: PASS");
