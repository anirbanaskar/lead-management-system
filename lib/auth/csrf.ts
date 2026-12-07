import "server-only";
import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { CSRF_HEADER } from "@/lib/auth/cookies";
import { getEnv } from "@/lib/env";
import { forbidden } from "@/lib/errors";

/**
 * Same-origin check for any cookie-authenticated mutation (also used on login, where no
 * session exists yet). Browsers always send Origin on cross-site POST/PATCH/DELETE.
 */
export function assertSameOrigin(req: NextRequest): void {
  const origin = req.headers.get("origin");
  const allowed = new URL(getEnv().APP_URL).origin;
  if (origin) {
    if (origin !== allowed && origin !== req.nextUrl.origin) throw forbidden("Cross-site request blocked.");
    return;
  }
  // No Origin (some older browsers on same-origin requests): fall back to Fetch Metadata.
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") throw forbidden("Cross-site request blocked.");
}

/** Session-bound token: the header must equal the token stored on this session. */
export function assertCsrfToken(req: NextRequest, sessionCsrfToken: string): void {
  const sent = req.headers.get(CSRF_HEADER) ?? "";
  const a = Buffer.from(sent);
  const b = Buffer.from(sessionCsrfToken);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw forbidden("Your session token is out of date. Refresh the page and try again.");
  }
}
