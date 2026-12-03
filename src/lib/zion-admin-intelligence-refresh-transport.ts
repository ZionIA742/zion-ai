import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { InsightRefreshCoordinatorRpc } from "./zion-admin-intelligence-refresh-coordinator";

type Name = Parameters<InsightRefreshCoordinatorRpc>[0];
type Args = Parameters<InsightRefreshCoordinatorRpc>[1];
type Send = (name: Name, args: Args, signal: AbortSignal) => PromiseLike<{data: unknown; error: unknown}>;

export const INSIGHT_REFRESH_TRANSPORT_LIMITS = Object.freeze({
  readMs: 12000, controlMs: 20000, analyticalBudgetMs: 120000,
} as const);
const snapshotArgs = Object.freeze(["p_store_id", "p_start_date", "p_end_date_exclusive", "p_as_of"]);
const allowed: Readonly<Record<Name, readonly string[]>> = Object.freeze({
  read_zion_admin_product_usage_snapshot_by_system: snapshotArgs,
  read_zion_admin_ai_performance_snapshot_by_system: snapshotArgs,
  read_zion_admin_conversation_quality_snapshot_by_system: snapshotArgs,
  read_zion_admin_commercial_performance_snapshot_by_system: snapshotArgs,
  read_zion_admin_security_snapshot_by_system: snapshotArgs,
  read_zion_admin_continuous_improvement_snapshot_by_system: snapshotArgs,
  read_zion_admin_whatsapp_meta_snapshot_by_system: snapshotArgs,
  read_zion_admin_insight_history_heads_by_system: Object.freeze(["p_store_id", "p_after_identity", "p_limit"]),
  claim_zion_admin_insight_refresh_by_system: Object.freeze(["p_origin"]),
  complete_zion_admin_insight_refresh_by_system: Object.freeze(["p_token", "p_plan"]),
  fail_zion_admin_insight_refresh_by_system: Object.freeze(["p_token", "p_code"]),
  read_zion_admin_insight_refresh_status_by_system: Object.freeze([]),
});
const denied = () => ({data: null, error: "INSIGHT_REFRESH_RPC_UNAVAILABLE"});

/** One transport per invocation, no direct history writer, no retries.
 * Budget applies only to reads; failure/finish calls retain their own timeout.
 * Caller must authorize before constructing a privileged client.
 */
export function createBoundedInsightRefreshTransport(send: Send): InsightRefreshCoordinatorRpc {
  if (typeof send !== "function") throw Error("INSIGHT_REFRESH_TRANSPORT_INVALID");
  const started = performance.now();
  return async (name, args) => {
    try {
      if (!Object.prototype.hasOwnProperty.call(allowed, name) || !args || typeof args !== "object" || Array.isArray(args)) return denied();
      const keys = allowed[name];
      if (Object.keys(args).length !== keys.length || !keys.every(k => Object.prototype.hasOwnProperty.call(args,k))) return denied();
      const read = keys === snapshotArgs || name === "read_zion_admin_insight_history_heads_by_system";
      if (read && args.p_store_id !== null) return denied();
      if (name === "claim_zion_admin_insight_refresh_by_system" && args.p_origin !== "manual" && args.p_origin !== "daily") return denied();
      const remaining = Math.floor(INSIGHT_REFRESH_TRANSPORT_LIMITS.analyticalBudgetMs - (performance.now() - started));
      if (read && remaining <= 0) return denied();
      const timeout = read ? Math.min(remaining, INSIGHT_REFRESH_TRANSPORT_LIMITS.readMs) : INSIGHT_REFRESH_TRANSPORT_LIMITS.controlMs;
      const signal = AbortSignal.timeout(timeout);
      const result = await send(name, Object.freeze({...args}), signal);
      if (signal.aborted || !result || result.error !== null || result.data == null) return denied();
      return {data:result.data,error:null};
    } catch { return denied(); }
  };
}

/** No environment or client construction at module import. */
export function createProductionInsightRefreshTransport(): InsightRefreshCoordinatorRpc {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw Error("INSIGHT_REFRESH_CONFIGURATION_UNAVAILABLE");
  try {
    const client = createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    return createBoundedInsightRefreshTransport((name,args,signal) => client.rpc(name,{...args}).abortSignal(signal));
  } catch { throw Error("INSIGHT_REFRESH_CONFIGURATION_UNAVAILABLE"); }
}
