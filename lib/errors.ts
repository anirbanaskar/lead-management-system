/** Errors that are safe to show the user. Anything else becomes a generic 500. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const badRequest = (message: string, details?: unknown) => new HttpError(400, message, "bad_request", details);
export const unauthorized = (message = "Please sign in again.") => new HttpError(401, message, "unauthorized");
export const forbidden = (message = "You don't have permission to do that.") =>
  new HttpError(403, message, "forbidden");
export const notFound = (message = "Not found.") => new HttpError(404, message, "not_found");
export const conflict = (message: string, details?: unknown) => new HttpError(409, message, "conflict", details);
export const tooManyRequests = (message: string, retryAfterSeconds: number) =>
  new HttpError(429, message, "rate_limited", { retryAfterSeconds });

/** Shape of every error response body. */
export interface ApiErrorBody {
  error: { message: string; code?: string; details?: unknown; requestId: string };
}
