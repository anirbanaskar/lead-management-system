import { NextResponse } from "next/server";

/** Reserved for Phase 2 (WAHA WhatsApp sync). See README → "Phase 2 design notes". */
const notImplemented = () =>
  NextResponse.json(
    { error: { message: "WhatsApp integration is planned for Phase 2.", code: "not_implemented" } },
    { status: 501 },
  );

export const GET = notImplemented;
export const POST = notImplemented;
