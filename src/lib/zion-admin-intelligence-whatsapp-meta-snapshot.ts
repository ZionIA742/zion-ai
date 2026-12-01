import {
  adaptIntelligenceSnapshot,
  prepareIntelligenceSnapshot,
} from "./zion-admin-intelligence-snapshot";

import {
  CONTINUOUS_IMPROVEMENT_METRIC_IDS,
  CI_RECOVERY_FIELDS,
} from "./zion-admin-intelligence-continuous-improvement-snapshot";

import {
  getComparisonLocalDate,
} from "./zion-admin-comparison-engine";

import {
  validateComparisonResponse,
} from "./zion-admin-comparison-request";

import {
  createIntelligenceMetric,
  unavailableIntelligenceMetric,
  type IntelligenceMetric,
} from "./zion-admin-intelligence-engine";

export const WHATSAPP_META_COMPARISON_METRIC_IDS = Object.freeze([
  "whatsapp_events_received",
  "whatsapp_customer_messages_received",
  "whatsapp_provider_accepted",
  "whatsapp_delivered",
  "whatsapp_read",
  "whatsapp_diagnostic_occurrences",
  "whatsapp_send_failures",
] as const);

export const WHATSAPP_META_CURRENT_FIELDS = Object.freeze([
  "stores",
  "storesWithIntegration",
  "storesWithoutIntegration",
  "integrationRecords",
  "enabledActiveIntegrations",
  "disabledIntegrations",
  "activeStatusDisabledIntegrations",
  "enabledNonActiveStatusIntegrations",
  "standardIntegrations",
  "coexistenceIntegrations",
  "unrecordedModeIntegrations",
  "otherModeIntegrations",
  "enabledStandardIntegrations",
  "enabledCoexistenceIntegrations",
  "enabledUnrecordedModeIntegrations",
  "storesWithActiveSubscription",
  "storesWithPastDueSubscription",
  "storesWithSuspendedSubscription",
  "storesWithCanceledSubscription",
  "storesWithoutSubscription",
  "storesWithOtherSubscription",
  "inboxRecords",
  "inboxNoncanonicalRecords",
  "inboxInvalidProcessedTimeRecords",
  "inboxProcessedCleanRecords",
  "inboxProcessedWithErrorRecords",
  "inboxTerminalErrorRecords",
  "inboxOtherErrorRecords",
  "inboxInvalidAttemptRecords",
  "inboxUnexpiredLeaseRecords",
  "inboxAttemptLimitRecords",
  "inboxClaimableCleanRecords",
  "inboxClaimableRetryableRecords",
  "inboxClaimableOver24HoursRecords",
  "inboxClaimableAgeSumSeconds",
  "inboxInconsistentClaimRecords",
  "inboxRecordedAttemptCounterSum",
  "inboxMultipleAttemptRecords",
  "inboxExcludedReceivedTimestampRecords",
  "commercialOutboundIntentRecords",
  "commercialPendingRecords",
  "commercialProcessingRecords",
  "commercialTemplateRequiredRecords",
  "commercialSentStateRecords",
  "commercialUncertainRecords",
  "commercialFailedStateRecords",
  "commercialUnrecordedStateRecords",
  "commercialOtherStateRecords",
  "responsibleEventRecords",
  "responsibleReceivedRecords",
  "responsibleProcessingRecords",
  "responsibleSentRecords",
  "responsibleFailedRecords",
  "responsibleUncertainRecords",
  "responsibleReceivedBelowAttemptLimitRecords",
  "responsibleReceivedAtAttemptLimitRecords",
  "responsibleSentWithResponseIdRecords",
  "responsibleRecordedAttemptCounterSum",
  "responsibleInboundLinkRecords",
  "responsibleAssistantLinkRecords",
  "notificationRecords",
  "notificationSentStateRecords",
  "notificationFailedStateRecords",
  "notificationCanceledStateRecords",
  "notificationReadyStateRecords",
  "notificationOtherStateRecords",
  "notificationTransportUncertainRecords",
  "notificationTransportFailedRecords",
  "notificationTransportSentRecords",
  "notificationTransportSendingRecords",
  "notificationTransportPreparedRecords",
  "notificationTransportUnrecordedRecords",
  "notificationPanelSyncRecords",
  "notificationRecordedAttemptCounterSum",
  "bindingRequestRecords",
  "bindingOpenStateRecords",
  "bindingCompletedStateRecords",
  "bindingFailedStateRecords",
  "bindingCanceledStateRecords",
  "bindingExpiredStateRecords",
  "numberLinkRecords",
  "numberLinkIssuedStateRecords",
  "numberLinkStartedStateRecords",
  "numberLinkCompletedStateRecords",
  "numberLinkRevokedStateRecords",
  "numberLinkExpiredStateRecords",
  "numberLinkOpenPastExpiryRecords",
] as const);

