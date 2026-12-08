export type DocumentKind = "quote" | "contract";
export type DocumentSelection = "all" | DocumentKind;

export type DocumentOrigin =
  | "human"
  | "legacy"
  | "manual_contract_marker"
  | "unknown";

export type PdfState =
  | "metadata_ready"
  | "metadata_incomplete"
  | "no_version"
  | "version_inconsistent";

export type DocumentScope = {
  organizationId: string;
  storeId: string;
  userId: string;
};

export type DocumentFilters = {
  q: string;
  linkage: "all" | "linked" | "unlinked";
  from?: string;
  before?: string;
};

export type ResponsibleDeliveryStatus = "sent" | "not_sent" | "processing" | "failed" | "unknown";

export function responsibleDeliveryPresentation(status: ResponsibleDeliveryStatus | undefined) {
  switch (status) {
    case "sent": return { label: "Enviado", title: "Envio ao responsável aceito pelo transporte; não comprova entrega ou leitura.", tone: "bg-[#E7F8EE] text-[#15803D]", path: "m8 12 3 3 5-6" };
    case "not_sent": return { label: "Não enviado", title: "Operação registrada bloqueada, sem aceitação comprovada no histórico consultado.", tone: "bg-[#E8EDF5] text-[#475569]", path: "M8 12h8" };
    case "processing": return { label: "Em processamento", title: "Operação registrada ou iniciada; aceitação ainda não comprovada.", tone: "bg-[#E7EFFD] text-[#073B66]", path: "M12 7v5l3 2" };
    case "failed": return { label: "Falha no envio", title: "Falha registrada; sem aceitação comprovada no histórico consultado.", tone: "bg-[#FDECEC] text-[#B91C1C]", path: "m9 9 6 6m0-6-6 6" };
    default: return { label: "Não confirmado", title: "Histórico ausente, incompleto, indisponível ou incerto; não comprova ausência de envio.", tone: "bg-[#FFF0D5] text-[#B45309]", path: "M12 7v5m0 4h.01" };
  }
}

export type DocumentItem = {
  kind: DocumentKind;
  id: string;
  number: string | null;
  title: string | null;
  customerName: string | null;
  totalCents: number | null;
  status: string | null;
  createdAt: string | null;
  leadId: string | null;
  currentVersionId: string | null;
  origin: DocumentOrigin;
  humanEditEligible: boolean;
  pdfState: PdfState;
  responsibleDeliveryStatus?: ResponsibleDeliveryStatus;
  currentVersion: {
    id: string;
    versionNumber: number | null;
    sizeBytes: number | null;
  } | null;
};

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PAGE_SIZE = 100;
const MAX_PAGES_PER_KIND = 20;

function object(value: unknown): value is Record<string, unknown> {
  return !!value &&
    typeof value === "object" &&
    !Array.isArray(value);
}

function uuid(value: unknown): value is string {
  return typeof value === "string" &&
    UUID.test(value) &&
    value !== "00000000-0000-0000-0000-000000000000";
}

function nullableText(value: unknown) {
  return value === null || typeof value === "string";
}

function nullableUuid(value: unknown) {
  return value === null || uuid(value);
}

function nullableInteger(value: unknown) {
  return value === null ||
    (typeof value === "number" && Number.isSafeInteger(value));
}

export function periodBounds(
  days: number,
  now = new Date(),
): Pick<DocumentFilters, "from" | "before"> {
  if (days === 0) return {};

  if (![7, 30, 90].includes(days)) {
    throw new Error("INVALID_PERIOD");
  }

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const read = (type: string) =>
    Number(parts.find(part => part.type === type)?.value);

  const year = read("year");
  const month = read("month");
  const day = read("day");

  return {
    from: new Date(
      Date.UTC(year, month - 1, day - days + 1, 3)
    ).toISOString(),
    before: new Date(
      Date.UTC(year, month - 1, day + 1, 3)
    ).toISOString(),
  };
}

export function documentListUrl(
  scope: DocumentScope,
  kind: DocumentKind,
  filters: DocumentFilters,
  offset: number,
) {
  const params = new URLSearchParams({
    organizationId: scope.organizationId,
    storeId: scope.storeId,
    userId: scope.userId,
    kind,
    q: filters.q,
    linkage: filters.linkage,
    limit: String(PAGE_SIZE),
    offset: String(offset),
  });

  if (filters.from) params.set("from", filters.from);
  if (filters.before) params.set("before", filters.before);

  return "/api/documents?" + params.toString();
}

