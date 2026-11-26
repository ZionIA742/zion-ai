export type IntelligenceScope =
  | Readonly<{ kind: "global" }>
  | Readonly<{ kind: "store"; storeId: string }>;

export type IntelligenceStore = Readonly<{
  storeId: string;
  organizationId: string;
}>;

export type ResolvedIntelligenceScope = Readonly<{
  scope: IntelligenceScope;
  stores: readonly IntelligenceStore[];
}>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function object(
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  return (
    Object.keys(value).length === expected.length &&
    expected.every(key =>
      Object.prototype.hasOwnProperty.call(value, key),
    )
  );
}

function normalizeUuid(
  value: unknown,
  errorCode: string,
): string {
  if (
    typeof value !== "string" ||
    !uuidPattern.test(value)
  ) {
    throw new Error(errorCode);
  }

  return value.toLowerCase();
}

export function parseIntelligenceScope(
  input: unknown,
): IntelligenceScope {
  if (!object(input)) {
    throw new Error("INVALID_INTELLIGENCE_SCOPE");
  }

  if (
    input.kind === "global" &&
    exactKeys(input, ["kind"])
  ) {
    return Object.freeze({
      kind: "global" as const,
    });
  }

  if (
    input.kind === "store" &&
    exactKeys(input, ["kind", "storeId"])
  ) {
    return Object.freeze({
      kind: "store" as const,
      storeId: normalizeUuid(
        input.storeId,
        "INVALID_INTELLIGENCE_SCOPE",
      ),
    });
  }

  throw new Error("INVALID_INTELLIGENCE_SCOPE");
}

/**
 * The inventory must originate from a trusted server reader.
 * complete=true is a caller assertion, not proof of authorization.
 * This pure module does not access the database or authenticate users.
 */
export function resolveIntelligenceScope(
  request: unknown,
  inventory: unknown,
): ResolvedIntelligenceScope {
  const scope = parseIntelligenceScope(request);

  if (
    !object(inventory) ||
    !exactKeys(inventory, ["complete", "stores"]) ||
    !Array.isArray(inventory.stores)
  ) {
    throw new Error("INVALID_INTELLIGENCE_INVENTORY");
  }

  if (inventory.complete !== true) {
    throw new Error("INCOMPLETE_INTELLIGENCE_INVENTORY");
  }

  const stores: IntelligenceStore[] = [];
  const seen = new Set<string>();

  for (const row of inventory.stores) {
    if (
      !object(row) ||
      !exactKeys(row, ["storeId", "organizationId"])
    ) {
      throw new Error("INVALID_INTELLIGENCE_STORE");
    }

    const storeId = normalizeUuid(
      row.storeId,
      "INVALID_INTELLIGENCE_STORE",
    );

    const organizationId = normalizeUuid(
      row.organizationId,
      "INVALID_INTELLIGENCE_STORE",
    );

    if (seen.has(storeId)) {
      throw new Error("DUPLICATE_INTELLIGENCE_STORE");
    }

    seen.add(storeId);

    stores.push(Object.freeze({
      storeId,
      organizationId,
    }));
  }

  stores.sort((a, b) =>
    a.storeId < b.storeId ? -1 :
    a.storeId > b.storeId ? 1 : 0,
  );

  let selected: IntelligenceStore[];

  if (scope.kind === "global") {
    selected = stores;
  } else {
    const store = stores.find(
      item => item.storeId === scope.storeId,
    );

    if (!store) {
      throw new Error("UNKNOWN_INTELLIGENCE_STORE");
    }

    selected = [store];
  }

  return Object.freeze({
    scope,
    stores: Object.freeze(selected),
  });
}
