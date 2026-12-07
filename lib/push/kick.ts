import { logger } from "@/lib/logger";

/**
 * "Push soon" hint. insertNotification() marks the process dirty; the API route wrapper calls
 * kickPushDispatch() after the handler (and so its transaction) has finished, which sends the
 * new notifications within a second instead of waiting for the next scheduler tick.
 * If the transaction rolled back there is simply nothing pending, so a stray kick is harmless.
 */
let dirty = false;
let timer: ReturnType<typeof setTimeout> | null = null;

export function markPushDirty(): void {
  dirty = true;
}

export function kickPushDispatch(): void {
  if (!dirty || timer) return;
  dirty = false;
  timer = setTimeout(() => {
    timer = null;
    import("@/lib/push/dispatch")
      .then((m) => m.dispatchPendingPushes())
      .catch((err) => logger.error("push dispatch failed", { err }));
  }, 300);
}
