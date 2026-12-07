import { useId, useRef, type ReactNode } from "react";

export type CostIconKind = "chart" | "layers" | "receipt" | "openai" | "meta" | "cpu" | "sales" | "assistant" | "images" | "catalog" | "unclassified" | "history" | "calendar" | "refresh" | "whatsapp" | "chevronRight" | "chevronLeft" | "chevronDown" | "close" | "edit" | "trash" | "wallet" | "shield" | "check" | "warning" | "exchange" | "activity";
const paths: Record<CostIconKind, string> = {
  chevronRight:"m9 18 6-6-6-6", chevronLeft:"m15 18-6-6 6-6", chevronDown:"m6 9 6 6 6-6", close:"m18 6-12 12M6 6l12 12", edit:"m16 3 5 5L8 21H3v-5L16 3Zm-3 3 5 5", trash:"M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7", wallet:"M3 5h18v14H3zM3 10h18m-14 5h3", shield:"M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z", check:"m5 12 4 4L19 6", warning:"M12 3 2 20h20L12 3Zm0 6v4m0 3h.01", exchange:"M3 7h17m-4-4 4 4-4 4M21 17H4m4-4-4 4 4 4", activity:"M2 12h4l3-7 5 14 3-7h5",
  chart:"M3 3v18h18M7 16v-5m5 5V7m5 9v-8", layers:"M12 3 3 8l9 5 9-5-9-5ZM3 12l9 5 9-5M3 16l9 5 9-5", receipt:"M6 3h12v18l-3-2-3 2-3-2-3 2V3ZM9 8h6m-6 4h6", openai:"M9 5 3 8v8l6 3 6-3V8L9 5Zm6 3 6 3v6l-6 4-6-3M9 5l6-3 6 3v6", meta:"M2.5 15c0-4.5 2.3-9 5.6-9 5.1 0 6.5 12 10.7 12 2 0 2.7-2 2.7-4.5C21.5 9 19.5 6 16.5 6 11.2 6 10 18 5.5 18c-2 0-3-1.2-3-3Z", cpu:"M7 7h10v10H7zM10 10h4v4h-4zM9 3v4m6-4v4M9 17v4m6-4v4M3 9h4m-4 6h4m10-6h4m-4 6h4", sales:"M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM17 8h4m-2-2v4", assistant:"m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5L12 2Z", images:"M3 4h18v16H3zM7 15l4-4 4 4 2-2 4 4M7 8h.01", catalog:"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z", unclassified:"M3 3h9l9 9-9 9-9-9V3Zm5 5h.01", history:"M3 12a9 9 0 1 0 2.64-6.36L2 9M2 3v6h6M12 7v5l3 2", calendar:"M5 5h14a2 2 0 0 1 2 2v13H3V7a2 2 0 0 1 2-2ZM7 2v6m10-6v6M3 10h18", refresh:"M20 11a8 8 0 0 0-13.66-5.66L4 8m0-5v5h5M4 13a8 8 0 0 0 13.66 5.66L20 16m0 5v-5h-5", whatsapp:"M5.2 18.6 3 21l.8-4.2A9 9 0 1 1 5.2 18.6ZM8.3 7.4c.6-.4 1.3 1.7 1.4 2.2l-.8.8c.9 1.7 2 2.8 3.7 3.6l.9-1c.5.1 2.5 1.1 2.5 1.7 0 1.1-1.2 1.8-2.2 1.7-3.2-.3-6.5-3.6-7-6.8-.1-1 .4-1.8 1.5-2.2Z"};
