import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getPublicEnv } from "@/lib/env";
import { isPublicPath, safeNextPath } from "@/lib/auth/roles";
import { REQUEST_URL_HEADER } from "@/lib/request-url";

/**
 * Refreshes the Supabase session cookie on every request and performs an
 * optimistic sign-in redirect. Real authorisation happens in the data access
 * layer (lib/auth/dal.ts) and in RLS, never only here.
 */
export async function updateSession(request: NextRequest) {
  const env = getPublicEnv();
  let response = forward(request);

  const supabase = createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = forward(request);
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
          for (const [key, value] of Object.entries(headers ?? {})) {
            response.headers.set(key, value);
          }
        },
      },
    },
  );

  // Do not run code between createServerClient and getClaims().
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const { pathname, search } = request.nextUrl;

  if (!signedIn && !isPublicPath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("next", safeNextPath(pathname + search) ?? "/");
    return redirectWithCookies(url, response);
  }

  if (signedIn && pathname === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return redirectWithCookies(url, response);
  }

  return response;
}

/**
 * Passes the request on, adding the full URL the browser asked for. Safe Exam
 * Browser hashes that exact URL into its request headers, so the server needs
 * it to verify them, also inside Server Actions, where the page URL is
 * otherwise unknown.
 */
function forward(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set(REQUEST_URL_HEADER, request.nextUrl.href);
  return NextResponse.next({ request: { headers } });
}

function redirectWithCookies(url: URL, from: NextResponse) {
  const redirect = NextResponse.redirect(url);
  for (const cookie of from.cookies.getAll()) redirect.cookies.set(cookie);
  return redirect;
}