export const WHATSAPP_META_HISTORICAL_FIELDS = Object.freeze([
  "rawWebhookRecords",
  "inboxReceivedRecords",
  "inboxCanonicalReceivedRecords",
  "inboxOtherReceivedRecords",
  "inboxMessageEventRecords",
  "inboxMessageEchoEventRecords",
  "inboxStatusEventRecords",
  "inboxOtherEventKindRecords",
  "inboxCompletionEvidenceRecords",
  "inboxWithoutCompletionEvidenceRecords",
  "inboxInvertedCompletionTimeRecords",
  "inboxCompletionDurationSamples",
  "inboxCompletionDurationSumMs",
  "messageAcceptanceCohortRecords",
  "messageAcceptanceCohortDeliveryEvidenceRecords",
  "messageAcceptanceCohortReadEvidenceRecords",
  "messageAcceptanceCohortWithoutDeliveryEvidenceRecords",
  "messagePreparationDurationSamples",
  "messagePreparationDurationSumMs",
  "messageAcceptanceDurationSamples",
  "messageAcceptanceDurationSumMs",
  "messageAcceptanceToDeliveryInversionRecords",
  "messageDeliveryDurationSamples",
  "messageDeliveryDurationSumMs",
  "messageDeliveryToReadDurationSamples",
  "messageDeliveryToReadDurationSumMs",
  "responsibleEventsRegistered",
  "responsibleSentFinishEvidenceRecords",
  "responsibleSendDurationSamples",
  "responsibleSendDurationSumMs",
  "assistantWhatsappInboundMirrorRecords",
  "notificationSentCohortRecords",
  "notificationDeliveryEvidenceRecords",
  "notificationReadEvidenceRecords",
  "notificationWithoutDeliveryEvidenceRecords",
  "notificationDeliveryTimeInversionRecords",
  "notificationReadTimeInversionRecords",
  "notificationDeliveryDurationSamples",
  "notificationDeliveryDurationSumMs",
  "notificationReadDurationSamples",
  "notificationReadDurationSumMs",
  "notificationsRegistered",
  "bindingRequestsRegistered",
  "numberLinksRegistered",
  "uncertainReviewEventsRegistered",
] as const);

export const WHATSAPP_META_DEFERRED_REASONS = Object.freeze({
  liveMetaConnectivity:
    "NO_VERIFIED_LIVE_META_CONNECTIVITY",
  historicalConnectionUptimePercent:
    "NO_COMPLETE_CONNECTION_STATE_HISTORY",
  historicalWabaTransitions:
    "NO_INSTALLED_WABA_TRANSITION_AUTHORITY",
  completeHistoricalSendFailures:
    "NO_COMPLETE_HISTORICAL_FAILURE_AUTHORITY",
  completeWebhookReceptionCoveragePercent:
    "NO_COMPLETE_PROVIDER_EVENT_POPULATION",
  providerDeliveryEventCount:
    "NO_INDEPENDENT_DELIVERY_EVENT_AUTHORITY",
  verifiedDocumentShareTransport:
    "DEPENDENT_DOCUMENT_SHARE_AUTHORITY_PENDING",
  metaAccountQualityRating:
    "NO_VERIFIED_PROVIDER_QUALITY_EVIDENCE",
  completePhysicalMessageVolume:
    "NO_COMPLETE_CROSS_SOURCE_MESSAGE_AUTHORITY",
  confirmedCurrentCustomerImpact:
    "NO_CANONICAL_CURRENT_IMPACT_PROOF",
} as const);

export const WHATSAPP_META_COMPARISON_LIMITATIONS = Object.freeze({
  whatsapp_customer_messages_received: "RECORDED_DATA_ONLY",
  whatsapp_provider_accepted: "RECORDED_DATA_ONLY",
  whatsapp_delivered: "RECORDED_DATA_ONLY",
  whatsapp_read: "RECORDED_DATA_ONLY",
  whatsapp_diagnostic_occurrences: "CAPTURED_INCIDENTS_ONLY",
  whatsapp_send_failures: "NO_COMPLETE_HISTORICAL_FAILURE_AUTHORITY",
} as const);

export const WHATSAPP_META_RECOVERY_CODES = Object.freeze([
  "whatsapp_sales_ai_failed_final",
  "whatsapp_status_failed_final",
] as const);

type Counts<K extends string> = Readonly<Record<K, number>>;

export type WhatsAppMetaCurrentEvidence =
  Counts<typeof WHATSAPP_META_CURRENT_FIELDS[number]>;

export type WhatsAppMetaHistoricalEvidence =
  Counts<typeof WHATSAPP_META_HISTORICAL_FIELDS[number]>;

type RecoveryCounts = Counts<typeof CI_RECOVERY_FIELDS[number]>;
type FailureCode = typeof WHATSAPP_META_RECOVERY_CODES[number];
type ComparisonId = typeof WHATSAPP_META_COMPARISON_METRIC_IDS[number];

type RecoveryGroup = RecoveryCounts & Readonly<{
  source: "channel_whatsapp_inbox";
  failureCode: FailureCode;
}>;

export type WhatsAppMetaRecoveryEvidence = RecoveryCounts & Readonly<{
  activatedAt: string | null;
  hasObservationWindow: boolean;
  byFailureCode: readonly RecoveryGroup[];
}>;

type ComparisonMetrics =
  Readonly<Record<ComparisonId, IntelligenceMetric>>;

export type WhatsAppMetaScopeEvidence = Readonly<{
  hasObservationWindow: boolean;
  hasCurrentScope: boolean;
  historical: WhatsAppMetaHistoricalEvidence | null;
  current: WhatsAppMetaCurrentEvidence | null;
  operationalRecovery: WhatsAppMetaRecoveryEvidence;
}>;

export type WhatsAppMetaStoreEvidence =
  WhatsAppMetaScopeEvidence & Readonly<{
    storeId: string;
    organizationId: string;
    observedFrom: string;
    observedUntil: string;
    comparisonMetrics: ComparisonMetrics;
  }>;

type BaseSnapshot = ReturnType<typeof adaptIntelligenceSnapshot>;

function ensure(value: unknown, label: string): asserts value {
  if (!value) {
    throw new Error("INVALID_WHATSAPP_META_SNAPSHOT:" + label);
  }
}

function record(
  value: unknown,
  keys: readonly string[],
  label: string,
): Record<string, unknown> {
  ensure(
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value),
    label + "_OBJECT",
  );

  const row = value as Record<string, unknown>;

  ensure(
    Object.keys(row).length === keys.length &&
    keys.every(key =>
      Object.prototype.hasOwnProperty.call(row, key)
    ),
    label + "_KEYS",
  );

  return row;
}

