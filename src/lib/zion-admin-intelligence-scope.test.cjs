const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const ts = require("typescript");

const previousLoader = require.extensions[".ts"];

let engine;

try {
  require.extensions[".ts"] = (module, filename) => {
    const result = ts.transpileModule(
      fs.readFileSync(filename, "utf8"),
      {
        fileName: filename,
        reportDiagnostics: true,
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
        },
      },
    );

    const errors = (result.diagnostics || []).filter(
      item => item.category === ts.DiagnosticCategory.Error,
    );

    assert.equal(errors.length, 0);

    module._compile(result.outputText, filename);
  };

  engine = require("./zion-admin-intelligence-scope.ts");
} finally {
  if (previousLoader) {
    require.extensions[".ts"] = previousLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const {
  parseIntelligenceScope,
  resolveIntelligenceScope,
} = engine;

const storeA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const storeB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const orgA = "11111111-1111-4111-8111-111111111111";
const orgB = "22222222-2222-4222-8222-222222222222";

const globalScope = { kind: "global" };

function store(storeId, organizationId) {
  return { storeId, organizationId };
}

function inventory(...stores) {
  return { complete: true, stores };
}

test("01 - accepts exact global scope", () => {
  assert.deepEqual(
    parseIntelligenceScope(globalScope),
    globalScope,
  );
});

test("02 - normalizes individual store UUID", () => {
  assert.deepEqual(
    parseIntelligenceScope({
      kind: "store",
      storeId: storeA.toUpperCase(),
    }),
    { kind: "store", storeId: storeA },
  );
});

test("03 - rejects malformed scope", () => {
  for (const value of [
    null, [], {}, "global",
    { kind: "unknown" },
    { kind: "store" },
    { kind: "store", storeId: "invalid" },
  ]) {
    assert.throws(
      () => parseIntelligenceScope(value),
      /INVALID_INTELLIGENCE_SCOPE/,
    );
  }
});

test("04 - rejects injected organization and extra fields", () => {
  for (const value of [
    { kind: "global", storeId: storeA },
    { kind: "global", organizationId: orgA },
    {
      kind: "store",
      storeId: storeA,
      organizationId: orgB,
    },
  ]) {
    assert.throws(
      () => parseIntelligenceScope(value),
      /INVALID_INTELLIGENCE_SCOPE/,
    );
  }
});

test("05 - global scope includes every supplied store", () => {
  const result = resolveIntelligenceScope(
    globalScope,
    inventory(
      store(storeB, orgB),
      store(storeA, orgA),
    ),
  );

  assert.deepEqual(result.stores, [
    store(storeA, orgA),
    store(storeB, orgB),
  ]);
});

test("06 - individual scope excludes every other store", () => {
  const result = resolveIntelligenceScope(
    { kind: "store", storeId: storeB },
    inventory(
      store(storeA, orgA),
      store(storeB, orgB),
    ),
  );

  assert.deepEqual(result.stores, [
    store(storeB, orgB),
  ]);
});

test("07 - organization comes from trusted inventory", () => {
  const result = resolveIntelligenceScope(
    { kind: "store", storeId: storeA },
    inventory(store(storeA, orgB)),
  );

  assert.equal(result.stores[0].organizationId, orgB);
});

test("08 - rejects unknown individual store", () => {
  assert.throws(
    () => resolveIntelligenceScope(
      { kind: "store", storeId: storeB },
      inventory(store(storeA, orgA)),
    ),
    /UNKNOWN_INTELLIGENCE_STORE/,
  );
});

test("09 - empty complete global inventory is valid", () => {
  const result = resolveIntelligenceScope(
    globalScope,
    inventory(),
  );

  assert.deepEqual(result.stores, []);
});

test("10 - rejects incomplete inventory", () => {
  for (const complete of [false, null, "true", 1]) {
    assert.throws(
      () => resolveIntelligenceScope(
        globalScope,
        { complete, stores: [store(storeA, orgA)] },
      ),
      /INCOMPLETE_INTELLIGENCE_INVENTORY/,
    );
  }
});

test("11 - rejects duplicate and conflicting store identity", () => {
  for (const org of [orgA, orgB]) {
    assert.throws(
      () => resolveIntelligenceScope(
        globalScope,
        inventory(
          store(storeA, orgA),
          store(storeA.toUpperCase(), org),
        ),
      ),
      /DUPLICATE_INTELLIGENCE_STORE/,
    );
  }
});

test("12 - rejects invalid inventory structure and stores", () => {
  for (const value of [
    null,
    [],
    { stores: [] },
    { complete: true, stores: null },
    { complete: true, stores: [], extra: 1 },
  ]) {
    assert.throws(
      () => resolveIntelligenceScope(globalScope, value),
      /INVALID_INTELLIGENCE_INVENTORY/,
    );
  }

  for (const row of [
    null,
    {},
    store("invalid", orgA),
    store(storeA, "invalid"),
    { ...store(storeA, orgA), extra: 1 },
  ]) {
    assert.throws(
      () => resolveIntelligenceScope(
        globalScope,
        inventory(row),
      ),
      /INVALID_INTELLIGENCE_STORE/,
    );
  }
});

test("13 - results are deterministic and immutable copies", () => {
  const row = store(storeB, orgB);
  const input = inventory(row, store(storeA, orgA));

  const result = resolveIntelligenceScope(
    globalScope,
    input,
  );

  const reversed = resolveIntelligenceScope(
    globalScope,
    inventory(...input.stores.slice().reverse()),
  );

  assert.deepEqual(result, reversed);
  assert.equal(input.stores[0].storeId, storeB);

  row.organizationId = orgA;

  assert.equal(result.stores[1].organizationId, orgB);

  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.scope), true);
  assert.equal(Object.isFrozen(result.stores), true);
  assert.equal(Object.isFrozen(result.stores[0]), true);
});

test("14 - global scope has no artificial store limit", () => {
  const stores = Array.from({ length: 125 }, (_, index) =>
    store(
      `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      orgA,
    ),
  );

  const result = resolveIntelligenceScope(
    globalScope,
    inventory(...stores),
  );

  assert.equal(result.stores.length, 125);
});
