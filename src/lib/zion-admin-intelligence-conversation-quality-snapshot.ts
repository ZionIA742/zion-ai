import {
  adaptIntelligenceSnapshot,
  prepareIntelligenceSnapshot,
} from "./zion-admin-intelligence-snapshot";

export const CONVERSATION_QUALITY_METRIC_IDS = Object.freeze([
  "sales_ai_messages",
  "assistant_messages",
  "assistant_incoming_messages",
] as const);

const MESSAGE_COUNTS = [
  "recorded",
  "deletedRecords",
  "retainedRecords",
  "customerIncoming",
  "salesAiOutgoing",
  "humanOutgoing",
  "otherSenderDirection",
  "capturedContext",
  "legacyUnknownContext",
  "pendingContext",
  "noActiveSession",
  "aiProviderAccepted",
  "humanProviderAccepted",
] as const;

const SALES_COUNTS = [
  "recordedSets",
  "validPairs",
  "invalidOrIncompletePairs",
  "providerAcceptedPairs",
  "pairsWithoutAcceptanceEvidence",
  "pairsWithDeliveryTimestamp",
  "pairsWithReadTimestamp",
  "latencySamples",
] as const;

const ASSISTANT_COUNTS = [
  "outgoingRecords",
  "referenceKeyRecords",
  "nonblankReferenceRecords",
  "matchedRequestRecords",
  "validLinkedReplyRecords",
  "distinctMatchedRequests",
  "latencySamples",
] as const;

const LATENCY_VALUES = [
  "latencySumMs",
  "latencyP50Ms",
  "latencyP95Ms",
] as const;

const TAKEOVER_COUNTS = [
  "recordedHumanTakeoverEvents",
  "distinctConversations",
] as const;

const HISTORICAL_COMMITMENT_COUNTS = [
  "recordedCommitments",
  "invalidRecordedCommitments",
  "recordedFulfilledTransitions",
  "recordedCancelledTransitions",
  "recordedExpiredTransitions",
] as const;

const CURRENT_CONVERSATION_COUNTS = [
  "scopedConversations",
  "closedConversations",
  "withoutEligibleMessages",
  "withCustomerMessages",
  "humanControlFlag",
  "leaseRecords",
  "unreleasedLeases",
  "releasedLeaseRecords",
  "hardHolds",
  "flagAndUnreleasedLease",
  "flagWithoutUnreleasedLease",
  "unreleasedLeaseWithoutFlag",
  "invalidLeaseChronology",
  "recordedWaitingSignals",
  "nonclosedWaitingSignals",
  "nonclosedWaitingUnderHumanControl",
  "missingLaterAcceptanceEvidence",
  "outgoingRecordedWithoutLaterAcceptanceEvidence",
  "customerOutgoingTimestampTies",
  "projectionLastTimestampMismatches",
  "projectionCustomerLast",
  "nonclosedWaitingAgeSamples",
] as const;

const WAITING_AGE_VALUES = [
  "nonclosedWaitingAgeSumMs",
  "nonclosedLongestWaitingAgeMs",
] as const;

const CURRENT_COMMITMENT_COUNTS = [
  "recordedCommitments",
  "invalidEvidenceRecords",
  "activeCommitments",
  "overdueActiveCommitments",
  "fulfilledCommitmentRecords",
  "cancelledCommitmentRecords",
  "expiredCommitmentRecords",
  "amendedCommitmentRecords",
  "fulfilledMissingValidTimestamp",
] as const;

type UnknownRecord = Record<string, unknown>;

type CanonicalSnapshot = ReturnType<
  typeof adaptIntelligenceSnapshot
>;

type CanonicalEvidenceIdentity = Pick<
  CanonicalSnapshot,
  "asOf" | "eligibleStoreCount" | "perStore"
>;

type NumericGroup = Record<string, number | null>;

function reject(reason: string): never {
  throw new Error(
    `INVALID_CONVERSATION_QUALITY_SNAPSHOT:${reason}`,
  );
}

function record(
  value: unknown,
  path: string,
): UnknownRecord {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    reject(`${path}:EXPECTED_OBJECT`);
  }

  return value as UnknownRecord;
}