function integer(value: unknown, label: string): number {
  ensure(
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0,
    label + "_INTEGER",
  );

  return value;
}

function sum(values: readonly number[]): number {
  const total = values.reduce(
    (acc, value) => acc + BigInt(value),
    BigInt(0),
  );

  ensure(
    total >= BigInt(0) &&
    total <= BigInt(Number.MAX_SAFE_INTEGER),
    "SUM_OVERFLOW",
  );

  return Number(total);
}

function counts<K extends string>(
  raw: unknown,
  fields: readonly K[],
  label: string,
): Counts<K> {
  const row = record(raw, fields, label);

  return Object.freeze(
    Object.fromEntries(
      fields.map(key => [
        key,
        integer(row[key], label + "_" + key),
      ]),
    ),
  ) as Counts<K>;
}

function text(value: unknown, label: string): string {
  ensure(typeof value === "string", label);
  return value;
}

function micros(value: unknown): bigint {
  const input = text(value, "TIMESTAMP_TYPE");

  const match =
    /^([0-9]{4}-[0-9]{2}-[0-9]{2})T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.([0-9]{1,6}))?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])$/.exec(input);

  ensure(
    match && !match[1].startsWith("0000"),
    "TIMESTAMP_FORMAT",
  );

  const calendar = new Date(match[1] + "T00:00:00Z");

  ensure(
    Number.isFinite(calendar.getTime()) &&
    calendar.toISOString().slice(0, 10) === match[1],
    "TIMESTAMP_CALENDAR",
  );

  const ms = Date.parse(input);

  ensure(Number.isSafeInteger(ms), "TIMESTAMP_VALUE");

  return BigInt(ms) * BigInt(1000) +
    BigInt((match[2] ?? "").padEnd(6, "0").slice(3));
}

