export const agendaRpc = {
  list: 'read_zion_admin_appointments_by_system',
  history: 'read_zion_admin_appointment_history_by_system',
  create: 'create_zion_admin_appointment_by_system',
  change: 'change_zion_admin_appointment_by_system',
} as const;
type RpcName = typeof agendaRpc[keyof typeof agendaRpc];
type RecordValue = Record<string, unknown>;
type Access = { actor: string } | { denial: Response };
export type AgendaDeps = {
  authorize: () => Promise<Access>;
  rpc: (name: RpcName, args: RecordValue) => Promise<{data: unknown; error: {code?: string; message?: string} | null}>;
};
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const timestamp = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v));
const obj = (v: unknown): v is RecordValue => v !== null && typeof v === 'object' && !Array.isArray(v);
const keys = (v: RecordValue, allowed: string[]) => Object.keys(v).every(k=>allowed.includes(k));
const integer = (v: unknown,min: number,max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v>=min && v<=max;
const invalid = () => {throw new Error('INVALID_AGENDA_REQUEST');};
const json = (v: unknown,status=200) => Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const err = (error: string,status: number) => json({ok:false,error},status);
function fields(v: unknown,mode: string): RecordValue {
  if (!obj(v)) return invalid();
  const content=['title','category','responsible_user_id','participants','location_or_link','notes'];
  const dates=['starts_at','ends_at','all_day'];
  const allowed=mode==='create'?[...content,...dates]:mode==='edit'?content:mode==='reschedule'?dates:[];
  if(!keys(v,allowed) || (allowed.length>0 && Object.keys(v).length===0)) return invalid();
  for(const [k,val] of Object.entries(v)) {
    if(k==='all_day') {if(typeof val!=='boolean') return invalid();}
    else if(k==='starts_at'||k==='ends_at') {if(!timestamp(val)) return invalid();}
    else if(k==='responsible_user_id') {if(val!==null&&!uuid(val)) return invalid();}
    else if(typeof val!=='string' && !(val===null && ['participants','location_or_link','notes'].includes(k))) return invalid();
  }
  const required=mode==='create'?['title','category',...dates]:mode==='reschedule'?dates:[];
  if(!required.every(k=>Object.hasOwn(v,k))) return invalid();
  return v;
}
async function readBody(req: Request): Promise<unknown> {
  if(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'||!req.body) return invalid();
  const reader=req.body.getReader(); const decoder=new TextDecoder('utf-8',{fatal:true}); let size=0,text='';
  try {while(true){const x=await reader.read(); if(x.done) break;size+=x.value.byteLength;if(size>65536){await reader.cancel();return invalid();}text+=decoder.decode(x.value,{stream:true});}text+=decoder.decode();return JSON.parse(text);} finally {reader.releaseLock();}
}
function parseGet(req: Request,actor: string): [RpcName,RecordValue] {
  const q=new URL(req.url).searchParams;const mode=q.get('mode')??'list';
  const allowed=mode==='list'?['mode','from','to','limit','after_start','after_id']:mode==='history'?['mode','id','after_revision','limit']:[];
  for(const k of q.keys()) if(!allowed.includes(k)||q.getAll(k).length!==1) return invalid();
  const num=(k:string,d:number,min:number,max:number)=>{const s=q.get(k);if(s===null)return d;if(!/^\d+$/.test(s)||!integer(Number(s),min,max))return invalid();return Number(s);};
  if(mode==='list'){
    const from=q.get('from'),to=q.get('to'),a=q.get('after_start'),id=q.get('after_id');
    if(!timestamp(from)||!timestamp(to)||Date.parse(to)<=Date.parse(from)||Date.parse(to)-Date.parse(from)>62*86400000||(a===null)!==(id===null)||(a!==null&&(!timestamp(a)||!uuid(id)||Date.parse(a)>=Date.parse(to)))) return invalid();
    return [agendaRpc.list,{p_actor_user_id:actor,p_from:from,p_to:to,p_limit:num('limit',100,1,200),p_after_start:a,p_after_id:id}];
  }
  if(mode==='history') {const id=q.get('id');if(!uuid(id))return invalid();return [agendaRpc.history,{p_actor_user_id:actor,p_appointment_id:id,p_after_revision:num('after_revision',0,0,2147483647),p_limit:num('limit',50,1,100)}];}
  return invalid();
}
async function parsePost(req: Request,actor: string): Promise<[RpcName,RecordValue]> {
  const v=await readBody(req);if(!obj(v)||!uuid(v.id)||typeof v.action!=='string')return invalid();
  const action=v.action;
  if(action==='create'){if(!keys(v,['id','action','fields']))return invalid();return [agendaRpc.create,{p_actor_user_id:actor,p_appointment_id:v.id,p_fields:fields(v.fields,action)}];}
  if(!['edit','reschedule','complete','cancel'].includes(action)||!keys(v,['id','action','expected_revision','fields'])||!integer(v.expected_revision,1,2147483647))return invalid();
  return [agendaRpc.change,{p_actor_user_id:actor,p_appointment_id:v.id,p_expected_revision:v.expected_revision,p_action:action,p_fields:fields(v.fields??{},action)}];
}
export function createAgendaHandler(deps: AgendaDeps){return async(req: Request):Promise<Response>=>{
  let access: Access;try{access=await deps.authorize();}catch{return err('AGENDA_ACCESS_UNAVAILABLE',503);}
  if('denial' in access){const h=new Headers(access.denial.headers);h.set('Cache-Control','no-store');return new Response(access.denial.body,{status:access.denial.status,headers:h});}
  if(!uuid(access.actor))return err('AGENDA_ACCESS_UNAVAILABLE',503);
  if(req.method!=='GET'&&req.method!=='POST')return err('METHOD_NOT_ALLOWED',405);
  if(req.method==='POST'&&(req.headers.get('sec-fetch-site')==='cross-site'||(req.headers.has('origin')&&req.headers.get('origin')!==new URL(req.url).origin)))return err('AGENDA_ORIGIN_FORBIDDEN',403);
  let call: [RpcName,RecordValue];try{call=req.method==='GET'?parseGet(req,access.actor):await parsePost(req,access.actor);}catch{return err('INVALID_AGENDA_REQUEST',400);}
  try{
    const {data,error}=await deps.rpc(...call);
    if(error){const c=error.code??'';if(c==='42501')return err('AGENDA_FORBIDDEN',403);if(c==='P0002')return err('AGENDA_NOT_FOUND',404);if(['40001','23505','55000'].includes(c))return err('AGENDA_CONFLICT',409);if(c.startsWith('22')||['23502','23503','23514'].includes(c))return err('INVALID_AGENDA_REQUEST',400);return err('AGENDA_UNAVAILABLE',503);}
    if(!obj(data))return err('AGENDA_UNAVAILABLE',503);
    if(call[0]===agendaRpc.list||call[0]===agendaRpc.history){if(!Array.isArray(data.items)||!Object.hasOwn(data,call[0]===agendaRpc.list?'next_cursor':'next_revision'))return err('AGENDA_UNAVAILABLE',503);}
    else if(data.id!==call[1].p_appointment_id||!integer(data.revision,1,2147483647))return err('AGENDA_UNAVAILABLE',503);
    return json({ok:true,data},call[0]===agendaRpc.create?201:200);
  }catch{return err('AGENDA_UNAVAILABLE',503);}
};}
