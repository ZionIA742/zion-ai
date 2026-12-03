import { createConfiguredInsightRefreshRoute } from "@/lib/zion-admin-intelligence-refresh-route-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
export const GET = createConfiguredInsightRefreshRoute("status");
