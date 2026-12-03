import "server-only";
import { completedInsightWindow } from "./zion-admin-intelligence-insight-mapping";
import { comparativeInsightWindows } from "./zion-admin-intelligence-insight-comparative-mapping";
import { evaluateInsightRun, type InsightEngineInput } from "./zion-admin-intelligence-insight-engine";
import { prepareProductUsageSnapshot, adaptProductUsageSnapshot } from "./zion-admin-intelligence-product-usage-snapshot";
import { analyzeProductUsage } from "./zion-admin-intelligence-product-usage-analysis";
import { prepareAiPerformanceSnapshot, adaptAiPerformanceSnapshot } from "./zion-admin-intelligence-ai-performance-snapshot";
import { analyzeAiPerformance } from "./zion-admin-intelligence-ai-performance-analysis";
import { prepareConversationQualitySnapshot, adaptConversationQualitySnapshot } from "./zion-admin-intelligence-conversation-quality-snapshot";
import { analyzeConversationQuality } from "./zion-admin-intelligence-conversation-quality-analysis";
import { prepareCommercialPerformanceSnapshot, adaptCommercialPerformanceSnapshot } from "./zion-admin-intelligence-commercial-performance-snapshot";
import { analyzeCommercialPerformance } from "./zion-admin-intelligence-commercial-performance-analysis";
import { prepareSecuritySnapshot, adaptSecuritySnapshot } from "./zion-admin-intelligence-security-snapshot";
import { analyzeSecurity } from "./zion-admin-intelligence-security-analysis";
import { prepareContinuousImprovementSnapshot, adaptContinuousImprovementSnapshot } from "./zion-admin-intelligence-continuous-improvement-snapshot";
import { analyzeContinuousImprovement } from "./zion-admin-intelligence-continuous-improvement-analysis";
import { prepareWhatsAppMetaSnapshot, adaptWhatsAppMetaSnapshot } from "./zion-admin-intelligence-whatsapp-meta-snapshot";
import { analyzeWhatsAppMetaSnapshot } from "./zion-admin-intelligence-whatsapp-meta-analysis";

// Server-only analytical collection. No scheduler, persistence or operational writes.
// Caller must establish authorization before supplying the privileged transport.
export const INSIGHT_REFRESH_POLICY = Object.freeze({
  schemaVersion: 1, snapshotReads: 10, sequential: true,
  globalIncludesIndividual: true, retries: false,
  productionWiringEnabled: false, persistenceEnabled: false,
  paidAiRequired: false, automaticOperationalActions: false,
} as const);

const SCOPE = Object.freeze({ kind: "global" } as const);
type Dates = Readonly<{startDate: string; endDateExclusive: string}>;
type Period = Readonly<{preset: "custom"; startDate: string; endDate: string}>;
type Args = Readonly<{p_store_id: string | null; p_start_date: string | null; p_end_date_exclusive: string; p_as_of: string}>;
export type InsightRefreshRpcName =
  | "read_zion_admin_product_usage_snapshot_by_system"
  | "read_zion_admin_ai_performance_snapshot_by_system"
  | "read_zion_admin_conversation_quality_snapshot_by_system"
  | "read_zion_admin_commercial_performance_snapshot_by_system"
  | "read_zion_admin_security_snapshot_by_system"
  | "read_zion_admin_continuous_improvement_snapshot_by_system"
  | "read_zion_admin_whatsapp_meta_snapshot_by_system";