export function CostIcon({kind,spinning=false}:{kind:CostIconKind;spinning?:boolean}) { return <span className={`zion-costs-r2-icon zion-costs-icon-${kind}${spinning&&kind==="refresh"?" zion-refresh-spinning":""}`} aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" focusable="false">{kind === "openai" ? Array.from({length:6},(_,index)=><path key={index} transform={`rotate(${index*60} 12 12)`} d="M12 3.8a5.4 5.4 0 0 0-7.1 6.9l7.1 4.1 3.4-2"/>) : <path d={paths[kind]}/>}</svg></span>; }
// Standard ZION refresh: icon only, busy derived from the actual request lifecycle.
export function CostRefreshButton({label,loading,disabled=false,onClick,title}: {label:string;loading:boolean;disabled?:boolean;onClick:()=>void;title?:string}) {
 return <button type="button" className="zion-refresh-control" aria-label={label} title={title??label} aria-busy={loading} disabled={disabled||loading} onClick={onClick}><CostIcon kind="refresh" spinning={loading}/></button>;
}
export function CostMetric({label,value,tone="plain"}:{label:string;value:ReactNode;tone?:"plain"|"total"|"confirmed"|"pending"}) {return <span className={`zion-costs-r2-metric zion-costs-metric-${tone}`}><small>{label}</small><strong>{value}</strong></span>;}
export function CostDisclosure({kind,title,subtitle,metrics,children,defaultOpen=false,busy=false}:{kind:CostIconKind;title:string;subtitle:string;metrics?:ReactNode;children:ReactNode;defaultOpen?:boolean;busy?:boolean}) {
 const dialogRef=useRef<HTMLDialogElement>(null);
 const triggerRef=useRef<HTMLButtonElement>(null);
 const titleId=useId();
 const modal=kind==="openai"||kind==="meta"||kind==="receipt"||kind==="layers";
 if(modal) return <article className={`zion-costs-v5-card zion-costs-v5-${kind} min-w-0`}>
   <button ref={triggerRef} type="button" aria-haspopup="dialog" aria-controls={`${titleId}-dialog`} aria-describedby={`${titleId}-metrics`} aria-label={`Abrir detalhes: ${title}`} className="zion-costs-v5-card-trigger w-full text-left" onClick={()=>{if(dialogRef.current&&!dialogRef.current.open)dialogRef.current.showModal();}}>
     <span className="zion-costs-v5-card-head"><CostIcon kind={kind}/><strong>{title}</strong><span className="zion-costs-v6-card-arrow"><CostIcon kind="chevronRight"/></span></span>
     <span className="zion-costs-v5-card-metrics" id={`${titleId}-metrics`}>{metrics}</span>
     {(kind==="receipt"||kind==="layers")?<span className="zion-costs-v5-view">{kind==="receipt"?"Ver lançamentos":"Ver despesas fixas"}<CostIcon kind="chevronRight"/></span>:null}
   </button>
   <dialog ref={dialogRef} id={`${titleId}-dialog`} aria-labelledby={titleId} className={`zion-costs-v5-dialog zion-costs-v6-dialog-${kind}`} onCancel={event=>{if(busy)event.preventDefault();}} onClose={()=>triggerRef.current?.focus()}>
     <header className="zion-costs-v5-dialog-head flex items-center justify-between gap-3"><div className="flex items-center gap-3 min-w-0"><CostIcon kind={kind}/><div><h2 id={titleId}>{title}</h2><p>{subtitle}</p></div></div><button type="button" className="zion-costs-v5-close" aria-label="Fechar detalhes" disabled={busy} onClick={()=>dialogRef.current?.close()}><CostIcon kind="close"/></button></header>
     <div className="zion-costs-v5-dialog-body space-y-3">{children}</div>
   </dialog>
 </article>;
 return <details aria-label={title} className={`zion-costs-r2-disclosure zion-costs-r2-${kind}`} open={defaultOpen || undefined}><summary><CostIcon kind={kind}/><span className="zion-costs-r2-heading"><strong>{title}</strong><small>{subtitle}</small></span><span className="zion-costs-r2-metrics">{metrics}</span><span className="zion-costs-r2-chevron" aria-hidden="true"/></summary><div className="zion-costs-r2-body">{children}</div></details>;
}
