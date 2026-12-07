import "server-only";

/**
 * One timestamp per server request, handed to Client Components as `now` so relative dates
 * ("8m ago") render identically on the server and during hydration. Server Components render
 * once per request, so reading the clock here is intended.
 */
export const requestTime = (): number => Date.now();
