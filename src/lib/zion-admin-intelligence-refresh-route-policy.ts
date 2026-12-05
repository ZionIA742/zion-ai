import "server-only";
import { timingSafeEqual } from "node:crypto";
import { createInsightRefreshHttpHandler } from "./zion-admin-intelligence-refresh-http";
import { resolveZionAdminApiAccess } from "./server/zion-admin-api-access";
import { createZionAdminApiDeniedResponse } from "./server/zion-admin-api-response";

type Mode = "manual" | "daily" | "status";
// Approved schedule descriptor only. No cron is registered by this module.
export const INSIGHT_REFRESH_SCHEDULE = Object.freeze({path:"/api/cron/zion-admin-insight-refresh",schedule:"30 8 * * *",timeZone:"America/Sao_Paulo",localTime:"05:30",manualCooldownSeconds:900,leaseSeconds:300} as const);
export function isInsightRefreshEnabled(mode:Mode):boolean {
  if(process.env.ZION_ADMIN_INSIGHT_REFRESH_ENABLED!=="true") return false;
  if(mode==="status") return true;
  return process.env[mode==="daily"?"ZION_ADMIN_INSIGHT_REFRESH_DAILY_ENABLED":"ZION_ADMIN_INSIGHT_REFRESH_MANUAL_ENABLED"]==="true";
}
export async function authorizeInsightRefreshCron(request:Request):Promise<Response|null> {
  const secret=process.env.CRON_SECRET;
  const header=request.headers.get("authorization");
  if(typeof secret!=="string" || secret.length<16 || !header || header.length>4096 || !header.startsWith("Bearer ")) return Response.json({status:"unauthorized"},{status:401});
  const actual=Buffer.from(header.slice(7),"utf8"), expected=Buffer.from(secret,"utf8");
  if(actual.length!==expected.length || !timingSafeEqual(actual,expected)) return Response.json({status:"unauthorized"},{status:401});
  return null;
}
async function authorizeAdmin():Promise<Response|null> {
  const access=await resolveZionAdminApiAccess({requiredCapability:"manage_accounts"});
  return access.ok?null:createZionAdminApiDeniedResponse(access);
}
export function createConfiguredInsightRefreshRoute(mode:Mode) {
  return createInsightRefreshHttpHandler(mode,{authorize:mode==="daily"?authorizeInsightRefreshCron:authorizeAdmin,enabled:()=>isInsightRefreshEnabled(mode),manualEnabled:()=>isInsightRefreshEnabled("manual")});
}
