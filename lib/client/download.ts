"use client";

import { ApiError } from "@/lib/client/api-fetch";

/**
 * Downloads a file from one of our GET export routes. Fetching (rather than navigating) lets a
 * refusal — too many rows, rate limit, signed out — show as a toast instead of a JSON page.
 */
export async function downloadFile(url: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: "same-origin" });
  } catch {
    throw new ApiError("Network error. Check your connection and try again.", 0, "network");
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new ApiError(data?.error?.message ?? `Download failed (${res.status}).`, res.status);
  }
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "export";
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 30_000);
  return name;
}
