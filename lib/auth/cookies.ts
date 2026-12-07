/**
 * Cookie names. In production (https) the `__Host-` prefix makes the browser enforce
 * Secure + Path=/ + no Domain, so a sibling subdomain can't overwrite them.
 * Kept free of server-only imports so proxy.ts can use it.
 */
const secure = () => (process.env.APP_URL ?? "").startsWith("https://");

export const sessionCookieName = () => (secure() ? "__Host-lms_session" : "lms_session");
export const csrfCookieName = () => (secure() ? "__Host-lms_csrf" : "lms_csrf");

/** Both spellings, for code that must recognise either (proxy, client). */
export const SESSION_COOKIE_NAMES = ["__Host-lms_session", "lms_session"] as const;
export const CSRF_COOKIE_NAMES = ["__Host-lms_csrf", "lms_csrf"] as const;
export const CSRF_HEADER = "x-csrf-token";

/**
 * The cookie outlives any session; the database `expires_at` is what actually decides validity.
 * 400 days is the longest browsers allow. proxy.ts re-issues the cookies once a day (tracked by
 * the short-lived marker cookie below), so someone who uses the app stays signed in until they
 * sign out or an admin disables them.
 */
export const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 400;
export const COOKIE_REFRESH_MARKER = "lms_cookie_fresh";
export const COOKIE_REFRESH_SECONDS = 60 * 60 * 24;

export const isSecureCookie = secure;
