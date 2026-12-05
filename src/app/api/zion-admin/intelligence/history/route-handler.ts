import "server-only";
import { parseHistoryReadQuery, readInsightHistoryPage, type HistoryReadRpc } from "../../../../../lib/zion-admin-intelligence-insight-history-read";
export function createInsightHistoryGetHandler(deps:{authorize:()=>Promise<Response|null>;read:HistoryReadRpc}) {
  const json=(value:unknown,status:number)=>Response.json(value,{status,headers:{"Cache-Control":"no-store"}});
  return async (request:Request):Promise<Response>=>{
    try {
      const denial=await deps.authorize();
      if(denial) return denial;
    } catch {return json({ok:false,error:"INSIGHT_HISTORY_ACCESS_UNAVAILABLE"},503);}
    if(request.method!=="GET") return json({ok:false,error:"METHOD_NOT_ALLOWED"},405);
    let query:ReturnType<typeof parseHistoryReadQuery>;
    try {query=parseHistoryReadQuery(request.url);} catch {return json({ok:false,error:"INVALID_INSIGHT_HISTORY_QUERY"},400);}
    try {return json({ok:true,...await readInsightHistoryPage(query,deps.read)},200);}
    catch {return json({ok:false,error:"INSIGHT_HISTORY_UNAVAILABLE"},503);}
  };
}
