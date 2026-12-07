"use client";

import { CSRF_COOKIE_NAMES, CSRF_HEADER } from "@/lib/auth/cookies";

/** Error thrown by apiFetch; `message` is always safe to show in a toast. */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** The session's CSRF token (sent as a header on mutations; also for multipart uploads). */
export function readCsrfCookie(): string | null {
  for (const part of document.cookie.split("; ")) {
    const eq = part.indexOf("=");
    const name = part.slice(0, eq);
    if ((CSRF_COOKIE_NAMES as readonly string[]).includes(name)) return decodeURIComponent(part.slice(eq + 1));
  }
  return null;
}

/**
 * fetch() for our own /api routes: JSON in/out, CSRF header on mutations,
 * and a friendly ApiError on failure. On 401 the user is sent back to the login page.
 */
export async function apiFetch<T = unknown>(
  url: string,
  init: Omit<RequestInit, "body"> & { json?: unknown } = {},
): Promise<T> {
  const { json, headers, ...rest } = init;
  const method = (rest.method ?? (json !== undefined ? "POST" : "GET")).toUpperCase();
  const h = new Headers(headers);
  if (json !== undefined) h.set("content-type", "application/json");
  if (method !== "GET" && method !== "HEAD") {
    const token = readCsrfCookie();
    if (token) h.set(CSRF_HEADER, token);
  }

  let res: Response;
  try {
    res = await fetch(url, {
      ...rest,
      method,
      headers: h,
      body: json !== undefined ? JSON.stringify(json) : undefined,
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError("Network error. Check your connection and try again.", 0, "network");
  }

  const data = (await res.json().catch(() => null)) as {
    error?: { message?: string; code?: string; details?: unknown };
  } | null;
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith("/api/auth/login")) {
      // Full reload on purpose: drops all client state from the expired session.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    }
    throw new ApiError(
      data?.error?.message ?? `Request failed (${res.status}).`,
      res.status,
      data?.error?.code,
      data?.error?.details,
    );
  }
  return data as T;
}
