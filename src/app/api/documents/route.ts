import { withBackendDiagnosticRoute } from "@/lib/server/zion-admin-diagnostic-backend-next";
import { createDocumentsListGetHandler } from "./route-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withBackendDiagnosticRoute(
  "/api/documents",
  "GET",
  createDocumentsListGetHandler(),
);