function exact(
  value: unknown,
  keys: readonly string[],
  path: string,
): UnknownRecord {
  const input = record(value, path);
  const actual = Object.keys(input);

  if (
    actual.length !== keys.length ||
    keys.some(
      key => !Object.prototype.hasOwnProperty.call(
        input,
        key,
      ),
    )
  ) {
    reject(`${path}:UNEXPECTED_FIELDS`);
  }

  return input;
}

function count(
  value: unknown,
  path: string,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    reject(`${path}:INVALID_COUNT`);
  }

  return value;
}

function nullableCount(
  value: unknown,
  path: string,
): number | null {
  return value === null ? null : count(value, path);
}

function timestampMicros(
  value: unknown,
  path: string,
): bigint {
  if (typeof value !== "string") {
    reject(`${path}:INVALID_TIMESTAMP`);
  }

  const match = value.match(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,6}))?(?:Z|[+-]\d{2}:\d{2})$/,
  );

  const parsed = Date.parse(value);

  if (!match || !Number.isSafeInteger(parsed)) {
    reject(`${path}:INVALID_TIMESTAMP`);
  }

  const fraction = (match[1] ?? "").padEnd(6, "0");

  return (
    BigInt(parsed) * BigInt(1000) +
    BigInt(fraction.slice(3) || "0")
  );
}

function sum(values: readonly number[]): number {
  let total = BigInt(0);

  for (const value of values) {
    total += BigInt(count(value, "sum"));
  }

  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    reject("UNSAFE_ADDITIVE_TOTAL");
  }

  return Number(total);
}

function equal(
  actual: unknown,
  expected: unknown,
  path: string,
): void {
  if (actual !== expected) {
    reject(`${path}:PARITY_MISMATCH`);
  }
}

function atMost(
  actual: number,
  limit: number,
  path: string,
): void {
  if (actual > limit) {
    reject(`${path}:INVALID_SUBSET`);
  }
}

function group<C extends string, N extends string>(
  input: unknown,
  counts: readonly C[],
  nullable: readonly N[],
  path: string,
): Readonly<
  Record<C, number> &
  Record<N, number | null>
> {
  const raw = exact(
    input,
    [...counts, ...nullable],
    path,
  );

  const result: NumericGroup = {};

  for (const field of counts) {
    result[field] = count(
      raw[field],
      `${path}.${field}`,
    );
  }

  for (const field of nullable) {
    result[field] = nullableCount(
      raw[field],
      `${path}.${field}`,
    );
  }

  return Object.freeze(result) as Readonly<
    Record<C, number> &
    Record<N, number | null>
  >;
}

function validateLatency(
  data: {
    latencySamples: number;
    latencySumMs: number | null;
    latencyP50Ms: number | null;
    latencyP95Ms: number | null;
  },
  path: string,
): void {
  const {
    latencySamples: samples,
    latencySumMs: total,
    latencyP50Ms: p50,
    latencyP95Ms: p95,
  } = data;

  if (samples === 0) {
    equal(total, null, `${path}.sum`);
    equal(p50, null, `${path}.p50`);
    equal(p95, null, `${path}.p95`);

    return;
  }

  if (total === null || p50 === null || p95 === null) {
    reject(`${path}:MISSING_LATENCY_VALUES`);
  }

  atMost(p50, p95, `${path}.p50`);
  atMost(p95, total, `${path}.p95`);

  if (samples === 1) {
    equal(p50, total, `${path}.singleP50`);
    equal(p95, total, `${path}.singleP95`);
  }

  // Discrete percentiles imply a minimum sum.
  const n = BigInt(samples);

  const rank50 =
    (n * BigInt(50) + BigInt(99)) / BigInt(100);

  const rank95 =
    (n * BigInt(95) + BigInt(99)) / BigInt(100);

  const minimum =
    BigInt(p50) * (rank95 - rank50) +
    BigInt(p95) * (n - rank95 + BigInt(1));

  if (BigInt(total) < minimum) {
    reject(`${path}:IMPOSSIBLE_LATENCY_DISTRIBUTION`);
  }
}

