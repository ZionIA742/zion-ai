import { withBackendDiagnosticRoute } from "../../../../lib/server/zion-admin-diagnostic-backend-next";
import { createClient } from "@supabase/supabase-js";
import { resolveZionAdminApiAccess } from "@/lib/server/zion-admin-api-access";
import {
  createZionAdminApiDeniedResponse,
  createZionAdminApiJsonResponse,
} from "@/lib/server/zion-admin-api-response";
import {
  buildMonthlyFinancialHistory,
  buildAccumulatedFinancialHistory,
} from "@/lib/server/zion-admin-financial-history";

export const dynamic = "force-dynamic";

function historyCalendar(request?: Request) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());

  const year = Number(
    parts.find((part) => part.type === "year")?.value,
  );
  const month = Number(
    parts.find((part) => part.type === "month")?.value,
  );

  if (!Number.isInteger(year) || !Number.isInteger(month)) {
    throw new Error("FINANCIAL_HISTORY_CLOCK_UNAVAILABLE");
  }

  const currentMonth = new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
  const requested = request ? new URL(request.url).searchParams.get("year") : null;
  if (requested !== null && requested !== "current" &&
      (!/^20\d{2}$/.test(requested) || Number(requested) < 2026 || Number(requested) > year)) {
    return null;
  }
  const selectedYear = requested === null ? null : requested === "current" ? year : Number(requested);
  const months = selectedYear === null ? Array.from({ length: 12 }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1 - index, 1));
    return date.toISOString().slice(0, 10);
  }) : Array.from({ length: selectedYear === year ? month : 12 }, (_, index) => {
    const last = selectedYear === year ? month : 12;
    return new Date(Date.UTC(selectedYear, last - 1 - index, 1)).toISOString().slice(0, 10);
  });
  return { months, currentMonth, selectedYear };

}

 async function zionBackendOriginalGET(request?: Request) {
  const access = await resolveZionAdminApiAccess();

  if (!access.ok) {
    return createZionAdminApiDeniedResponse(access);
  }

  if (!access.resolution.capabilities.includes("manage_accounts")) {
    return createZionAdminApiJsonResponse(
      { error: "Historico financeiro nao autorizado." },
      403,
    );
  }

  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!url || !key) {
      throw new Error("FINANCIAL_HISTORY_SERVICE_UNAVAILABLE");
    }

    const db = createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const calendar = historyCalendar(request);
    if (!calendar) return createZionAdminApiJsonResponse({ error: "Ano inválido para o histórico financeiro." }, 400);
    const { months, currentMonth, selectedYear } = calendar;

    const [
      preclosures,
      preclosureAudits,
      revenues,
      revenueAudits,
    ] = await Promise.all([
      db.from("zion_admin_monthly_preclosures")
        .select("month,revision,source_snapshot,pending_sources")
        .in("month", months),

      db.from("zion_admin_monthly_preclosure_audit")
        .select("month,revision")
        .in("month", months),

      db.from("zion_admin_monthly_manual_revenue")
        .select("month,amount_brl_cents,revision,updated_at")
        .in("month", months),

      db.from("zion_admin_monthly_manual_revenue_audit")
        .select("month,revision,amount_brl_cents")
        .in("month", months),
    ]);

    if (
      preclosures.error ||
      preclosureAudits.error ||
      revenues.error ||
      revenueAudits.error
    ) {
      throw new Error("FINANCIAL_HISTORY_READ_FAILED");
    }

    const history = buildMonthlyFinancialHistory({
      months,
      preclosures: preclosures.data,
      preclosureAudits: preclosureAudits.data,
      revenues: revenues.data,
      revenueAudits: revenueAudits.data,
    });

    const accumulated = buildAccumulatedFinancialHistory(history);

    return createZionAdminApiJsonResponse({
      ok: true,
      timezone: "America/Sao_Paulo",
      definitiveFinancialCloseAvailable: false,
      history,
      accumulated,
      currentMonth,
      selectedYear,
    }, 200);
  } catch {
    return createZionAdminApiJsonResponse({
      error: "Historico financeiro indisponivel. Nenhum valor foi presumido.",
    }, 503);
  }
}

const zionBackendObservedGET = withBackendDiagnosticRoute(
  "/api/zion-admin/financial-history",
  "GET",
  (_zionRequest?: Request) => zionBackendOriginalGET(_zionRequest),
);

export async function GET(request: Request) {
  return zionBackendObservedGET(request);
}
