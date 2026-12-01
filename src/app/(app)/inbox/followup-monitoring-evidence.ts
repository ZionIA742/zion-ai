/**
 * Read-only classification contract.
 *
 * Inputs must originate from an authorized, canonical reader.
 * This module does not authorize, schedule or dispatch messages.
 * Missing evidence must never be interpreted as a confirmed zero.
 */

export type EvidenceState =
    | "confirmed"
    | "absent"
    | "unknown";

export type DeliveryEvidence =
    | "none"
    | "prepared"
    | "accepted"
    | "uncertain"
    | "unknown";

export type FollowupMonitoringState =
    | "ready"
    | "unanswered"
    | "responded"
    | "not_counted"
    | "unknown";

export interface FollowupCycleEvidence {
    organizationId: string;
    storeId: string;
    opportunityId: string;
    followupId: string;
    cycle: number;

    canonicalIdentityConfirmed: boolean;
    active: boolean;

    delivery: DeliveryEvidence;
    sendAuthorization: EvidenceState;

    acceptedAt: string | null;
    replyEvidence: EvidenceState;
    replyAt: string | null;
}

export interface FollowupMonitoringScope {
    organizationId: string;
    storeId: string | null;
}

export function classifyFollowupCycle(
    row: FollowupCycleEvidence
): FollowupMonitoringState {
    if (!row.canonicalIdentityConfirmed) return "unknown";

    if (row.delivery === "uncertain" ||
        row.delivery === "unknown") {
        return "unknown";
    }

    if (row.delivery === "none") {
        return row.acceptedAt === null
            ? "not_counted"
            : "unknown";
    }

    if (row.delivery === "prepared") {
        if (row.acceptedAt !== null) return "unknown";
        if (!row.active) return "not_counted";

        if (row.sendAuthorization === "confirmed") {
            return "ready";
        }

        if (row.sendAuthorization === "absent") {
            return "not_counted";
        }

        return "unknown";
    }

    if (row.delivery !== "accepted") return "unknown";

    const acceptedAt = Date.parse(row.acceptedAt ?? "");

    if (!Number.isFinite(acceptedAt)) return "unknown";

    if (row.replyEvidence === "confirmed") {
        const replyAt = Date.parse(row.replyAt ?? "");

        if (!Number.isFinite(replyAt) ||
            replyAt <= acceptedAt) {
            return "unknown";
        }

        return "responded";
    }

    if (row.replyEvidence === "absent" &&
        row.replyAt === null) {
        return "unanswered";
    }

    return "unknown";
}

export function summarizeFollowupMonitoring(
    rows: readonly FollowupCycleEvidence[],
    scope: FollowupMonitoringScope,
    coverageComplete: boolean
) {
    const confirmed = {
        ready: 0,
        unanswered: 0,
        responded: 0
    };

    const seen = new Set<string>();
    let unknownCycles = 0;
    let invalidScope = false;
    let duplicateIdentity = false;

    for (const row of rows) {
        if (
            row.organizationId !== scope.organizationId ||
            !row.storeId ||
            (scope.storeId !== null &&
                row.storeId !== scope.storeId)
        ) {
            invalidScope = true;
            continue;
        }

        if (
            !row.opportunityId ||
            !row.followupId ||
            !Number.isInteger(row.cycle) ||
            row.cycle < 1
        ) {
            unknownCycles++;
            continue;
        }

        const key = JSON.stringify([
            row.organizationId,
            row.storeId,
            row.followupId,
            row.cycle
        ]);

        if (seen.has(key)) {
            duplicateIdentity = true;
            continue;
        }

        seen.add(key);

        const state = classifyFollowupCycle(row);

        if (state === "unknown") {
            unknownCycles++;
        } else if (state !== "not_counted") {
            confirmed[state]++;
        }
    }

    const identityValid =
        !invalidScope &&
        !duplicateIdentity;

    const available =
        identityValid &&
        coverageComplete &&
        unknownCycles === 0;

    return {
        available,
        unknownCycles,
        invalidScope,
        duplicateIdentity,
        confirmed: identityValid ? confirmed : null,
        ready: available ? confirmed.ready : null,
        unanswered: available ? confirmed.unanswered : null,
        responded: available ? confirmed.responded : null
    };
}

export type FollowupMonitoringMetric = {
  value: number | string | null;
  description: string;
};

export type FollowupMonitoringEvent = {
  eventId: string;
  followupId: string;
  cycle: number;
  eventType: string;
  actorType: string;
  createdAt: string;
};

export type FollowupMonitoringSnapshot = {
  organizationId: string;
  storeId: string | null;
  coverageComplete: boolean;
  legacyMessages: number;
  cycles: Array<FollowupCycleEvidence & {
    preparationEvidence: EvidenceState;
  }>;
  historyRequested: boolean;
  historyOpportunityId: string | null;
  historyComplete: boolean | null;
  history: FollowupMonitoringEvent[];
};

