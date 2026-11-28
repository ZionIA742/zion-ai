import { withBackendDiagnosticRoute } from "../../../../lib/server/zion-admin-diagnostic-backend-next";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { processWhatsappInbox } from "@/lib/server/whatsapp-inbox-processor";
import { processWhatsappPendingMessages } from "@/lib/server/whatsapp-external-sender";
import { processDueAiRunQueue } from "@/lib/server/process-ai-run-queue";
import { processPostTechnicalVisitFollowups } from "@/lib/server/post-technical-visit-followups";
import { drainResponsibleOperationalApprovalNotifications } from "@/lib/server/assistant/responsible-external-notifications-drainer";
import { recoverPendingAssistantPanelSyncNotifications } from "@/lib/server/assistant/assistant-panel-whatsapp-sync";
import { resumeEligiblePersistedResponsibleWhatsappEvents } from "@/lib/server/assistant/responsible-whatsapp-conversation";
import { scanHumanResponseAlerts } from "@/lib/server/human-response-alert-scanner";
import { executeAudioRetention, type AudioRetentionExecutorResult } from "@/lib/server/audio-retention-executor";
import { getWhatsappProcessAllHttpStatus } from "@/lib/server/whatsapp-process-all-status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type WhatsappIntegrationRow = {
  organization_id: string | null;
  store_id: string | null;
};

type ActiveSubscriptionRow = {
  organization_id: string | null;
  status: string | null;
};

type StoreExecutionSummary = {
  organizationId: string;
  storeId: string;
  inbox?: {
    processed: number;
    succeeded: number;
    failed: number;
    skipped: number;
  };
  responsibleAssistantRecovery?: {
    scanned: number;
    resumed: number;
    skipped: number;
    failed: number;
  };
  pending?: {
    processed: number;
    sent: number;
    failed: number;
  };
  postAppointmentFollowups?: {
    processed: number;
    sent: number;
    failed: number;
    uncertain: number;
    skipped: number;
  };
  responsibleOperationalApprovals?: {
    scanned: number;
    eligible: number;
    prepared: number;
    sent: number;
    failed: number;
    uncertain: number;
    skipped: number;
  };
  humanResponseAlerts?: {
    alerted: number;
    fulfilled: number;
  };
  assistantPanelSync?: {
    scanned: number;
    sent: number;
    failed: number;
    uncertain: number;
    skipped: number;
  };
  aiQueue?: {
    processed: number;
    succeeded: number;
    failed: number;
    skipped: number;
  };
  audioRetention?: AudioRetentionExecutorResult;
  error?: string;
};

function buildJsonResponse(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

function isCronRequestAuthorized(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.get("authorization") || "";

  if (!cronSecret) {
    return { ok: false, mode: "missing_cron_secret" as const };
  }

  if (authHeader !== `Bearer ${cronSecret}`) {
    return { ok: false, mode: "invalid_cron_authorization" as const };
  }

  return { ok: true, mode: "authorized_by_cron_secret" as const };
}

function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY ou NEXT_PUBLIC_SUPABASE_URL ausente.");
  }

  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

function parseEnvLimit(envValue: string | undefined, defaultValue: number) {
  const parsed = Number(envValue);
  if (!Number.isFinite(parsed)) {
    return defaultValue;
  }

  return Math.max(1, Math.min(Math.trunc(parsed), 100));
}

