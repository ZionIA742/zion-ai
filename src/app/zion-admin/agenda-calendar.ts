export const categories = {
  partners_meeting: 'Reunião com sócios', internal_meeting: 'Reunião interna',
  commercial_meeting: 'Reunião comercial / possível venda', demo: 'Demonstração ZION',
  onboarding: 'Onboarding', post_sale: 'Pós-venda', support: 'Suporte', development: 'Desenvolvimento',
  finance_legal: 'Financeiro / jurídico', partnerships: 'Parcerias', time_block: 'Bloqueio de horário', other: 'Outros',
} as const;
export type Category = keyof typeof categories;
export type Appointment = { id:string; title:string; category:Category; starts_at:string; ends_at:string; all_day:boolean; status:'scheduled'|'completed'|'canceled'; revision:number; participants:string|null; location_or_link:string|null; notes:string|null; responsible_user_id:string|null };
export type HistoryEvent = {revision:number;event_type:string;actor_user_id:string;occurred_at:string};
export type Action='create'|'edit'|'reschedule'|'complete'|'cancel';
const zone='America/Sao_Paulo';
const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
export function localDateTime(date:Date):string {
  const p=Object.fromEntries(formatter.formatToParts(date).map(x=>[x.type,x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}
export const today=()=>localDateTime(new Date()).slice(0,10);
export function utcTimestamp(day:string,time='00:00'):string {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^\d{2}:\d{2}(:\d{2})?$/.test(time)) throw Error('Data ou horário inválido.');
  const local=`${day}T${time.length===5?time+':00':time}`;
  const target=Date.parse(local+'Z');
  if(!Number.isFinite(target)||new Date(target).toISOString().slice(0,19)!==local)throw Error('Data ou horário inválido.');
  let value=target;
  for(let i=0;i<4;i++){const delta=target-Date.parse(localDateTime(new Date(value))+'Z');if(!delta)return new Date(value).toISOString();value+=delta;}
  throw Error('Horário inválido no fuso de São Paulo.');
}
export function addDays(day:string,count:number):string {
  const d=new Date(day+'T12:00:00Z'); d.setUTCDate(d.getUTCDate()+count);return d.toISOString().slice(0,10);
}
export function monthStart(day:string):string{return day.slice(0,7)+'-01';}
export function shiftMonth(day:string,count:number):string {const d=new Date(monthStart(day)+'T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+count);return d.toISOString().slice(0,10);}
export function monthDays(day:string):(string|null)[]{const first=monthStart(day),end=shiftMonth(first,1);const a:(string|null)[]=Array(new Date(first+'T12:00:00Z').getUTCDay()).fill(null);for(let d=first;d<end;d=addDays(d,1))a.push(d);while(a.length%7)a.push(null);return a;}
export function onDay(a:Appointment,day:string):boolean{return Date.parse(a.starts_at)<Date.parse(utcTimestamp(addDays(day,1)))&&Date.parse(a.ends_at)>Date.parse(utcTimestamp(day));}
export type Draft={title:string;category:Category;startDay:string;endDay:string;startTime:string;endTime:string;allDay:boolean;participants:string;location:string;notes:string};
export function newDraft(day:string):Draft{return {title:'',category:'internal_meeting',startDay:day,endDay:day,startTime:'09:00',endTime:'10:00',allDay:false,participants:'',location:'',notes:''};}
export function fromAppointment(a:Appointment):Draft {const s=localDateTime(new Date(a.starts_at)),e=localDateTime(new Date(a.ends_at));return {title:a.title,category:a.category,startDay:s.slice(0,10),endDay:a.all_day?addDays(e.slice(0,10),-1):e.slice(0,10),startTime:s.slice(11,19),endTime:e.slice(11,19),allDay:a.all_day,participants:a.participants??'',location:a.location_or_link??'',notes:a.notes??''};}
export function mutationFields(d:Draft,action:Action):Record<string,unknown>{
  if(action==='complete'||action==='cancel')return {};
  const content={title:d.title.trim(),category:d.category,participants:d.participants.trim()||null,location_or_link:d.location.trim()||null,notes:d.notes.trim()||null};
  if(action!=='reschedule'&&(!content.title||content.title.length>200||!Object.hasOwn(categories,d.category)))throw Error('Informe título e categoria válidos.');
  if(action==='edit')return content;
  const starts_at=utcTimestamp(d.startDay,d.allDay?'00:00':d.startTime),ends_at=utcTimestamp(d.allDay?addDays(d.endDay,1):d.endDay,d.allDay?'00:00':d.endTime);
  if(Date.parse(ends_at)<=Date.parse(starts_at))throw Error('O término deve ser posterior ao início.');
  const dates={starts_at,ends_at,all_day:d.allDay};return action==='reschedule'?dates:{...content,...dates};
}
const endpoint='/api/zion-admin/agenda';
export async function requestAgenda(q:URLSearchParams|null,signal?:AbortSignal,body?:unknown):Promise<Record<string,unknown>> {
  const res=await fetch(endpoint+(q?'?'+q.toString():''),{method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',signal,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
  if(!res.ok){const message=res.status===409?'Registro alterado ou já existente. Atualize a agenda antes de tentar novamente.':res.status===401||res.status===403?'Acesso administrativo não autorizado.':res.status===400?'Dados inválidos ou sem alteração.':res.status===404?'Compromisso não encontrado.':'Agenda indisponível. Se enviou uma alteração, consulte a agenda antes de repetir.';throw Error(message);}
  const p=await res.json();if(p?.ok!==true||!p.data||typeof p.data!=='object')throw Error('Resposta inválida da agenda.');return p.data;
}
export async function readMonth(month:string,signal:AbortSignal):Promise<Appointment[]> {
  const q=new URLSearchParams({from:utcTimestamp(monthStart(month)),to:utcTimestamp(shiftMonth(month,1)),limit:'200'});const items:Appointment[]=[];const seen=new Set<string>();
  for(let page=0;page<20;page++){
    const p=await requestAgenda(q,signal);if(!Array.isArray(p.items))throw Error('Lista inválida.');
    for(const a of p.items as Appointment[]){if(!a||typeof a.id!=='string'||typeof a.title!=='string'||!Object.hasOwn(categories,a.category)||!Number.isInteger(a.revision)||!['scheduled','completed','canceled'].includes(a.status)||!Number.isFinite(Date.parse(a.starts_at))||!Number.isFinite(Date.parse(a.ends_at)))throw Error('Compromisso inválido.');if(!seen.has(a.id)){items.push(a);seen.add(a.id);}}
    if(p.next_cursor===null)return items;
    const c=p.next_cursor as {starts_at?:string;id?:string};if(!c||typeof c.starts_at!=='string'||typeof c.id!=='string'||(q.get('after_start')===c.starts_at&&q.get('after_id')===c.id))throw Error('Cursor inválido.');q.set('after_start',c.starts_at);q.set('after_id',c.id);
  }throw Error('Limite de consulta mensal excedido.');
}