function parseHistorical(input: unknown, path: string) {
  const raw = exact(
    input,
    [
      "messages",
      "salesReplies",
      "assistantReplies",
      "humanTakeovers",
      "commitments",
    ],
    path,
  );

  const messages = group(
    raw.messages,
    MESSAGE_COUNTS,
    [] as const,
    `${path}.messages`,
  );

  equal(
    messages.recorded,
    sum([
      messages.deletedRecords,
      messages.retainedRecords,
    ]),
    `${path}.messages.recorded`,
  );

  atMost(
    sum([
      messages.customerIncoming,
      messages.salesAiOutgoing,
      messages.humanOutgoing,
      messages.otherSenderDirection,
    ]),
    messages.retainedRecords,
    `${path}.messages.senderPartition`,
  );

  atMost(
    sum([
      messages.capturedContext,
      messages.legacyUnknownContext,
      messages.pendingContext,
      messages.noActiveSession,
    ]),
    messages.retainedRecords,
    `${path}.messages.contextPartition`,
  );

  atMost(
    messages.aiProviderAccepted,
    messages.salesAiOutgoing,
    `${path}.messages.aiAcceptance`,
  );

  atMost(
    messages.humanProviderAccepted,
    messages.humanOutgoing,
    `${path}.messages.humanAcceptance`,
  );

  const salesReplies = group(
    raw.salesReplies,
    SALES_COUNTS,
    LATENCY_VALUES,
    `${path}.salesReplies`,
  );

  equal(
    salesReplies.recordedSets,
    sum([
      salesReplies.validPairs,
      salesReplies.invalidOrIncompletePairs,
    ]),
    `${path}.salesReplies.recordedSets`,
  );

  equal(
    salesReplies.validPairs,
    sum([
      salesReplies.providerAcceptedPairs,
      salesReplies.pairsWithoutAcceptanceEvidence,
    ]),
    `${path}.salesReplies.validPairs`,
  );

  equal(
    salesReplies.latencySamples,
    salesReplies.providerAcceptedPairs,
    `${path}.salesReplies.latencySamples`,
  );

  atMost(
    salesReplies.pairsWithDeliveryTimestamp,
    salesReplies.validPairs,
    `${path}.salesReplies.delivery`,
  );

  atMost(
    salesReplies.pairsWithReadTimestamp,
    salesReplies.pairsWithDeliveryTimestamp,
    `${path}.salesReplies.read`,
  );

  validateLatency(
    salesReplies,
    `${path}.salesReplies`,
  );

  const assistantReplies = group(
    raw.assistantReplies,
    ASSISTANT_COUNTS,
    LATENCY_VALUES,
    `${path}.assistantReplies`,
  );

  atMost(
    assistantReplies.referenceKeyRecords,
    assistantReplies.outgoingRecords,
    `${path}.assistantReplies.referenceKeys`,
  );

  atMost(
    assistantReplies.nonblankReferenceRecords,
    assistantReplies.referenceKeyRecords,
    `${path}.assistantReplies.nonblank`,
  );

  atMost(
    assistantReplies.matchedRequestRecords,
    assistantReplies.nonblankReferenceRecords,
    `${path}.assistantReplies.matched`,
  );

  atMost(
    assistantReplies.validLinkedReplyRecords,
    assistantReplies.matchedRequestRecords,
    `${path}.assistantReplies.validLinks`,
  );

  atMost(
    assistantReplies.distinctMatchedRequests,
    assistantReplies.validLinkedReplyRecords,
    `${path}.assistantReplies.requests`,
  );

  equal(
    assistantReplies.latencySamples,
    assistantReplies.validLinkedReplyRecords,
    `${path}.assistantReplies.latencySamples`,
  );

  validateLatency(
    assistantReplies,
    `${path}.assistantReplies`,
  );

  const humanTakeovers = group(
    raw.humanTakeovers,
    TAKEOVER_COUNTS,
    [] as const,
    `${path}.humanTakeovers`,
  );

  atMost(
    humanTakeovers.distinctConversations,
    humanTakeovers.recordedHumanTakeoverEvents,
    `${path}.humanTakeovers.conversations`,
  );

  const commitments = group(
    raw.commitments,
    HISTORICAL_COMMITMENT_COUNTS,
    [] as const,
    `${path}.commitments`,
  );

  // Transitions may belong to commitments created
  // before the selected historical interval.
  // Do not compare transition counts with creations.

  return Object.freeze({
    messages,
    salesReplies,
    assistantReplies,
    humanTakeovers,
    commitments,
  });
}

