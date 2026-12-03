export type MiddlewareAuthState =
  | "authenticated"
  | "anonymous"
  | "unavailable";

export type MiddlewarePolicyDecision =
  | { action: "next"; destination: null }
  | {
      action: "redirect";
      destination: string;
      preserveRedirectTo: boolean;
    };

const PUBLIC_PATHS = new Set([
  "/login",
  "/branding/zion-sacred-circuit-desktop.webp",
  "/branding/zion-sacred-circuit-mobile.webp",
  "/auth/callback",
  "/auth/reset-password",
  "/auth/set-initial-password",
  "/account/access-blocked",
  "/account/access-unavailable",
  "/zion-admin/login",
  "/privacy-policy",
  "/terms-of-service",
  "/data-deletion",
  "/api/webhooks/whatsapp",
  "/api/cron/assistant-operational-tasks",
  "/api/cron/assistant-panel-whatsapp-sync",
  "/api/cron/assistant-reports",
  "/api/cron/whatsapp-process-all",
  "/api/cron/zion-admin-openai-costs",
  "/api/cron/zion-admin-monthly-preclosure",
]);

export const KNOWN_PUBLIC_MIDDLEWARE_PATHS = Array.from(PUBLIC_PATHS);

const NEXT: MiddlewarePolicyDecision = {
  action: "next",
  destination: null,
};

function redirect(
  destination: string,
  preserveRedirectTo: boolean,
): MiddlewarePolicyDecision {
  return {
    action: "redirect",
    destination,
    preserveRedirectTo,
  };
}

export function normalizeMiddlewarePathname(pathname: string): string {
  const trimmed = pathname.trim();
  const normalized = trimmed.replace(/\/+$/, "");
  return normalized.length > 0 ? normalized : "/";
}

function isPublicPath(pathname: string): boolean {
  return (
    PUBLIC_PATHS.has(pathname) ||
    pathname.startsWith("/_next/") ||
    pathname === "/favicon.ico" ||
    pathname === "/zion.webmanifest" ||
    pathname === "/zion-admin.webmanifest" ||
    pathname === "/branding/zion-official-mark.png" ||
    pathname === "/branding/zion-official-icon-192.png" ||
    pathname === "/branding/zion-official-apple-180.png"
  );
}

export function resolveAccountAccessMiddlewarePolicy(
  pathname: string,
  authState: MiddlewareAuthState,
): MiddlewarePolicyDecision {
  const normalizedPath = normalizeMiddlewarePathname(pathname);

  if (isPublicPath(normalizedPath)) {
    return NEXT;
  }

  if (authState === "authenticated") {
    return NEXT;
  }

  if (authState === "unavailable") {
    return redirect("/account/access-unavailable", false);
  }

  if (
    normalizedPath === "/zion-admin" ||
    normalizedPath.startsWith("/zion-admin/")
  ) {
    return redirect("/zion-admin/login", true);
  }

  return redirect("/login", true);
}