export type InsightRefreshRead = (name: InsightRefreshRpcName, args: Args) => Promise<unknown>;
function custom(dates: Dates): Period {
  const end = new Date(Date.parse(dates.endDateExclusive + "T00:00:00Z") - 86400000);
  return Object.freeze({preset:"custom", startDate:dates.startDate, endDate:end.toISOString().slice(0,10)});
}
function build(clockInput: Date) {
  if (!(clockInput instanceof Date) || !Number.isFinite(clockInput.getTime())) {
    throw new Error("INSIGHT_REFRESH_INVALID_CLOCK");
  }
  const asOf = clockInput.toISOString();
  const clock = () => new Date(asOf);
  const w7 = completedInsightWindow(asOf,7);
  const w30 = comparativeInsightWindows(asOf);
  const p7 = custom(w7);
  const p30 = custom(w30.current);
  const baseline = custom(w30.baseline);
  function task<T, P extends {scope: unknown; period: unknown; rpcArgs: Args}>(
    name: InsightRefreshRpcName, period: Period,
    prepare: (scope: unknown, period: unknown, clock: Date) => P,
    adaptAndAnalyze: (prepared: P, clock: Date, raw: unknown) => T,
  ) {
    const prepared = prepare(SCOPE,period,clock());
    if (prepared.rpcArgs.p_store_id !== null || prepared.rpcArgs.p_as_of !== asOf) {
      throw new Error("INSIGHT_REFRESH_PREPARATION_MISMATCH");
    }
    const args = Object.freeze({...prepared.rpcArgs});
    return Object.freeze({ name, args,
      async read(rpc: InsightRefreshRead): Promise<T> {
        try {
          const raw = await rpc(name,args);
          return adaptAndAnalyze(prepared,clock(),raw);
        } catch {
          throw new Error("INSIGHT_REFRESH_READ_OR_VALIDATION_FAILED:" + name);
        }
      },
    });
  }
  const product_usage = (p: Period) => task("read_zion_admin_product_usage_snapshot_by_system",p,prepareProductUsageSnapshot,
    (prepared,now,raw) => analyzeProductUsage(adaptProductUsageSnapshot(prepared.scope,prepared.period,now,raw)));
  const ai_performance = (p: Period) => task("read_zion_admin_ai_performance_snapshot_by_system",p,prepareAiPerformanceSnapshot,
    (prepared,now,raw) => analyzeAiPerformance(adaptAiPerformanceSnapshot(prepared.scope,prepared.period,now,raw)));
  const conversation_quality = (p: Period) => task("read_zion_admin_conversation_quality_snapshot_by_system",p,prepareConversationQualitySnapshot,
    (prepared,now,raw) => analyzeConversationQuality(adaptConversationQualitySnapshot(prepared.scope,prepared.period,now,raw)));
  const commercial_performance = (p: Period) => task("read_zion_admin_commercial_performance_snapshot_by_system",p,prepareCommercialPerformanceSnapshot,
    (prepared,now,raw) => analyzeCommercialPerformance(adaptCommercialPerformanceSnapshot(prepared.scope,prepared.period,now,raw)));
  const security = (p: Period) => task("read_zion_admin_security_snapshot_by_system",p,prepareSecuritySnapshot,
    (prepared,now,raw) => analyzeSecurity(adaptSecuritySnapshot(prepared.scope,prepared.period,now,raw)));
  const continuous_improvement = (p: Period) => task("read_zion_admin_continuous_improvement_snapshot_by_system",p,prepareContinuousImprovementSnapshot,
    (prepared,now,raw) => analyzeContinuousImprovement(adaptContinuousImprovementSnapshot(prepared.scope,prepared.period,now,raw)));
  const whatsapp_meta = (p: Period) => task("read_zion_admin_whatsapp_meta_snapshot_by_system",p,prepareWhatsAppMetaSnapshot,
    (prepared,now,raw) => analyzeWhatsAppMetaSnapshot(adaptWhatsAppMetaSnapshot(prepared.scope,prepared.period,now,raw)));
  const singles = [
    product_usage(p30),
    ai_performance(p7),
    conversation_quality(p7),
    commercial_performance(p30),
    security(p7),
    continuous_improvement(p30),
    whatsapp_meta(p7),
  ] as const;
  const baselines = [product_usage(baseline),commercial_performance(baseline),continuous_improvement(baseline)] as const;
  return {asOf,singles,baselines};
}
export function planInsightRefresh(clock: Date) {
  const prepared = build(clock);
  return Object.freeze({asOf:prepared.asOf,scope:SCOPE,reads:Object.freeze(
    [...prepared.singles,...prepared.baselines].map(({name,args})=>Object.freeze({name,args})),
  )});
}
export async function collectInsightRefresh(clock: Date, read: InsightRefreshRead) {
  if (typeof read !== "function") throw new Error("INSIGHT_REFRESH_INVALID_TRANSPORT");
  const prepared = build(clock);
  const singles: InsightEngineInput["singleWindows"][number][] = [];
  const baselines: InsightEngineInput["comparativeBaselines"][number][] = [];
  for (const task of prepared.singles) singles.push(await task.read(read));
  for (const task of prepared.baselines) baselines.push(await task.read(read));
  const input: InsightEngineInput = Object.freeze({scope:SCOPE,asOf:prepared.asOf,
    singleWindows:Object.freeze(singles),comparativeBaselines:Object.freeze(baselines)});
  // No result is returned until the complete canonical engine accepts the evidence.
  const run = evaluateInsightRun(input);
  return Object.freeze({input,run,readCount:10 as const});
}
