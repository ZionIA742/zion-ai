import {
  createZionAdminApiDeniedResponse,
  createZionAdminApiJsonResponse,
} from "@/lib/server/zion-admin-api-response";
import type { resolveZionAdminApiAccess } from "@/lib/server/zion-admin-api-access";
import { type writeZionAdminAuditEvent } from "@/lib/server/zion-admin-audit";
import type { createServiceSupabaseClient } from "@/lib/server/zion-account-provisioning";

type ZionAdminAccessResult = Awaited<ReturnType<typeof resolveZionAdminApiAccess>>;

type StoreRow = {
  id: string;
  organization_id: string | null;
  name: string | null;
};

type SubscriptionRow = {
  id: string;
  organization_id: string | null;
  status: string | null;
};

type SubscriptionMutationAction = "suspend" | "reactivate";

type SubscriptionLifecycleTransitionResult = {
  subscription_id: string;
  organization_id: string;
  store_id: string;
  action: SubscriptionMutationAction;
  previous_status: string;
  subscription_status: string;
  integrations_disabled: number;
  integrations_reactivated: number;
};

export type StoreSubscriptionStateHandlerDeps = {
  resolveAccess: typeof resolveZionAdminApiAccess;
  createServiceSupabase: typeof createServiceSupabaseClient;
  writeAuditEvent: typeof writeZionAdminAuditEvent;
};

function normalizeAction(value: unknown): SubscriptionMutationAction | null {
  return value === "suspend" || value === "reactivate" ? value : null;
}

function normalizeStatus(value: string | null | undefined) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function normalizeAuditState(
  value: string | null | undefined,
): "active" | "suspended" | "unavailable" {
  const normalized = normalizeStatus(value);

  if (normalized === "active" || normalized === "suspended") {
    return normalized;
  }

  return "unavailable";
}

async function loadCanonicalSubscription(
  serviceSupabase: ReturnType<typeof createServiceSupabaseClient>,
  organizationId: string,
) {
  const { data, error } = await serviceSupabase
    .from("subscriptions")
    .select("id, organization_id, status")
    .eq("organization_id", organizationId)
    .limit(2);

  if (error) {
    throw error;
  }

  const rows = (data ?? []) as SubscriptionRow[];

  if (rows.length !== 1 || !rows[0]?.id || !rows[0]?.organization_id) {
    return null;
  }

  return rows[0];
}

async function transitionStoreSubscriptionLifecycle(
  serviceSupabase: ReturnType<typeof createServiceSupabaseClient>,
  organizationId: string,
  storeId: string,
  action: SubscriptionMutationAction,
) {
  const { data, error } = await serviceSupabase.rpc(
    "zion_admin_transition_store_subscription_state_by_system",
    {
      p_organization_id: organizationId,
      p_store_id: storeId,
      p_action: action,
    },
  );

  if (error) {
    throw error;
  }

  const result = data as SubscriptionLifecycleTransitionResult | null;
  if (
    !result?.subscription_id ||
    result.organization_id !== organizationId ||
    result.store_id !== storeId ||
    result.action !== action ||
    !result.subscription_status
  ) {
    throw new Error("Subscription lifecycle transition returned an invalid result.");
  }

  return result;
}

