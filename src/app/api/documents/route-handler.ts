import { resolveStoreApiAccess } from "@/lib/server/store-api-access";
import { createServiceSupabaseClient } from "@/lib/server/store-contract-templates/template-management";

import {
  assertHumanQuoteEditEligibility,
  HumanQuoteEditProvenanceError,
} from "@/lib/server/sales-quotes/human-quote-edit-provenance";
import type { SalesQuoteRow } from "@/lib/server/sales-quotes/types";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_PARAMS = new Set([
  "organizationId",
  "storeId",
  "userId",
  "kind",
  "limit",
  "offset",
  "q",
  "linkage",
  "from",
  "before",
]);

function uuid(value: unknown): value is string {
  return typeof value === "string" &&
    UUID_PATTERN.test(value) &&
    value !== "00000000-0000-0000-0000-000000000000";
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) &&
    typeof value === "object" &&
    !Array.isArray(value);
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function failure(status: number, error: string, message: string) {
  return json({ ok: false, error, message }, status);
}

function parseInteger(
  value: string | null,
  fallback: number,
  minimum: number,
  maximum: number,
): number | null {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value)) return null;

  const result = Number(value);

  return Number.isSafeInteger(result) &&
    result >= minimum &&
    result <= maximum
    ? result
    : null;
}

function parseSearch(value: string | null): string | null {
  const search = (value ?? "").trim();

  if (search.length > 100) return null;

  if (
    search &&
    !/^[\p{L}\p{M}\p{N} .'\u2019\/&-]+$/u.test(search)
  ) {
    return null;
  }

  return search;
}

function isCanonicalInstant(value: string): boolean {
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  ) {
    return false;
  }

  const date = new Date(value);

  return Number.isFinite(date.getTime()) &&
    date.toISOString() === value;
}

function readOrigin(
  kind: "quote" | "contract",
  metadata: unknown,
) {
  if (!record(metadata)) {
    return { origin: "unknown", humanEditEligible: false };
  }

  if (kind === "quote") {
    try {
      const eligibility = assertHumanQuoteEditEligibility({
        metadata: metadata as SalesQuoteRow["metadata"],
      });

      return {
        origin: eligibility.creationActorUserId
          ? "human"
          : "legacy",
        humanEditEligible: true,
      };
    } catch (error) {
      if (!(error instanceof HumanQuoteEditProvenanceError)) {
        throw error;
      }

      return { origin: "unknown", humanEditEligible: false };
    }
  }

  const manualMarker =
    metadata.source === "responsible_text_draft" &&
    metadata.created_via === "create_sales_contract_manual_by_system";

  return {
    origin: manualMarker ? "manual_contract_marker" : "unknown",
    humanEditEligible: false,
  };
}

function describeVersion(
  document: { id: string; currentVersionId: string | null },
  version: Record<string, unknown> | undefined,
  ownerColumn: string,
) {
  if (!document.currentVersionId) {
    return { pdfState: "no_version", currentVersion: null };
  }

  if (
    !version ||
    version.id !== document.currentVersionId ||
    version[ownerColumn] !== document.id
  ) {
    return {
      pdfState: "version_inconsistent",
      currentVersion: null,
    };
  }

  const metadataReady =
    version.mime_type === "application/pdf" &&
    typeof version.storage_bucket === "string" &&
    version.storage_bucket.trim().length > 0 &&
    typeof version.storage_path === "string" &&
    version.storage_path.trim().length > 0;

  return {
    pdfState: metadataReady
      ? "metadata_ready"
      : "metadata_incomplete",
    currentVersion: {
      id: document.currentVersionId,
      versionNumber:
        typeof version.version_number === "number" &&
        Number.isSafeInteger(version.version_number) &&
        version.version_number > 0
          ? version.version_number
          : null,
      sizeBytes:
        typeof version.size_bytes === "number" &&
        Number.isSafeInteger(version.size_bytes) &&
        version.size_bytes > 0
          ? version.size_bytes
          : null,
    },
  };
}

type Dependencies = {
  resolveAccess: typeof resolveStoreApiAccess;
  createServiceClient: typeof createServiceSupabaseClient;
};

