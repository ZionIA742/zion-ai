"use client";

import type { ReactNode } from "react";

export function ComparisonIcon({name}:{name:string}) {
 const shapes: Record<string, ReactNode> = {
  store: <><path d="M3 10l2-6h14l2 6M3 10h18M5 10v10h14V10M9 20v-6h6v6"/></>,
  layers: <><path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/></>,
  commercial: <><path d="M3 20h18M6 16V9m6 7V5m6 11v-8"/></>,
  sales_ai: <><path d="M12 5v14M12 5C7 1 3 7 5 10c-4 4 0 10 4 8l3 2 3-2c4 2 8-4 4-8 2-3-2-9-7-5Z"/></>,
  assistant_ai: <><rect x="4" y="7" width="16" height="13" rx="3"/><path d="M12 7V3M9 12h.01M15 12h.01M9 16h6"/></>,
  whatsapp: <><path d="M20 11a8 8 0 0 1-12 7l-5 2 2-5A8 8 0 1 1 20 11Z"/><path d="M8 8c0 4 3 7 7 7"/></>,
  operational: <><path d="M4 12h4l3-7 3 14 3-7h3"/></>,
  diagnostics: <><path d="M3 12h5l2-6 4 12 2-6h5"/></>,
  costs: <><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M21 10h-6v4h6M16 12h.01"/></>,
  chart: <><path d="M3 19h18M4 16l5-5 4 3 7-9"/></>,
  chevron: <><path d="m6 9 6 6 6-6"/></>,
  plus: <><path d="M12 5v14M5 12h14"/></>,
 };
 return <svg className="zc-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shapes[name] ?? shapes.layers}</svg>;
}
export function ComparisonTile({name}:{name:string}) {return <span className="zc-tile"><ComparisonIcon name={name}/></span>;}
