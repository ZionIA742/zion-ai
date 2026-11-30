import type {
  adaptConversationQualitySnapshot,
  ConversationQualityEvidenceScope,
} from "./zion-admin-intelligence-conversation-quality-snapshot";

type Snapshot = ReturnType<
  typeof adaptConversationQualitySnapshot
>;

export type ConversationQualityMetric = Readonly<{
  value: number | null;
  availability: "available" | "partial" | "unavailable";
  reason: string | null;
}>;

const SOURCE_POLICY = Object.freeze({
  historicalPopulation:
    "REGISTERED_EVIDENCE_WITHIN_OBSERVATION_WINDOW",

  historicalState:
    "CURRENT_RETAINED_RECORDS_NOT_HISTORICAL_RECONSTRUCTION",

  currentState:
    "CURRENT_PROJECTIONS_INDEPENDENT_OF_HISTORICAL_PERIOD",

  currentPopulation:
    "SELECTED_ELIGIBLE_STORE_INVENTORY",

  messages:
    "RECORDED_MESSAGES_NOT_PROVEN_CUSTOMER_RECEIPT",

  context:
    "RECORDED_CAPTURE_STATE_NOT_FULL_RELATIONAL_VALIDATION",

  salesReplyPopulation:
    "REPLY_SETS_CREATED_WITHIN_OBSERVATION_WINDOW",

  salesLatency:
    "ANCHOR_RECORD_TO_PROVIDER_ACCEPTANCE",

  salesDelivery:
    "RECORDED_DELIVERY_AND_READ_TIMESTAMPS",

  assistantReplyPopulation:
    "RECORDED_OPERATIONAL_ASSISTANT_OUTGOING_MESSAGES",

  assistantLatency:
    "EXPLICIT_SAME_THREAD_REQUEST_TO_REPLY_RECORD",

  assistantFirstResponse:
    "FIRST_RESPONSE_NOT_ESTABLISHED",

  percentiles:
    "POOLED_SQL_PERCENTILES_NOT_STORE_PERCENTILE_AVERAGES",

  humanTakeovers:
    "RECORDED_HUMAN_ACTOR_STATE_TRANSITIONS",

  humanControl:
    "CURRENT_FLAGS_AND_LEASES_NOT_COMPLETE_TAKEOVER_HISTORY",

  waiting:
    "RECORDED_TIMELINE_SIGNAL_NOT_PROVEN_UNANSWERED_REQUEST",

  acceptance:
    "MISSING_ACCEPTANCE_EVIDENCE_NOT_PROVEN_SEND_FAILURE",

  waitingAge:
    "TIME_SINCE_LATEST_RECORDED_CUSTOMER_MESSAGE",

  commitments:
    "RECORDED_COMMITMENTS_AND_SURVIVING_TRANSITION_TIMESTAMPS",

  commitmentPunctuality:
    "HISTORICAL_DUE_DATE_RECONSTRUCTION_NOT_ESTABLISHED",

  quality:
    "SEMANTIC_OR_COMMERCIAL_QUALITY_NOT_MEASURED",

  insights:
    "CRITICALITY_CLASSIFICATION_NOT_PERFORMED",

  trends:
    "CROSS_PERIOD_EVOLUTION_NOT_CALCULATED",
} as const);

function unavailable(
  reason: string,
): ConversationQualityMetric {
  return Object.freeze({
    value: null,
    availability: "unavailable" as const,
    reason,
  });
}

function partial(
  value: number,
  reason: string,
): ConversationQualityMetric {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(
      "INVALID_CONVERSATION_QUALITY_ANALYSIS_VALUE",
    );
  }

  return Object.freeze({
    value,
    availability: "partial" as const,
    reason,
  });
}

function recorded(
  value: number,
  observed: boolean,
  unavailableReason: string,
  reason = "RECORDED_DATA_ONLY",
): ConversationQualityMetric {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(
      "INVALID_CONVERSATION_QUALITY_ANALYSIS_COUNT",
    );
  }

  return observed
    ? partial(value, reason)
    : unavailable(unavailableReason);
}

