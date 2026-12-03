"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

export function CatalogIcon({ kind, className = "h-5 w-5 shrink-0" }: { kind: string; className?: string }) {
  const paths: Record<string, string> = {
    pool: "M3 7h18M5 7v5M9 7v5M2 16c2-2 4-2 6 0s4 2 6 0 4-2 8 0M2 20c2-2 4-2 6 0s4 2 6 0 4-2 8 0",
    box: "M12 2 3 7v10l9 5 9-5V7L12 2ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5",
    flask: "M9 3h6M10 3v7l-6 9a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2l-6-9V3M7 16h10",
    layers: "M12 3 2 8l10 5 10-5-10-5ZM2 12l10 5 10-5M2 16l10 5 10-5",
    edit: "M4 20l4-1L20 7l-3-3L5 16l-1 4ZM14 7l3 3",
    close: "m6 6 12 12M18 6 6 18",
    back: "m12 5-7 7 7 7M5 12h15",
    info: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20ZM12 11v6M12 7h.01",
    photo: "M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM7 8h.01M3 17l5-5 4 4 4-6 5 6",
    ruler: "M3 15 15 3l6 6L9 21l-6-6ZM7 11l3 3M11 7l3 3M15 3l3 3",
    money: "M12 2v20M17 6H9a4 4 0 0 0 0 8h6a4 4 0 0 1 0 8H5",
  };
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[kind] || paths.box} /></svg>;
}

export function catalogCategoryIcon(label: string) {
  const key = label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return /piscina/.test(key) ? "pool" : /quimic/.test(key) ? "flask" : /acessor/.test(key) ? "layers" : "box";
}

export function catalogChipTone(value: unknown): string {
  const key = String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  if (/^(ativa|ativo|disponivel|em estoque|estoque disponivel)$/.test(key)) return "positive";
  if (/^(inativa|inativo|indisponivel|sem estoque|estoque indisponivel|esgotado|esgotada)$/.test(key)) return "negative";
  if (/^(estoque nao informado|estoque nao controlado|nao informado|sob consulta)$/.test(key)) return "neutral";
  const count = /^estoque:\s*(\d+)$/.exec(key);
  if (count) return Number(count[1]) > 0 ? "positive" : "negative";
  return "neutral";
}

