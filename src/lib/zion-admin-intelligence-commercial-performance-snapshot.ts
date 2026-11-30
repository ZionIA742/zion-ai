import {
  adaptIntelligenceSnapshot,
  prepareIntelligenceSnapshot,
} from "./zion-admin-intelligence-snapshot";

export const COMMERCIAL_PERFORMANCE_METRIC_IDS = Object.freeze([
  "leads_created",
  "opportunities_created",
  "quotes_created",
  "quotes_sent_recorded",
  "contracts_completed",
] as const);

export const COMMERCIAL_HISTORICAL_FIELDS = Object.freeze([
  "earlyStageTransitionEvents",
  "opportunitiesWithEarlyTransitions",
  "transitionsIntoNewLead",
  "transitionsIntoQualification",
  "transitionsIntoQuote",
  "transitionsIntoTechnicalVisit",
  "transitionsIntoNegotiation",
  "humanLeadQuoteAcceptedOperations",
  "humanLeadQuotesWithAcceptance",
  "humanLeadQuoteVersionsWithAcceptance",
  "contractRecordsCreated",
] as const);

export const COMMERCIAL_CURRENT_FIELDS = Object.freeze([
  "opportunityRecords",
  "newLeadStageRecords",
  "qualificationStageRecords",
  "quoteStageRecords",
  "technicalVisitStageRecords",
  "negotiationStageRecords",
  "paymentClosingStageRecords",
  "installationDeliveryStageRecords",
  "postSaleStageRecords",
  "lostStageRecords",
  "concludedStageRecords",
  "otherStageRecords",
  "goalConfigurationRecords",
  "goalEnabledRecords",
  "goalDisabledRecords",
  "goalEnabledValidAmountRecords",
  "goalEnabledInvalidAmountRecords",
  "goalEnabledValidAmountCents",
] as const);

export const DEFERRED_COMMERCIAL_METRIC_IDS = Object.freeze([
  "salesCompleted",
  "salesRevenueCents",
  "averageTicketCents",
  "commercialConversionRate",
  "opportunityReopenings",
  "newCommercialCycles",
  "confirmedPaymentCents",
  "reversedPaymentCents",
  "netPaymentCents",
  "settledPaymentObligations",
  "acceptedCommercialProposals",
  "completedInstallationsDeliveries",
  "postSalePerformance",
  "completedCommercialOpportunities",
  "commercialLossRate",
  "salesGoalAttainmentPercent",
] as const);

type HistoricalField =
  typeof COMMERCIAL_HISTORICAL_FIELDS[number];

type CurrentField =
  typeof COMMERCIAL_CURRENT_FIELDS[number];

type DeferredMetricId =
  typeof DEFERRED_COMMERCIAL_METRIC_IDS[number];

type Counts<K extends string> =
  Readonly<Record<K, number>>;

export type CommercialHistoricalEvidence =
  Counts<HistoricalField>;

export type CommercialCurrentEvidence =
  Counts<CurrentField>;

export type DeferredCommercialMetric = Readonly<{
  value: null;
  availability: "unavailable";
  reason: "P9_COMMERCIAL_AUTHORITY_PENDING";
}>;

type BaseSnapshot =
  ReturnType<typeof adaptIntelligenceSnapshot>;

type EvidenceBase = Pick<
  BaseSnapshot,
  "asOf" | "eligibleStoreCount" | "perStore"
>;

function reject(reason: string): never {
  throw new Error(
    `INVALID_COMMERCIAL_PERFORMANCE_SNAPSHOT:${reason}`,
  );
}

function record(
  input: unknown,
  keys: readonly string[],
  path: string,
): Record<string, unknown> {
  if (
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input) ||
    Object.keys(input).length !== keys.length ||
    !keys.every(key =>
      Object.prototype.hasOwnProperty.call(input, key),
    )
  ) {
    return reject(`${path}:INVALID_STRUCTURE`);
  }

  return input as Record<string, unknown>;
}