function monitoringRecord(
  value: unknown
): value is Record<string, unknown> {
  return typeof value === "object" &&
    value !== null &&
    !Array.isArray(value);
}

function monitoringId(value: unknown): value is string {
  return typeof value === "string" &&
    value.trim().length > 0;
}

function monitoringDate(value: unknown): value is string {
  return typeof value === "string" &&
    Number.isFinite(Date.parse(value));
}

function monitoringEvidence(
  value: unknown
): value is EvidenceState {
  return value === "confirmed" ||
    value === "absent" ||
    value === "unknown";
}

export function parseFollowupMonitoringSnapshot(
  raw: unknown,
  organizationId: string,
  storeId: string | null,
  opportunityId: string | null
): FollowupMonitoringSnapshot | null {
  if (!monitoringRecord(raw) ||
      raw.contractVersion !== 1 ||
      raw.organizationId !== organizationId ||
      raw.storeId !== storeId ||
      typeof raw.coverageComplete !== "boolean" ||
      !monitoringRecord(raw.coverage) ||
      !Array.isArray(raw.cycles) ||
      !Array.isArray(raw.history)) {
    return null;
  }

  const coverage = raw.coverage;

  if (
    coverage.scope !== "canonical_followup_cycles" ||
    coverage.legacyHistoryIncluded !== false ||
    coverage.preparationEvidenceSupported !== true ||
    coverage.positiveSendAuthorizationSupported !== false ||
    coverage.positiveReplyCorrelationSupported !== true ||
    coverage.replyCorrelationMethod !==
      "unambiguous_contextual_return_v2" ||
    typeof coverage.legacyMessages !== "number" ||
    !Number.isSafeInteger(coverage.legacyMessages) ||
    coverage.legacyMessages < 0
  ) {
    return null;
  }

  const cycles: FollowupMonitoringSnapshot["cycles"] = [];
  const seen = new Set<string>();

  for (const row of raw.cycles) {
    if (!monitoringRecord(row) ||
        row.organizationId !== organizationId ||
        !monitoringId(row.storeId) ||
        (storeId !== null && row.storeId !== storeId) ||
        !monitoringId(row.opportunityId) ||
        !monitoringId(row.followupId) ||
        typeof row.cycle !== "number" ||
        !Number.isSafeInteger(row.cycle) ||
        row.cycle < 1 ||
        typeof row.active !== "boolean" ||
        row.canonicalIdentityConfirmed !== true ||
        !monitoringEvidence(row.preparationEvidence) ||
        !monitoringEvidence(row.sendAuthorization) ||
        row.sendAuthorization === "confirmed" ||
        !monitoringEvidence(row.replyEvidence)) {
      return null;
    }

    const delivery = row.delivery;

    if (
      delivery !== "none" &&
      delivery !== "prepared" &&
      delivery !== "accepted" &&
      delivery !== "uncertain" &&
      delivery !== "unknown"
    ) {
      return null;
    }

    const acceptedAt = row.acceptedAt;
    const replyAt = row.replyAt;

    if (
      delivery === "accepted"
        ? !monitoringDate(acceptedAt)
        : acceptedAt !== null
    ) {
      return null;
    }

    if (
      row.preparationEvidence === "confirmed" &&
      (!row.active || delivery !== "prepared")
    ) {
      return null;
    }

    if (row.replyEvidence === "confirmed") {
      if (
        delivery !== "accepted" ||
        !monitoringDate(acceptedAt) ||
        !monitoringDate(replyAt) ||
        Date.parse(replyAt) <= Date.parse(acceptedAt)
      ) {
        return null;
      }
    } else if (replyAt !== null) {
      return null;
    }

    const key = JSON.stringify([
      organizationId,
      row.storeId,
      row.followupId,
      row.cycle
    ]);

    if (seen.has(key)) return null;
    seen.add(key);

    cycles.push({
      organizationId,
      storeId: row.storeId,
      opportunityId: row.opportunityId,
      followupId: row.followupId,
      cycle: row.cycle,
      canonicalIdentityConfirmed: true,
      active: row.active,
      delivery,
      sendAuthorization: row.sendAuthorization,
      preparationEvidence: row.preparationEvidence,
      acceptedAt: acceptedAt as string | null,
      replyEvidence: row.replyEvidence,
      replyAt: replyAt as string | null
    });
  }

  if (
    raw.historyRequested !== (opportunityId !== null) ||
    raw.historyOpportunityId !== opportunityId ||
    (opportunityId === null
      ? raw.historyComplete !== null || raw.history.length !== 0
      : typeof raw.historyComplete !== "boolean")
  ) {
    return null;
  }

  const history: FollowupMonitoringEvent[] = [];
  const eventIds = new Set<string>();

  for (const event of raw.history) {
    if (!monitoringRecord(event) ||
        !monitoringId(event.eventId) ||
        !monitoringId(event.followupId) ||
        typeof event.cycle !== "number" ||
        !Number.isSafeInteger(event.cycle) ||
        event.cycle < 1 ||
        !monitoringId(event.eventType) ||
        (event.actorType !== "human" &&
          event.actorType !== "system") ||
        !monitoringDate(event.createdAt) ||
        eventIds.has(event.eventId)) {
      return null;
    }

    eventIds.add(event.eventId);

    history.push({
      eventId: event.eventId,
      followupId: event.followupId,
      cycle: event.cycle,
      eventType: event.eventType,
      actorType: event.actorType,
      createdAt: event.createdAt
    });
  }

  return {
    organizationId,
    storeId,
    coverageComplete: raw.coverageComplete,
    legacyMessages: coverage.legacyMessages,
    cycles,
    historyRequested: opportunityId !== null,
    historyOpportunityId: opportunityId,
    historyComplete: raw.historyComplete as boolean | null,
    history
  };
}

