import { createClient } from "@supabase/supabase-js";
import { resolveZionAdminApiAccess } from "@/lib/server/zion-admin-api-access";
import { createZionAdminApiDeniedResponse } from "@/lib/server/zion-admin-api-response";

import {
 COMPARISON_PRESETS,
 getComparisonLocalDate,
 resolveComparisonPeriod,
} from "@/lib/zion-admin-comparison-engine";

import {
 parseComparisonRequest,
 readComparisonBody,
 validateComparisonResponse,
 type ComparisonRequest,
 type ResolvedComparisonCell,
} from "@/lib/zion-admin-comparison-request";

function json(body: unknown,status=200){
 return Response.json(body,{
  status,
  headers:{
   "Cache-Control":"private, no-store, max-age=0",
  },
 });
}

function serviceClient(){
 const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
 const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

 if(!url || !key){
  throw new Error("COMPARISON_CONFIG_UNAVAILABLE");
 }

 return createClient(url,key,{
  auth:{
   persistSession:false,
   autoRefreshToken:false,
   detectSessionInUrl:false,
  },
 });
}

export async function POST(request: Request){

 try{

  const access = await resolveZionAdminApiAccess({
   requiredCapability:"manage_accounts",
  });

  if(!access.ok){
   return createZionAdminApiDeniedResponse(access);
  }

  let input: ComparisonRequest;

  try{

   input = parseComparisonRequest(
    await readComparisonBody(request),
    COMPARISON_PRESETS,
    new Date()
   );

  }catch{

   return json({
    ok:false,
    error:"INVALID_COMPARISON_REQUEST",
   },400);
  }

  const supabase = serviceClient();

  const storeIds = [
   ...new Set(input.cells.map(cell=>cell.storeId))
  ];

  const storeResult = await supabase
   .from("stores")
   .select("id, organization_id, created_at")
   .in("id",storeIds)
   .abortSignal(AbortSignal.timeout(15000));

  if(storeResult.error || !storeResult.data){
   return json({
    ok:false,
    error:"COMPARISON_STORES_UNAVAILABLE",
   },503);
  }

  const stores = new Map(
   storeResult.data.map(row=>[row.id,row])
  );

  if(
   stores.size !== storeIds.length ||
   storeIds.some(id=>!stores.has(id))
  ){
   return json({
    ok:false,
    error:"UNKNOWN_COMPARISON_STORE",
   },400);
  }

  const clock = new Date(input.asOf);

  let cells: ResolvedComparisonCell[];

  try{

   cells = input.cells.map(cell=>{

    const store = stores.get(cell.storeId);

    if(!store || !store.created_at){
     throw new Error("STORE_DATE_UNAVAILABLE");
    }

    const startDate = getComparisonLocalDate(
     new Date(store.created_at)
    );

    return {
     storeId:cell.storeId,
     organizationId:store.organization_id,
     period:resolveComparisonPeriod(
      cell.period,
      clock,
      startDate
     ),
    };
   });

  }catch{

   return json({
    ok:false,
    error:"INVALID_COMPARISON_PERIOD",
   },400);
  }

  const resolvedKeys = cells.map(cell=>
   JSON.stringify([
    cell.storeId,
    cell.period.startDate,
    cell.period.endDateExclusive,
   ])
  );

  if(new Set(resolvedKeys).size !== cells.length){
   return json({
    ok:false,
    error:"DUPLICATE_COMPARISON_PERIOD",
   },400);
  }

  const result = await supabase.rpc(
   "read_zion_admin_comparison_metrics_by_system",
   {
    p_cells:cells.map(cell=>({
     storeId:cell.storeId,
     startDate:cell.period.startDate,
     endDateExclusive:cell.period.endDateExclusive,
    })),
    p_metric_ids:input.metricIds,
    p_as_of:input.asOf,
   }
  ).abortSignal(AbortSignal.timeout(20000));

  if(result.error || !result.data){
   return json({
    ok:false,
    error:"COMPARISON_DATA_UNAVAILABLE",
   },503);
  }

  const response = validateComparisonResponse(
   result.data,
   cells,
   input.metricIds,
   input.asOf
  );

  return json({
   ok:true,
   ...response,
  });

 }catch{

  return json({
   ok:false,
   error:"COMPARISON_REQUEST_FAILED",
  },503);
 }
}