function isDocument(
  row: unknown,
  kind: DocumentKind,
): row is DocumentItem {
  if (
    !object(row) ||
    row.kind !== kind ||
    !uuid(row.id) ||
    !nullableUuid(row.leadId) ||
    !nullableUuid(row.currentVersionId) ||
    !nullableInteger(row.totalCents) ||
    ![
      row.number,
      row.title,
      row.customerName,
      row.status,
      row.createdAt,
    ].every(nullableText) ||
    (typeof row.createdAt === "string" &&
      !Number.isFinite(Date.parse(row.createdAt))) ||
    !["human","legacy","manual_contract_marker","unknown"]
      .includes(String(row.origin)) ||
    typeof row.humanEditEligible !== "boolean" ||
    (row.responsibleDeliveryStatus !== undefined &&
      !["sent", "not_sent", "processing", "failed", "unknown"].includes(row.responsibleDeliveryStatus as string)) ||
    !["metadata_ready","metadata_incomplete",
      "no_version","version_inconsistent"]
      .includes(String(row.pdfState))
  ) {
    return false;
  }

  if (
    row.pdfState === "metadata_ready" ||
    row.pdfState === "metadata_incomplete"
  ) {
    return object(row.currentVersion) &&
      uuid(row.currentVersion.id) &&
      row.currentVersion.id === row.currentVersionId &&
      nullableInteger(row.currentVersion.versionNumber) &&
      nullableInteger(row.currentVersion.sizeBytes);
  }

  return row.currentVersion === null &&
    (row.pdfState === "no_version"
      ? row.currentVersionId === null
      : uuid(row.currentVersionId));
}

async function loadKind(
  scope: DocumentScope,
  kind: DocumentKind,
  filters: DocumentFilters,
  signal: AbortSignal,
  fetcher: typeof fetch,
): Promise<DocumentItem[]> {
  const rows: DocumentItem[] = [];
  const seen = new Set<string>();
  let offset = 0;

  for (let page = 0; page < MAX_PAGES_PER_KIND; page++) {
    signal.throwIfAborted();

    const response = await fetcher(
      documentListUrl(scope, kind, filters, offset),
      {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
        signal,
      },
    );

    if (!response.ok) {
      if ([401,403,409].includes(response.status)) {
        throw new Error("DOCUMENTS_ACCESS_DENIED");
      }

      if (response.status === 400) {
        throw new Error("DOCUMENTS_INVALID_FILTER");
      }

      throw new Error("DOCUMENTS_LOAD_FAILED");
    }

    const body: unknown = await response.json();

    signal.throwIfAborted();

    if (
      !object(body) ||
      body.ok !== true ||
      body.organizationId !== scope.organizationId ||
      body.storeId !== scope.storeId ||
      body.userId !== scope.userId ||
      body.kind !== kind ||
      !Array.isArray(body.documents) ||
      body.documents.length > PAGE_SIZE ||
      !object(body.pagination) ||
      body.pagination.limit !== PAGE_SIZE ||
      body.pagination.offset !== offset ||
      typeof body.pagination.hasMore !== "boolean"
    ) {
      throw new Error("DOCUMENTS_RESPONSE_INVALID");
    }

    for (const row of body.documents) {
      if (!isDocument(row, kind) || seen.has(row.id)) {
        throw new Error("DOCUMENTS_RESPONSE_INVALID");
      }

      seen.add(row.id);
      rows.push(row);
    }

    if (!body.pagination.hasMore) {
      if (body.pagination.nextOffset !== null) {
        throw new Error("DOCUMENTS_RESPONSE_INVALID");
      }

      return rows;
    }

    if (
      body.documents.length !== PAGE_SIZE ||
      body.pagination.nextOffset !== offset + PAGE_SIZE
    ) {
      throw new Error("DOCUMENTS_RESPONSE_INVALID");
    }

    offset += PAGE_SIZE;
  }

  throw new Error("DOCUMENTS_QUERY_TOO_BROAD");
}

export async function loadDocuments(
  scope: DocumentScope,
  selection: DocumentSelection,
  filters: DocumentFilters,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<DocumentItem[]> {
  const kinds: DocumentKind[] =
    selection === "all" ? ["quote","contract"] : [selection];

  const groups = await Promise.all(
    kinds.map(kind =>
      loadKind(scope,kind,filters,signal,fetcher)
    ),
  );

  signal.throwIfAborted();

  return groups.flat().sort((a,b) => {
    const timeA = a.createdAt
      ? Date.parse(a.createdAt)
      : -Infinity;

    const timeB = b.createdAt
      ? Date.parse(b.createdAt)
      : -Infinity;

    if (timeA !== timeB) return timeA > timeB ? -1 : 1;

    return (b.kind+":"+b.id).localeCompare(a.kind+":"+a.id);
  });
}

export function filterDocumentOrigin(
  documents: DocumentItem[],
  origin: "all" | DocumentOrigin,
) {
  return origin === "all"
    ? documents
    : documents.filter(document => document.origin === origin);
}
