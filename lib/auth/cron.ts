import "server-only";
import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { getEnv } from "@/lib/env";
import { unauthorized } from "@/lib/errors";

/** Job endpoints are called by cron with the `x-cron-secret` header instead of a session. */
export function assertCronSecret(req: NextRequest): void {
  const given = Buffer.from(req.headers.get("x-cron-secret") ?? "");
  const expected = Buffer.from(getEnv().CRON_SECRET);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw unauthorized("Bad cron secret.");
}
