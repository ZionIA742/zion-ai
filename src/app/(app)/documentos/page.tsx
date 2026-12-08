import DocumentsClient from "./DocumentsClient";

export default function DocumentsPage() {
  return (
    <div data-zion-documents-page="true" className="min-w-0 space-y-3">
      <style>{`body:has([data-zion-documents-page]) a[href="/documentos"]::before { display:none !important; }
body:has([data-zion-documents-page]) a[href="/documentos"] > :is(span,div)[class*="absolute"][class*="left-0"][class*="bg-"] { display:none !important; }
body:has([data-zion-documents-page]) header h1 { display:flex; align-items:center; gap:9px; }
body:has([data-zion-documents-page]) header h1::before { content:""; display:inline-block; flex:none; width:22px; height:22px; background:currentColor; mask:url('data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22black%22 stroke-width=%221.8%22 stroke-linejoin=%22round%22%3E%3Cpath d=%22M3 19V5a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v2M3 19l3-9h15a1 1 0 0 1 1 1.3l-3 7A2 2 0 0 1 17 20H5a2 2 0 0 1-2-1Z%22/%3E%3C/svg%3E') center/contain no-repeat; }`}</style>
      <h1 className="sr-only">Central de Documentos</h1>
      <DocumentsClient/>
    </div>
  );
}