export async function handleStoreSubscriptionStateMutation(
  request: Request,
  deps: StoreSubscriptionStateHandlerDeps,
): Promise<Response> {
  let actorUserId: string | null = null;
  let serviceSupabase: ReturnType<typeof createServiceSupabaseClient> | null = null;
  let resolvedStore: StoreRow | null = null;
  let resolvedSubscription: SubscriptionRow | null = null;
  let action: SubscriptionMutationAction | null = null;
  let operationId: string | null = null;
  let currentSubscriptionStatus: string | null = null;
  let externalIntegrationsDisabled = false;

  try {
    const access = (await deps.resolveAccess()) as ZionAdminAccessResult;

    if (!access.ok) {
      return createZionAdminApiDeniedResponse(access);
    }

    actorUserId = access.sessionUserId;

    const body = await request.json().catch(() => null);
    const storeId = String(body?.storeId || "").trim();
    action = normalizeAction(body?.action);

    if (!storeId) {
      return createZionAdminApiJsonResponse(
        {
          error: "Store ID obrigatorio.",
        },
        400,
      );
    }

    if (!action) {
      return createZionAdminApiJsonResponse(
        {
          error: "Acao invalida.",
        },
        400,
      );
    }

    serviceSupabase = deps.createServiceSupabase();
    const { data: store, error: storeError } = await serviceSupabase
      .from("stores")
      .select("id, organization_id, name")
      .eq("id", storeId)
      .maybeSingle<StoreRow>();

    if (storeError) {
      throw storeError;
    }

    resolvedStore = store ?? null;

    if (!store?.id || !store.organization_id) {
      await deps.writeAuditEvent({
        actorUserId: access.sessionUserId,
        action: action === "reactivate" ? "store.reactivate" : "store.suspend",
        targetType: "store",
        targetId: storeId,
        outcome: "denied",
        reasonCode: "store_not_found",
        serviceSupabase,
      });
      return createZionAdminApiJsonResponse(
        {
          error: "Loja alvo nao encontrada.",
        },
        404,
      );
    }

    const subscription = await loadCanonicalSubscription(
      serviceSupabase,
      store.organization_id,
    );

    resolvedSubscription = subscription;

    if (!subscription?.id) {
      await deps.writeAuditEvent({
        actorUserId: access.sessionUserId,
        action: action === "reactivate" ? "store.reactivate" : "store.suspend",
        targetType: "store",
        targetId: store.id,
        organizationId: store.organization_id,
        storeId: store.id,
        outcome: "denied",
        reasonCode: "subscription_missing_or_ambiguous",
        serviceSupabase,
      });
      return createZionAdminApiJsonResponse(
        {
          error: "Subscription canonica inexistente ou ambigua para a loja.",
        },
        409,
      );
    }

    const currentStatus = normalizeStatus(subscription.status);
    const currentAuditState = normalizeAuditState(subscription.status);
    currentSubscriptionStatus = subscription.status;

    if (action === "suspend") {
      if (currentStatus !== "active") {
        await deps.writeAuditEvent({
          actorUserId: access.sessionUserId,
          action: "store.suspend",
          targetType: "store",
          targetId: store.id,
          organizationId: store.organization_id,
          storeId: store.id,
          outcome: "denied",
          reasonCode: "subscription_status_not_active",
          subscriptionId: subscription.id,
          previousState: currentAuditState,
          serviceSupabase,
        });
        return createZionAdminApiJsonResponse(
          {
            error: "Somente lojas com subscription active podem ser desativadas nesta etapa.",
          },
          409,
        );
      }

      operationId =
        (await deps.writeAuditEvent({
        actorUserId: access.sessionUserId,
        action: "store.suspend",
        targetType: "store",
        targetId: store.id,
        organizationId: store.organization_id,
        storeId: store.id,
        outcome: "started",
        subscriptionId: subscription.id,
        previousState: currentAuditState,
        serviceSupabase,
      })) ?? crypto.randomUUID();

      const transition = await transitionStoreSubscriptionLifecycle(
        serviceSupabase,
        store.organization_id,
        store.id,
        action,
      );
      externalIntegrationsDisabled = transition.integrations_disabled > 0;
      currentSubscriptionStatus = transition.subscription_status;

      try {
        await deps.writeAuditEvent({
          actorUserId: access.sessionUserId,
          action: "store.suspend",
          targetType: "store",
          targetId: store.id,
          organizationId: store.organization_id,
          storeId: store.id,
          outcome: "success",
          operationId,
          subscriptionId: transition.subscription_id,
          previousState: currentAuditState,
          nextState: normalizeAuditState(transition.subscription_status),
          subscriptionStatus: normalizeAuditState(transition.subscription_status),
          externalIntegrationsDisabled,
          serviceSupabase,
        });
      } catch (auditError) {
        console.error("[zion-admin][stores][subscription-state][audit-terminal-failed]", {
          operation_id: operationId,
          action,
          phase: "success",
          error: auditError instanceof Error ? auditError.message : String(auditError),
        });
      }

      return createZionAdminApiJsonResponse(
        {
          ok: true,
          storeId: store.id,
          organizationId: store.organization_id,
          subscriptionId: transition.subscription_id,
          action,
          previousStatus: subscription.status,
          subscriptionStatus: transition.subscription_status,
        },
        200,
      );
    }

    if (currentStatus !== "suspended") {
      await deps.writeAuditEvent({
        actorUserId: access.sessionUserId,
        action: "store.reactivate",
        targetType: "store",
        targetId: store.id,
        organizationId: store.organization_id,
        storeId: store.id,
        outcome: "denied",
        reasonCode: "subscription_status_not_suspended",
        subscriptionId: subscription.id,
        previousState: currentAuditState,
        serviceSupabase,
      });
      return createZionAdminApiJsonResponse(
        {
          error: "Somente lojas suspensas podem ser reativadas nesta etapa.",
        },
        409,
      );
    }

    operationId =
      (await deps.writeAuditEvent({
      actorUserId: access.sessionUserId,
      action: "store.reactivate",
      targetType: "store",
      targetId: store.id,
      organizationId: store.organization_id,
      storeId: store.id,
      outcome: "started",
      subscriptionId: subscription.id,
      previousState: currentAuditState,
      serviceSupabase,
    })) ?? crypto.randomUUID();

    const transition = await transitionStoreSubscriptionLifecycle(
      serviceSupabase,
      store.organization_id,
      store.id,
      action,
    );
    currentSubscriptionStatus = transition.subscription_status;

    try {
      await deps.writeAuditEvent({
        actorUserId: access.sessionUserId,
        action: "store.reactivate",
        targetType: "store",
        targetId: store.id,
        organizationId: store.organization_id,
        storeId: store.id,
        outcome: "success",
        operationId,
        subscriptionId: transition.subscription_id,
        previousState: currentAuditState,
        nextState: normalizeAuditState(transition.subscription_status),
        subscriptionStatus: normalizeAuditState(transition.subscription_status),
        serviceSupabase,
      });
    } catch (auditError) {
      console.error("[zion-admin][stores][subscription-state][audit-terminal-failed]", {
        operation_id: operationId,
        action,
        phase: "success",
        error: auditError instanceof Error ? auditError.message : String(auditError),
      });
    }

    return createZionAdminApiJsonResponse(
      {
        ok: true,
        storeId: store.id,
        organizationId: store.organization_id,
        subscriptionId: transition.subscription_id,
        action,
        previousStatus: subscription.status,
        subscriptionStatus: transition.subscription_status,
      },
      200,
    );
  } catch (error) {
    if (actorUserId && action && serviceSupabase && resolvedStore?.id && operationId) {
      try {
        await deps.writeAuditEvent({
          actorUserId,
          action: action === "reactivate" ? "store.reactivate" : "store.suspend",
          targetType: "store",
          targetId: resolvedStore.id,
          organizationId: resolvedStore.organization_id,
          storeId: resolvedStore.id,
          outcome: "failed",
          operationId,
          reasonCode: "subscription_state_update_failed",
          subscriptionId: resolvedSubscription?.id,
          previousState: normalizeAuditState(resolvedSubscription?.status),
          nextState: normalizeAuditState(currentSubscriptionStatus),
          subscriptionStatus: normalizeAuditState(currentSubscriptionStatus),
          externalIntegrationsDisabled,
          serviceSupabase,
        });
      } catch (auditError) {
        console.error("[zion-admin][stores][subscription-state][audit-terminal-failed]", {
          operation_id: operationId,
          action,
          phase: "failed",
          error: auditError instanceof Error ? auditError.message : String(auditError),
        });
      }
    }

    console.error("[zion-admin][stores][subscription-state] unexpected error", error);
    return createZionAdminApiJsonResponse(
      {
        error: "Falha interna ao atualizar o estado da loja.",
      },
      500,
    );
  }
}
