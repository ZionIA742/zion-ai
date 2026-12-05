import { createClient } from "@supabase/supabase-js";
import { resolveZionAdminApiAccess } from "@/lib/server/zion-admin-api-access";
import { createZionAdminApiDeniedResponse } from "@/lib/server/zion-admin-api-response";
import { INSIGHT_HISTORY_RPC } from "@/lib/zion-admin-intelligence-insight-history-store";
import { createInsightHistoryGetHandler } from "./route-handler";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=30;
export const GET=createInsightHistoryGetHandler({
  authorize:async()=>{
    const access=await resolveZionAdminApiAccess({requiredCapability:"manage_accounts"});
    return access.ok?null:createZionAdminApiDeniedResponse(access);
  },
  read:async(name,args)=>{
    if(name!==INSIGHT_HISTORY_RPC.heads && name!==INSIGHT_HISTORY_RPC.events) throw new Error("INSIGHT_HISTORY_RPC_DENIED");
    const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
    if(!url||!key) throw new Error("INSIGHT_HISTORY_CONFIGURATION_UNAVAILABLE");
    const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    const result=await client.rpc(name,{...args}).abortSignal(AbortSignal.timeout(12000));
    return {data:result.data,error:result.error};
  },
});