function timestamp(
  input: unknown,
  path: string,
): bigint {
  if (typeof input !== "string") {
    return reject(`${path}:INVALID_TIMESTAMP`);
  }

  const match =
    /^([0-9]{4}-[0-9]{2}-[0-9]{2})T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.([0-9]{1,6}))?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])$/
      .exec(input);

  if (!match || match[1].startsWith("0000")) {
    return reject(`${path}:INVALID_TIMESTAMP`);
  }

  const calendar = new Date(
    match[1] + "T00:00:00Z",
  );

  const ms = Date.parse(input);

  if (
    !Number.isFinite(calendar.getTime()) ||
    calendar.toISOString().slice(0, 10) !== match[1] ||
    !Number.isFinite(ms)
  ) {
    return reject(`${path}:INVALID_TIMESTAMP`);
  }

  const fraction = (match[2] ?? "").padEnd(6, "0");

  return (
    BigInt(ms) * BigInt(1000) +
    BigInt(fraction.slice(3))
  );
}

function timestampText(
  input: unknown,
  path: string,
): string {
  if (typeof input !== "string") {
    return reject(`${path}:INVALID_TIMESTAMP`);
  }

  timestamp(input, path);

  return input;
}

function readCounts<K extends string>(
  input: unknown,
  fields: readonly K[],
  path: string,
): Counts<K> {
  const row = record(input, fields, path);
  const entries: Array<[K, number]> = [];

  for (const key of fields) {
    const value = row[key];

    if (
      typeof value !== "number" ||
      !Number.isSafeInteger(value) ||
      value < 0
    ) {
      return reject(`${path}.${key}:INVALID_COUNT`);
    }

    entries.push([key, value]);
  }

  // The exact key set and every value were validated.
  return Object.freeze(
    Object.fromEntries(entries),
  ) as Counts<K>;
}

function exactSum(values: readonly number[]): bigint {
  return values.reduce(
    (sum, value) => sum + BigInt(value),
    BigInt(0),
  );
}

function assertEqualSum(
  total: number,
  values: readonly number[],
  path: string,
): void {
  if (BigInt(total) !== exactSum(values)) {
    reject(`${path}:PARTITION_MISMATCH`);
  }
}

const stageFields = [
  "newLeadStageRecords",
  "qualificationStageRecords",
  "quoteStageRecords",
  "technicalVisitStageRecords",
  "negotiationStageRecords",
  "paymentClosingStageRecords",
  "installationDeliveryStageRecords",
  "postSaleStageRecords",
  "lostStageRecords",
  "concludedStageRecords",
  "otherStageRecords",
] as const;

function parseEvidenceScope(
  window: unknown,
  historicalInput: unknown,
  currentInput: unknown,
  path: string,
) {
  if (typeof window !== "boolean") {
    return reject(`${path}:INVALID_WINDOW`);
  }

  const historical = readCounts(
    historicalInput,
    COMMERCIAL_HISTORICAL_FIELDS,
    `${path}.historical`,
  );

  const current = readCounts(
    currentInput,
    COMMERCIAL_CURRENT_FIELDS,
    `${path}.current`,
  );

  if (
    !window &&
    COMMERCIAL_HISTORICAL_FIELDS.some(
      key => historical[key] !== 0,
    )
  ) {
    reject(`${path}:HISTORY_WITHOUT_WINDOW`);
  }

  assertEqualSum(
    historical.earlyStageTransitionEvents,
    [
      historical.transitionsIntoNewLead,
      historical.transitionsIntoQualification,
      historical.transitionsIntoQuote,
      historical.transitionsIntoTechnicalVisit,
      historical.transitionsIntoNegotiation,
    ],
    `${path}.transitions`,
  );

  if (
    historical.opportunitiesWithEarlyTransitions >
      historical.earlyStageTransitionEvents ||

    historical.humanLeadQuotesWithAcceptance >
      historical.humanLeadQuoteVersionsWithAcceptance ||

    historical.humanLeadQuoteVersionsWithAcceptance >
      historical.humanLeadQuoteAcceptedOperations
  ) {
    reject(`${path}:DISTINCT_POPULATION_MISMATCH`);
  }

  if (
    (
      historical.earlyStageTransitionEvents > 0
    ) !== (
      historical.opportunitiesWithEarlyTransitions > 0
    ) ||

    (
      historical.humanLeadQuoteAcceptedOperations > 0
    ) !== (
      historical.humanLeadQuotesWithAcceptance > 0
    )
  ) {
    reject(`${path}:DISTINCT_POPULATION_EMPTY`);
  }

  assertEqualSum(
    current.opportunityRecords,
    stageFields.map(key => current[key]),
    `${path}.stages`,
  );

  assertEqualSum(
    current.goalConfigurationRecords,
    [
      current.goalEnabledRecords,
      current.goalDisabledRecords,
    ],
    `${path}.goals`,
  );

  assertEqualSum(
    current.goalEnabledRecords,
    [
      current.goalEnabledValidAmountRecords,
      current.goalEnabledInvalidAmountRecords,
    ],
    `${path}.enabledGoals`,
  );

  if (
    (
      current.goalEnabledValidAmountRecords === 0 &&
      current.goalEnabledValidAmountCents !== 0
    ) ||

    current.goalEnabledValidAmountCents <
      current.goalEnabledValidAmountRecords
  ) {
    reject(`${path}:INVALID_GOAL_AMOUNT`);
  }

  return Object.freeze({
    hasObservationWindow: window,
    historical,
    current,
  });
}

