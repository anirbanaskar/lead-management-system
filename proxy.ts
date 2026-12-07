import { NextResponse, type NextRequest } from "next/server";
import {
  COOKIE_MAX_AGE_SECONDS,
  COOKIE_REFRESH_MARKER,
  COOKIE_REFRESH_SECONDS,
  CSRF_COOKIE_NAMES,
  SESSION_COOKIE_NAMES,
} from "@/lib/auth/cookies";

/**
 * Optimistic gate for pages: no session cookie → /login. This is deliberately cheap (no DB);
 * the authoritative session + role checks happen in every page (requireRole) and every
 * Route Handler (route({ auth })). API routes are excluded here because they return 401 JSON.
 *
 * It also keeps the login cookies from ever expiring for people who use the app: once a day it
 * re-issues them with a fresh max-age. (Whether the session is still valid — not signed out,
 * user not disabled — is always decided by the database.)
 */
const PUBLIC_PAGES = ["/login", "/offline"];

export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const sessionName = SESSION_COOKIE_NAMES.find((n) => req.cookies.has(n));

  if (!sessionName && !PUBLIC_PAGES.includes(pathname)) {
    const url = new URL("/login", req.url);
    if (pathname !== "/") url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }

  const res = NextResponse.next();
  if (sessionName && !req.cookies.has(COOKIE_REFRESH_MARKER)) {
    const secure = sessionName.startsWith("__Host-");
    const common = { path: "/", secure, sameSite: "lax" as const, maxAge: COOKIE_MAX_AGE_SECONDS };
    res.cookies.set(sessionName, req.cookies.get(sessionName)!.value, { ...common, httpOnly: true });
    const csrfName = CSRF_COOKIE_NAMES.find((n) => req.cookies.has(n));
    if (csrfName) res.cookies.set(csrfName, req.cookies.get(csrfName)!.value, { ...common, httpOnly: false });
    res.cookies.set(COOKIE_REFRESH_MARKER, "1", { ...common, httpOnly: true, maxAge: COOKIE_REFRESH_SECONDS });
  }
  return res;
}

export const config = {
  // Everything except API routes, Next internals and static/PWA files.
  matcher: ["/((?!api/|_next/|icons/|favicon.ico|manifest.webmanifest|sw.js|robots.txt).*)"],
};
