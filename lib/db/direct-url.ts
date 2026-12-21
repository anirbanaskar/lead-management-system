/**
 * Neon's pooled endpoint (`ep-xxx-pooler.…neon.tech`) runs PgBouncer in transaction mode, where
 * session state such as advisory locks can land on a different server connection than the one
 * that later releases them. Scripts that need a real session (migrations) use the direct endpoint:
 * the same host without `-pooler`. Other URLs are returned unchanged.
 */
export function directDatabaseUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (!/\.neon\.tech$/i.test(u.hostname)) return url;
  const [first, ...rest] = u.hostname.split(".");
  if (!first.endsWith("-pooler")) return url;
  u.hostname = [first.slice(0, -"-pooler".length), ...rest].join(".");
  return u.toString();
}