export type CommercialPerformanceEvidenceScope =
  ReturnType<typeof parseEvidenceScope>;

function parseDeferred(input: unknown) {
  const row = record(
    input,
    DEFERRED_COMMERCIAL_METRIC_IDS,
    "deferredMetrics",
  );

  const entries:
    Array<[DeferredMetricId, DeferredCommercialMetric]> = [];

  for (const id of DEFERRED_COMMERCIAL_METRIC_IDS) {
    const metric = record(
      row[id],
      ["value", "availability", "reason"],
      `deferredMetrics.${id}`,
    );

    if (
      metric.value !== null ||
      metric.availability !== "unavailable" ||
      metric.reason !== "P9_COMMERCIAL_AUTHORITY_PENDING"
    ) {
      reject(`deferredMetrics.${id}:INVALID_DEPENDENCY`);
    }

    entries.push([
      id,
      Object.freeze({
        value: null,
        availability: "unavailable",
        reason: "P9_COMMERCIAL_AUTHORITY_PENDING",
      }),
    ]);
  }

  return Object.freeze(
    Object.fromEntries(entries),
  ) as Readonly<
    Record<DeferredMetricId, DeferredCommercialMetric>
  >;
}

/**
 * Validate complementary evidence against an already
 * validated canonical intelligence snapshot.
 * Database provenance and access control remain
 * responsibilities of the privileged server boundary.
 */
