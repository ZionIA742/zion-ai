import "server-only";
import { coordinateTrustedInsightRefresh, INSIGHT_REFRESH_CONTROL_RPC, type InsightRefreshCoordinatorRpc } from "./zion-admin-intelligence-refresh-coordinator";
import { createProductionInsightRefreshTransport } from "./zion-admin-intelligence-refresh-transport";

type Mode = "manual" | "daily" | "status";
type Dependencies = Readonly<{
  // The future route owns canonical admin or cron authentication.
  authorize: (request: Request) => Promise<Response | null>;
  // Explicit server-side gate. No route or schedule is registered by this module.
  enabled: () => boolean;
  // Evaluated only at the authorized status HTTP boundary, never from SQL or client input.
  manualEnabled?: () => boolean;
  makeTransport?: () => InsightRefreshCoordinatorRpc;
}>;
const HEADERS = {"Cache-Control":"no-store, private, max-age=0", "X-Content-Type-Options":"nosniff"};
function json(status: number, data: object): Response { return Response.json(data,{status,headers:HEADERS}); }
const unavailable = () => json(503,{status:"unavailable"});
function record(raw: unknown): Record<string,unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Error("INVALID_RESPONSE");
  return raw as Record<string,unknown>;
}
function timestamp(raw: unknown): raw is string {
  return typeof raw === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(raw) && Number.isFinite(Date.parse(raw));
}
function day(raw: unknown): raw is string {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const d=new Date(raw+"T00:00:00.000Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===raw;
}
const statusKeys = ["schemaVersion","state","lastAttemptAt","lastSuccessAt","lastSuccessAsOf","lastSuccessOrigin","lastFailureAt","lastFailureCode","lastDailyAttemptDay"] as const;
function publicStatus(raw: unknown) {
  const r=record(raw);
  if (Object.keys(r).length!==statusKeys.length || !statusKeys.every(k=>Object.prototype.hasOwnProperty.call(r,k)) || r.schemaVersion!==1) throw Error("INVALID_STATUS");
  if (!["running","expired","failed","ready","never_run"].some(s=>s===r.state)) throw Error("INVALID_STATUS");
  for (const k of ["lastAttemptAt","lastSuccessAt","lastSuccessAsOf","lastFailureAt"] as const) if (r[k]!==null && !timestamp(r[k])) throw Error("INVALID_STATUS");
  if (r.lastSuccessOrigin!==null && r.lastSuccessOrigin!=="daily" && r.lastSuccessOrigin!=="manual") throw Error("INVALID_STATUS");
  if (r.lastFailureCode!==null && !["lease_expired","processing_failed","write_unconfirmed"].some(s=>s===r.lastFailureCode)) throw Error("INVALID_STATUS");
  if (r.lastDailyAttemptDay!==null && !day(r.lastDailyAttemptDay)) throw Error("INVALID_STATUS");
  if ((r.lastSuccessAt===null)!==(r.lastSuccessAsOf===null) || (r.lastSuccessAt===null)!==(r.lastSuccessOrigin===null) || (r.lastFailureAt===null)!==(r.lastFailureCode===null)) throw Error("INVALID_STATUS");
  if ((r.state==="ready" && r.lastSuccessAt===null) || (r.state==="failed" && r.lastFailureAt===null)) throw Error("INVALID_STATUS");
  return Object.fromEntries(statusKeys.map(k=>[k,r[k]]));
}
async function emptyJson(request: Request): Promise<boolean> {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type")||"")) return false;
  const length=request.headers.get("content-length");
  if (length!==null && (!/^\d+$/.test(length) || Number(length)>64)) return false;
  const reader=request.body?.getReader();
  if (!reader) return false;
  try {
    const parts: Uint8Array[]=[]; let n=0;
    for (;;) {
      const {done,value}=await reader.read(); if(done) break;
      n+=value.byteLength;
      if(n>64){void reader.cancel().catch(()=>{});return false;}
      parts.push(value);
    }
    const bytes=new Uint8Array(n);let offset=0;
    for (const p of parts){bytes.set(p,offset);offset+=p.byteLength;}
    const raw=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    return !!raw && typeof raw==="object" && !Array.isArray(raw) && Object.keys(raw).length===0;
  } catch {return false;} finally {reader.releaseLock();}
}

/** Shared, unregistered HTTP boundary. Both origins use the same coordinator.
 * No privileged client exists before authorization, gate and request validation.
 * Manual execution requires the durable cooldown migration before enabling its route.
 */
export function createInsightRefreshHttpHandler(mode: Mode, deps: Dependencies) {
  if (!["daily","manual","status"].some(m=>m===mode) || typeof deps?.authorize!=="function" || typeof deps.enabled!=="function") throw Error("INSIGHT_REFRESH_HTTP_CONFIGURATION_INVALID");
  const authorize=deps.authorize, enabled=deps.enabled;
  const makeTransport=deps.makeTransport??createProductionInsightRefreshTransport;
  if (typeof makeTransport!=="function") throw Error("INSIGHT_REFRESH_HTTP_CONFIGURATION_INVALID");
  return async (request: Request): Promise<Response> => {
    try {
      if (request.method!==(mode==="manual"?"POST":"GET")) return json(405,{status:"method_not_allowed"});
      const denial=await authorize(request);
      if (denial!==null) {
        if (!(denial instanceof Response) || denial.status<400 || denial.status>599) return unavailable();
        const headers=new Headers(denial.headers);for(const [k,v] of Object.entries(HEADERS))headers.set(k,v);
        return new Response(denial.body,{status:denial.status,headers});
      }
      if (enabled()!==true) return json(503,{status:"disabled"});
      const url=new URL(request.url);
      if (url.search) return json(400,{status:"invalid_request"});
      if(mode==="manual") {
        const origin=request.headers.get("origin");
        if(origin!==null && origin!==url.origin) return json(403,{status:"forbidden_origin"});
        if (!(await emptyJson(request))) return json(400,{status:"invalid_request"});
      } else if(request.body!==null) return json(400,{status:"invalid_request"});
      const rpc=makeTransport();
      if(mode==="status") {
        const r=await rpc(INSIGHT_REFRESH_CONTROL_RPC.status,{});
        if (!r || r.error!==null) return unavailable();
        const status=publicStatus(r.data);
        return json(200,{...status,manualEnabled:deps.manualEnabled?.()===true});
      }
      const result=await coordinateTrustedInsightRefresh(mode,rpc);
      if(result.status==="busy") return json(409,{status:"busy"});
      if(result.status==="manual_cooldown" && mode==="manual") {
        const seconds=result.retryAfterSeconds;
        if(!Number.isInteger(seconds)||seconds<1||seconds>900) return unavailable();
        return Response.json({status:"manual_cooldown",retryAfterSeconds:seconds},{status:429,headers:{...HEADERS,"Retry-After":String(seconds)}});
      }
      if(result.status==="daily_already_attempted" && mode==="daily") return json(200,{status:"daily_already_attempted"});
      if(result.status!=="completed" || !timestamp(result.asOf)) return unavailable();
      return json(200,{status:"completed",asOf:result.asOf});
    } catch (error) {
      const message=error instanceof Error?error.message:"";
      if (["INSIGHT_REFRESH_CLAIM_UNCONFIRMED","INSIGHT_REFRESH_COMPLETION_UNCONFIRMED","INSIGHT_REFRESH_FAILURE_UNCONFIRMED"].includes(message)) return json(503,{status:"outcome_unconfirmed"});
      if(message==="INSIGHT_REFRESH_PROCESSING_FAILED") return json(503,{status:"processing_failed"});
      return unavailable();
    }
  };
}
