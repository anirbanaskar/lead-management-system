import "server-only";
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertCsrfToken, assertSameOrigin } from "@/lib/auth/csrf";
import type { Role } from "@/lib/auth/roles";
import { getSessionUser, type SessionUser } from "@/lib/auth/session";
import { withoutProject, withProject } from "@/lib/db/pool";
import { HttpError, type ApiErrorBody, badRequest, forbidden, unauthorized } from "@/lib/errors";
import { kickPushDispatch } from "@/lib/push/kick";
import { logger } from "@/lib/logger";

/**
 * Every Route Handler goes through `route()`. It:
 *   - resolves the session and enforces `roles` (server-side, on every request)
 *   - enforces same-origin + CSRF token on cookie-authenticated mutations
 *   - validates the JSON body / query with zod
 *   - runs the handler limited to the session's project (lib/db/pool.ts: withProject)
 *   - turns HttpError into a friendly JSON error and anything else into a generic 500
 *     (the stack trace goes to the server log, never to the client)
 */

type AuthMode = "public" | "user" | readonly Role[];

interface RouteOptions<B extends z.ZodType | undefined, Q extends z.ZodType | undefined> {
  /** "public" = no session needed (webhooks, login); "user" = any signed-in user; or a role list. */
  auth: AuthMode;
  body?: B;
  query?: Q;
  /** Defaults to true for non-GET requests with a session. Set false only for secret-header endpoints. */
  csrf?: boolean;
  /**
   * Largest request body accepted (by Content-Length). Defaults to 1 MB on public routes
   * (webhooks), so nobody can make the server buffer a huge upload before the secret check.
   */
  maxBodyBytes?: number;
}

const PUBLIC_MAX_BODY_BYTES = 1_000_000;

export interface RouteContext<B, Q, P> {
  req: NextRequest;
  user: SessionUser;
  body: B;
  query: Q;
  params: P;
  requestId: string;
  ip: string | null;
}

type Infer<T> = T extends z.ZodType ? z.infer<T> : undefined;
type Params = Record<string, string | string[]>;

export function clientIp(req: NextRequest): string | null {
  const fwd = req.headers.get("x-forwarded-for");
  const ip = fwd?.split(",")[0]?.trim() || req.headers.get("x-real-ip")?.trim() || null;
  // Only pass through values Postgres' inet type accepts.
  return ip && /^[0-9a-fA-F:.]+$/.test(ip) ? ip : null;
}

function errorResponse(err: unknown, requestId: string, req: NextRequest): NextResponse<ApiErrorBody> {
  if (err instanceof HttpError) {
    if (err.status >= 500) logger.error("request failed", { requestId, path: req.nextUrl.pathname, err });
    const headers: Record<string, string> = {};
    const retry = (err.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
    if (err.status === 429 && retry) headers["Retry-After"] = String(retry);
    return NextResponse.json(
      { error: { message: err.message, code: err.code, details: err.details, requestId } },
      { status: err.status, headers },
    );
  }
  // A link to a row that doesn't exist — or belongs to another project (migration 011's check).
  if ((err as { code?: string })?.code === "23503") {
    logger.warn("foreign key rejected", { requestId, path: req.nextUrl.pathname, err });
    return NextResponse.json(
      {
        error: {
          message: "Something you picked isn't available any more. Refresh the page and try again.",
          code: "invalid_reference",
          requestId,
        },
      },
      { status: 400 },
    );
  }
  logger.error("unhandled error", { requestId, method: req.method, path: req.nextUrl.pathname, err });
  return NextResponse.json(
    { error: { message: "Something went wrong. Please try again.", code: "internal", requestId } },
    { status: 500 },
  );
}

export function route<
  B extends z.ZodType | undefined = undefined,
  Q extends z.ZodType | undefined = undefined,
  P extends Params = Params,
  A extends AuthMode = AuthMode,
>(
  opts: RouteOptions<B, Q> & { auth: A },
  handler: (
    ctx: RouteContext<Infer<B>, Infer<Q>, P> & { user: A extends "public" ? SessionUser | null : SessionUser },
  ) => Promise<Response | unknown>,
) {
  return async (req: NextRequest, segment: { params: Promise<P> }): Promise<Response> => {
    const requestId = randomUUID();
    try {
      const isMutation = !["GET", "HEAD", "OPTIONS"].includes(req.method);
      const maxBody = opts.maxBodyBytes ?? (opts.auth === "public" ? PUBLIC_MAX_BODY_BYTES : undefined);
      if (maxBody !== undefined && Number(req.headers.get("content-length") ?? 0) > maxBody) {
        throw new HttpError(413, "Request body is too large.", "payload_too_large");
      }
      const user = opts.auth === "public" ? null : await getSessionUser();

      if (opts.auth !== "public") {
        if (!user) throw unauthorized();
        if (Array.isArray(opts.auth) && !opts.auth.includes(user.role)) throw forbidden();
      }
      if (isMutation && opts.csrf !== false && (user || opts.auth !== "public")) {
        assertSameOrigin(req);
        if (user) assertCsrfToken(req, user.csrfToken);
      }

      let body: unknown = undefined;
      if (opts.body) {
        let raw: unknown;
        try {
          raw = await req.json();
        } catch {
          throw badRequest("Request body must be valid JSON.");
        }
        const parsed = opts.body.safeParse(raw);
        if (!parsed.success) throw badRequest("Please check the highlighted fields.", z.flattenError(parsed.error));
        body = parsed.data;
      }

      let query: unknown = undefined;
      if (opts.query) {
        const parsed = opts.query.safeParse(Object.fromEntries(req.nextUrl.searchParams));
        if (!parsed.success) throw badRequest("Invalid query parameters.", z.flattenError(parsed.error));
        query = parsed.data;
      }

      const params = (await segment.params) ?? ({} as P);
      const run = () =>
        handler({
          req,
          user: user as SessionUser,
          body: body as Infer<B>,
          query: query as Infer<Q>,
          params,
          requestId,
          ip: clientIp(req),
        });
      // Every query in the handler is limited to the session's project. Public routes (webhooks,
      // sign-in) start with none and pick their project explicitly.
      const result = user?.projectId ? await withProject(user.projectId, run) : await withoutProject(run);
      // Notifications written by this request (new lead, assignment, ...) go out as pushes now.
      if (isMutation) kickPushDispatch();
      if (result instanceof Response) return result;
      return NextResponse.json(result ?? { ok: true });
    } catch (err) {
      return errorResponse(err, requestId, req);
    }
  };
}
