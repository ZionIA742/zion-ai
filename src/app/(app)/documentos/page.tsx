import DocumentsClient from "./DocumentsClient";

export default function DocumentsPage() {
  return (
    <div className="min-w-0 space-y-3">
      <section>
        <h1 className="text-xl font-bold text-slate-900">
          Central de Documentos
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          {"Or\u00e7amentos e contratos gerados pelo ZION."}
        </p>
      </section>

      <DocumentsClient/>
    </div>
  );
}