function countMetrics<
  T extends Record<string, number>
>(
  values: T,
  observed: boolean,
  unavailableReason: string,
  reason = "RECORDED_DATA_ONLY",
): Readonly<{
  [K in keyof T]: ConversationQualityMetric;
}> {
  const result: Record<
    string,
    ConversationQualityMetric
  > = {};

  for (const [key, value] of Object.entries(values)) {
    result[key] = recorded(
      value,
      observed,
      unavailableReason,
      reason,
    );
  }

  return Object.freeze(result) as Readonly<{
    [K in keyof T]: ConversationQualityMetric;
  }>;
}

function safeSum(
  ...values: number[]
): number {
  let total = BigInt(0);

  for (const value of values) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(
        "INVALID_CONVERSATION_QUALITY_ANALYSIS_COUNT",
      );
    }

    total += BigInt(value);
  }

  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(
      "UNSAFE_CONVERSATION_QUALITY_ANALYSIS_TOTAL",
    );
  }

  return Number(total);
}

function proportion(
  numerator: number,
  denominator: number,
  observed: boolean,
  unavailableReason: string,
  evidenceReason: string,
): ConversationQualityMetric {
  if (!observed) {
    return unavailable(unavailableReason);
  }

  if (
    !Number.isSafeInteger(numerator) ||
    !Number.isSafeInteger(denominator) ||
    numerator < 0 ||
    denominator < 0 ||
    numerator > denominator
  ) {
    throw new Error(
      "INVALID_CONVERSATION_QUALITY_PROPORTION",
    );
  }

  if (denominator === 0) {
    return unavailable(
      "NO_ELIGIBLE_DENOMINATOR",
    );
  }

  return partial(
    (numerator / denominator) * 100,
    evidenceReason,
  );
}

function durationMetric(
  value: number | null,
  samples: number,
  observed: boolean,
  unavailableReason: string,
  evidenceReason: string,
): ConversationQualityMetric {
  if (!observed) {
    return unavailable(unavailableReason);
  }

  if (samples === 0) {
    return unavailable(
      "NO_VALID_DURATION_SAMPLES",
    );
  }

  if (value === null) {
    throw new Error(
      "MISSING_CONVERSATION_QUALITY_DURATION",
    );
  }

  return partial(value, evidenceReason);
}

function durationDistribution(
  data: {
    latencySamples: number;
    latencySumMs: number | null;
    latencyP50Ms: number | null;
    latencyP95Ms: number | null;
  },
  denominator: number,
  observed: boolean,
  unavailableReason: string,
  evidenceReason: string,
) {
  const samples = data.latencySamples;

  return Object.freeze({
    unit: "ms" as const,

    samples: recorded(
      samples,
      observed,
      unavailableReason,
    ),

    eligibleRecords: recorded(
      denominator,
      observed,
      unavailableReason,
    ),

    sampleCoveragePercent: proportion(
      samples,
      denominator,
      observed,
      unavailableReason,
      "VALID_DURATION_SAMPLE_COVERAGE_ONLY",
    ),

    averageMs: durationMetric(
      samples > 0 && data.latencySumMs !== null
        ? data.latencySumMs / samples
        : null,
      samples,
      observed,
      unavailableReason,
      evidenceReason,
    ),

    p50Ms: durationMetric(
      data.latencyP50Ms,
      samples,
      observed,
      unavailableReason,
      evidenceReason,
    ),

    p95Ms: durationMetric(
      data.latencyP95Ms,
      samples,
      observed,
      unavailableReason,
      evidenceReason,
    ),
  });
}

