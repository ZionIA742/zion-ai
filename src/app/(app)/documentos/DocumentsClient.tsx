"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useStoreContext } from "@/components/StoreProvider";
import { supabase } from "@/lib/supabaseBrowser";

import {
  loadDocuments,
  periodBounds,
  filterDocumentOrigin,
  type DocumentItem,
  type DocumentScope,
  type DocumentFilters,
  type DocumentOrigin,
  type DocumentSelection,
} from "./documents-client";

const originLabels: Record<DocumentOrigin,string> = {
  human: "Criado pelo humano",
  legacy: "Registro antigo",
  manual_contract_marker: "Contrato manual",
  unknown: "Origem n\u00e3o identificada",
};

const statusLabels: Record<string,string> = {
  draft: "Rascunho",
  pending_review: "Aguardando revis\u00e3o humana",
  changes_requested: "Aguardando corre\u00e7\u00e3o",
  approved: "Aprovado",
  sent: "Enviado ao cliente",
  sent_to_customer: "Enviado ao cliente",
  customer_signed: "Assinado pelo cliente",
  partially_signed: "Parcialmente assinado",
  expired: "Expirado",
  store_signed: "Assinado pela loja",
  completed: "Conclu\u00eddo",
  cancelled: "Cancelado",
  failed: "Falha no processamento",
};

export function documentStatusLabel(status: string | null): string {
  if (!status) return "Sem situa\u00e7\u00e3o definida";

  return Object.hasOwn(statusLabels,status)
    ? statusLabels[status]
    : "Situa\u00e7\u00e3o n\u00e3o identificada";
}

export function documentOriginLabel(document: DocumentItem) {
  if (document.kind === "contract") return null;

  return originLabels[document.origin];
}

const fieldClass =
  "min-w-0 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-slate-800";

const currency = new Intl.NumberFormat("pt-BR", {
  style:"currency",
  currency:"BRL",
});

const dateFormat = new Intl.DateTimeFormat("pt-BR",{
  timeZone:"America/Sao_Paulo",
  day:"2-digit",
  month:"2-digit",
  year:"numeric",
});

function PdfIndicator({document}:{document:DocumentItem}) {
  const ready=document.pdfState==="metadata_ready";

  const labels = {
    metadata_ready:"PDF registrado",
    metadata_incomplete:"PDF indispon\u00edvel",
    no_version:"Sem PDF",
    version_inconsistent:"Vers\u00e3o indispon\u00edvel",
  };

  return (
    <span className={
      ready
        ? "rounded-full bg-blue-50 px-2 py-1 text-xs text-blue-700"
        : "rounded-full bg-gray-100 px-2 py-1 text-xs text-gray-600"
    }>
      {labels[document.pdfState]}
    </span>
  );
}

const PDF_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function validPdfId(value:unknown):value is string {
  return typeof value==="string" &&
    PDF_UUID.test(value) &&
    value!=="00000000-0000-0000-0000-000000000000";
}

export function canOpenDocumentPdf(document:DocumentItem){
  return (
    (document.kind==="quote" || document.kind==="contract") &&
    validPdfId(document.id) &&
    document.pdfState==="metadata_ready" &&
    validPdfId(document.currentVersionId) &&
    document.currentVersion?.id===document.currentVersionId
  );
}

export function filterStoredDocuments(
  documents:DocumentItem[]
):DocumentItem[]{
  return documents.filter(canOpenDocumentPdf);
}

export function documentPdfRequestUrl(
  scope:DocumentScope,
  document:DocumentItem,
  browserView=false
){
  if(
    !canOpenDocumentPdf(document) ||
    !validPdfId(scope.organizationId) ||
    !validPdfId(scope.storeId) ||
    !validPdfId(scope.userId) ||
    !document.currentVersionId
  ){
    throw new Error("DOCUMENT_PDF_UNAVAILABLE");
  }

  const route=document.kind==="quote"
    ?"/api/sales-quotes/"
    :"/api/sales-contracts/";

  const versionParam=document.kind==="quote"
    ?"expectedQuoteVersionId"
    :"expectedContractVersionId";

  const params=new URLSearchParams({
    organizationId:scope.organizationId,
    storeId:scope.storeId,
    userId:scope.userId,
    [versionParam]:document.currentVersionId
  });

  if(browserView)params.set("view","1");

  return route+encodeURIComponent(document.id)+
    "/signed-pdf-url?"+params.toString();
}

