import { NextResponse } from "next/server";
import { db } from "@/lib/db/pool";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/** Uptime check. Also wakes a sleeping Neon compute. */
export async function GET() {
  const started = Date.now();
  try {
    await db.query("SELECT 1");
    return NextResponse.json({ ok: true, db: "up", latencyMs: Date.now() - started });
  } catch (err) {
    logger.error("health check failed", { err });
    return NextResponse.json({ ok: false, db: "down" }, { status: 503 });
  }
}
