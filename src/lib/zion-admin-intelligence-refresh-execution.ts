import "server-only";
import { collectInsightRefresh, type InsightRefreshRead } from "./zion-admin-intelligence-refresh-collector";
import { persistTrustedInsightHistory, type InsightHistoryRpc } from "./zion-admin-intelligence-insight-history-store";

// Internal composition only. The future shared coordinator must own a global
// execution lease before invoking this function. No route or cron calls it yet.
export async function executeTrustedInsightRefresh(
  clock: Date,
  read: InsightRefreshRead,
  historyRpc: InsightHistoryRpc,
) {
  if (typeof historyRpc !== "function") throw new Error("INSIGHT_REFRESH_INVALID_HISTORY_TRANSPORT");
  const collected = await collectInsightRefresh(clock, read);
  const history = await persistTrustedInsightHistory(collected.run, historyRpc);
  return Object.freeze({
    asOf: collected.run.asOf,
    analyticalReads: collected.readCount,
    ruleCounts: collected.run.counts,
    historyStatus: history.status,
    historyReadPages: history.readPages,
    historyCounts: history.plan.counts,
    receipt: history.receipt,
  });
}