function analyzeHistorical(
  evidence: ConversationQualityEvidenceScope,
) {
  const observed = evidence.hasObservationWindow;
  const unavailableReason = "NO_OBSERVATION_WINDOW";

  const {
    messages,
    salesReplies,
    assistantReplies,
    humanTakeovers,
    commitments,
  } = evidence.historical;

  const m = messages;
  const s = salesReplies;
  const a = assistantReplies;

  const rate = (
    numerator: number,
    denominator: number,
    reason: string,
  ) => proportion(
    numerator,
    denominator,
    observed,
    unavailableReason,
    reason,
  );

  const crmMessages = Object.freeze({
    ...countMetrics(
      m,
      observed,
      unavailableReason,
    ),

    capturedContextCoveragePercent: rate(
      m.capturedContext,
      m.retainedRecords,
      "RECORDED_CONTEXT_CAPTURE_COVERAGE_ONLY",
    ),

    customerIncomingSharePercent: rate(
      m.customerIncoming,
      m.retainedRecords,
      "RECORDED_MESSAGE_COMPOSITION_ONLY",
    ),

    aiOutgoingSharePercent: rate(
      m.salesAiOutgoing,
      m.retainedRecords,
      "RECORDED_MESSAGE_COMPOSITION_ONLY",
    ),

    humanOutgoingSharePercent: rate(
      m.humanOutgoing,
      m.retainedRecords,
      "RECORDED_MESSAGE_COMPOSITION_ONLY",
    ),

    aiAcceptanceCoveragePercent: rate(
      m.aiProviderAccepted,
      m.salesAiOutgoing,
      "PROVIDER_ACCEPTANCE_EVIDENCE_ONLY",
    ),

    humanAcceptanceCoveragePercent: rate(
      m.humanProviderAccepted,
      m.humanOutgoing,
      "PROVIDER_ACCEPTANCE_EVIDENCE_ONLY",
    ),

    actualCustomerReceiptRatePercent: unavailable(
      "COMPLETE_CUSTOMER_RECEIPT_AUTHORITY_NOT_AVAILABLE",
    ),
  });

  const salesAi = Object.freeze({
    ...countMetrics(
      {
        recordedSets: s.recordedSets,
        validPairs: s.validPairs,

        invalidOrIncompletePairs:
          s.invalidOrIncompletePairs,

        providerAcceptedPairs:
          s.providerAcceptedPairs,

        pairsWithoutAcceptanceEvidence:
          s.pairsWithoutAcceptanceEvidence,

        pairsWithDeliveryTimestamp:
          s.pairsWithDeliveryTimestamp,

        pairsWithReadTimestamp:
          s.pairsWithReadTimestamp,
      },
      observed,
      unavailableReason,
    ),

    validPairCoveragePercent: rate(
      s.validPairs,
      s.recordedSets,
      "EXPLICIT_REPLY_SET_LINK_COVERAGE_ONLY",
    ),

    acceptanceCoveragePercent: rate(
      s.providerAcceptedPairs,
      s.validPairs,
      "PROVIDER_ACCEPTANCE_EVIDENCE_ONLY",
    ),

    deliveryTimestampCoveragePercent: rate(
      s.pairsWithDeliveryTimestamp,
      s.validPairs,
      "RECORDED_DELIVERY_TIMESTAMP_COVERAGE_ONLY",
    ),

    readTimestampCoveragePercent: rate(
      s.pairsWithReadTimestamp,
      s.validPairs,
      "RECORDED_READ_TIMESTAMP_COVERAGE_ONLY",
    ),

    acceptanceLatency: durationDistribution(
      s,
      s.validPairs,
      observed,
      unavailableReason,
      "RECORDED_ANCHOR_TO_PROVIDER_ACCEPTANCE_ONLY",
    ),

    actualCustomerResponseRatePercent: unavailable(
      "COMPLETE_CUSTOMER_RESPONSE_AUTHORITY_NOT_AVAILABLE",
    ),

    provenSendFailureRatePercent: unavailable(
      "ACCEPTANCE_GAPS_DO_NOT_PROVE_SEND_FAILURE",
    ),
  });

  const assistantAi = Object.freeze({
    ...countMetrics(
      {
        outgoingRecords:
          a.outgoingRecords,

        referenceKeyRecords:
          a.referenceKeyRecords,

        nonblankReferenceRecords:
          a.nonblankReferenceRecords,

        matchedRequestRecords:
          a.matchedRequestRecords,

        validLinkedReplyRecords:
          a.validLinkedReplyRecords,

        distinctMatchedRequests:
          a.distinctMatchedRequests,
      },
      observed,
      unavailableReason,
    ),

    referenceCoveragePercent: rate(
      a.nonblankReferenceRecords,
      a.outgoingRecords,
      "RECORDED_REFERENCE_COVERAGE_ONLY",
    ),

    referenceMatchCoveragePercent: rate(
      a.matchedRequestRecords,
      a.nonblankReferenceRecords,
      "SAME_THREAD_REFERENCE_MATCH_COVERAGE_ONLY",
    ),

    explicitReplyCoveragePercent: rate(
      a.validLinkedReplyRecords,
      a.outgoingRecords,
      "EXPLICIT_LINKED_REPLY_COVERAGE_ONLY",
    ),

    recordedReplyLatency: durationDistribution(
      a,
      a.outgoingRecords,
      observed,
      unavailableReason,
      "RECORDED_LINKED_REQUEST_TO_REPLY_ONLY",
    ),

    firstResponseTimeMs: unavailable(
      "FIRST_RESPONSE_NOT_ESTABLISHED",
    ),

    actualRequestResponseRatePercent: unavailable(
      "COMPLETE_ASSISTANT_REQUEST_RESPONSE_AUTHORITY_NOT_AVAILABLE",
    ),
  });

  const takeover = Object.freeze({
    ...countMetrics(
      humanTakeovers,
      observed,
      unavailableReason,
      "RECORDED_HUMAN_ACTOR_TRANSITIONS_ONLY",
    ),

    aiFailureRateFromTakeoversPercent: unavailable(
      "TAKEOVER_DOES_NOT_PROVE_AI_FAILURE",
    ),
  });

  const historicalCommitments = Object.freeze({
    ...countMetrics(
      commitments,
      observed,
      unavailableReason,
      "RECORDED_COMMITMENT_EVIDENCE_ONLY",
    ),

    fulfillmentRatePercent: unavailable(
      "COMPLETE_COMMITMENT_COHORT_OUTCOMES_NOT_ESTABLISHED",
    ),

    onTimeFulfillmentRatePercent: unavailable(
      "HISTORICAL_DUE_DATE_RECONSTRUCTION_NOT_ESTABLISHED",
    ),
  });

  return Object.freeze({
    crmMessages,
    salesAi,
    assistantAi,
    humanTakeovers: takeover,
    commitments: historicalCommitments,
  });
}