export async function loadDocumentPdfLink(
  scope:DocumentScope,
  document:DocumentItem,
  fetcher:typeof fetch=fetch,
  signal?:AbortSignal
){
  signal?.throwIfAborted();

  const kind=document.kind;

  const response=await fetcher(
    documentPdfRequestUrl(scope,document),
    {
      method:"GET",
      cache:"no-store",
      credentials:"same-origin",
      signal
    }
  );

  signal?.throwIfAborted();

  if(!response.ok){
    throw new Error(
      response.status===409
        ?"DOCUMENT_PDF_STALE"
        :"DOCUMENT_PDF_UNAVAILABLE"
    );
  }

  const row=await response.json();

  signal?.throwIfAborted();

  if(
    row?.ok!==true ||
    row[kind+"Id"]!==document.id ||
    row[kind+"VersionId"]!==document.currentVersionId ||
    row.organizationId!==scope.organizationId ||
    row.storeId!==scope.storeId ||
    row.userId!==scope.userId ||
    row.mimeType!=="application/pdf" ||
    row.expiresIn!==900 ||
    typeof row.signedUrl!=="string"
  ){
    throw new Error("DOCUMENT_PDF_IDENTITY_INVALID");
  }

  const url=new URL(row.signedUrl);

  if(url.protocol!=="https:" || url.username || url.password){
    throw new Error("DOCUMENT_PDF_URL_INVALID");
  }

  const fallback=kind==="quote"?"orcamento.pdf":"contrato.pdf";

  const filename=typeof row.originalFilename==="string"
    ?row.originalFilename
      .replace(/[\\/:*?"<>|\x00-\x1f]/g,"_")
      .trim()
    :fallback;

  return {
    signedUrl:url.href,
    filename:filename.toLowerCase().endsWith(".pdf")
      ?filename
      :fallback
  };
}


function saveDocumentPdfInBrowser(
  blob:Blob,
  filename:string
){
  const objectUrl=URL.createObjectURL(blob);
  let anchor:HTMLAnchorElement|null=null;
  let clicked=false;

  try{
    anchor=window.document.createElement("a");
    anchor.href=objectUrl;
    anchor.download=filename;
    anchor.style.display="none";

    window.document.body.appendChild(anchor);

    anchor.click();
    clicked=true;

  }finally{
    anchor?.remove();

    if(clicked){
      window.setTimeout(()=>{
        URL.revokeObjectURL(objectUrl);
      },30000);
    }else{
      URL.revokeObjectURL(objectUrl);
    }
  }
}

export async function downloadDocumentPdf(
  scope:DocumentScope,
  document:DocumentItem,
  options:{
    signal:AbortSignal;
    assertScope:()=>Promise<boolean>;
    fetcher?:typeof fetch;
    save?:(blob:Blob,filename:string)=>void;
  }
){
  const {
    signal,
    assertScope,
    fetcher=fetch,
    save=saveDocumentPdfInBrowser
  }=options;

  signal.throwIfAborted();

  // Validate document identity before any request.
  documentPdfRequestUrl(scope,document);

  if(!await assertScope()){
    throw new Error("DOCUMENT_PDF_ACCESS_CHANGED");
  }

  signal.throwIfAborted();

  const link=await loadDocumentPdfLink(
    scope,document,fetcher,signal
  );

  signal.throwIfAborted();

  const response=await fetcher(link.signedUrl,{
    method:"GET",
    cache:"no-store",
    credentials:"omit",
    redirect:"error",
    referrerPolicy:"no-referrer",
    signal
  });

  signal.throwIfAborted();

  if(!response.ok || response.status!==200){
    throw new Error("DOCUMENT_PDF_DOWNLOAD_FAILED");
  }

  const blob=await response.blob();

  signal.throwIfAborted();

  const mime=blob.type
    .split(";")[0].trim().toLowerCase();

  if(blob.size<5 || mime!=="application/pdf"){
    throw new Error("DOCUMENT_PDF_CONTENT_INVALID");
  }

  const header=new Uint8Array(
    await blob.slice(0,5).arrayBuffer()
  );

  if(
    header[0]!==37 ||
    header[1]!==80 ||
    header[2]!==68 ||
    header[3]!==70 ||
    header[4]!==45
  ){
    throw new Error("DOCUMENT_PDF_CONTENT_INVALID");
  }

  signal.throwIfAborted();

  if(!await assertScope()){
    throw new Error("DOCUMENT_PDF_ACCESS_CHANGED");
  }

  signal.throwIfAborted();

  save(blob,link.filename);
}

function DocumentPdfActions({
  scope,document
}:{
  scope:DocumentScope;
  document:DocumentItem;
}){
  const available=canOpenDocumentPdf(document) &&
    validPdfId(scope.organizationId) &&
    validPdfId(scope.storeId) &&
    validPdfId(scope.userId);


  const [downloading,setDownloading]=useState(false);
  const [downloadError,setDownloadError]=useState<string|null>(null);

  const downloadOperation=useRef<AbortController|null>(null);

  useLayoutEffect(()=>{
    return ()=>{
      downloadOperation.current?.abort();
      downloadOperation.current=null;
    };
  },[]);

  async function handleDownload(){
    if(!available || downloadOperation.current){
      return;
    }

    const controller=new AbortController();

    downloadOperation.current=controller;
    setDownloading(true);
    setDownloadError(null);

    try{
      await downloadDocumentPdf(scope,document,{
        signal:controller.signal,
        assertScope:async ()=>{
          const result=await supabase.auth.getUser();

          return !result.error &&
            result.data.user?.id===scope.userId;
        }
      });

    }catch(error){

      if(!controller.signal.aborted){
        const code=error instanceof Error
          ?error.message:"";

        setDownloadError(
          code==="DOCUMENT_PDF_STALE"
            ?"O documento foi atualizado. Atualize a lista."
            :code==="DOCUMENT_PDF_ACCESS_CHANGED"
              ?"Seu contexto de acesso foi alterado."
              :"N\u00e3o foi poss\u00edvel baixar o PDF. Tente novamente."
        );
      }

    }finally{

      if(downloadOperation.current===controller){
        downloadOperation.current=null;

        if(!controller.signal.aborted){
          setDownloading(false);
        }
      }
    }
  }

  const buttonClass=
    "inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-blue-50";

  return (
    <div className="min-w-0 border-t border-gray-100 bg-gray-50/70 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        {available ? (
          <a
            href={documentPdfRequestUrl(scope,document,true)}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonClass}
          >
            <svg viewBox="0 0 24 24"
              fill="none" stroke="currentColor"
              strokeWidth="1.7"
              className="h-4 w-4 text-blue-600"
              aria-hidden="true">
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/>
              <circle cx="12" cy="12" r="3"/>
            </svg>
            Abrir PDF
          </a>
        ):(
          <>
            <button type="button" disabled
              className={buttonClass+" opacity-50"}>
              Abrir PDF
            </button>
            <span className="text-xs text-slate-500">
              {"PDF indispon\u00edvel neste documento."}
            </span>
          </>
        )}
        <button
          type="button"
          disabled={!available || downloading}
          aria-busy={downloading}
          onClick={()=>void handleDownload()}
          className={buttonClass+" disabled:opacity-50"}
        >
          <svg viewBox="0 0 24 24"
            fill="none" stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-4 w-4 text-blue-600"
            aria-hidden="true">
            <path d="M12 3v12m-5-5 5 5 5-5M5 16v4h14v-4"/>
          </svg>
          {downloading?"Baixando...":"Baixar PDF"}
        </button>
      </div>

      {downloadError?(
        <p role="alert" className="mt-2 text-xs text-red-600">
          {downloadError}
        </p>
      ):null}
    </div>
  );
}