async function listActiveWhatsappStores() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("external_integrations")
    .select("organization_id, store_id")
    .eq("provider", "whatsapp")
    .eq("is_active", true)
    .eq("status", "active")
    .not("organization_id", "is", null)
    .not("store_id", "is", null);

  if (error) {
    throw new Error(`Falha ao listar integracoes WhatsApp ativas: ${error.message}`);
  }

  const organizationIds = Array.from(
    new Set(
      ((data || []) as WhatsappIntegrationRow[])
        .map((row) => String(row.organization_id || "").trim())
        .filter(Boolean),
    ),
  );
  if (organizationIds.length === 0) return [];

  const eligibleOrganizations = new Set<string>();
  for (const organizationId of organizationIds) {
    // Count all statuses, not just active rows. Two rows are already ambiguous.
    const { data: subscriptionData, error: subscriptionError } = await supabase
      .from("subscriptions")
      .select("organization_id, status")
      .eq("organization_id", organizationId)
      .limit(2);
    if (subscriptionError) throw new Error(`Falha ao validar assinatura canonica: ${subscriptionError.message}`);
    const rows = (subscriptionData || []) as ActiveSubscriptionRow[];
    if (rows.length === 1 && rows[0].organization_id === organizationId && rows[0].status === "active") {
      eligibleOrganizations.add(organizationId);
    }
  }

  const deduped = new Map<string, { organizationId: string; storeId: string }>();

  for (const row of (data || []) as WhatsappIntegrationRow[]) {
    const organizationId = String(row.organization_id || "").trim();
    const storeId = String(row.store_id || "").trim();

    if (!organizationId || !storeId || !eligibleOrganizations.has(organizationId)) {
      continue;
    }

    deduped.set(`${organizationId}:${storeId}`, {
      organizationId,
      storeId,
    });
  }

  return Array.from(deduped.values());
}