export function summarizeFollowupMonitoringForDisplay(
  snapshot: FollowupMonitoringSnapshot | null,
  pending = false
): {
  ready: FollowupMonitoringMetric;
  unanswered: FollowupMonitoringMetric;
  responded: FollowupMonitoringMetric;
} {
  const unavailable = {
    value: null,
    description: pending
      ? "Carregando..."
      : "Dados indispon\u00edveis"
  };

  if (!snapshot) {
    return {
      ready: unavailable,
      unanswered: unavailable,
      responded: unavailable
    };
  }

  let ready = 0;
  let unanswered = 0;
  let responded = 0;

  let preparationIncomplete = !snapshot.coverageComplete;
  let deliveryIncomplete = !snapshot.coverageComplete;

  for (const row of snapshot.cycles) {
    if (row.active) {
      if (row.preparationEvidence === "confirmed") {
        ready++;
      } else if (row.preparationEvidence === "unknown") {
        preparationIncomplete = true;
      }
    }

    const classified = classifyFollowupCycle(row);

    if (classified === "unanswered") {
      unanswered++;
    } else if (classified === "responded") {
      responded++;
    } else if (
      row.delivery === "accepted" ||
      row.delivery === "uncertain" ||
      row.delivery === "unknown"
    ) {
      deliveryIncomplete = true;
    }
  }

  const historicalIncomplete =
    deliveryIncomplete || snapshot.legacyMessages > 0;

  function metric(
    count: number,
    partial: boolean,
    description: string
  ): FollowupMonitoringMetric {
    return {
      value: partial
        ? count > 0 ? "\u2265 " + count : null
        : count,
      description: partial
        ? "Cobertura parcial; " + description
        : description
    };
  }

  return {
    ready: metric(
      ready,
      preparationIncomplete,
      "Ciclos preparados; sujeitos \u00e0 valida\u00e7\u00e3o final"
    ),
    unanswered: metric(
      unanswered,
      historicalIncomplete,
      "Ciclos com envio confirmado e sem retorno identificado"
    ),
    responded: metric(
      responded,
      historicalIncomplete,
      "Ciclos com retorno contextual identificado"
    )
  };
}

export function followupMonitoringTimeline(
  snapshot: FollowupMonitoringSnapshot,
  opportunityId: string
): Array<{
  id: string;
  cycle: number;
  label: string;
  date: string;
}> {
  if (
    !snapshot.historyRequested ||
    snapshot.historyOpportunityId !== opportunityId
  ) {
    return [];
  }

  const labels: Record<string, string> = {
    activated: "Acompanhamento ativado",
    attempt_recorded: "Tentativa registrada (n\u00e3o confirma envio)",
    resolved: "Ciclo resolvido",
    cancelled: "Acompanhamento cancelado",
    exhausted: "Cad\u00eancia encerrada",
    opted_out: "Cliente solicitou interrup\u00e7\u00e3o de contato",
    consent_restored: "Consentimento restabelecido"
  };

  const items = snapshot.history.map(event => ({
    id: "event:" + event.eventId,
    cycle: event.cycle,
    label: (
      labels[event.eventType] ||
      "Evento de acompanhamento"
    ) + (
      event.actorType === "human"
        ? " \u00b7 Humano"
        : " \u00b7 Sistema"
    ),
    date: event.createdAt
  }));

  for (const row of snapshot.cycles) {
    if (
      row.opportunityId !== opportunityId ||
      row.delivery !== "accepted" ||
      !row.acceptedAt
    ) {
      continue;
    }

    items.push({
      id: "accepted:" + row.followupId + ":" + row.cycle,
      cycle: row.cycle,
      label: "Primeiro envio confirmado do ciclo",
      date: row.acceptedAt
    });

    if (
      row.replyEvidence === "confirmed" &&
      row.replyAt
    ) {
      items.push({
        id: "reply:" + row.followupId + ":" + row.cycle,
        cycle: row.cycle,
        label: "Retorno contextual do cliente",
        date: row.replyAt
      });
    }
  }

  return items.sort((a, b) =>
    Date.parse(b.date) - Date.parse(a.date) ||
    a.id.localeCompare(b.id)
  );
}