function analyzeCurrent(
  evidence: ConversationQualityEvidenceScope,
  observed: boolean,
) {
  const unavailableReason = "NO_ELIGIBLE_STORES";

  const c = evidence.current.conversations;
  const h = evidence.current.commitments;

  const rate = (
    numerator: number,
    denominator: number,
    reason: string,
  ) => proportion(
    numerator,
    denominator,
    observed,
    unavailableReason,
    reason,
  );

  const count = (
    value: number,
    reason = "CURRENT_RECORDED_STATE_ONLY",
  ) => recorded(
    value,
    observed,
    unavailableReason,
    reason,
  );

  const conversations = Object.freeze({
    ...countMetrics(
      {
        scopedConversations:
          c.scopedConversations,

        closedConversations:
          c.closedConversations,

        withoutEligibleMessages:
          c.withoutEligibleMessages,

        withCustomerMessages:
          c.withCustomerMessages,

        projectionLastTimestampMismatches:
          c.projectionLastTimestampMismatches,

        projectionCustomerLast:
          c.projectionCustomerLast,

        customerOutgoingTimestampTies:
          c.customerOutgoingTimestampTies,
      },
      observed,
      unavailableReason,
      "CURRENT_RECORDED_STATE_ONLY",
    ),

    customerMessageCoveragePercent: rate(
      c.withCustomerMessages,
      c.scopedConversations,
      "RECORDED_CUSTOMER_MESSAGE_COVERAGE_ONLY",
    ),
  });

  const humanControl = Object.freeze({
    ...countMetrics(
      {
        humanControlFlag:
          c.humanControlFlag,

        leaseRecords:
          c.leaseRecords,

        unreleasedLeases:
          c.unreleasedLeases,

        releasedLeaseRecords:
          c.releasedLeaseRecords,

        hardHolds:
          c.hardHolds,

        flagAndUnreleasedLease:
          c.flagAndUnreleasedLease,

        flagWithoutUnreleasedLease:
          c.flagWithoutUnreleasedLease,

        unreleasedLeaseWithoutFlag:
          c.unreleasedLeaseWithoutFlag,

        invalidLeaseChronology:
          c.invalidLeaseChronology,
      },
      observed,
      unavailableReason,
      "CURRENT_FLAGS_AND_LEASES_ONLY",
    ),

    flagLeaseMismatchCount: count(
      safeSum(
        c.flagWithoutUnreleasedLease,
        c.unreleasedLeaseWithoutFlag,
      ),
      "CURRENT_DISJOINT_FLAG_LEASE_MISMATCHES",
    ),

    humanControlFlagSharePercent: rate(
      c.humanControlFlag,
      c.scopedConversations,
      "CURRENT_HUMAN_CONTROL_FLAG_SHARE_ONLY",
    ),

    flagLeaseAgreementCoveragePercent: rate(
      c.flagAndUnreleasedLease,
      c.humanControlFlag,
      "CURRENT_FLAG_LEASE_CORROBORATION_ONLY",
    ),
  });

  const waiting = Object.freeze({
    ...countMetrics(
      {
        recordedWaitingSignals:
          c.recordedWaitingSignals,

        nonclosedWaitingSignals:
          c.nonclosedWaitingSignals,

        nonclosedWaitingUnderHumanControl:
          c.nonclosedWaitingUnderHumanControl,

        missingLaterAcceptanceEvidence:
          c.missingLaterAcceptanceEvidence,

        outgoingRecordedWithoutLaterAcceptanceEvidence:
          c.outgoingRecordedWithoutLaterAcceptanceEvidence,
      },
      observed,
      unavailableReason,
      "CURRENT_RECORDED_TIMELINE_SIGNAL_ONLY",
    ),

    waitingSignalSharePercent: rate(
      c.recordedWaitingSignals,
      c.withCustomerMessages,
      "RECORDED_WAITING_SIGNAL_SHARE_ONLY",
    ),

    missingAcceptanceEvidenceSharePercent: rate(
      c.missingLaterAcceptanceEvidence,
      c.withCustomerMessages,
      "MISSING_LATER_ACCEPTANCE_EVIDENCE_ONLY",
    ),

    waitingUnderHumanControlSharePercent: rate(
      c.nonclosedWaitingUnderHumanControl,
      c.nonclosedWaitingSignals,
      "CURRENT_WAITING_SIGNAL_HUMAN_CONTROL_SHARE_ONLY",
    ),

    age: Object.freeze({
      unit: "ms" as const,

      samples: count(
        c.nonclosedWaitingAgeSamples,
        "CURRENT_WAITING_AGE_SAMPLES_ONLY",
      ),

      averageMs: durationMetric(
        c.nonclosedWaitingAgeSamples > 0 &&
        c.nonclosedWaitingAgeSumMs !== null

          ? c.nonclosedWaitingAgeSumMs /
            c.nonclosedWaitingAgeSamples

          : null,

        c.nonclosedWaitingAgeSamples,
        observed,
        unavailableReason,
        "AGE_SINCE_LATEST_RECORDED_CUSTOMER_MESSAGE",
      ),

      longestMs: durationMetric(
        c.nonclosedLongestWaitingAgeMs,
        c.nonclosedWaitingAgeSamples,
        observed,
        unavailableReason,
        "AGE_SINCE_LATEST_RECORDED_CUSTOMER_MESSAGE",
      ),
    }),

    provenUnansweredCustomers: unavailable(
      "RECORDED_TIMELINE_DOES_NOT_PROVE_UNANSWERED_REQUEST",
    ),
  });

  const currentCommitments = Object.freeze({
    ...countMetrics(
      h,
      observed,
      unavailableReason,
      "CURRENT_RECORDED_COMMITMENT_STATE_ONLY",
    ),

    overdueActiveSharePercent: rate(
      h.overdueActiveCommitments,
      h.activeCommitments,
      "CURRENT_ACTIVE_COMMITMENT_DUE_DATE_ONLY",
    ),

    fulfilledTimestampCoveragePercent: rate(
      h.fulfilledCommitmentRecords -
        h.fulfilledMissingValidTimestamp,

      h.fulfilledCommitmentRecords,

      "RECORDED_FULFILLMENT_TIMESTAMP_COVERAGE_ONLY",
    ),

    amendedRecordSharePercent: rate(
      h.amendedCommitmentRecords,
      h.recordedCommitments,
      "CURRENT_RECORDED_COMMITMENT_REVISION_ONLY",
    ),

    fulfillmentRatePercent: unavailable(
      "COMPLETE_COMMITMENT_COHORT_OUTCOMES_NOT_ESTABLISHED",
    ),

    onTimeFulfillmentRatePercent: unavailable(
      "HISTORICAL_DUE_DATE_RECONSTRUCTION_NOT_ESTABLISHED",
    ),
  });

  return Object.freeze({
    observed,
    conversations,
    humanControl,
    waiting,
    commitments: currentCommitments,
  });
}

