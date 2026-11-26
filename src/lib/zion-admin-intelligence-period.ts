import {
  COMPARISON_PRESETS,
  getComparisonLocalDate,
  resolveComparisonPeriod,
  type ComparisonPeriod,
  type ComparisonPeriodRequest,
  type ComparisonPreset,
} from "./zion-admin-comparison-engine";

import {
  COMPARISON_BATCH_SIZE,
} from "./zion-admin-comparison-request";

import {
  resolveIntelligenceScope,
  type IntelligenceScope,
} from "./zion-admin-intelligence-scope";

export type IntelligencePeriod =
  Readonly<ComparisonPeriod>;

export type IntelligencePeriodCell = Readonly<{
  storeId: string;
  organizationId: string;
  storeCreatedAt: string;
  period: IntelligencePeriod;
}>;

export type IntelligencePeriodPlan = Readonly<{
  scope: IntelligenceScope;
  asOf: string;
  period: IntelligencePeriod | null;
  selectedStoreCount: number;
  excludedFutureStoreIds: readonly string[];
  cells: readonly IntelligencePeriodCell[];
  batches: readonly (readonly IntelligencePeriodCell[])[];
}>;

export const INTELLIGENCE_PERIOD_PRESETS =
  COMPARISON_PRESETS;

export const INTELLIGENCE_BATCH_SIZE =
  COMPARISON_BATCH_SIZE;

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

function validDate(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) ||
    value.startsWith("0000")
  ) {
    return false;
  }

  const parsed = new Date(value + "T00:00:00Z");

  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function parseTimestamp(value: unknown): Date {
  if (
    typeof value !== "string" ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.[0-9]{1,6})?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])$/.test(value) ||
    !validDate(value.slice(0, 10))
  ) {
    throw new Error("INVALID_STORE_CREATION_TIME");
  }

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    throw new Error("INVALID_STORE_CREATION_TIME");
  }

  return date;
}

export function parseIntelligencePeriod(
  input: unknown,
): ComparisonPeriodRequest {
  if (
    !object(input) ||
    typeof input.preset !== "string" ||
    !COMPARISON_PRESETS.includes(
      input.preset as ComparisonPreset,
    )
  ) {
    throw new Error("INVALID_INTELLIGENCE_PERIOD");
  }

  const preset = input.preset as ComparisonPreset;

  if (preset === "custom") {
    if (
      !exactKeys(input, [
        "preset",
        "startDate",
        "endDate",
      ]) ||
      !validDate(input.startDate) ||
      !validDate(input.endDate) ||
      input.startDate > input.endDate
    ) {
      throw new Error("INVALID_INTELLIGENCE_PERIOD");
    }

    return {
      preset,
      startDate: input.startDate,
      endDate: input.endDate,
    };
  }

  if (!exactKeys(input, ["preset"])) {
    throw new Error("INVALID_INTELLIGENCE_PERIOD");
  }

  return { preset };
}

/**
 * Inventory and clock must be supplied by a trusted server.
 * This planner does not authenticate users or query Supabase.
 *
 * The shared period is identical for all selected cells.
 * The database remains responsible for final source coverage
 * and the exact store-creation observation boundary.
 */
export function planIntelligencePeriod(
  scopeRequest: unknown,
  periodRequest: unknown,
  inventory: unknown,
  clock: Date,
): IntelligencePeriodPlan {
  if (
    !(clock instanceof Date) ||
    !Number.isFinite(clock.getTime())
  ) {
    throw new Error("INVALID_INTELLIGENCE_CLOCK");
  }

  const reference = new Date(clock.getTime());
  const asOf = reference.toISOString();

  const request = parseIntelligencePeriod(periodRequest);

  if (
    !object(inventory) ||
    !exactKeys(inventory, ["complete", "stores"]) ||
    !Array.isArray(inventory.stores)
  ) {
    throw new Error("INVALID_INTELLIGENCE_INVENTORY");
  }

  const creationTimes = new Map<
    string,
    { raw: string; date: Date }
  >();

  const identities = inventory.stores.map(row => {
    if (
      !object(row) ||
      !exactKeys(row, [
        "storeId",
        "organizationId",
        "createdAt",
      ]) ||
      typeof row.storeId !== "string" ||
      typeof row.createdAt !== "string"
    ) {
      throw new Error("INVALID_INTELLIGENCE_STORE");
    }

    const storeId = row.storeId.toLowerCase();
    const date = parseTimestamp(row.createdAt);

    if (creationTimes.has(storeId)) {
      throw new Error("DUPLICATE_INTELLIGENCE_STORE");
    }

    creationTimes.set(storeId, {
      raw: row.createdAt,
      date,
    });

    return {
      storeId: row.storeId,
      organizationId: row.organizationId,
    };
  });

  const resolved = resolveIntelligenceScope(
    scopeRequest,
    {
      complete: inventory.complete,
      stores: identities,
    },
  );

  const eligible: {
    storeId: string;
    organizationId: string;
    createdAt: string;
    creationDate: Date;
  }[] = [];

  const excludedFutureStoreIds: string[] = [];

  for (const store of resolved.stores) {
    const creation = creationTimes.get(store.storeId);

    if (!creation) {
      throw new Error("STORE_CREATION_TIME_MISSING");
    }

    if (creation.date.getTime() > reference.getTime()) {
      excludedFutureStoreIds.push(store.storeId);
      continue;
    }

    eligible.push({
      ...store,
      createdAt: creation.raw,
      creationDate: creation.date,
    });
  }

  let earliest: string | undefined;

  for (const store of eligible) {
    const date = getComparisonLocalDate(
      store.creationDate,
    );

    if (earliest === undefined || date < earliest) {
      earliest = date;
    }
  }

  const period: IntelligencePeriod | null =
    request.preset === "all_time" &&
    earliest === undefined
      ? null
      : Object.freeze(
          resolveComparisonPeriod(
            request,
            reference,
            earliest,
          ),
        );

  const cells: IntelligencePeriodCell[] =
    period === null
      ? []
      : eligible.map(store =>
          Object.freeze({
            storeId: store.storeId,
            organizationId: store.organizationId,
            storeCreatedAt: store.createdAt,
            period,
          }),
        );

  const batches: (
    readonly IntelligencePeriodCell[]
  )[] = [];

  for (
    let index = 0;
    index < cells.length;
    index += INTELLIGENCE_BATCH_SIZE
  ) {
    batches.push(
      Object.freeze(
        cells.slice(
          index,
          index + INTELLIGENCE_BATCH_SIZE,
        ),
      ),
    );
  }

  return Object.freeze({
    scope: resolved.scope,
    asOf,
    period,
    selectedStoreCount: resolved.stores.length,
    excludedFutureStoreIds:
      Object.freeze(excludedFutureStoreIds),
    cells: Object.freeze(cells),
    batches: Object.freeze(batches),
  });
}
