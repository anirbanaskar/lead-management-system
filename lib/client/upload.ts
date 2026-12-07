"use client";

import { CSRF_HEADER } from "@/lib/auth/cookies";
import { ApiError, readCsrfCookie } from "@/lib/client/api-fetch";

/** POST multipart/form-data to one of our routes (CSRF header included); JSON back. */
export async function postFile<T>(url: string, fields: Record<string, string | Blob>): Promise<T> {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      body: fd,
      headers: { [CSRF_HEADER]: readCsrfCookie() ?? "" },
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError("Network error. Check your connection and try again.", 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error?.message ?? `Upload failed (${res.status}).`, res.status);
  return data as T;
}

/** POST JSON and get a picture back (render previews) as an object URL. */
export async function postForImage(url: string, json: unknown): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      body: JSON.stringify(json),
      headers: { "content-type": "application/json", [CSRF_HEADER]: readCsrfCookie() ?? "" },
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError("Network error. Check your connection and try again.", 0);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(data?.error?.message ?? `Preview failed (${res.status}).`, res.status);
  }
  return URL.createObjectURL(await res.blob());
}

export interface UploadedImage {
  id: string;
  fileName: string;
  mime: string;
  width: number;
  height: number;
  sizeBytes: number;
}
