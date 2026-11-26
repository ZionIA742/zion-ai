import {
  readDocumentPdfRequest,
  documentPdfBrowserResponse,
  matchesDocumentPdfScope,
  isDocumentPdfUuid,
} from "@/lib/server/document-pdf-scope";
import { resolveStoreApiAccess } from "@/lib/server/store-api-access";
import { withBackendDiagnosticRoute } from "../../../../../lib/server/zion-admin-diagnostic-backend-next";
import { NextResponse } from "next/server";
import {
  QuoteAccessError,
  resolveAuthorizedExistingQuote,
} from "@/lib/server/sales-quotes/quote-auth";
import type { SalesQuoteVersionRow } from "@/lib/server/sales-quotes/types";

const SIGNED_URL_EXPIRATION_SECONDS = 60 * 15;

function buildJsonResponse(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

async function zionBackendOriginalGET(
  _request: Request,
  context: { params: Promise<{ quoteId: string }> }
) {
  try {
    const { quoteId: rawQuoteId } = await context.params;
    const quoteId = String(rawQuoteId || "").trim();

    if (!quoteId) {
      return buildJsonResponse(
        {
          ok: false,
          error: "INVALID_QUOTE_ID",
          message: "Quote ID nao informado.",
        },
        400
      );
    }

    const documentRequest = readDocumentPdfRequest(
      _request, "expectedQuoteVersionId",
    );

    if (
      documentRequest.mode === "invalid" ||
      (documentRequest.mode === "strict" && !isDocumentPdfUuid(quoteId))
    ) {
      return buildJsonResponse({
        ok: false,
        error: "INVALID_DOCUMENT_PDF_REQUEST",
        message: "Identidade do documento invalida.",
      }, 400);
    }

    const expectedScope = documentRequest.mode === "strict"
      ? documentRequest.scope
      : null;

    if (expectedScope) {
      const access = await resolveStoreApiAccess({ requirement: "active" });

      if (!access.ok) {
        return buildJsonResponse(access.payload, access.httpStatus);
      }

      if (!matchesDocumentPdfScope(expectedScope, access)) {
        return buildJsonResponse({
          ok: false,
          error: "DOCUMENT_PDF_SCOPE_MISMATCH",
          message: "Documento fora do contexto autorizado.",
        }, 403);
      }
    }

    const scope = await resolveAuthorizedExistingQuote(quoteId);

    if (expectedScope && (
      scope.user.id !== expectedScope.userId ||
      scope.organizationId !== expectedScope.organizationId ||
      scope.store.id !== expectedScope.storeId ||
      scope.store.organization_id !== expectedScope.organizationId ||
      scope.quote.id !== quoteId ||
      scope.quote.organization_id !== expectedScope.organizationId ||
      scope.quote.store_id !== expectedScope.storeId
    )) {
      return buildJsonResponse({
        ok: false,
        error: "DOCUMENT_PDF_SCOPE_MISMATCH",
        message: "Documento fora do contexto autorizado.",
      }, 403);
    }
    const currentVersionId = String(scope.quote.current_version_id || "").trim();

    const expectedVersions = new URL(_request.url)
      .searchParams.getAll("expectedQuoteVersionId");

    if (
      expectedVersions.length > 1 ||
      (expectedVersions.length === 1 &&
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(expectedVersions[0]))
    ) {
      return buildJsonResponse({
        ok: false,
        error: "INVALID_EXPECTED_QUOTE_VERSION",
        message: "Identidade da versao do PDF invalida.",
      }, 400);
    }

    if (
      expectedVersions.length === 1 &&
      currentVersionId.toLowerCase() !== expectedVersions[0].toLowerCase()
    ) {
      return buildJsonResponse({
        ok: false,
        error: "QUOTE_VERSION_STALE",
        message: "O orcamento possui outra versao atual. Abra a versao vigente.",
      }, 409);
    }

    if (!currentVersionId) {
      return buildJsonResponse(
        {
          ok: false,
          error: "QUOTE_WITHOUT_CURRENT_VERSION",
          message: "O orcamento ainda nao possui PDF gerado na versao atual.",
        },
        404
      );
    }

    const { data: version, error: versionError } = await scope.supabase
      .from("sales_quote_versions")
      .select(
        "id, quote_id, organization_id, store_id, version_number, status, store_file_id, storage_bucket, storage_path, original_filename, mime_type, size_bytes, quote_snapshot, created_at, sent_at"
      )
      .eq("id", currentVersionId)
      .eq("quote_id", scope.quote.id)
      .eq("organization_id", scope.organizationId)
      .eq("store_id", scope.store.id)
      .maybeSingle<SalesQuoteVersionRow>();

    if (versionError) {
      return buildJsonResponse(
        {
          ok: false,
          error: "LOAD_QUOTE_VERSION_FAILED",
          message: versionError.message,
        },
        500
      );
    }

    if (!version) {
      return buildJsonResponse(
        {
          ok: false,
          error: "QUOTE_VERSION_NOT_FOUND",
          message: "A versao atual do orcamento nao foi encontrada.",
        },
        404
      );
    }

    if (documentRequest.mode === "strict" && (
      version.id !== documentRequest.versionId ||
      version.quote_id !== quoteId ||
      version.organization_id !== documentRequest.scope.organizationId ||
      version.store_id !== documentRequest.scope.storeId ||
      version.mime_type !== "application/pdf"
    )) {
      return buildJsonResponse({
        ok: false,
        error: "DOCUMENT_PDF_IDENTITY_INVALID",
        message: "Nao foi possivel validar o PDF selecionado.",
      }, 409);
    }

    const storageBucket = String(version.storage_bucket || "").trim();
    const storagePath = String(version.storage_path || "").trim();

    if (!storageBucket || !storagePath) {
      return buildJsonResponse(
        {
          ok: false,
          error: "QUOTE_PDF_STORAGE_MISSING",
          message: "A versao atual do orcamento nao possui arquivo PDF valido para abrir.",
        },
        422
      );
    }

    const { data: signedData, error: signedError } = await scope.supabase.storage
      .from(storageBucket)
      .createSignedUrl(storagePath, SIGNED_URL_EXPIRATION_SECONDS);

    if (signedError || !signedData?.signedUrl) {
      return buildJsonResponse(
        {
          ok: false,
          error: "SIGNED_URL_GENERATION_FAILED",
          message:
            signedError?.message || "Nao foi possivel gerar o link temporario deste PDF.",
        },
        500
      );
    }

    return buildJsonResponse({
      ok: true,
      quoteId: scope.quote.id,
      quoteVersionId: version.id,
      ...(expectedScope ? {
        organizationId: expectedScope.organizationId,
        storeId: expectedScope.storeId,
        userId: expectedScope.userId,
      } : {}),
      signedUrl: signedData.signedUrl,
      originalFilename: version.original_filename || null,
      mimeType: version.mime_type || "application/pdf",
      expiresIn: SIGNED_URL_EXPIRATION_SECONDS,
    });
  } catch (error: unknown) {
    if (error instanceof QuoteAccessError) {
      return buildJsonResponse(
        {
          ok: false,
          error: error.code,
          message: error.message,
        },
        error.status
      );
    }

    return buildJsonResponse(
      {
        ok: false,
        error: "SIGNED_QUOTE_PDF_URL_FAILED",
        message:
          error instanceof Error ? error.message : "Erro interno ao abrir o PDF do orcamento.",
      },
      500
    );
  }
}

const zionBackendObservedGET = withBackendDiagnosticRoute(
  "/api/sales-quotes/[quoteId]/signed-pdf-url",
  "GET",
  zionBackendOriginalGET,
);

export async function GET(_request: Request, context: { params: Promise<{ quoteId: string }> }) {
  return documentPdfBrowserResponse(
    _request, await zionBackendObservedGET(_request, context)
  );
}
