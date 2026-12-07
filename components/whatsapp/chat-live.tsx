"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Keeps an open chat current: refreshes every 8 s while the tab is visible (which also marks the
 * chat read), and scrolls to the newest message when one arrives — unless you've scrolled up.
 */
export function ChatLive({ count, lastId, children }: { count: number; lastId: string; children: React.ReactNode }) {
  const router = useRouter();
  const ref = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 8000);
    return () => clearInterval(t);
  }, [router]);

  useEffect(() => {
    const el = ref.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [count, lastId]);

  return (
    <div
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
      className="bg-muted/40 max-h-[60dvh] min-h-48 overflow-y-auto rounded-lg border p-3"
      aria-live="polite"
    >
      {children}
    </div>
  );
}
