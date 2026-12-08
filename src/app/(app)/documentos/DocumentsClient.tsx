"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useStoreContext } from "@/components/StoreProvider";
import { supabase } from "@/lib/supabaseBrowser";

import {
  loadDocuments,
  periodBounds,
  filterDocumentOrigin,
  responsibleDeliveryPresentation,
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

function statusTone(status: string | null): string {
  switch(status) {
    case "approved": case "customer_signed": case "store_signed": case "completed":
      return "border-transparent bg-[#DCFCE7] text-[#166534]";
    case "sent": case "sent_to_customer":
      return "border-transparent bg-[#DCE9FC] text-[#0756BF]";
    case "pending_review": case "changes_requested": case "partially_signed":
      return "border-transparent bg-[#FFF0D1] text-[#92400E]";
    case "expired": case "cancelled": case "failed":
      return "border-transparent bg-[#FEE2E2] text-[#B91C1C]";
    default: return "border-transparent bg-[#E8EDF5] text-[#475569]";
  }
}

export function documentPageNumbers(currentPage: number, pageCount: number): (number | string)[] {
  if (pageCount <= 7) return Array.from({length:pageCount},(_,i)=>i);
  const start=Math.max(1,Math.min(currentPage-1,pageCount-6));
  const end=Math.min(pageCount-2,start+4);
  const result:(number|string)[]=[0];
  if(start>1)result.push("before");
  for(let i=start;i<=end;i++)result.push(i);
  if(end<pageCount-2)result.push("after");
  result.push(pageCount-1);
  return result;
}

type DocumentSummary={key:string;all:number|null;quote:number|null;contract:number|null};
export function summarizeVisibleDocuments(key:string,kind:DocumentSelection,rows:DocumentItem[]):DocumentSummary {
  return {
    key,
    all:kind==="all"?rows.length:null,
    quote:kind==="contract"?null:rows.filter(row=>row.kind==="quote").length,
    contract:kind==="quote"?null:rows.filter(row=>row.kind==="contract").length,
  };
}

function DocumentVisualIcon({kind}:{kind:"all"|"quote"|"contract"|"search"|"calendar"|"tag"}){
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0" aria-hidden="true">
    {kind==="all"?<><path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/></>:kind==="quote"?<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h6"/></>:kind==="contract"?<><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M10 14l1-4 8-8 3 3-8 8-4 1Z"/></>:kind==="search"?<><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></>:kind==="calendar"?<><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18"/></>:<><path d="M3 3h8l10 10-8 8L3 11z"/><circle cx="8" cy="8" r="1"/></>}
  </svg>;
}

export function documentOriginLabel(document: DocumentItem) {
  if (document.kind === "contract") return null;

  return originLabels[document.origin];
}

const fieldClass =
  "min-w-0 rounded-lg border border-[#D4DEED] bg-white px-3 py-2 text-sm text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600";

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

function DocumentStatusIcon({status}:{status:string|null}){
  const good=["approved","customer_signed","store_signed","completed"].includes(status||"");
  const sent=["sent","sent_to_customer"].includes(status||"");
  const bad=["expired","cancelled","failed"].includes(status||"");
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {sent?<path d="m22 2-7 20-4-9-9-4 20-7ZM11 13 22 2"/>:<><circle cx="12" cy="12" r="9"/>{good?<path d="m8 12 3 3 5-6"/>:bad?<path d="m9 9 6 6m0-6-6 6"/>:<path d="M12 7v5l3 2"/>}</>}
  </svg>;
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
    <div className="mx-3 mb-2 min-w-0 rounded-xl bg-[linear-gradient(90deg,#DDE8FA_0%,#E5EDFC_100%)] px-3 py-2">
      <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1.1fr)_minmax(0,1.25fr)_minmax(0,1.45fr)] xl:items-stretch [&>section]:col-span-full">
        {available ? (
          <a
            href={documentPdfRequestUrl(scope,document,true)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-10 min-w-0 w-full items-center justify-center gap-1.5 [&_svg]:shrink-0 rounded-lg border border-white/80 bg-[linear-gradient(145deg,#FFFFFF_0%,#EEF3FB_100%)] px-2 py-2 text-xs font-semibold text-[#0C1730] shadow-[0_2px_5px_#193C6820] transition-colors hover:border-blue-400 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 text-center"
           data-zion-document-action="view" title="Visualizar PDF" aria-label="Visualizar PDF"><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg><span>Visualizar PDF</span><span className="sr-only">Abrir PDF</span></a>
        ):(
          <>
            <button type="button" disabled
              className="inline-flex min-h-10 min-w-0 w-full items-center justify-center gap-1.5 [&_svg]:shrink-0 rounded-lg border border-white/80 bg-[linear-gradient(145deg,#FFFFFF_0%,#EEF3FB_100%)] px-2 py-2 text-xs font-semibold text-[#0C1730] shadow-[0_2px_5px_#193C6820] transition-colors hover:border-blue-400 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 text-center" data-zion-document-action="view" title="Visualizar PDF indisponível" aria-label="Visualizar PDF indisponível"><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg><span>Visualizar PDF</span><span className="sr-only">Abrir PDF</span></button>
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
          className="inline-flex min-h-10 min-w-0 w-full items-center justify-center gap-1.5 [&_svg]:shrink-0 rounded-lg border border-white/80 bg-[linear-gradient(145deg,#FFFFFF_0%,#EEF3FB_100%)] px-2 py-2 text-xs font-semibold text-[#0C1730] shadow-[0_2px_5px_#193C6820] transition-colors hover:border-blue-400 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 text-center"
         data-zion-document-action="download" title="Baixar PDF" aria-label="Baixar PDF"><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></svg><span>{downloading?"Baixando...":"Baixar PDF"}</span></button>
        {available?(
      <div className="grid min-w-0 grid-cols-1 gap-2 sm:col-span-2 sm:grid-cols-3 xl:col-span-3 xl:[grid-template-columns:subgrid] xl:items-stretch" role="group" aria-label="Enviar documento">
        <button type="button" data-zion-document-action="lead"
          aria-label="Enviar para um lead do CRM" title="Envio ainda indisponível"
          disabled
          className="inline-flex min-h-10 min-w-0 w-full items-center justify-center gap-1.5 [&_svg]:shrink-0 rounded-lg border border-white/80 bg-[linear-gradient(145deg,#FFFFFF_0%,#EEF3FB_100%)] px-2 py-2 text-xs font-semibold text-[#0C1730] shadow-[0_2px_5px_#193C6820] transition-colors hover:border-blue-400 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 text-center">
          <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="7" r="3.5"/><path d="M2 21v-2a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v2M17 4a3.5 3.5 0 0 1 0 7M18 14a5 5 0 0 1 4 5v2"/></svg>
          <span className="sr-only">Enviar para um lead do CRM</span>
        <span aria-hidden="true">Enviar para lead</span></button>
          <button type="button" data-zion-document-action="responsible"
          aria-label="Enviar ao responsável pela Assistente" title="Envio ainda indisponível"
          disabled
          className="inline-flex min-h-10 min-w-0 w-full items-center justify-center gap-1.5 [&_svg]:shrink-0 rounded-lg border border-white/80 bg-[linear-gradient(145deg,#FFFFFF_0%,#EEF3FB_100%)] px-2 py-2 text-xs font-semibold text-[#0C1730] shadow-[0_2px_5px_#193C6820] transition-colors hover:border-blue-400 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 text-center">
          <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="7" width="16" height="13" rx="4"/><path d="M12 3v4M2 12v4m20-4v4M9 12h.01M15 12h.01M9 16h6"/></svg>
          <span className="sr-only">Responsavel da loja</span>
        <span aria-hidden="true">Enviar ao responsável</span></button>
          <button type="button" data-zion-document-action="phone"
          aria-label="Enviar para outro número" title="Envio ainda indisponível"
          disabled
          className="inline-flex min-h-10 min-w-0 w-full items-center justify-center gap-1.5 [&_svg]:shrink-0 rounded-lg border border-white/80 bg-[linear-gradient(145deg,#FFFFFF_0%,#EEF3FB_100%)] px-2 py-2 text-xs font-semibold text-[#0C1730] shadow-[0_2px_5px_#193C6820] transition-colors hover:border-blue-400 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 text-center">
          <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12.04 2a9.9 9.9 0 0 0-8.58 14.84L2 22l5.3-1.39A10 10 0 1 0 12.04 2Zm0 18a8 8 0 0 1-4.08-1.12l-.3-.18-2.91.76.78-2.83-.19-.31A8 8 0 1 1 12.04 20Zm4.4-6.02c-.24-.12-1.44-.71-1.66-.79-.22-.08-.38-.12-.54.12-.16.24-.63.79-.77.95-.14.16-.28.18-.52.06-.24-.12-1.02-.37-1.94-1.19-.72-.64-1.2-1.43-1.34-1.67-.14-.24-.02-.37.1-.49.11-.11.24-.28.36-.42.12-.14.16-.24.24-.4.08-.16.04-.3-.02-.42-.06-.12-.54-1.31-.74-1.79-.2-.47-.4-.4-.54-.41h-.46c-.16 0-.42.06-.64.3-.22.24-.84.82-.84 2 0 1.19.86 2.33.98 2.49.12.16 1.69 2.58 4.1 3.62.57.25 1.02.4 1.37.51.58.18 1.1.15 1.52.09.46-.07 1.44-.59 1.64-1.16.2-.57.2-1.05.14-1.15-.06-.1-.22-.16-.46-.28Z"/></svg>
          <span className="sr-only">Enviar para outro número</span>
        <span aria-hidden="true">Enviar para outro número</span></button>
      </div>
        ):null}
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
  const [pageSize,setPageSize]=useState(10);
  const pageCount=Math.max(1,Math.ceil(rows.length/pageSize));
  const currentPage=Math.min(page,pageCount-1);
  const visible=rows.slice(
    currentPage*pageSize,
    (currentPage+1)*pageSize,
  );

  const columns =
    "grid min-w-0 grid-cols-1 gap-2 " +
    "lg:grid-cols-[minmax(0,2fr)_minmax(0,0.9fr)_minmax(0,1.35fr)_minmax(0,1.1fr)_40px] " +
    "lg:items-center lg:gap-3";

  if(!rows.length){
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-4 text-center text-sm text-gray-500">
        Nenhum documento encontrado.
      </div>
    );
  }

  return (
    <div className="min-w-0 rounded-2xl border border-[#D4DEED] bg-[#F8FAFD] shadow-[0_2px_7px_#193C6815]">
      <div className={
        columns+
        " hidden rounded-t-2xl bg-[linear-gradient(90deg,#061B43_0%,#084079_52%,#071C43_100%)] px-4 py-3 "+
        "text-sm font-semibold text-white lg:grid"
      }>
        <div className="lg:pl-[56px]">Documento</div>
        <div className="lg:text-center">Valor</div>
        <div className="lg:text-center">{"Situa\u00e7\u00e3o"}</div>
        <div className="lg:text-center">Envio responsável</div>
        <div className="w-10" aria-hidden="true"/>
      </div>

      <ul className="min-w-0 divide-y divide-[#DCE5F1]">
        {visible.map(document=>{
          const rowKey=document.kind+":"+document.id;
          const responsibleDelivery=responsibleDeliveryPresentation(document.responsibleDeliveryStatus);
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
              className={"min-w-0 "+(isExpanded?"bg-[#F0F5FC]":"bg-[#F8FAFD]")}
            >
              <div className={columns+" px-4 py-2 hover:bg-[#F0F5FC]"}>
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#E2ECFC] text-[#0563E8] [&_svg]:h-6 [&_svg]:w-6">
                  <DocumentVisualIcon kind={document.kind}/>
                </div>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-bold leading-5 text-[#0C1730]"
                    title={document.number || undefined}>
                    {document.number || "Sem n\u00famero"}
                  </p>

                  <p className="truncate text-[12px] leading-4 text-[#263B58]"
                    title={description}>
                    {description}
                  </p>

                  <p className="truncate text-[11px] leading-4 text-[#475569]"
                    title={details}>
                    {details}
                  </p>
                </div>
              </div>

              <div className="min-w-0 text-[15px] font-bold text-[#0C1730] lg:text-center">
                <span className="mr-2 text-xs font-normal text-slate-500 lg:hidden">
                  Valor
                </span>
                <span className="break-words">
                  {document.totalCents===null
                    ?"\u2014"
                    :currency.format(document.totalCents/100)}
                </span>
              </div>

              <div className="flex min-w-0 flex-wrap items-center gap-1.5 lg:justify-center">
                <span className="mr-1 text-xs text-slate-500 lg:hidden">Situação</span>
                <span className={"inline-flex min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold "+statusTone(document.status)}>
                  <DocumentStatusIcon status={document.status}/>
                  <span className="min-w-0 break-words text-center">{documentStatusLabel(document.status)}</span>
                </span>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-1.5 lg:justify-center">
                <span className="text-xs text-slate-500 lg:hidden">Envio responsável</span>
                <span title={responsibleDelivery.title} className={"inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium " + responsibleDelivery.tone}>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d={responsibleDelivery.path}/></svg>
                  {responsibleDelivery.label}
                </span>
              </div>
              <div className="flex justify-end">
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
                  className="ml-auto inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#D4DEED] bg-[#F8FAFD] text-[#0C1730] shadow-sm hover:bg-blue-50 focus-visible:outline focus-visible:outline-blue-600"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none" stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className={
                      "h-5 w-5 transition-transform "+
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

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-b-2xl border-t border-[#D4DEED] bg-[#F8FAFD] px-4 py-3 shadow-[0_-2px_6px_#193C680A]">
        <span className="text-xs text-slate-600">
          Exibindo {currentPage*pageSize+1} a {Math.min((currentPage+1)*pageSize,rows.length)} de {rows.length} documentos
        </span>
        <nav aria-label="Paginação dos documentos" className="flex flex-wrap items-center gap-1.5">
          <button type="button" aria-label="Página anterior" title="Anterior" className={fieldClass+" disabled:opacity-40"} disabled={currentPage===0} onClick={()=>{setExpanded(null);setPage(currentPage-1);}}>‹</button>
          {documentPageNumbers(currentPage,pageCount).map(item=>typeof item==="number"?(
            <button key={item} type="button" aria-label={"Página "+(item+1)} aria-current={currentPage===item?"page":undefined} onClick={()=>{setExpanded(null);setPage(item);}} className={"h-9 min-w-9 rounded-lg border px-2 text-sm font-semibold "+(currentPage===item?"bg-[linear-gradient(90deg,#061632_0%,#0B315D_50%,#174C85_100%)] border-[#0B315D] text-white":"border-[#D4DEED] bg-white text-[#0C1730] hover:bg-blue-50")}>
              {item+1}
            </button>
          ):<span key={item} className="px-1 text-slate-500" aria-hidden="true">…</span>)}
          <button type="button" aria-label="Próxima página" title="Próxima" className={fieldClass+" disabled:opacity-40"} disabled={currentPage+1>=pageCount} onClick={()=>{setExpanded(null);setPage(currentPage+1);}}>›</button>
        </nav>
        <label className="flex items-center gap-2 text-xs text-slate-600">Itens por página:
          <select className={fieldClass} value={pageSize} onChange={event=>{const next=Number(event.target.value);if([5,10,20,50].includes(next)){setExpanded(null);setPage(0);setPageSize(next);}}}>
            <option value={5}>5</option><option value={10}>10</option><option value={20}>20</option><option value={50}>50</option>
          </select>
        </label>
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
  summaryKey:string;
  onSummary:(summary:DocumentSummary)=>void;
};

function DocumentResults({
  organizationId,storeId,kind,filters,origin,summaryKey,onSummary,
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

  useEffect(()=>{
    if(state.rows!==null && state.userId!==null && !state.error){
      onSummary(summarizeVisibleDocuments(summaryKey,kind,filterDocumentOrigin(filterStoredDocuments(state.rows),origin)));
    }
  },[state,summaryKey,kind,origin,onSummary]);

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
      <p className="sr-only" aria-live="polite">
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
  const [summary,setSummary]=useState<DocumentSummary|null>(null);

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

  const summaryKey=JSON.stringify([queryKey,origin]);
  const shown=summary?.key===summaryKey?summary:null;

  return (
    <div className="min-w-0 space-y-3">
      <section className="min-w-0 space-y-3">
        <div>
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3" aria-label="Tipo de documento">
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
                  "relative isolate flex min-w-0 items-center gap-3 overflow-hidden rounded-xl border px-4 py-3 text-left shadow-[0_3px_7px_#193C6818] transition-colors focus-visible:outline focus-visible:outline-blue-600 "+
                  (kind===value
                    ?"border-[#0B315D] bg-[linear-gradient(115deg,#061632_0%,#0A3E80_55%,#0563E8_100%)] text-white"
                    :"border-[#D4DEED] bg-[linear-gradient(145deg,#FFFFFF_0%,#F0F4FA_100%)] text-[#0C1730] hover:bg-[#F0F5FC]")
                }
              >
                {kind===value?<svg aria-hidden="true" viewBox="0 0 300 75" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 -z-10 h-full w-full"><path d="M120 75C200 75 215 15 300 18V75Z" fill="#1677FF" opacity=".25"/><path d="M165 75C230 75 260 35 300 38V75Z" fill="#0872FA" opacity=".18"/></svg>:null}
                <span className={"inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl [&_svg]:h-7 [&_svg]:w-7 "+(kind===value?"bg-white/15 text-white":"bg-[#E8F0FC] text-[#0C1730]")}><DocumentVisualIcon kind={value}/></span>
                <span className="min-w-0"><span className="block text-base font-bold leading-5">{label}</span><span className={"block text-[13px] "+(kind===value?"text-blue-100":"text-[#475569]")}>{shown?.[value]!=null?shown[value]+" documentos":"— documentos"}</span></span>
              </button>
            ))}
          </div>


        </div>

        <form onSubmit={apply}
          className={
            "grid min-w-0 items-center gap-2 rounded-xl border border-[#D4DEED] bg-[linear-gradient(145deg,#FFFFFF_0%,#F2F6FC_100%)] p-2 shadow-sm "+
            (kind==="quote"
              ?"xl:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))_auto]"
              :"xl:grid-cols-[minmax(0,3fr)_repeat(2,minmax(0,1fr))_auto]")
          }>

          <div className="flex min-w-0 items-center gap-2">
            <div className="relative min-w-0 flex-1">
            <input
              aria-label="Pesquisar documentos"
              value={q}
              onChange={event=>setQ(event.target.value)}
              maxLength={100}
              placeholder={"Buscar n\u00famero, t\u00edtulo ou cliente..."}
              className={fieldClass+" h-10 w-full pl-10"}
            />
            <button type="submit" aria-label="Buscar documentos" title="Buscar documentos"
              className="absolute left-1 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-[#0563E8] hover:bg-blue-50 focus-visible:outline focus-visible:outline-blue-600">
              <DocumentVisualIcon kind="search"/>
            </button></div>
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

          <div className="relative min-w-0"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#073B66]"><DocumentVisualIcon kind="calendar"/></span>
          <select aria-label={"Per\u00edodo"}
            className={fieldClass+" h-10 w-full pl-10"}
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
          </div>

          <div className="relative min-w-0"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#073B66]"><DocumentVisualIcon kind="tag"/></span>
          <select aria-label={"V\u00ednculo"}
            className={fieldClass+" h-10 w-full pl-10"}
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
          </div>

          <button
            type="button"
            aria-label="Atualizar documentos"
            title="Atualizar documentos"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#D4DEED] bg-white text-blue-600 shadow-sm hover:bg-blue-50 focus-visible:outline focus-visible:outline-blue-600"
            onClick={()=>setRefresh(value=>value+1)}
          >
            <svg viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="1.8"
              strokeLinecap="round" strokeLinejoin="round"
              className="h-5 w-5" aria-hidden="true">
              <path d="M20 11a8 8 0 1 0-2.3 6M20 4v7h-7"/>
            </svg>
          </button>
        </form>
      </section>

      <DocumentResults
        key={queryKey}
        organizationId={organizationId}
        storeId={storeId}
        kind={kind}
        filters={filters}
        origin={kind==="quote"?origin:"all"}
        summaryKey={summaryKey}
        onSummary={setSummary}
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