function parseCurrent(input: unknown, path: string) {
  const raw = exact(
    input,
    ["conversations", "commitments"],
    path,
  );

  const conversations = group(
    raw.conversations,
    CURRENT_CONVERSATION_COUNTS,
    WAITING_AGE_VALUES,
    `${path}.conversations`,
  );

  const c = conversations;
  const population = c.scopedConversations;

  for (const field of CURRENT_CONVERSATION_COUNTS) {
    if (field !== "scopedConversations") {
      atMost(
        c[field],
        population,
        `${path}.conversations.${field}`,
      );
    }
  }

  atMost(
    sum([
      c.withoutEligibleMessages,
      c.withCustomerMessages,
    ]),
    population,
    `${path}.conversations.messagePopulation`,
  );

  equal(
    c.leaseRecords,
    sum([
      c.unreleasedLeases,
      c.releasedLeaseRecords,
    ]),
    `${path}.conversations.leaseRecords`,
  );

  equal(
    c.humanControlFlag,
    sum([
      c.flagAndUnreleasedLease,
      c.flagWithoutUnreleasedLease,
    ]),
    `${path}.conversations.humanFlag`,
  );

  equal(
    c.unreleasedLeases,
    sum([
      c.flagAndUnreleasedLease,
      c.unreleasedLeaseWithoutFlag,
    ]),
    `${path}.conversations.unreleasedLeases`,
  );

  atMost(
    c.hardHolds,
    c.leaseRecords,
    `${path}.conversations.hardHolds`,
  );

  atMost(
    c.invalidLeaseChronology,
    c.leaseRecords,
    `${path}.conversations.leaseChronology`,
  );

  atMost(
    c.recordedWaitingSignals,
    c.withCustomerMessages,
    `${path}.conversations.waiting`,
  );

  atMost(
    c.nonclosedWaitingSignals,
    Math.min(
      c.recordedWaitingSignals,
      population - c.closedConversations,
    ),
    `${path}.conversations.nonclosedWaiting`,
  );

  atMost(
    c.nonclosedWaitingUnderHumanControl,
    c.nonclosedWaitingSignals,
    `${path}.conversations.humanWaiting`,
  );

  atMost(
    c.missingLaterAcceptanceEvidence,
    c.withCustomerMessages,
    `${path}.conversations.missingAcceptance`,
  );

  atMost(
    c.outgoingRecordedWithoutLaterAcceptanceEvidence,
    c.missingLaterAcceptanceEvidence,
    `${path}.conversations.unprovenAcceptance`,
  );

  atMost(
    c.customerOutgoingTimestampTies,
    c.withCustomerMessages,
    `${path}.conversations.timestampTies`,
  );

  equal(
    c.nonclosedWaitingAgeSamples,
    c.nonclosedWaitingSignals,
    `${path}.conversations.waitingAgeSamples`,
  );

  const ageSamples = c.nonclosedWaitingAgeSamples;
  const ageSum = c.nonclosedWaitingAgeSumMs;
  const longest = c.nonclosedLongestWaitingAgeMs;

  if (ageSamples === 0) {
    equal(ageSum, null, `${path}.waitingAgeSum`);
    equal(longest, null, `${path}.longestWaitingAge`);
  } else {
    if (ageSum === null || longest === null) {
      reject(`${path}:MISSING_WAITING_AGE_VALUES`);
    }

    atMost(longest, ageSum, `${path}.longestWaitingAge`);

    if (
      BigInt(ageSum) >
      BigInt(longest) * BigInt(ageSamples)
    ) {
      reject(`${path}:IMPOSSIBLE_WAITING_AGE_TOTAL`);
    }

    if (ageSamples === 1) {
      equal(ageSum, longest, `${path}.singleWaitingAge`);
    }
  }

  const commitments = group(
    raw.commitments,
    CURRENT_COMMITMENT_COUNTS,
    [] as const,
    `${path}.commitments`,
  );

  atMost(
    sum([
      commitments.activeCommitments,
      commitments.fulfilledCommitmentRecords,
      commitments.cancelledCommitmentRecords,
      commitments.expiredCommitmentRecords,
    ]),
    commitments.recordedCommitments,
    `${path}.commitments.statusPartition`,
  );

  atMost(
    commitments.overdueActiveCommitments,
    commitments.activeCommitments,
    `${path}.commitments.overdue`,
  );

  atMost(
    commitments.amendedCommitmentRecords,
    commitments.recordedCommitments,
    `${path}.commitments.amended`,
  );

  atMost(
    commitments.fulfilledMissingValidTimestamp,
    commitments.fulfilledCommitmentRecords,
    `${path}.commitments.fulfilledTimestamp`,
  );

  return Object.freeze({
    conversations,
    commitments,
  });
}