export function CatalogDrawer({ title, category, editing, onDismiss, editAction, summary, notice, children }: {
  title: string; category: string; editing: boolean; onDismiss: () => void; editAction: ReactNode; summary: ReactNode; notice: ReactNode; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  return (
    <dialog ref={ref} data-zion-catalog-drawer aria-labelledby={id} onCancel={(event) => { event.preventDefault(); if (!editing) onDismiss(); }}>
      <div data-zion-catalog-drawer-frame>
        <header data-zion-catalog-drawer-header>
          <span data-zion-catalog-drawer-icon><CatalogIcon kind={catalogCategoryIcon(category)} className="h-6 w-6" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-blue-100">{editing ? "Edi\u00e7\u00e3o" : "Cat\u00e1logo"} {"\u203A"} {category}</p>
            <h2 id={id} className="mt-1 break-words text-lg font-semibold text-white">{title}</h2>
          </div>
          {!editing && <button type="button" data-zion-catalog-close onClick={onDismiss} aria-label="Fechar detalhes"><CatalogIcon kind="close" /></button>}
        </header>
        <div data-zion-catalog-drawer-scroll>
          {notice}
          {!editing && <div data-zion-catalog-summary>{summary}<div data-zion-catalog-header-action>{editAction}</div></div>}
          {children}
        </div>
      </div>
    </dialog>
  );
}

// The existing photo viewer is retained inside a second native top-layer dialog.
// Its original close, navigation and photo handlers are not replaced.
export function CatalogPhotoLayer({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} data-zion-catalog-photo-layer aria-label="Visualiza\u00e7\u00e3o de fotografia" onCancel={(event) => event.preventDefault()}>{children}</dialog>;
}

export function CatalogVisualStyles() {
  return <style>{`
[data-zion-catalog-page] { --catalog-navy:linear-gradient(90deg,#061632,#0B315D,#174C85); --catalog-border:#d5dfed; --catalog-canvas:#f4f7fb; min-width:0; }
[data-zion-catalog-page] [data-catalog-title] {display:flex;align-items:center;gap:10px;color:#0c1730;font-size:22px;font-weight:700;letter-spacing:-.025em;}
[data-zion-catalog-page] [data-catalog-title] > svg { width:38px;height:38px;padding:8px;border-radius:11px;background:#e8f0fb;color:#0563e8; }
[data-zion-catalog-page] [data-catalog-filters] {border-color:var(--catalog-border);box-shadow:0 2px 8px rgba(15,35,65,.055);}
[data-zion-catalog-page] [data-catalog-list] {border:1px solid var(--catalog-border);border-radius:15px;box-shadow:0 4px 16px rgba(15,35,65,.065);}
[data-zion-catalog-page] [data-catalog-table-head] {background:var(--catalog-navy);color:white;border-color:transparent;padding-block:13px;}
[data-zion-catalog-page] [data-catalog-table-head] > * {color:inherit;}
[data-zion-catalog-page] [data-catalog-table-row] {min-width:0;padding-block:12px;}
[data-zion-catalog-page] [data-catalog-table-row]:hover {background:#f3f7fd;}
[data-zion-catalog-page] [data-catalog-table-row] img {border:1px solid #e0e8f2;border-radius:9px;background:white;object-fit:contain;}
[data-zion-catalog-page] [data-catalog-table-row] button {min-width:0;}
[data-zion-catalog-page] [data-catalog-table-head], [data-zion-catalog-page] [data-catalog-table-row] {grid-template-columns:minmax(0,1fr);}
@media(min-width:1024px) {
  [data-zion-catalog-page] [data-catalog-table-head], [data-zion-catalog-page] [data-catalog-table-row] {grid-template-columns:minmax(0,1.5fr) minmax(0,.8fr) minmax(0,.75fr) minmax(0,1fr) 148px;gap:12px;}
}
[data-zion-catalog-page] [data-catalog-table-row] > * {min-width:0;overflow-wrap:anywhere;}
[data-zion-catalog-page] [data-catalog-price] {color:#073b66;font-weight:700;font-variant-numeric:tabular-nums;}
[data-zion-catalog-page] [data-catalog-chip] {display:inline-flex;max-width:100%;white-space:normal;align-items:center;line-height:1.25;border:1px solid #dce2eb;background:#f1f4f8;color:#475569;}
[data-zion-catalog-page] [data-catalog-chip="positive"] {background:#e7f8ed;color:#166534;border-color:#b8e4c6;}
[data-zion-catalog-page] [data-catalog-chip="negative"] {background:#fff0ef;color:#b91c1c;border-color:#fecaca;}
[data-zion-catalog-page] button[data-catalog-primary]:not(:disabled), [data-zion-catalog-page] button.bg-black.text-white:not(:disabled) {background:var(--catalog-navy)!important;color:white;border-radius:9px;box-shadow:0 2px 6px rgba(15,35,65,.12);}
[data-zion-catalog-page] button[data-catalog-primary]:disabled {background:#a6b2c2!important;color:white;}
[data-zion-catalog-page] input[type="file"]:not(:disabled)::file-selector-button {background:var(--catalog-navy)!important;color:white;border-radius:8px;}
[data-zion-catalog-page] button[data-catalog-edit] {display:inline-flex;align-items:center;justify-content:center;gap:5px;border:1px solid #cedbec;background:#fff;color:#073b66;border-radius:8px;white-space:nowrap;overflow-wrap:normal;word-break:normal;flex-shrink:0;min-width:96px;min-height:38px;padding-inline:10px;}
[data-zion-catalog-page] [data-catalog-table-row] > :last-child {flex-wrap:nowrap;gap:6px;}
[data-zion-catalog-page] [data-catalog-table-row] > :last-child > button {flex-shrink:0;white-space:nowrap;overflow-wrap:normal;}
[data-zion-catalog-page] [data-catalog-table-row] > :last-child > button:not([data-catalog-edit]) {min-width:34px;min-height:36px;}
[data-zion-catalog-page] button[data-catalog-edit]:not(:disabled):hover {background:#e8f0fb;}
[data-zion-catalog-page] input:not([type="checkbox"]):not([type="radio"]):focus-visible, [data-zion-catalog-page] select:focus-visible, [data-zion-catalog-page] textarea:focus-visible {outline:2px solid #0563e8;outline-offset:1px;}
[data-zion-catalog-drawer] {position:fixed;inset:8px 8px 8px auto;margin:0;width:min(1100px,70vw,calc(100vw - 16px));height:calc(100dvh - 16px);max-width:none;max-height:none;padding:0;border:0;background:transparent;overflow:visible;color:#0c1730;}
[data-zion-catalog-drawer]::backdrop {background:rgba(12,23,48,.38);}
[data-zion-catalog-drawer-frame] {height:100%;display:flex;flex-direction:column;background:white;border:1px solid #d5dfed;border-radius:17px;box-shadow:0 18px 64px rgba(12,23,48,.24);overflow:hidden;}
[data-zion-catalog-drawer-header] {display:flex;align-items:center;gap:12px;padding:18px 20px;background:linear-gradient(90deg,#061632,#0B315D,#174C85);color:white;flex-shrink:0;}
[data-zion-catalog-drawer-icon] {display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.15);border-radius:11px;width:44px;height:44px;flex-shrink:0;}
[data-zion-catalog-close] {display:flex;align-items:center;justify-content:center;width:38px;height:38px;flex-shrink:0;border-radius:9px;border:1px solid rgba(255,255,255,.28);color:white;background:rgba(255,255,255,.08);}
[data-zion-catalog-close]:focus-visible {outline:2px solid white;outline-offset:2px;}
[data-zion-catalog-drawer-scroll] {flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;background:#fff;}
[data-zion-catalog-drawer-scroll] > [data-catalog-detail-body] {padding:18px 20px 22px;border-top:0;}
[data-zion-catalog-summary] {display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:14px 20px;background:#f4f7fb;border-bottom:1px solid #dce5f1;}
[data-zion-catalog-summary] [data-catalog-price] {color:#073b66;font-weight:700;}
[data-zion-catalog-summary] > [data-zion-catalog-header-action] {margin-left:auto;}
[data-zion-catalog-header-action] button[data-catalog-edit] {background:linear-gradient(90deg,#061632,#0B315D,#174C85);color:#fff;min-height:38px;padding-inline:13px;}
[data-zion-catalog-drawer] [data-catalog-characteristic] {border:1px solid #dce5f1;background:linear-gradient(135deg,#fff,#f1f5fb);padding:11px 13px;}
[data-zion-catalog-drawer] [data-catalog-characteristic] > div:last-child {font-weight:600;color:#0c1730;}
[data-zion-catalog-drawer] [data-catalog-section-title] {display:flex;align-items:center;gap:8px;color:#073b66;font-weight:700;}
[data-zion-catalog-drawer] [data-catalog-section-title] > svg {color:#0563e8;}
[data-zion-catalog-drawer] [data-catalog-edit-form] {border:1px solid #dce5f1;background:#f5f8fc;}
[data-zion-catalog-drawer] [data-catalog-form-actions] {position:sticky;bottom:0;background:#f5f8fc;padding-block:10px;border-top:1px solid #dce5f1;z-index:2;}
[data-zion-catalog-drawer] [data-catalog-photo-grid] {grid-template-columns:repeat(auto-fill,minmax(min(145px,100%),1fr));}
[data-zion-catalog-drawer] [data-catalog-photo-card] {border-color:#dce5f1;background:#f5f8fc;box-shadow:0 2px 6px rgba(15,35,65,.06);}
[data-zion-catalog-drawer] [data-catalog-photo-card] img {object-fit:contain;background:white;}
[data-zion-catalog-drawer] [data-catalog-notices] {padding:12px 20px 0;}
[data-zion-catalog-drawer] [data-catalog-notices]:empty {display:none;}
[data-zion-catalog-photo-layer] {position:fixed;inset:0;margin:0;border:0;padding:0;width:100vw;height:100dvh;max-width:none;max-height:none;background:transparent;overflow:visible;}
[data-zion-catalog-photo-layer]::backdrop {background:transparent;}
@media(max-width:900px) { [data-zion-catalog-drawer] {width:calc(100vw - 16px);} }
@media(max-width:640px) { [data-zion-catalog-drawer] {inset:0;width:100vw;height:100dvh;} [data-zion-catalog-drawer-frame] {border-radius:0;} [data-zion-catalog-drawer-header] {padding:14px;} [data-zion-catalog-drawer-scroll] > [data-catalog-detail-body] {padding:14px;} }
`}</style>;
}
