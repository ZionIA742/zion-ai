import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import {
  resolveAccountAccessMiddlewarePolicy,
  type MiddlewareAuthState,
  type MiddlewarePolicyDecision,
} from "./src/lib/account-access-middleware-policy";

type MiddlewareUserResponse = {
  data: {
    user: unknown | null;
  };
  error: unknown;
};

type MiddlewareAuthClient = {
  getUser: () => Promise<MiddlewareUserResponse>;
};

type MiddlewareEvalDeps = {
  createClient: () => MiddlewareAuthClient | Promise<MiddlewareAuthClient>;
  hasSessionCookie?: boolean;
};

type MiddlewareEvalResult = {
  authState: MiddlewareAuthState;
  decision: MiddlewarePolicyDecision;
};

function shouldBypassAuthLookup(pathname: string): boolean {
  return pathname.trim() === "/";
}

export async function evaluateMiddlewarePathname(
  pathname: string,
  deps: MiddlewareEvalDeps,
): Promise<MiddlewareEvalResult> {
  const publicDecision = resolveAccountAccessMiddlewarePolicy(
    pathname,
    "anonymous",
  );

  if (publicDecision.action === "next") {
    return {
      authState: "anonymous",
      decision: publicDecision,
    };
  }

  if (shouldBypassAuthLookup(pathname)) {
    return {
      authState: "anonymous",
      decision: publicDecision,
    };
  }

  try {
    const client = await deps.createClient();
    const { data, error } = await client.getUser();
    const authState: MiddlewareAuthState = error
      ? deps.hasSessionCookie
        ? "unavailable"
        : "anonymous"
      : data.user
        ? "authenticated"
        : "anonymous";

    return {
      authState,
      decision: resolveAccountAccessMiddlewarePolicy(pathname, authState),
    };
  } catch {
    const authState: MiddlewareAuthState = deps.hasSessionCookie
      ? "unavailable"
      : "anonymous";

    return {
      authState,
      decision: resolveAccountAccessMiddlewarePolicy(pathname, authState),
    };
  }
}

function hasSupabaseSessionCookie(req: NextRequest): boolean {
  return req.cookies
    .getAll()
    .some(({ name }) => name.includes("sb-") && name.includes("auth-token"));
}

function applySessionCookies(
  source: NextResponse,
  target: NextResponse,
) {
  for (const cookie of source.cookies.getAll()) {
    target.cookies.set(cookie);
  }
}

export function buildRedirectUrl(
  requestUrl: string,
  requestPathname: string,
  decision: Extract<MiddlewarePolicyDecision, { action: "redirect" }>,
  requestSearch = "",
) {
  const url = new URL(decision.destination, requestUrl);
  url.search = "";

  if (decision.preserveRedirectTo) {
    const sourceSearch = new URLSearchParams(requestSearch);
    const token = requestPathname === "/whatsapp-number-change"
      ? sourceSearch.get("token")?.trim() || ""
      : "";
    const target = token
      ? `${requestPathname}?token=${encodeURIComponent(token)}`
      : requestPathname;
    url.searchParams.set("redirectTo", target);
  }

  return url.toString();
}

function buildRedirectResponse(
  requestUrl: string,
  requestPathname: string,
  requestSearch: string,
  baseResponse: NextResponse,
  decision: Extract<MiddlewarePolicyDecision, { action: "redirect" }>,
): NextResponse {
  const redirectResponse = NextResponse.redirect(
    buildRedirectUrl(requestUrl, requestPathname, decision, requestSearch),
  );
  applySessionCookies(baseResponse, redirectResponse);
  redirectResponse.headers.set("Cache-Control", "private, no-store");
  return redirectResponse;
}

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const initialDecision = resolveAccountAccessMiddlewarePolicy(
    path,
    "anonymous",
  );

  if (initialDecision.action === "next") {
    return NextResponse.next();
  }

  if (shouldBypassAuthLookup(path)) {
    // A cookie is only a navigation hint. /dashboard still validates the user
    // and all store access rules before rendering anything private.
    const response = NextResponse.redirect(
      hasSupabaseSessionCookie(req)
        ? new URL("/dashboard", req.url)
        : buildRedirectUrl(req.url, req.nextUrl.pathname, initialDecision, req.nextUrl.search),
    );
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  let res = NextResponse.next();

  const result = await evaluateMiddlewarePathname(path, {
    hasSessionCookie: hasSupabaseSessionCookie(req),
    createClient: () => {
      const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
          cookies: {
            getAll() {
              return req.cookies.getAll();
            },
            setAll(cookiesToSet) {
              // Refresh the downstream request as well as the browser. Otherwise
              // the page can read the old refresh token during the same request.
              for (const { name, value } of cookiesToSet) {
                req.cookies.set(name, value);
              }
              const next = NextResponse.next({ request: { headers: req.headers } });
              applySessionCookies(res, next);
              for (const { name, value, options } of cookiesToSet) {
                next.cookies.set(name, value, options);
              }
              res = next;
            },
          },
        }
      );

      return {
        getUser: () => supabase.auth.getUser(),
      };
    },
  });

  if (result.decision.action === "redirect") {
    return buildRedirectResponse(req.url, req.nextUrl.pathname, req.nextUrl.search, res, result.decision);
  }

  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