function parseScope(
  input: unknown,
  path: string,
) {
  const raw = exact(
    input,
    [
      "hasObservationWindow",
      "historical",
      "current",
    ],
    path,
  );

  if (typeof raw.hasObservationWindow !== "boolean") {
    reject(`${path}:INVALID_OBSERVATION_WINDOW`);
  }

  const historical = parseHistorical(
    raw.historical,
    `${path}.historical`,
  );

  const current = parseCurrent(
    raw.current,
    `${path}.current`,
  );

  if (!raw.hasObservationWindow) {
    for (const values of Object.values(historical)) {
      for (const [key, value] of Object.entries(values)) {
        const expected = (
          LATENCY_VALUES as readonly string[]
        ).includes(key)
          ? null
          : 0;

        equal(
          value,
          expected,
          `${path}.emptyHistorical.${key}`,
        );
      }
    }
  }

  // Current state deliberately remains available
  // even when the historical interval is empty.

  return Object.freeze({
    hasObservationWindow: raw.hasObservationWindow,
    historical,
    current,
  });
}

export type ConversationQualityEvidenceScope =
  ReturnType<typeof parseScope>;

type CategoryMap = Readonly<
  Record<string, Readonly<NumericGroup>>
>;

function compareSection(
  global: CategoryMap,
  stores: readonly CategoryMap[],
  path: string,
): void {
  for (const [category, metrics] of Object.entries(global)) {
    for (const [field, value] of Object.entries(metrics)) {
      const values = stores.map(
        store => store[category][field],
      );

      if (
        field === "latencyP50Ms" ||
        field === "latencyP95Ms"
      ) {
        // Global percentiles are pooled by SQL.
        // Never average or sum store percentiles.
        const sampleStores = stores.filter(store => {
          const samples = store[category].latencySamples;

          if (typeof samples !== "number") {
            reject(
              `${path}.${category}.latencySamples:INVALID_COUNT`,
            );
          }

          return samples > 0;
        });

        if (sampleStores.length === 1) {
          equal(
            value,
            sampleStores[0][category][field],
            `${path}.${category}.${field}`,
          );
        }

        continue;
      }

      const known = values.filter(
        (item): item is number => item !== null,
      );

      if (field === "nonclosedLongestWaitingAgeMs") {
        const expected = known.length
          ? known.reduce(
              (largest, item) => Math.max(largest, item),
              0,
            )
          : null;

        equal(
          value,
          expected,
          `${path}.${category}.${field}`,
        );

        continue;
      }

      if (
        field === "latencySumMs" ||
        field === "nonclosedWaitingAgeSumMs"
      ) {
        equal(
          value,
          known.length ? sum(known) : null,
          `${path}.${category}.${field}`,
        );

        continue;
      }

      if (known.length !== values.length) {
        reject(`${path}.${category}.${field}:NULL_COUNT`);
      }

      equal(
        value,
        sum(known),
        `${path}.${category}.${field}`,
      );
    }
  }
}

