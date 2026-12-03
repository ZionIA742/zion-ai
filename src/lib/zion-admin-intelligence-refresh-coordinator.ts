import "server-only";
import { executeTrustedInsightRefresh } from "./zion-admin-intelligence-refresh-execution";
import { type InsightRefreshRpcName } from "./zion-admin-intelligence-refresh-collector";
import { INSIGHT_HISTORY_RPC } from "./zion-admin-intelligence-insight-history-store";

export const INSIGHT_REFRESH_CONTROL_RPC = Object.freeze({
  claim: "claim_zion_admin_insight_refresh_by_system",
  complete: "complete_zion_admin_insight_refresh_by_system",
  fail: "fail_zion_admin_insight_refresh_by_system",
  status: "read_zion_admin_insight_refresh_status_by_system",
} as const);
export type InsightRefreshOrigin = "daily" | "manual";
type ControlName = typeof INSIGHT_REFRESH_CONTROL_RPC[keyof typeof INSIGHT_REFRESH_CONTROL_RPC];
export type InsightRefreshCoordinatorRpc = (
  name: ControlName | InsightRefreshRpcName | typeof INSIGHT_HISTORY_RPC.heads,
  args: Readonly<Record<string, unknown>>,
) => Promise<{data: unknown; error: unknown}>;

function exact(raw: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Error("INVALID_RESPONSE");
  const r = raw as Record<string, unknown>;
  if (Object.keys(r).length !== keys.length || !keys.every(k => Object.prototype.hasOwnProperty.call(r,k))) throw Error("INVALID_RESPONSE");
  return r;
}
function clock(raw: unknown): Date {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}000Z$/.test(raw)) throw Error("INVALID_CLOCK");
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime()) || d.toISOString().replace("Z","000Z") !== raw) throw Error("INVALID_CLOCK");
  return d;
}

/** Internal only. Both authorized entrypoints must use this same coordinator.
 * No direct history writer transport is exposed here. No automatic retries.
 * A missing completion acknowledgement is not proof of rollback.
 */
export async function coordinateTrustedInsightRefresh(origin: InsightRefreshOrigin, rpc: InsightRefreshCoordinatorRpc) {
  if ((origin !== "daily" && origin !== "manual") || typeof rpc !== "function") throw Error("INSIGHT_REFRESH_INVALID_COORDINATOR_INPUT");
  const C = INSIGHT_REFRESH_CONTROL_RPC;
  async function invoke(name: Parameters<InsightRefreshCoordinatorRpc>[0], args: Readonly<Record<string, unknown>>) {
    const r = await rpc(name,args);
    if (!r || r.error !== null || r.data === null || r.data === undefined) throw Error("RPC_UNCONFIRMED");
    return r.data;
  }
  let token: string;
  let asOf: Date;
  try {
    const raw = await invoke(C.claim,{p_origin:origin});
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const r = raw as Record<string,unknown>;
      if (r.status === "manual_cooldown") {
        exact(r,["schemaVersion","status","retryAfterSeconds"]);
        const seconds=r.retryAfterSeconds;
        if (origin!=="manual" || r.schemaVersion!==1 || typeof seconds!=="number" || !Number.isInteger(seconds) || seconds<1 || seconds>900) throw Error("INVALID_CLAIM");
        return Object.freeze({status:"manual_cooldown" as const,retryAfterSeconds:seconds});
      }
      if (r.status === "busy" || r.status === "daily_already_attempted") {
        exact(r,["schemaVersion","status"]);
        if (r.schemaVersion !== 1 || (r.status === "daily_already_attempted" && origin !== "daily")) throw Error("INVALID_CLAIM");
        return Object.freeze({status:r.status} as const);
      }
    }
    const r = exact(raw,["schemaVersion","status","token","asOf","expiresAt"]);
    if (r.schemaVersion !== 1 || r.status !== "claimed" || typeof r.token !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(r.token)) throw Error("INVALID_CLAIM");
    asOf = clock(r.asOf);
    if (clock(r.expiresAt).getTime() - asOf.getTime() !== 300000) throw Error("INVALID_LEASE_DURATION");
    token = r.token;
  } catch {
    // A claim may have committed before its response was lost. Do not retry.
    throw Error("INSIGHT_REFRESH_CLAIM_UNCONFIRMED");
  }
  let completionAttempted = false;
  async function complete(plan: unknown) {
    if (completionAttempted) throw Error("DUPLICATE_COMPLETION");
    completionAttempted = true;
    const r = exact(await invoke(C.complete,{p_token:token,p_plan:plan}),["schemaVersion","status","receipt"]);
    if (r.schemaVersion !== 1 || r.status !== "completed" || (plan === null ? r.receipt !== null : !r.receipt || typeof r.receipt !== "object" || Array.isArray(r.receipt))) throw Error("INVALID_COMPLETION");
    return r.receipt;
  }
  try {
    const result = await executeTrustedInsightRefresh(asOf,
      (name,args) => invoke(name,args),
      async (name,args) => {
        if (name === INSIGHT_HISTORY_RPC.heads) return {data:await invoke(name,args),error:null};
        if (name !== INSIGHT_HISTORY_RPC.apply) throw Error("UNEXPECTED_HISTORY_RPC");
        const p = args.p_plan;
        if (!p || typeof p !== "object" || Array.isArray(p)) throw Error("INVALID_PLAN");
        const plan = p as Record<string,unknown>;
        if (plan.observedAt !== asOf.toISOString().replace("Z","000Z")) throw Error("PLAN_CLOCK_MISMATCH");
        // The installed completion RPC owns the writer and success in one transaction.
        // The canonical history store still validates its returned receipt.
        return {data:await complete(p),error:null};
      });
    if (result.historyStatus === "no_changes") await complete(null);
    if (!completionAttempted) throw Error("MISSING_COMPLETION");
    return Object.freeze({status:"completed" as const,...result});
  } catch {
    if (completionAttempted) {
      // Completion may have committed. Do not send another write or mark failure.
      throw Error("INSIGHT_REFRESH_COMPLETION_UNCONFIRMED");
    }
    try {
      const r = exact(await invoke(C.fail,{p_token:token,p_code:"processing_failed"}),["schemaVersion","status"]);
      if (r.schemaVersion !== 1 || (r.status !== "failed" && r.status !== "lease_lost")) throw Error("INVALID_FAILURE_ACK");
    } catch {
      throw Error("INSIGHT_REFRESH_FAILURE_UNCONFIRMED");
    }
    throw Error("INSIGHT_REFRESH_PROCESSING_FAILED");
  }
}