function dayBoundary(date: string): bigint {
  const center = Date.parse(date + "T00:00:00Z");

  ensure(Number.isFinite(center), "PERIOD_DATE");

  let low = center - 172800000;
  let high = center + 172800000;

  while (low < high) {
    const mid = Math.floor((low + high) / 2);

    if (getComparisonLocalDate(new Date(mid)) < date) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  ensure(
    getComparisonLocalDate(new Date(low)) === date &&
    getComparisonLocalDate(new Date(low - 1)) < date,
    "PERIOD_BOUNDARY",
  );

  return BigInt(low) * BigInt(1000);
}

function partition(
  total: number,
  parts: readonly number[],
  label: string,
): void {
  ensure(sum(parts) === total, label);
}

function subsets(
  total: number,
  parts: readonly number[],
  label: string,
): void {
  ensure(parts.every(value => value <= total), label);
}

function duration(
  samples: number,
  total: number,
  label: string,
): void {
  ensure(samples > 0 || total === 0, label);
}

function current(
  raw: unknown,
  population: number,
): WhatsAppMetaCurrentEvidence | null {
  if (population === 0) {
    ensure(raw === null, "CURRENT_WITHOUT_SCOPE");
    return null;
  }

  const c = counts(
    raw, WHATSAPP_META_CURRENT_FIELDS, "CURRENT",
  );

  ensure(c.stores === population, "CURRENT_STORE_COUNT");

  partition(c.stores, [
    c.storesWithIntegration,
    c.storesWithoutIntegration,
  ], "INTEGRATION_STORE_PARTITION");

  ensure(
    c.storesWithIntegration <= c.integrationRecords &&
    (c.storesWithIntegration === 0) ===
      (c.integrationRecords === 0),
    "INTEGRATION_STORE_COVERAGE",
  );

  partition(c.integrationRecords, [
    c.standardIntegrations,
    c.coexistenceIntegrations,
    c.unrecordedModeIntegrations,
    c.otherModeIntegrations,
  ], "INTEGRATION_MODE_PARTITION");

  ensure(
    sum([
      c.enabledActiveIntegrations,
      c.disabledIntegrations,
      c.enabledNonActiveStatusIntegrations,
    ]) <= c.integrationRecords &&
    c.activeStatusDisabledIntegrations <= c.disabledIntegrations &&
    c.enabledStandardIntegrations <= c.standardIntegrations &&
    c.enabledCoexistenceIntegrations <= c.coexistenceIntegrations &&
    c.enabledUnrecordedModeIntegrations <=
      c.unrecordedModeIntegrations &&
    sum([
      c.enabledStandardIntegrations,
      c.enabledCoexistenceIntegrations,
      c.enabledUnrecordedModeIntegrations,
    ]) <= c.enabledActiveIntegrations,
    "INTEGRATION_STATUS_SUBSETS",
  );

  subsets(c.stores, [
    c.storesWithActiveSubscription,
    c.storesWithPastDueSubscription,
    c.storesWithSuspendedSubscription,
    c.storesWithCanceledSubscription,
    c.storesWithoutSubscription,
    c.storesWithOtherSubscription,
  ], "SUBSCRIPTION_STORE_BOUNDS");

  partition(c.inboxRecords, [
    c.inboxNoncanonicalRecords,
    c.inboxInvalidProcessedTimeRecords,
    c.inboxProcessedCleanRecords,
    c.inboxProcessedWithErrorRecords,
    c.inboxTerminalErrorRecords,
    c.inboxOtherErrorRecords,
    c.inboxInvalidAttemptRecords,
    c.inboxUnexpiredLeaseRecords,
    c.inboxAttemptLimitRecords,
    c.inboxClaimableCleanRecords,
    c.inboxClaimableRetryableRecords,
  ], "INBOX_PARTITION");

  const claimable = sum([
    c.inboxClaimableCleanRecords,
    c.inboxClaimableRetryableRecords,
  ]);

  ensure(
    c.inboxClaimableOver24HoursRecords <= claimable &&
    BigInt(c.inboxClaimableOver24HoursRecords) *
      BigInt(86400) <= BigInt(c.inboxClaimableAgeSumSeconds) &&
    c.inboxInconsistentClaimRecords <= c.inboxRecords &&
    c.inboxMultipleAttemptRecords <= c.inboxRecords &&
    BigInt(c.inboxMultipleAttemptRecords) * BigInt(2) <=
      BigInt(c.inboxRecordedAttemptCounterSum),
    "INBOX_SUBSETS",
  );

  duration(
    claimable,
    c.inboxClaimableAgeSumSeconds,
    "INBOX_AGE_WITHOUT_SAMPLE",
  );

  partition(c.commercialOutboundIntentRecords, [
    c.commercialPendingRecords,
    c.commercialProcessingRecords,
    c.commercialTemplateRequiredRecords,
    c.commercialSentStateRecords,
    c.commercialUncertainRecords,
    c.commercialFailedStateRecords,
    c.commercialUnrecordedStateRecords,
    c.commercialOtherStateRecords,
  ], "COMMERCIAL_CURRENT_PARTITION");

  ensure(
    sum([
      c.responsibleReceivedRecords,
      c.responsibleProcessingRecords,
      c.responsibleSentRecords,
      c.responsibleFailedRecords,
      c.responsibleUncertainRecords,
    ]) <= c.responsibleEventRecords &&
    sum([
      c.responsibleReceivedBelowAttemptLimitRecords,
      c.responsibleReceivedAtAttemptLimitRecords,
    ]) <= c.responsibleReceivedRecords &&
    c.responsibleSentWithResponseIdRecords <=
      c.responsibleSentRecords,
    "RESPONSIBLE_SUBSETS",
  );

  subsets(c.responsibleEventRecords, [
    c.responsibleInboundLinkRecords,
    c.responsibleAssistantLinkRecords,
  ], "RESPONSIBLE_LINK_BOUNDS");

  ensure(
    sum([
      c.notificationSentStateRecords,
      c.notificationFailedStateRecords,
      c.notificationCanceledStateRecords,
      c.notificationReadyStateRecords,
      c.notificationOtherStateRecords,
    ]) <= c.notificationRecords &&
    sum([
      c.notificationTransportUncertainRecords,
      c.notificationTransportFailedRecords,
      c.notificationTransportSentRecords,
      c.notificationTransportSendingRecords,
      c.notificationTransportPreparedRecords,
      c.notificationTransportUnrecordedRecords,
    ]) <= c.notificationRecords &&
    c.notificationPanelSyncRecords <= c.notificationRecords,
    "NOTIFICATION_SUBSETS",
  );

  ensure(
    sum([
      c.bindingOpenStateRecords,
      c.bindingCompletedStateRecords,
      c.bindingFailedStateRecords,
      c.bindingCanceledStateRecords,
      c.bindingExpiredStateRecords,
    ]) <= c.bindingRequestRecords,
    "BINDING_STATE_BOUNDS",
  );

  ensure(
    sum([
      c.numberLinkIssuedStateRecords,
      c.numberLinkStartedStateRecords,
      c.numberLinkCompletedStateRecords,
      c.numberLinkRevokedStateRecords,
      c.numberLinkExpiredStateRecords,
    ]) <= c.numberLinkRecords &&
    c.numberLinkOpenPastExpiryRecords <= sum([
      c.numberLinkIssuedStateRecords,
      c.numberLinkStartedStateRecords,
    ]),
    "NUMBER_LINK_STATE_BOUNDS",
  );

  return c;
}

function historical(
  raw: unknown,
  hasWindow: boolean,
): WhatsAppMetaHistoricalEvidence | null {
  if (!hasWindow) {
    ensure(raw === null, "HISTORICAL_WITHOUT_WINDOW");
    return null;
  }

  const h = counts(
    raw, WHATSAPP_META_HISTORICAL_FIELDS, "HISTORICAL",
  );

  partition(h.inboxReceivedRecords, [
    h.inboxCanonicalReceivedRecords,
    h.inboxOtherReceivedRecords,
  ], "INBOX_HISTORICAL_PARTITION");

  partition(h.inboxCanonicalReceivedRecords, [
    h.inboxMessageEventRecords,
    h.inboxMessageEchoEventRecords,
    h.inboxStatusEventRecords,
    h.inboxOtherEventKindRecords,
  ], "INBOX_KIND_PARTITION");

  partition(h.inboxCanonicalReceivedRecords, [
    h.inboxCompletionEvidenceRecords,
    h.inboxWithoutCompletionEvidenceRecords,
  ], "INBOX_COMPLETION_PARTITION");

  ensure(
    h.inboxCompletionDurationSamples ===
      h.inboxCompletionEvidenceRecords &&
    h.inboxInvertedCompletionTimeRecords <=
      h.inboxWithoutCompletionEvidenceRecords,
    "INBOX_COMPLETION_SAMPLES",
  );

  partition(h.messageAcceptanceCohortRecords, [
    h.messageAcceptanceCohortDeliveryEvidenceRecords,
    h.messageAcceptanceCohortWithoutDeliveryEvidenceRecords,
  ], "MESSAGE_COHORT_PARTITION");

  partition(h.messageAcceptanceCohortDeliveryEvidenceRecords, [
    h.messageAcceptanceToDeliveryInversionRecords,
    h.messageDeliveryDurationSamples,
  ], "MESSAGE_DELIVERY_DURATION_PARTITION");

  ensure(
    h.messageAcceptanceCohortReadEvidenceRecords <=
      h.messageAcceptanceCohortRecords &&
    h.messagePreparationDurationSamples <=
      h.messageAcceptanceDurationSamples &&
    h.messageAcceptanceDurationSamples <=
      h.messageAcceptanceCohortRecords &&
    h.messageDeliveryToReadDurationSamples <= Math.min(
      h.messageAcceptanceCohortDeliveryEvidenceRecords,
      h.messageAcceptanceCohortReadEvidenceRecords,
    ) &&
    h.responsibleSendDurationSamples <=
      h.responsibleSentFinishEvidenceRecords,
    "HISTORICAL_SAMPLE_BOUNDS",
  );

  partition(h.notificationSentCohortRecords, [
    h.notificationDeliveryEvidenceRecords,
    h.notificationWithoutDeliveryEvidenceRecords,
  ], "NOTIFICATION_COHORT_PARTITION");

  partition(h.notificationDeliveryEvidenceRecords, [
    h.notificationDeliveryTimeInversionRecords,
    h.notificationDeliveryDurationSamples,
  ], "NOTIFICATION_DELIVERY_PARTITION");

  partition(h.notificationReadEvidenceRecords, [
    h.notificationReadTimeInversionRecords,
    h.notificationReadDurationSamples,
  ], "NOTIFICATION_READ_PARTITION");

  ensure(
    h.notificationReadEvidenceRecords <=
      h.notificationSentCohortRecords,
    "NOTIFICATION_READ_BOUNDS",
  );

  const durations = [
    [h.inboxCompletionDurationSamples,
      h.inboxCompletionDurationSumMs],
    [h.messagePreparationDurationSamples,
      h.messagePreparationDurationSumMs],
    [h.messageAcceptanceDurationSamples,
      h.messageAcceptanceDurationSumMs],
    [h.messageDeliveryDurationSamples,
      h.messageDeliveryDurationSumMs],
    [h.messageDeliveryToReadDurationSamples,
      h.messageDeliveryToReadDurationSumMs],
    [h.responsibleSendDurationSamples,
      h.responsibleSendDurationSumMs],
    [h.notificationDeliveryDurationSamples,
      h.notificationDeliveryDurationSumMs],
    [h.notificationReadDurationSamples,
      h.notificationReadDurationSumMs],
  ];

  for (const [samples, total] of durations) {
    duration(samples, total, "DURATION_WITHOUT_SAMPLE");
  }

  return h;
}

function recovery(
  raw: unknown,
  expectedWindow: (activation: string | null) => boolean,
  currentAt: bigint,
): WhatsAppMetaRecoveryEvidence {
  const row = record(raw, [
    "activatedAt",
    "hasObservationWindow",
    "byFailureCode",
  ], "RECOVERY");

  const activatedAt = row.activatedAt === null
    ? null
    : text(row.activatedAt, "RECOVERY_ACTIVATION");

  ensure(
    activatedAt === null || micros(activatedAt) <= currentAt,
    "FUTURE_RECOVERY_ACTIVATION",
  );

  const hasObservationWindow = expectedWindow(activatedAt);

  ensure(
    row.hasObservationWindow === hasObservationWindow &&
    Array.isArray(row.byFailureCode),
    "RECOVERY_WINDOW",
  );

  const seen = new Set<string>();

  const groups: RecoveryGroup[] = row.byFailureCode.map(value => {
    const group = record(value, [
      "source", "failureCode", ...CI_RECOVERY_FIELDS,
    ], "RECOVERY_GROUP");

    const code = group.failureCode as FailureCode;

    ensure(
      group.source === "channel_whatsapp_inbox" &&
      WHATSAPP_META_RECOVERY_CODES.includes(code) &&
      !seen.has(code) &&
      hasObservationWindow,
      "RECOVERY_GROUP_IDENTITY",
    );

    seen.add(code);

    const values = counts(
      Object.fromEntries(
        CI_RECOVERY_FIELDS.map(key => [key, group[key]])
      ),
      CI_RECOVERY_FIELDS,
      "RECOVERY_COUNTS",
    );

    partition(values.coveredRecords, [
      values.directRecoveryRecords,
      values.indirectlyCoveredRecords,
    ], "RECOVERY_COVERAGE_PARTITION");

    partition(values.failureRecords, [
      values.coveredRecords,
      values.withoutRecoveryEvidence,
    ], "RECOVERY_FAILURE_PARTITION");

    ensure(values.failureRecords > 0, "EMPTY_RECOVERY_GROUP");

    return Object.freeze({
      source: "channel_whatsapp_inbox" as const,
      failureCode: code,
      ...values,
    });
  });

  const totals = Object.fromEntries(
    CI_RECOVERY_FIELDS.map(key => [
      key, sum(groups.map(group => group[key])),
    ]),
  ) as RecoveryCounts;

  return Object.freeze({
    activatedAt,
    hasObservationWindow,
    ...totals,
    byFailureCode: Object.freeze(
      groups.sort((a, b) =>
        a.failureCode.localeCompare(b.failureCode)
      ),
    ),
  });
}

function checkRecoveryAggregation(
  global: WhatsAppMetaRecoveryEvidence,
  stores: readonly WhatsAppMetaStoreEvidence[],
): void {
  const rows = stores.map(row => row.operationalRecovery);

  for (const row of rows) {
    ensure(
      row.activatedAt === null || global.activatedAt === null
        ? row.activatedAt === global.activatedAt
        : micros(row.activatedAt) === micros(global.activatedAt),
      "RECOVERY_ACTIVATION_MISMATCH",
    );
  }

  for (const key of CI_RECOVERY_FIELDS) {
    ensure(
      global[key] === sum(rows.map(row => row[key])),
      "RECOVERY_AGGREGATION_" + key,
    );
  }

  for (const code of WHATSAPP_META_RECOVERY_CODES) {
    const children = rows.flatMap(row =>
      row.byFailureCode.filter(group => group.failureCode === code)
    );

    const total = global.byFailureCode.find(
      group => group.failureCode === code,
    );

    ensure(
      (total !== undefined) === (children.length > 0),
      "RECOVERY_GROUP_POPULATION",
    );

    if (total) {
      for (const key of CI_RECOVERY_FIELDS) {
        ensure(
          total[key] === sum(children.map(child => child[key])),
          "RECOVERY_GROUP_AGGREGATION_" + key,
        );
      }
    }
  }
}

function comparisonMetric(
  raw: unknown,
  id: ComparisonId,
  from: bigint,
  until: bigint,
  periodStart: bigint,
  creationDay: boolean,
): IntelligenceMetric {
  const row = record(
    raw, ["value", "availability", "reason"], "COMPARISON_METRIC",
  );

  if (from >= until) {
    ensure(
      row.value === null &&
      row.availability === "unavailable" &&
      row.reason === "NO_STORE_COVERAGE",
      "COMPARISON_WITHOUT_WINDOW",
    );

    return unavailableIntelligenceMetric("NO_STORE_COVERAGE");
  }

  if (id === "whatsapp_send_failures") {
    ensure(
      row.value === null &&
      row.availability === "unavailable" &&
      row.reason === "NO_COMPLETE_HISTORICAL_FAILURE_AUTHORITY",
      "FABRICATED_SEND_FAILURES",
    );

    return unavailableIntelligenceMetric(
      "NO_COMPLETE_HISTORICAL_FAILURE_AUTHORITY",
    );
  }

  const value = integer(row.value, "COMPARISON_VALUE");

  if (from > periodStart) {
    ensure(
      (
        row.availability === "partial" &&
        row.reason === "PERIOD_BEFORE_STORE_CREATION"
      ) ||
      (
        creationDay &&
        row.availability === "available" &&
        row.reason === (
          id === "whatsapp_events_received"
            ? null
            : WHATSAPP_META_COMPARISON_LIMITATIONS[id]
        )
      ),
      "COMPARISON_TEMPORAL_COVERAGE",
    );

    return createIntelligenceMetric({
      value,
      availability: "partial",
      reason: "PERIOD_BEFORE_STORE_CREATION",
    });
  }

  const reason = id === "whatsapp_events_received"
    ? null
    : WHATSAPP_META_COMPARISON_LIMITATIONS[id];

  ensure(
    row.availability === "available" &&
    row.reason === reason,
    "COMPARISON_SOURCE_LIMITATION",
  );

  return createIntelligenceMetric({
    value,
    availability: reason === null ? "available" : "partial",
    reason,
  });
}

function comparisonBatches(
  raw: unknown,
  baseRaw: unknown,
  base: BaseSnapshot,
): ReadonlyMap<string, ComparisonMetrics> {
  const root = baseRaw as {
    batches: Array<{
      cells: Array<{
        storeId: string;
        organizationId: string;
        startDate: string;
        endDateExclusive: string;
        observedFrom: string;
        observedUntil: string;
      }>;
    }>;
  };

  ensure(
    Array.isArray(raw) &&
    raw.length === root.batches.length,
    "COMPARISON_BATCH_POPULATION",
  );

  const result = new Map<string, ComparisonMetrics>();

  for (let index = 0; index < raw.length; index++) {
    const canonical = root.batches[index].cells;
    const batch = record(raw[index], [
      "schemaVersion", "timezone", "asOf", "cells",
    ], "COMPARISON_BATCH");

    ensure(
      base.period !== null &&
      micros(batch.asOf) === micros(base.asOf) &&
      Array.isArray(batch.cells) &&
      batch.cells.length === canonical.length,
      "COMPARISON_BATCH_BOUNDARY",
    );

    for (const cell of batch.cells) {
      record(cell, [
        "storeId", "organizationId",
        "startDate", "endDateExclusive",
        "observedFrom", "observedUntil", "metrics",
      ], "COMPARISON_CELL");
    }

    const period = base.period;

    const checked = validateComparisonResponse(
      batch,
      canonical.map(cell => ({
        storeId: cell.storeId,
        organizationId: cell.organizationId,
        period,
      })),
      [...WHATSAPP_META_COMPARISON_METRIC_IDS],
      base.asOf,
    );

    for (let i = 0; i < checked.cells.length; i++) {
      const cell = checked.cells[i];
      const expected = canonical[i];

      const from = micros(cell.observedFrom);
      const until = micros(cell.observedUntil);

      ensure(
        from === micros(expected.observedFrom) &&
        until === micros(expected.observedUntil) &&
        !result.has(cell.storeId),
        "COMPARISON_CELL_BOUNDARIES",
      );

      const start = dayBoundary(expected.startDate);

      const creationDay =
        getComparisonLocalDate(new Date(cell.observedFrom)) ===
        expected.startDate;

      const metrics = Object.freeze(
        Object.fromEntries(
          WHATSAPP_META_COMPARISON_METRIC_IDS.map(id => [
            id,
            comparisonMetric(
              cell.metrics[id],
              id,
              from,
              until,
              start,
              creationDay,
            ),
          ]),
        ),
      ) as ComparisonMetrics;

      result.set(cell.storeId, metrics);
    }
  }

  ensure(
    result.size === base.eligibleStoreCount,
    "COMPARISON_STORE_POPULATION",
  );

  return result;
}

function aggregateComparison(
  stores: readonly WhatsAppMetaStoreEvidence[],
) {
  return Object.freeze(
    Object.fromEntries(
      WHATSAPP_META_COMPARISON_METRIC_IDS.map(id => {
        const values = stores.map(row => row.comparisonMetrics[id]);

        const numeric = values.filter(
          metric => metric.value !== null,
        );

        const available = values.filter(
          metric => metric.availability === "available",
        ).length;

        const partial = values.filter(
          metric => metric.availability === "partial",
        ).length;

        let metric: IntelligenceMetric;

        if (id === "whatsapp_send_failures") {
          metric = unavailableIntelligenceMetric(
            "NO_COMPLETE_HISTORICAL_FAILURE_AUTHORITY",
          );
        } else if (numeric.length === 0) {
          metric = unavailableIntelligenceMetric(
            stores.length === 0
              ? "NO_ELIGIBLE_STORES"
              : "NO_AVAILABLE_STORE_METRIC",
          );
        } else {
          const complete = available === stores.length;

          metric = createIntelligenceMetric({
            value: sum(numeric.map(row => row.value!)),
            availability: complete ? "available" : "partial",
            reason: complete
              ? null
              : "INCOMPLETE_STORE_METRIC_COVERAGE",
          });
        }

        return [id, Object.freeze({
          metric,
          coverage: Object.freeze({
            eligibleStores: stores.length,
            availableStores: available,
            partialStores: partial,
            unavailableStores: stores.length - available - partial,
            numericStores: numeric.length,
          }),
        })];
      }),
    ),
  );
}

const SCOPE_KEYS = [
  "hasObservationWindow",
  "hasCurrentScope",
  "historical",
  "current",
  "operationalRecovery",
] as const;

export function prepareWhatsAppMetaSnapshot(
  scopeInput: unknown,
  periodInput: unknown,
  clock: Date,
) {
  const prepared = prepareIntelligenceSnapshot(
    scopeInput,
    periodInput,
    [...CONTINUOUS_IMPROVEMENT_METRIC_IDS],
    clock,
  );

  const {
    p_store_id,
    p_start_date,
    p_end_date_exclusive,
    p_as_of,
  } = prepared.rpcArgs;

  return Object.freeze({
    scope: prepared.scope,
    period: prepared.period,
    rpcArgs: Object.freeze({
      p_store_id,
      p_start_date,
      p_end_date_exclusive,
      p_as_of,
    }),
  });
}

export function adaptWhatsAppMetaSnapshot(
  scopeInput: unknown,
  periodInput: unknown,
  clock: Date,
  raw: unknown,
) {
  const request = prepareWhatsAppMetaSnapshot(
    scopeInput, periodInput, clock,
  );

  const root = record(raw, [
    "schemaVersion",
    "nucleusId",
    "base",
    "whatsappComparisonBatches",
    "currentObservedAt",
    "global",
    "perStore",
    "globalOnlyWebhooks",
    "deferredMetrics",
  ], "ROOT");

  ensure(
    root.schemaVersion === 1 &&
    root.nucleusId === "whatsapp_meta",
    "NUCLEUS_IDENTITY",
  );

  const base = adaptIntelligenceSnapshot(
    request.scope,
    request.period,
    [...CONTINUOUS_IMPROVEMENT_METRIC_IDS],
    clock,
    root.base,
  );

  const currentObservedAt = text(
    root.currentObservedAt, "CURRENT_CLOCK",
  );

  const currentAt = micros(currentObservedAt);

  ensure(
    currentAt >= micros(base.asOf),
    "CURRENT_CLOCK_BEFORE_HISTORICAL_CLOCK",
  );

  const comparison = comparisonBatches(
    root.whatsappComparisonBatches,
    root.base,
    base,
  );

  ensure(
    Array.isArray(root.perStore) &&
    root.perStore.length === base.eligibleStoreCount,
    "STORE_POPULATION",
  );

  const canonical = new Map(
    base.perStore.map(row => [row.storeId, row]),
  );

  const seen = new Set<string>();

  const perStore: WhatsAppMetaStoreEvidence[] =
    root.perStore.map(rawStore => {
      const row = record(rawStore, [
        "storeId",
        "organizationId",
        "observedFrom",
        "observedUntil",
        ...SCOPE_KEYS,
      ], "STORE");

      const storeId = text(row.storeId, "STORE_ID");
      const organizationId = text(row.organizationId, "ORGANIZATION_ID");

      const expected = canonical.get(storeId);

      ensure(
        expected &&
        !seen.has(storeId) &&
        organizationId === expected.organizationId,
        "STORE_IDENTITY",
      );

      seen.add(storeId);

      const observedFrom = text(row.observedFrom, "OBSERVED_FROM");
      const observedUntil = text(row.observedUntil, "OBSERVED_UNTIL");

      const from = micros(observedFrom);
      const until = micros(observedUntil);

      ensure(
        from === micros(expected.observedFrom) &&
        until === micros(expected.observedUntil),
        "STORE_OBSERVATION_BOUNDARIES",
      );

      const hasObservationWindow = from < until;

      ensure(
        row.hasObservationWindow === hasObservationWindow &&
        row.hasCurrentScope === true,
        "STORE_WINDOW",
      );

      const h = historical(
        row.historical, hasObservationWindow,
      );

      const c = current(row.current, 1);

      const metrics = comparison.get(storeId);

      ensure(metrics, "MISSING_COMPARISON_STORE");

      if (h !== null) {
        ensure(
          metrics.whatsapp_events_received.value ===
            h.inboxReceivedRecords,
          "CANONICAL_INBOX_PARITY",
        );

        const allDiagnostics =
          expected.metrics.diagnostic_occurrences.value;

        ensure(
          allDiagnostics !== null &&
          metrics.whatsapp_diagnostic_occurrences.value !== null &&
          metrics.whatsapp_diagnostic_occurrences.value <=
            allDiagnostics,
          "CANONICAL_DIAGNOSTIC_SUBSET",
        );
      }

      const operationalRecovery = recovery(
        row.operationalRecovery,
        activation =>
          hasObservationWindow &&
          activation !== null &&
          until > micros(activation),
        currentAt,
      );

      return Object.freeze({
        storeId,
        organizationId,
        observedFrom,
        observedUntil,
        hasObservationWindow,
        hasCurrentScope: true,
        historical: h,
        current: c,
        operationalRecovery,
        comparisonMetrics: metrics,
      });
    });

  perStore.sort((a, b) => a.storeId.localeCompare(b.storeId));

  const observed = perStore.filter(
    row => row.hasObservationWindow,
  );

  const hasObservationWindow = observed.length > 0;
  const hasCurrentScope = perStore.length > 0;

  const globalRow = record(root.global, SCOPE_KEYS, "GLOBAL");

  ensure(
    globalRow.hasObservationWindow === hasObservationWindow &&
    globalRow.hasCurrentScope === hasCurrentScope,
    "GLOBAL_WINDOW",
  );

  const globalHistorical = historical(
    globalRow.historical, hasObservationWindow,
  );

  const globalCurrent = current(
    globalRow.current, perStore.length,
  );

  if (globalHistorical !== null) {
    for (const key of WHATSAPP_META_HISTORICAL_FIELDS) {
      ensure(
        globalHistorical[key] === sum(
          observed.map(row => row.historical![key])
        ),
        "GLOBAL_HISTORICAL_AGGREGATION_" + key,
      );
    }
  }

  if (globalCurrent !== null) {
    for (const key of WHATSAPP_META_CURRENT_FIELDS) {
      ensure(
        globalCurrent[key] === sum(
          perStore.map(row => row.current![key])
        ),
        "GLOBAL_CURRENT_AGGREGATION_" + key,
      );
    }
  }

  const globalRecovery = recovery(
    globalRow.operationalRecovery,
    activation =>
      activation !== null &&
      observed.some(row =>
        micros(row.observedUntil) > micros(activation)
      ),
    currentAt,
  );

  checkRecoveryAggregation(globalRecovery, perStore);

  const global = Object.freeze({
    hasObservationWindow,
    hasCurrentScope,
    historical: globalHistorical,
    current: globalCurrent,
    operationalRecovery: globalRecovery,
    comparisonMetrics: aggregateComparison(perStore),
  });

  const webhookFields = [
    "unattributedWebhookRecords",
    "organizationOnlyWebhookRecords",
    "invalidStoreScopeWebhookRecords",
  ] as const;

  let globalOnlyWebhooks: Readonly<{
    hasRequestedPeriodWindow: boolean;
    unattributedWebhookRecords: number | null;
    organizationOnlyWebhookRecords: number | null;
    invalidStoreScopeWebhookRecords: number | null;
  }> | null = null;

  if (base.scope.kind === "store") {
    ensure(
      root.globalOnlyWebhooks === null,
      "INDIVIDUAL_GLOBAL_ONLY_LEAKAGE",
    );
  } else {
    const returnedPeriod = (root.base as {
      period: {
        startDate: string | null;
        endDateExclusive: string;
      };
    }).period;

    const asOf = micros(base.asOf);
    const end = dayBoundary(returnedPeriod.endDateExclusive);
    const upper = asOf < end ? asOf : end;

    const hasRequestedPeriodWindow =
      returnedPeriod.startDate !== null &&
      dayBoundary(returnedPeriod.startDate) < upper;

    const w = record(root.globalOnlyWebhooks, [
      "hasRequestedPeriodWindow", ...webhookFields,
    ], "GLOBAL_ONLY_WEBHOOKS");

    ensure(
      w.hasRequestedPeriodWindow === hasRequestedPeriodWindow,
      "GLOBAL_ONLY_WEBHOOK_WINDOW",
    );

    const checked = Object.fromEntries(
      webhookFields.map(key => {
        if (!hasRequestedPeriodWindow) {
          ensure(w[key] === null, "WEBHOOK_WITHOUT_WINDOW");
          return [key, null];
        }

        return [key, integer(w[key], key)];
      }),
    ) as Record<typeof webhookFields[number], number | null>;

    globalOnlyWebhooks = Object.freeze({
      hasRequestedPeriodWindow,
      ...checked,
    });
  }

  const deferredKeys = Object.keys(
    WHATSAPP_META_DEFERRED_REASONS,
  ) as Array<keyof typeof WHATSAPP_META_DEFERRED_REASONS>;

  const deferred = record(
    root.deferredMetrics, deferredKeys, "DEFERRED",
  );

  const deferredMetrics = Object.freeze(
    Object.fromEntries(
      deferredKeys.map(key => {
        const metric = record(
          deferred[key],
          ["value", "availability", "reason"],
          "DEFERRED_METRIC",
        );

        const reason = WHATSAPP_META_DEFERRED_REASONS[key];

        ensure(
          metric.value === null &&
          metric.availability === "unavailable" &&
          metric.reason === reason,
          "DEFERRED_AUTHORITY_" + key,
        );

        return [key, unavailableIntelligenceMetric(reason)];
      }),
    ),
  );

  return Object.freeze({
    schemaVersion: 1 as const,
    nucleusId: "whatsapp_meta" as const,
    base,
    currentObservedAt,
    global,
    perStore: Object.freeze(perStore),
    globalOnlyWebhooks,
    comparisonSourceLimitations:
      WHATSAPP_META_COMPARISON_LIMITATIONS,
    deferredMetrics,
  });
}

export type WhatsAppMetaSnapshot =
  ReturnType<typeof adaptWhatsAppMetaSnapshot>;
