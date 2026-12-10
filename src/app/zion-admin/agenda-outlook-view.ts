import {categories,shiftMonth,addDays,monthStart,monthDays,readMonth,onDay,utcTimestamp} from './agenda-calendar';
import type {Appointment,Category} from './agenda-calendar';
export type AgendaView='month'|'week'|'day';
export function weekStart(day:string){return addDays(day,-new Date(day+'T12:00:00Z').getUTCDay());}
export function gridDays(month:string){const first=weekStart(monthStart(month));return monthDays(month).map((_,i)=>addDays(first,i));}
export function viewDays(day:string,view:AgendaView){return view==='month'?gridDays(monthStart(day)):view==='week'?Array.from({length:7},(_,i)=>addDays(weekStart(day),i)):[day];}
export function requiredMonths(day:string,view:AgendaView):string[]{return view==='week'?[...new Set(viewDays(day,view).map(monthStart))]:[monthStart(day)];}
export async function readViewMonths(key:string,signal:AbortSignal,reader=readMonth):Promise<Appointment[]>{
 const items=new Map<string,Appointment>();
 for(const month of key.split(',')){
  if(signal.aborted)throw new DOMException('Consulta cancelada.','AbortError');
  const rows=await reader(month,signal);
  if(signal.aborted)throw new DOMException('Consulta cancelada.','AbortError');
  for(const a of rows){const old=items.get(a.id);if(old&&Object.keys(old).some(k=>old[k as keyof Appointment]!==a[k as keyof Appointment]))throw Error('Agenda alterada durante a consulta. Atualize antes de continuar.');items.set(a.id,a);}
 }
 return [...items.values()];
}
export function dayItems(rows:Appointment[],day:string,enabled:ReadonlySet<Appointment['status']>){return rows.filter(a=>enabled.has(a.status)&&onDay(a,day)).sort((a,b)=>Number(b.all_day)-Number(a.all_day)||Date.parse(a.starts_at)-Date.parse(b.starts_at)||a.id.localeCompare(b.id));}
export function inHour(a:Appointment,day:string,hour:number){if(a.all_day)return false;const start=utcTimestamp(day,String(hour).padStart(2,'0')+':00'),end=hour===23?utcTimestamp(addDays(day,1)):utcTimestamp(day,String(hour+1).padStart(2,'0')+':00');return Date.parse(a.starts_at)<Date.parse(end)&&Date.parse(a.ends_at)>Date.parse(start);}

// Monthly inventory is independent of the calendar's visible status filters.
export function monthSummary(rows:Appointment[],month:string){
 const start=Date.parse(utcTimestamp(monthStart(month))),end=Date.parse(utcTimestamp(shiftMonth(month,1)));
 const seen=new Set<string>(),statuses={scheduled:0,completed:0,canceled:0};
 const byCategory=Object.fromEntries(Object.keys(categories).map(k=>[k,0])) as Record<Category,number>;
 for(const a of rows){if(seen.has(a.id)||!(Date.parse(a.starts_at)<end&&Date.parse(a.ends_at)>start))continue;seen.add(a.id);statuses[a.status]++;byCategory[a.category]++;}
 return {total:seen.size,statuses,categories:byCategory};
}