export function createDocumentsListGetHandler(
  deps: Partial<Dependencies> = {},
) {
  const resolveAccess = deps.resolveAccess ?? resolveStoreApiAccess;

  const createServiceClient =
    deps.createServiceClient ?? createServiceSupabaseClient;

  return async function GET(request: Request) {
    try {
      const access = await resolveAccess({ requirement: "active" });

      if (!access.ok) {
        return json(access.payload, access.httpStatus);
      }

      const params = new URL(request.url).searchParams;

      for (const key of params.keys()) {
        if (!ALLOWED_PARAMS.has(key) ||
            params.getAll(key).length !== 1) {
          return failure(400, "INVALID_DOCUMENTS_QUERY",
            "Parametros de consulta invalidos.");
        }
      }

      const organizationId = params.get("organizationId");
      const storeId = params.get("storeId");
      const userId = params.get("userId");
      const kind = params.get("kind");

      if (!uuid(organizationId) ||
          !uuid(storeId) ||
          !uuid(userId) ||
          (kind !== "quote" && kind !== "contract")) {
        return failure(400, "INVALID_DOCUMENTS_SCOPE",
          "Contexto de documentos invalido.");
      }

      if (organizationId !== access.organizationId ||
          storeId !== access.storeId ||
          userId !== access.sessionUserId) {
        return failure(403, "DOCUMENTS_SCOPE_MISMATCH",
          "O contexto informado nao esta autorizado.");
      }

      const limit = parseInteger(params.get("limit"), 40, 1, 100);

      const offset = parseInteger(
        params.get("offset"),
        0,
        0,
        Number.MAX_SAFE_INTEGER - 100,
      );

      if (limit === null || offset === null) {
        return failure(400, "INVALID_DOCUMENTS_PAGINATION",
          "Paginacao invalida.");
      }

      const search = parseSearch(params.get("q"));
      const linkage = params.get("linkage") ?? "all";
      const from = params.get("from");
      const before = params.get("before");

      if (
        search === null ||
        !["all", "linked", "unlinked"].includes(linkage) ||
        (from !== null && !isCanonicalInstant(from)) ||
        (before !== null && !isCanonicalInstant(before)) ||
        (from !== null && before !== null && from >= before)
      ) {
        return failure(
          400,
          "INVALID_DOCUMENTS_FILTER",
          "Filtros de documentos invalidos."
        );
      }

      const table = kind === "quote"
        ? "sales_quotes"
        : "sales_contracts";

      const numberColumn = kind === "quote"
        ? "quote_number"
        : "contract_number";

      const supabase = createServiceClient();

      let query = supabase
        .from(table)
        .select(
          "id,organization_id,store_id,lead_id,current_version_id," +
          "title,status,created_at,metadata,customer_name,total_cents," + numberColumn
        )
        .eq("organization_id", access.organizationId)
        .eq("store_id", access.storeId);

      if (search) {
        const pattern = '"' + "%" + search + "%" + '"';

        query = query.or([
          numberColumn + ".ilike." + pattern,
          "title.ilike." + pattern,
          "customer_name.ilike." + pattern,
        ].join(","));
      }

      if (linkage === "linked") {
        query = query.not("lead_id", "is", null);
      }

      if (linkage === "unlinked") {
        query = query.is("lead_id", null);
      }

      if (from !== null) {
        query = query.gte("created_at", from);
      }

      if (before !== null) {
        query = query.lt("created_at", before);
      }

      const { data, error } = await query
        .order("created_at", {
          ascending: false,
          nullsFirst: false,
        })
        .order("id", { ascending: false })
        .range(offset, offset + limit);

      if (error || !Array.isArray(data) || data.length > limit + 1) {
        return failure(500, "DOCUMENTS_LOAD_FAILED",
          "Nao foi possivel carregar os documentos.");
      }

      const rows: unknown[] = data;
      const seen = new Set<string>();

      const documents = [];

      for (const row of rows) {
        if (!record(row) ||
            !uuid(row.id) ||
            row.organization_id !== access.organizationId ||
            row.store_id !== access.storeId ||
            (row.lead_id !== null && !uuid(row.lead_id)) ||
            (row.current_version_id !== null &&
              !uuid(row.current_version_id)) ||
            seen.has(row.id)) {
          return failure(500, "DOCUMENTS_INTEGRITY_FAILED",
            "Nao foi possivel validar os documentos.");
        }

        seen.add(row.id);

        documents.push({
          kind,
          id: row.id,
          number: optionalText(row[numberColumn]),
          title: optionalText(row.title),
          customerName: optionalText(row.customer_name),
          totalCents:
            typeof row.total_cents === "number" &&
            Number.isSafeInteger(row.total_cents)
              ? row.total_cents
              : null,
          status: optionalText(row.status),
          createdAt: optionalText(row.created_at),
          leadId: row.lead_id,
          currentVersionId: row.current_version_id,
          ...readOrigin(kind, row.metadata),
        });
      }

      const hasMore = documents.length > limit;
      const pageDocuments = documents.slice(0, limit);

      const versionIds = Array.from(new Set(
        pageDocuments
          .map(document => document.currentVersionId)
          .filter((id): id is string => id !== null),
      ));

      const ownerColumn = kind === "quote"
        ? "quote_id"
        : "contract_id";

      const versions = new Map<string, Record<string, unknown>>();

      if (versionIds.length > 0) {
        const versionTable = kind === "quote"
          ? "sales_quote_versions"
          : "sales_contract_versions";

        const { data: versionRows, error: versionError } =
          await supabase
            .from(versionTable)
            .select(
              "id,organization_id,store_id,version_number," +
              "mime_type,size_bytes,storage_bucket,storage_path," +
              ownerColumn
            )
            .eq("organization_id", access.organizationId)
            .eq("store_id", access.storeId)
            .in("id", versionIds);

        if (versionError || !Array.isArray(versionRows)) {
          return failure(
            500,
            "DOCUMENT_VERSIONS_LOAD_FAILED",
            "Nao foi possivel carregar as versoes dos documentos."
          );
        }

        for (const candidate of versionRows as unknown[]) {
          if (
            !record(candidate) ||
            !uuid(candidate.id) ||
            !versionIds.includes(candidate.id) ||
            candidate.organization_id !== access.organizationId ||
            candidate.store_id !== access.storeId ||
            !uuid(candidate[ownerColumn]) ||
            versions.has(candidate.id)
          ) {
            return failure(
              500,
              "DOCUMENT_VERSIONS_INTEGRITY_FAILED",
              "Nao foi possivel validar as versoes dos documentos."
            );
          }

          versions.set(candidate.id, candidate);
        }
      }

      const enrichedDocuments = pageDocuments.map(document => ({
        ...document,
        ...describeVersion(
          document,
          document.currentVersionId
            ? versions.get(document.currentVersionId)
            : undefined,
          ownerColumn,
        ),
      }));

      return json({
        ok: true,
        organizationId: access.organizationId,
        storeId: access.storeId,
        userId: access.sessionUserId,
        kind,
        documents: enrichedDocuments,
        pagination: {
          limit,
          offset,
          hasMore,
          nextOffset: hasMore ? offset + limit : null,
        },
      });

    } catch {
      return failure(500, "DOCUMENTS_LOAD_FAILED",
        "Nao foi possivel carregar os documentos.");
    }
  };
}
