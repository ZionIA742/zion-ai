export type DocumentPdfScope = {
  organizationId: string;
  storeId: string;
  userId: string;
};

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isDocumentPdfUuid(value: unknown): value is string {
  return typeof value === "string" &&
    UUID.test(value) &&
    value !== "00000000-0000-0000-0000-000000000000";
}

export function readDocumentPdfRequest(
  request: Request,
  expectedVersionParam: string,
) {
  const params = new URL(request.url).searchParams;

  const scopeKeys = ["organizationId", "storeId", "userId"];

  if (!params.has("view") && !scopeKeys.some(key => params.has(key))) {
    return { mode: "legacy" as const };
  }

  const allowed = new Set([
    ...scopeKeys, expectedVersionParam, "view"
  ]);

  if (params.has("view") && params.get("view") !== "1") {
    return { mode: "invalid" as const };
  }

  for (const key of params.keys()) {
    if (!allowed.has(key) || params.getAll(key).length !== 1) {
      return { mode: "invalid" as const };
    }
  }

  const organizationId = params.get("organizationId");
  const storeId = params.get("storeId");
  const userId = params.get("userId");
  const versionId = params.get(expectedVersionParam);

  if (
    !isDocumentPdfUuid(organizationId) ||
    !isDocumentPdfUuid(storeId) ||
    !isDocumentPdfUuid(userId) ||
    !isDocumentPdfUuid(versionId)
  ) {
    return { mode: "invalid" as const };
  }

  return {
    mode: "strict" as const,
    scope: { organizationId, storeId, userId },
    versionId,
  };
}

export function matchesDocumentPdfScope(
  expected: DocumentPdfScope,
  actual: {
    organizationId: string;
    storeId: string;
    sessionUserId: string;
  },
) {
  return expected.organizationId === actual.organizationId &&
    expected.storeId === actual.storeId &&
    expected.userId === actual.sessionUserId;
}


export async function documentPdfBrowserResponse(
  request: Request,
  response: Response,
): Promise<Response> {
  const params = new URL(request.url).searchParams;

  if (!params.has("view")) return response;

  const headers = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  };

  if (response.ok && params.get("view") === "1") {
    try {
      const body = await response.json();

      if (
        body?.ok === true &&
        body.mimeType === "application/pdf" &&
        body.expiresIn === 900 &&
        typeof body.signedUrl === "string"
      ) {
        const url = new URL(body.signedUrl);

        if (
          url.protocol === "https:" &&
          !url.username &&
          !url.password
        ) {
          return new Response(null, {
            status: 303,
            headers: { ...headers, Location: url.href },
          });
        }
      }
    } catch {
      // Never expose invalid temporary URLs.
    }
  }

  const message = response.status === 409
    ? "Atualize a lista de documentos e tente novamente."
    : "N\u00e3o foi poss\u00edvel abrir este PDF. Volte ao ZION e tente novamente.";

  return new Response(
    '<!doctype html><html lang="pt-BR">'+
    '<head><meta charset="utf-8"><title>ZION - PDF</title></head>'+
    '<body><h2>ZION</h2><p>'+message+'</p>'+
    '<p>Voc\u00ea pode fechar esta aba.</p></body></html>',
    {
      status: response.status >= 400 && response.status <= 599
        ? response.status
        : 502,
      headers: {
        ...headers,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      },
    }
  );
}