function analyzeScope(
  evidence: ConversationQualityEvidenceScope,
  hasCurrentPopulation: boolean,
) {
  return Object.freeze({
    hasObservationWindow:
      evidence.hasObservationWindow,

    historical: analyzeHistorical(evidence),

    current: analyzeCurrent(
      evidence,
      hasCurrentPopulation,
    ),

    qualityAssessment: Object.freeze({
      semanticQualityScore: unavailable(
        "SEMANTIC_QUALITY_AUTHORITY_NOT_AVAILABLE",
      ),

      commercialQualityScore: unavailable(
        "COMMERCIAL_QUALITY_AUTHORITY_NOT_AVAILABLE",
      ),

      customerSatisfactionScore: unavailable(
        "CUSTOMER_SATISFACTION_AUTHORITY_NOT_AVAILABLE",
      ),
    }),
  });
}

export function analyzeConversationQuality(
  snapshot: Snapshot,
) {
  const base = snapshot.base;

  const perStore = snapshot.perStore.map(
    store => Object.freeze({
      storeId: store.storeId,
      organizationId: store.organizationId,
      observedFrom: store.observedFrom,
      observedUntil: store.observedUntil,

      ...analyzeScope(
        store,
        true,
      ),
    }),
  );

  const observedPopulation =
    perStore.filter(
      store => store.hasObservationWindow,
    ).length;

  return Object.freeze({
    schemaVersion: 1 as const,
    nucleusId: "conversation_quality" as const,

    scope: base.scope,
    asOf: base.asOf,
    period: base.period,

    currentObservedAt:
      snapshot.currentObservedAt,

    eligibleStoreCount:
      base.eligibleStoreCount,

    selectedStoreCount:
      base.selectedStoreCount,

    observedPopulation,

    currentObservedPopulation:
      perStore.length,

    outsideObservationStores:
      base.eligibleStoreCount -
      observedPopulation,

    excludedFutureStoreIds:
      base.excludedFutureStoreIds,

    canonicalMetrics:
      base.metrics,

    canonicalSourceLimitations:
      base.sourceLimitations,

    sourcePolicy: SOURCE_POLICY,

    global: analyzeScope(
      snapshot.global,
      perStore.length > 0,
    ),

    perStore: Object.freeze(perStore),
  });
}