function DocumentTable({rows,scope}:{rows:DocumentItem[];scope:DocumentScope}) {
  const [page,setPage]=useState(0);
  const [expanded,setExpanded]=useState<string|null>(null);
  const pageSize=10;
  const pageCount=Math.max(1,Math.ceil(rows.length/pageSize));
  const currentPage=Math.min(page,pageCount-1);
  const visible=rows.slice(
    currentPage*pageSize,
    (currentPage+1)*pageSize,
  );

  const columns =
    "grid min-w-0 grid-cols-1 gap-2 " +
    "sm:grid-cols-[minmax(0,2fr)_minmax(0,0.85fr)_minmax(0,1.15fr)] " +
    "sm:items-center sm:gap-4";

  if(!rows.length){
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-4 text-center text-sm text-gray-500">
        Nenhum documento encontrado.
      </div>
    );
  }

  return (
    <div className="min-w-0 rounded-2xl border border-gray-200 bg-white">
      <div className={
        columns+
        " hidden rounded-t-2xl border-b border-gray-200 bg-gray-50 px-4 py-2 "+
        "text-[11px] font-semibold uppercase tracking-wider text-gray-500 sm:grid"
      }>
        <div>Documento</div>
        <div>Valor</div>
        <div>{"Situa\u00e7\u00e3o"}</div>
      </div>

      <ul className="min-w-0 divide-y divide-gray-100">
        {visible.map(document=>{
          const rowKey=document.kind+":"+document.id;
          const isExpanded=expanded===rowKey;
          const kindLabel=document.kind==="quote"
            ?"Or\u00e7amento":"Contrato";

          const customer=document.customerName ||
            "Sem cliente informado";

          const description=[
            kindLabel,
            document.title,
            customer
          ].filter(Boolean).join(" \u00b7 ");

          const details=[
            documentOriginLabel(document),
            document.leadId?"Com lead":"Sem lead",
            document.createdAt
              ?dateFormat.format(new Date(document.createdAt))
              :null
          ].filter(Boolean).join(" \u00b7 ");

          return (
            <li
              key={rowKey}
              className="min-w-0"
            >
              <div className={columns+" px-4 py-2.5 hover:bg-gray-50"}>
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-blue-100 bg-blue-50 text-blue-600">
                  <svg viewBox="0 0 24 24"
                    fill="none" stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-5 w-5"
                    aria-hidden="true">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                    <path d="M14 2v6h6M8 13h8M8 17h6"/>
                  </svg>
                </div>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900"
                    title={document.number || undefined}>
                    {document.number || "Sem n\u00famero"}
                  </p>

                  <p className="truncate text-xs text-slate-600"
                    title={description}>
                    {description}
                  </p>

                  <p className="truncate text-[11px] text-slate-500"
                    title={details}>
                    {details}
                  </p>
                </div>
              </div>

              <div className="min-w-0 text-sm font-semibold text-slate-900">
                <span className="mr-2 text-xs font-normal text-slate-500 sm:hidden">
                  Valor
                </span>
                <span className="break-words">
                  {document.totalCents===null
                    ?"\u2014"
                    :currency.format(document.totalCents/100)}
                </span>
              </div>

              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="min-w-0 break-words text-xs text-slate-600">
                  {documentStatusLabel(document.status)}
                </span>
                <PdfIndicator document={document}/>

                <button
                  type="button"
                  aria-label={
                    isExpanded
                      ?"Recolher documento"
                      :"Expandir documento"
                  }
                  aria-expanded={isExpanded}
                  title={isExpanded?"Recolher":"Expandir"}
                  onClick={()=>setExpanded(
                    previous=>previous===rowKey?null:rowKey
                  )}
                  className="ml-auto shrink-0 rounded-md p-1.5 text-slate-500 hover:bg-gray-100"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none" stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className={
                      "h-4 w-4 transition-transform "+
                      (isExpanded?"rotate-180":"")
                    }
                    aria-hidden="true"
                  >
                    <path d="m6 9 6 6 6-6"/>
                  </svg>
                </button>
              </div>
              </div>

              {isExpanded ? (
                <DocumentPdfActions
                  key={rowKey+":"+(document.currentVersionId||"none")}
                  scope={scope}
                  document={document}
                />
              ):null}
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 px-4 py-2">
        <span className="text-xs text-slate-500">
          {"P\u00e1gina "+(currentPage+1)+" de "+pageCount+
            " \u00b7 "+rows.length+" registros"}
        </span>

        <div className="flex gap-2">
          <button
            type="button"
            className={fieldClass+" disabled:opacity-40"}
            disabled={currentPage===0}
            onClick={()=>{setExpanded(null);setPage(currentPage-1);}}
          >
            Anterior
          </button>

          <button
            type="button"
            className={fieldClass+" disabled:opacity-40"}
            disabled={currentPage+1>=pageCount}
            onClick={()=>{setExpanded(null);setPage(currentPage+1);}}
          >
            {"Pr\u00f3xima"}
          </button>
        </div>
      </div>
    </div>
  );
}

type ResultsProps = {
  organizationId:string;
  storeId:string;
  kind:DocumentSelection;
  filters:DocumentFilters;
  origin:"all"|DocumentOrigin;
};

function DocumentResults({
  organizationId,storeId,kind,filters,origin,
}:ResultsProps) {
  const [state,setState]=useState<{
    rows:DocumentItem[]|null;
    error:string|null;
    userId:string|null;
  }>({rows:null,error:null,userId:null});

  useEffect(()=>{
    const controller=new AbortController();
    let active=true;

    async function run(){
      try{
        const initial=await supabase.auth.getUser();

        if(initial.error || !initial.data.user){
          throw new Error("DOCUMENTS_ACCESS_DENIED");
        }

        const userId=initial.data.user.id;

        if(!active)return;

        const rows=await loadDocuments(
          {organizationId,storeId,userId},
          kind,
          filters,
          controller.signal,
        );

        if(!active)return;

        const final=await supabase.auth.getUser();

        if(final.error || final.data.user?.id!==userId){
          throw new Error("DOCUMENTS_ACCESS_DENIED");
        }

        if(active && !controller.signal.aborted){
          setState({rows,error:null,userId});
        }
      }catch(error){
        if(!active || controller.signal.aborted)return;

        const code=error instanceof Error?error.message:"";

        const message=
          code==="DOCUMENTS_QUERY_TOO_BROAD"
            ?"Muitos documentos encontrados. Refine os filtros."
            :code==="DOCUMENTS_ACCESS_DENIED"
              ?"N\u00e3o foi poss\u00edvel validar seu acesso."
              :code==="DOCUMENTS_INVALID_FILTER"
                ?"Pesquisa ou filtros inv\u00e1lidos."
                :"N\u00e3o foi poss\u00edvel carregar os documentos.";

        setState({rows:null,error:message,userId:null});
        controller.abort();
      }
    }

    void run();

    return ()=>{
      active=false;
      controller.abort();
    };
  },[organizationId,storeId,kind,filters]);

  if(state.error){
    return (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        {state.error}
      </div>
    );
  }

  if(state.rows===null || state.userId===null){
    return (
      <div role="status" className="rounded-xl border border-gray-200 bg-white p-8 text-center text-sm text-slate-500">
        Carregando documentos...
      </div>
    );
  }

  const rows=filterDocumentOrigin(
    filterStoredDocuments(state.rows),
    origin
  );

  return (
    <div className="min-w-0 space-y-2">
      <p className="text-xs text-slate-500" aria-live="polite">
        {rows.length+" documento(s) encontrado(s)"}
      </p>
      <DocumentTable
        key={origin+":"+state.userId}
        rows={rows}
        scope={{organizationId,storeId,userId:state.userId}}
      />
    </div>
  );
}

function ScopedDocuments({
  organizationId,storeId,
}:{organizationId:string;storeId:string}) {
  const [kind,setKind]=useState<DocumentSelection>("all");
  const [q,setQ]=useState("");
  const [linkage,setLinkage]=useState<DocumentFilters["linkage"]>("all");
  const [period,setPeriod]=useState(0);
  const [origin,setOrigin]=useState<"all"|DocumentOrigin>("all");
  const [refresh,setRefresh]=useState(0);

  const [filters,setFilters]=useState<DocumentFilters>({
    q:"",
    linkage:"all",
  });

  function apply(event:FormEvent<HTMLFormElement>){
    event.preventDefault();

    setFilters({
      q:q.trim(),
      linkage,
      ...periodBounds(period),
    });

    setRefresh(value=>value+1);
  }

  const queryKey=JSON.stringify([
    organizationId,storeId,kind,filters,refresh
  ]);

  return (
    <div className="min-w-0 space-y-3">
      <section className="min-w-0 space-y-2 rounded-xl border border-gray-200 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2" aria-label="Tipo de documento">
            {([
              ["all","Todos"],
              ["quote","Or\u00e7amentos"],
              ["contract","Contratos"],
            ] as const).map(([value,label])=>(
              <button
                key={value}
                type="button"
                aria-pressed={kind===value}
                onClick={()=>{
                  setKind(value);

                  if(value!=="quote"){
                    setOrigin("all");
                  }
                }}
                className={
                  "rounded-lg px-4 py-2 text-sm font-medium "+
                  (kind===value
                    ?"bg-blue-600 text-white"
                    :"bg-slate-100 text-slate-600 hover:bg-slate-200")
                }
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-label="Atualizar documentos"
            title="Atualizar documentos"
            className="rounded-lg p-2 text-blue-600 hover:bg-blue-50"
            onClick={()=>setRefresh(value=>value+1)}
          >
            <svg viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="1.8"
              strokeLinecap="round" strokeLinejoin="round"
              className="h-5 w-5" aria-hidden="true">
              <path d="M20 7v5h-5M4 17v-5h5"/>
              <path d="M6 8a7 7 0 0 1 12-2l2 6M4 12l2 6a7 7 0 0 0 12-2"/>
            </svg>
          </button>
        </div>

        <form onSubmit={apply}
          className={
            "grid min-w-0 gap-2 "+
            (kind==="quote"
              ?"xl:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]"
              :"xl:grid-cols-[minmax(0,3fr)_repeat(2,minmax(0,1fr))]")
          }>

          <div className="flex min-w-0 gap-2">
            <input
              aria-label="Pesquisar documentos"
              value={q}
              onChange={event=>setQ(event.target.value)}
              maxLength={100}
              placeholder={"Buscar n\u00famero, t\u00edtulo ou cliente..."}
              className={fieldClass+" w-full flex-1"}
            />

            <button type="submit"
              className="shrink-0 rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white">
              Buscar
            </button>
          </div>

          {kind==="quote" ? (
            <select aria-label="Origem"
              className={fieldClass+" w-full"}
              value={origin}
              onChange={event=>setOrigin(
                event.target.value as "all"|DocumentOrigin
              )}>
              <option value="all">Origem: todas</option>
              <option value="human">Humano</option>
              <option value="legacy">Registro antigo</option>
              <option value="unknown">{"N\u00e3o identificada"}</option>
            </select>
          ) : null}

          <select aria-label={"Per\u00edodo"}
            className={fieldClass+" w-full"}
            value={period}
            onChange={event=>{
              const next=Number(event.target.value);
              setPeriod(next);
              setFilters(current=>({
                q:current.q,
                linkage:current.linkage,
                ...periodBounds(next)
              }));
            }}>
            <option value={0}>{"Per\u00edodo: todos"}</option>
            <option value={7}>{"\u00daltimos 7 dias"}</option>
            <option value={30}>{"\u00daltimos 30 dias"}</option>
            <option value={90}>{"\u00daltimos 90 dias"}</option>
          </select>

          <select aria-label={"V\u00ednculo"}
            className={fieldClass+" w-full"}
            value={linkage}
            onChange={event=>{
              const next=event.target.value as DocumentFilters["linkage"];
              setLinkage(next);
              setFilters(current=>({...current,linkage:next}));
            }}>
            <option value="all">{"V\u00ednculo: todos"}</option>
            <option value="linked">Com lead</option>
            <option value="unlinked">Sem lead</option>
          </select>
        </form>
      </section>

      <DocumentResults
        key={queryKey}
        organizationId={organizationId}
        storeId={storeId}
        kind={kind}
        filters={filters}
        origin={kind==="quote"?origin:"all"}
      />
    </div>
  );
}

export default function DocumentsClient(){
  const {loading,error,organizationId,activeStoreId}=useStoreContext();

  if(loading && (!organizationId || !activeStoreId) && !error){
    return <p role="status" className="text-sm text-slate-500">Carregando loja...</p>;
  }

  if(error || !organizationId || !activeStoreId){
    return (
      <p role="alert" className="text-sm text-red-700">
        {"N\u00e3o foi poss\u00edvel identificar a loja autorizada."}
      </p>
    );
  }

  return (
    <ScopedDocuments
      key={organizationId+":"+activeStoreId}
      organizationId={organizationId}
      storeId={activeStoreId}
    />
  );
}