export function validateConversationQualityEvidence(
  base: CanonicalEvidenceIdentity,
  currentObservedAt: unknown,
  globalInput: unknown,
  perStoreInput: unknown,
) {
  const currentMicros = timestampMicros(
    currentObservedAt,
    "currentObservedAt",
  );

  if (
    currentMicros <
    timestampMicros(base.asOf, "base.asOf")
  ) {
    reject("CURRENT_OBSERVATION_BEFORE_REFERENCE_CLOCK");
  }

  if (
    !Array.isArray(perStoreInput) ||
    perStoreInput.length !== base.perStore.length ||
    perStoreInput.length !== base.eligibleStoreCount
  ) {
    reject("STORE_CARDINALITY_MISMATCH");
  }

  const canonical = new Map(
    base.perStore.map(
      item => [item.storeId, item] as const,
    ),
  );

  if (canonical.size !== base.perStore.length) {
    reject("DUPLICATE_CANONICAL_STORE");
  }

  const seen = new Set<string>();

  const perStore = perStoreInput.map((input, index) => {
    const path = `perStore[${index}]`;

    const raw = exact(
      input,
      [
        "storeId",
        "organizationId",
        "observedFrom",
        "observedUntil",
        "hasObservationWindow",
        "historical",
        "current",
      ],
      path,
    );

    if (typeof raw.storeId !== "string") {
      reject(`${path}:INVALID_STORE_ID`);
    }

    const expected = canonical.get(raw.storeId);

    if (!expected || seen.has(raw.storeId)) {
      reject(`${path}:UNEXPECTED_OR_DUPLICATE_STORE`);
    }

    seen.add(raw.storeId);

    equal(
      raw.organizationId,
      expected.organizationId,
      `${path}.organizationId`,
    );

    const from = timestampMicros(
      raw.observedFrom,
      `${path}.observedFrom`,
    );

    const until = timestampMicros(
      raw.observedUntil,
      `${path}.observedUntil`,
    );

    equal(
      from,
      timestampMicros(
        expected.observedFrom,
        `${path}.canonicalFrom`,
      ),
      `${path}.observedFrom`,
    );

    equal(
      until,
      timestampMicros(
        expected.observedUntil,
        `${path}.canonicalUntil`,
      ),
      `${path}.observedUntil`,
    );

    equal(
      raw.hasObservationWindow,
      from < until,
      `${path}.hasObservationWindow`,
    );

    const evidence = parseScope(
      {
        hasObservationWindow: raw.hasObservationWindow,
        historical: raw.historical,
        current: raw.current,
      },
      path,
    );

    return Object.freeze({
      storeId: expected.storeId,
      organizationId: expected.organizationId,
      observedFrom: expected.observedFrom,
      observedUntil: expected.observedUntil,
      ...evidence,
    });
  });

  perStore.sort(
    (a, b) => a.storeId.localeCompare(b.storeId),
  );

  const global = parseScope(globalInput, "global");

  equal(
    global.hasObservationWindow,
    perStore.some(item => item.hasObservationWindow),
    "global.hasObservationWindow",
  );

  compareSection(
    global.historical,
    perStore.map(item => item.historical),
    "global.historical",
  );

  compareSection(
    global.current,
    perStore.map(item => item.current),
    "global.current",
  );

  return Object.freeze({
    currentObservedAt: currentObservedAt as string,
    global,
    perStore: Object.freeze(perStore),
  });
}

export function prepareConversationQualitySnapshot(
  scopeInput: unknown,
  periodInput: unknown,
  clock: Date,
) {
  const prepared = prepareIntelligenceSnapshot(
    scopeInput,
    periodInput,
    [...CONVERSATION_QUALITY_METRIC_IDS],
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

export function adaptConversationQualitySnapshot(
  scopeInput: unknown,
  periodInput: unknown,
  clock: Date,
  input: unknown,
) {
  const raw = exact(
    input,
    [
      "schemaVersion",
      "nucleusId",
      "base",
      "currentObservedAt",
      "global",
      "perStore",
    ],
    "root",
  );

  equal(raw.schemaVersion, 1, "root.schemaVersion");

  equal(
    raw.nucleusId,
    "conversation_quality",
    "root.nucleusId",
  );

  const base = adaptIntelligenceSnapshot(
    scopeInput,
    periodInput,
    [...CONVERSATION_QUALITY_METRIC_IDS],
    clock,
    raw.base,
  );

  const evidence = validateConversationQualityEvidence(
    base,
    raw.currentObservedAt,
    raw.global,
    raw.perStore,
  );

  return Object.freeze({
    schemaVersion: 1 as const,
    nucleusId: "conversation_quality" as const,
    base,
    ...evidence,
  });
}