export function validateCommercialPerformanceEvidence(
  base: EvidenceBase,
  currentObservedAtInput: unknown,
  globalInput: unknown,
  perStoreInput: unknown,
  deferredInput: unknown,
) {
  const asOf = timestamp(base.asOf, "base.asOf");

  const currentObservedAt = timestampText(
    currentObservedAtInput,
    "currentObservedAt",
  );

  const currentAt = timestamp(
    currentObservedAt,
    "currentObservedAt",
  );

  if (currentAt < asOf) {
    reject("CURRENT_CLOCK_BEFORE_AS_OF");
  }

  if (
    !Number.isSafeInteger(base.eligibleStoreCount) ||
    base.eligibleStoreCount < 0 ||
    base.perStore.length !== base.eligibleStoreCount ||
    !Array.isArray(perStoreInput) ||
    perStoreInput.length !== base.eligibleStoreCount
  ) {
    return reject("POPULATION_MISMATCH");
  }

  const expectedStores = new Map(
    base.perStore.map(store => [
      store.storeId,
      store,
    ]),
  );

  if (expectedStores.size !== base.eligibleStoreCount) {
    reject("BASE_DUPLICATE_STORE");
  }

  const seen = new Set<string>();

  const perStore = perStoreInput.map(
    (input: unknown, index: number) => {
      const path = `perStore.${index}`;

      const row = record(input, [
        "storeId",
        "organizationId",
        "observedFrom",
        "observedUntil",
        "hasObservationWindow",
        "historical",
        "current",
      ], path);

      if (typeof row.storeId !== "string") {
        return reject(`${path}:INVALID_STORE_ID`);
      }

      const expected = expectedStores.get(row.storeId);

      if (
        expected === undefined ||
        seen.has(row.storeId) ||
        row.organizationId !== expected.organizationId
      ) {
        return reject(`${path}:INVALID_STORE_SCOPE`);
      }

      seen.add(row.storeId);

      const observedFrom = timestampText(
        row.observedFrom,
        `${path}.observedFrom`,
      );

      const observedUntil = timestampText(
        row.observedUntil,
        `${path}.observedUntil`,
      );

      const lower = timestamp(
        observedFrom,
        `${path}.observedFrom`,
      );

      const upper = timestamp(
        observedUntil,
        `${path}.observedUntil`,
      );

      if (
        lower !== timestamp(
          expected.observedFrom,
          `${path}.expectedFrom`,
        ) ||

        upper !== timestamp(
          expected.observedUntil,
          `${path}.expectedUntil`,
        ) ||

        upper > asOf ||

        row.hasObservationWindow !== (lower < upper)
      ) {
        reject(`${path}:OBSERVATION_WINDOW_MISMATCH`);
      }

      const evidence = parseEvidenceScope(
        row.hasObservationWindow,
        row.historical,
        row.current,
        path,
      );

      if (
        evidence.current.goalConfigurationRecords > 1 ||

        evidence.historical.opportunitiesWithEarlyTransitions >
          evidence.current.opportunityRecords
      ) {
        reject(`${path}:STORE_POPULATION_MISMATCH`);
      }

      return Object.freeze({
        storeId: expected.storeId,
        organizationId: expected.organizationId,
        observedFrom,
        observedUntil,
        ...evidence,
      });
    },
  );

  const globalRow = record(
    globalInput,
    [
      "hasObservationWindow",
      "historical",
      "current",
    ],
    "global",
  );

  const global = parseEvidenceScope(
    globalRow.hasObservationWindow,
    globalRow.historical,
    globalRow.current,
    "global",
  );

  if (
    global.hasObservationWindow !==
      perStore.some(store => store.hasObservationWindow)
  ) {
    reject("GLOBAL_WINDOW_MISMATCH");
  }

  for (const key of COMMERCIAL_HISTORICAL_FIELDS) {
    assertEqualSum(
      global.historical[key],
      perStore.map(store => store.historical[key]),
      `global.historical.${key}`,
    );
  }

  for (const key of COMMERCIAL_CURRENT_FIELDS) {
    assertEqualSum(
      global.current[key],
      perStore.map(store => store.current[key]),
      `global.current.${key}`,
    );
  }

  const deferredMetrics = parseDeferred(deferredInput);

  return Object.freeze({
    currentObservedAt,
    global,
    perStore: Object.freeze(
      perStore.sort((a, b) =>
        a.storeId.localeCompare(b.storeId),
      ),
    ),
    deferredMetrics,
  });
}

export function prepareCommercialPerformanceSnapshot(
  scopeInput: unknown,
  periodInput: unknown,
  clock: Date,
) {
  const prepared = prepareIntelligenceSnapshot(
    scopeInput,
    periodInput,
    COMMERCIAL_PERFORMANCE_METRIC_IDS,
    clock,
  );

  return Object.freeze({
    scope: prepared.scope,
    period: prepared.period,
    rpcArgs: Object.freeze({
      p_store_id: prepared.rpcArgs.p_store_id,
      p_start_date: prepared.rpcArgs.p_start_date,
      p_end_date_exclusive:
        prepared.rpcArgs.p_end_date_exclusive,
      p_as_of: prepared.rpcArgs.p_as_of,
    }),
  });
}

export function adaptCommercialPerformanceSnapshot(
  scopeInput: unknown,
  periodInput: unknown,
  clock: Date,
  input: unknown,
) {
  const prepared = prepareCommercialPerformanceSnapshot(
    scopeInput,
    periodInput,
    clock,
  );

  const root = record(input, [
    "schemaVersion",
    "nucleusId",
    "base",
    "currentObservedAt",
    "global",
    "perStore",
    "deferredMetrics",
  ], "root");

  if (
    root.schemaVersion !== 1 ||
    root.nucleusId !== "commercial_performance"
  ) {
    reject("ROOT_VERSION_OR_NUCLEUS");
  }

  const base = adaptIntelligenceSnapshot(
    prepared.scope,
    prepared.period,
    COMMERCIAL_PERFORMANCE_METRIC_IDS,
    new Date(prepared.rpcArgs.p_as_of),
    root.base,
  );

  const evidence = validateCommercialPerformanceEvidence(
    base,
    root.currentObservedAt,
    root.global,
    root.perStore,
    root.deferredMetrics,
  );

  return Object.freeze({
    schemaVersion: 1 as const,
    nucleusId: "commercial_performance" as const,
    base,
    ...evidence,
  });
}