async function zionBackendOriginalGET(req: Request) {
  const auth = isCronRequestAuthorized(req);

  if (!auth.ok) {
    return buildJsonResponse(
      {
        ok: false,
        error: "UNAUTHORIZED_CRON_ROUTE",
        message: "Cron nao autorizado. Verifique CRON_SECRET e o header Authorization.",
      },
      401,
    );
  }

  const startedAt = new Date().toISOString();

  try {
    const timeoutSupabase = getSupabaseAdmin();
    const { data: timeoutData, error: timeoutError } = await timeoutSupabase.rpc(
      "process_stale_human_conversations",
    );

    if (timeoutError) {
      throw new Error(`Falha ao processar expiracoes de takeover humano: ${timeoutError.message}`);
    }

    if (timeoutData === null || timeoutData === undefined) {
      throw new Error("RPC temporal de takeover humano nao retornou resultado.");
    }

    const humanTakeoverTimeoutProcessed = Number(timeoutData);
    if (!Number.isSafeInteger(humanTakeoverTimeoutProcessed) || humanTakeoverTimeoutProcessed < 0) {
      throw new Error("RPC temporal de takeover humano retornou resultado invalido.");
    }

    const inboxLimit = parseEnvLimit(process.env.WHATSAPP_CRON_INBOX_LIMIT, 10);
    const pendingLimit = parseEnvLimit(process.env.WHATSAPP_CRON_PENDING_LIMIT, 10);
    const postAppointmentFollowupLimit = parseEnvLimit(
      process.env.WHATSAPP_CRON_POST_APPOINTMENT_FOLLOWUP_LIMIT,
      10,
    );
    const responsibleOperationalApprovalLimit = parseEnvLimit(
      process.env.WHATSAPP_CRON_RESPONSIBLE_OPERATIONAL_APPROVAL_LIMIT,
      10,
    );
    const assistantPanelSyncLimit = parseEnvLimit(
      process.env.WHATSAPP_CRON_ASSISTANT_PANEL_SYNC_LIMIT,
      10,
    );
    const aiQueueLimit = parseEnvLimit(process.env.WHATSAPP_CRON_AI_QUEUE_LIMIT, 10);
    const stores = await listActiveWhatsappStores();

    if (stores.length === 0) {
      return buildJsonResponse({
        ok: true,
        authMode: auth.mode,
        route: "cron/whatsapp-process-all",
        message: "no_active_whatsapp_integrations",
        startedAt,
        finishedAt: new Date().toISOString(),
        totalStores: 0,
        processedStores: 0,
        storeErrors: 0,
        inboxProcessed: 0,
        inboxSucceeded: 0,
        inboxFailed: 0,
        pendingProcessed: 0,
        pendingSent: 0,
        pendingFailed: 0,
        aiQueueProcessed: 0,
        aiQueueSucceeded: 0,
        aiQueueFailed: 0,
        aiQueueSkipped: 0,
        humanTakeoverTimeoutProcessed,
        results: [] as StoreExecutionSummary[],
      });
    }

    const results: StoreExecutionSummary[] = [];
    let processedStores = 0;
    let storeErrors = 0;
    let inboxProcessed = 0;
    let inboxSucceeded = 0;
    let inboxFailed = 0;
    let pendingProcessed = 0;
    let pendingSent = 0;
    let pendingFailed = 0;
    let aiQueueProcessed = 0;
    let aiQueueSucceeded = 0;
    let aiQueueFailed = 0;
    let aiQueueSkipped = 0;

    for (const store of stores) {
      try {
        const inboxResult = await processWhatsappInbox({
          organizationId: store.organizationId,
          storeId: store.storeId,
          limit: inboxLimit,
          requireClaim: true,
        });

        const humanResponseAlertResult = await scanHumanResponseAlerts({
          supabase: timeoutSupabase,
          organizationId: store.organizationId,
          storeId: store.storeId,
        });
        if (!humanResponseAlertResult.ok && humanResponseAlertResult.reason !== "human_authority_unavailable") {
          throw new Error(`Falha ao verificar alertas de resposta humana: ${humanResponseAlertResult.reason}`);
        }

        const responsibleAssistantRecovery = await resumeEligiblePersistedResponsibleWhatsappEvents({
          organizationId: store.organizationId,
          storeId: store.storeId,
          limit: Math.min(inboxLimit, 10),
        });

        const postAppointmentFollowupResult = await processPostTechnicalVisitFollowups({
          organizationId: store.organizationId,
          storeId: store.storeId,
          limit: postAppointmentFollowupLimit,
        });

        const responsibleOperationalApprovalResult =
          await drainResponsibleOperationalApprovalNotifications({
            organizationId: store.organizationId,
            storeId: store.storeId,
            limit: responsibleOperationalApprovalLimit,
          });

        const assistantPanelSyncResult =
          await recoverPendingAssistantPanelSyncNotifications({
            organizationId: store.organizationId,
            storeId: store.storeId,
            limit: assistantPanelSyncLimit,
          });

        const pendingResult = await processWhatsappPendingMessages({
          organizationId: store.organizationId,
          storeId: store.storeId,
          limit: pendingLimit,
        });

        const aiQueueResult = await processDueAiRunQueue({
          organizationId: store.organizationId,
          storeId: store.storeId,
          limit: aiQueueLimit,
          requireClaim: true,
        });

        const audioRetentionResult = process.env.ZION_AUDIO_RETENTION_EXECUTOR_ENABLED === "true"
          ? await executeAudioRetention({
              supabase: timeoutSupabase,
              organizationId: store.organizationId,
              storeId: store.storeId,
              limit: parseEnvLimit(process.env.ZION_AUDIO_RETENTION_LIMIT, 50),
            })
          : null;

        processedStores += 1;
        inboxProcessed += inboxResult.processed;
        inboxSucceeded += inboxResult.succeeded;
        inboxFailed += inboxResult.failed;
        pendingProcessed += pendingResult.processed;
        pendingSent += pendingResult.sent;
        pendingFailed += pendingResult.failed;

        aiQueueProcessed += aiQueueResult.processed;
        aiQueueSucceeded += aiQueueResult.succeeded;
        aiQueueFailed += aiQueueResult.failed;
        aiQueueSkipped += aiQueueResult.skipped;

        results.push({
          organizationId: store.organizationId,
          storeId: store.storeId,
          inbox: {
            processed: inboxResult.processed,
            succeeded: inboxResult.succeeded,
            failed: inboxResult.failed,
            skipped: inboxResult.skipped,
          },
          responsibleAssistantRecovery,
          humanResponseAlerts: humanResponseAlertResult.ok
            ? {
                alerted: humanResponseAlertResult.alerted,
                fulfilled: humanResponseAlertResult.fulfilled,
              }
            : { alerted: 0, fulfilled: 0 },
          pending: {
            processed: pendingResult.processed,
            sent: pendingResult.sent,
            failed: pendingResult.failed,
          },
          postAppointmentFollowups: postAppointmentFollowupResult,
          responsibleOperationalApprovals: responsibleOperationalApprovalResult,
          assistantPanelSync: assistantPanelSyncResult,
          aiQueue: {
            processed: aiQueueResult.processed,
            succeeded: aiQueueResult.succeeded,
            failed: aiQueueResult.failed,
            skipped: aiQueueResult.skipped,
          },
          ...(audioRetentionResult ? { audioRetention: audioRetentionResult } : {}),
        });
      } catch (error) {
        storeErrors += 1;
        results.push({
          organizationId: store.organizationId,
          storeId: store.storeId,
          error:
            error instanceof Error
              ? error.message
              : "Erro inesperado ao processar loja no cron do WhatsApp.",
        });
      }
    }

    return buildJsonResponse({
      ok: true,
      authMode: auth.mode,
      route: "cron/whatsapp-process-all",
      startedAt,
      finishedAt: new Date().toISOString(),
      totalStores: stores.length,
      processedStores,
      storeErrors,
      inboxProcessed,
      inboxSucceeded,
      inboxFailed,
      pendingProcessed,
      pendingSent,
      pendingFailed,
      postAppointmentFollowupProcessed: results.reduce(
        (total, item) => total + (item.postAppointmentFollowups?.processed || 0),
        0,
      ),
      responsibleOperationalApprovalScanned: results.reduce(
        (total, item) => total + (item.responsibleOperationalApprovals?.scanned || 0),
        0,
      ),
      responsibleOperationalApprovalSent: results.reduce(
        (total, item) => total + (item.responsibleOperationalApprovals?.sent || 0),
        0,
      ),
      responsibleOperationalApprovalFailed: results.reduce(
        (total, item) => total + (item.responsibleOperationalApprovals?.failed || 0),
        0,
      ),
      responsibleOperationalApprovalUncertain: results.reduce(
        (total, item) => total + (item.responsibleOperationalApprovals?.uncertain || 0),
        0,
      ),
      assistantPanelSyncScanned: results.reduce(
        (total, item) => total + (item.assistantPanelSync?.scanned || 0),
        0,
      ),
      assistantPanelSyncSent: results.reduce(
        (total, item) => total + (item.assistantPanelSync?.sent || 0),
        0,
      ),
      assistantPanelSyncFailed: results.reduce(
        (total, item) => total + (item.assistantPanelSync?.failed || 0),
        0,
      ),
      assistantPanelSyncUncertain: results.reduce(
        (total, item) => total + (item.assistantPanelSync?.uncertain || 0),
        0,
      ),
      aiQueueProcessed,
      aiQueueSucceeded,
      aiQueueFailed,
      aiQueueSkipped,
      humanTakeoverTimeoutProcessed,
      limits: {
        inbox: inboxLimit,
        pending: pendingLimit,
        postAppointmentFollowups: postAppointmentFollowupLimit,
        responsibleOperationalApprovals: responsibleOperationalApprovalLimit,
        assistantPanelSync: assistantPanelSyncLimit,
        aiQueue: aiQueueLimit,
      },
      results,
    }, getWhatsappProcessAllHttpStatus(stores.length, storeErrors));
  } catch (error) {
    return buildJsonResponse(
      {
        ok: false,
        error: "WHATSAPP_PROCESS_ALL_CRON_FAILED",
        message:
          error instanceof Error
            ? error.message
            : "Erro interno no cron de processamento do WhatsApp.",
        startedAt,
        finishedAt: new Date().toISOString(),
      },
      500,
    );
  }
}


const zionBackendObservedGET = withBackendDiagnosticRoute(
  "/api/cron/whatsapp-process-all",
  "GET",
  zionBackendOriginalGET,
);

export async function GET(req: Request) {
  return zionBackendObservedGET(req);
}
