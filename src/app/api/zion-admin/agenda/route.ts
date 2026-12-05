import { createClient } from '@supabase/supabase-js';
import { resolveZionAdminApiAccess } from '@/lib/server/zion-admin-api-access';
import { createZionAdminApiDeniedResponse } from '@/lib/server/zion-admin-api-response';
import { createAgendaHandler, agendaRpc } from '@/lib/server/zion-admin-agenda-http';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=30;
const handler=createAgendaHandler({
  authorize:async()=>{const access=await resolveZionAdminApiAccess({requiredCapability:'manage_accounts'});return access.ok?{actor:access.sessionUserId}:{denial:createZionAdminApiDeniedResponse(access)};},
  rpc:async(name,args)=>{
    if(!Object.values(agendaRpc).includes(name)) throw new Error('AGENDA_RPC_DENIED');
    const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
    if(!url||!key)throw new Error('AGENDA_CONFIGURATION_UNAVAILABLE');
    const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    const result=await client.rpc(name,args).abortSignal(AbortSignal.timeout(12000));return {data:result.data,error:result.error};
  },
});
export const GET=handler;
export const POST=handler;
