"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { PhoneMissed, X } from "lucide-react";
import {
  createPendingStore,
  EMPTY_PENDING,
  type CallTarget,
  type PendingCall,
} from "@/components/calls/pending-calls-store";
import { LogCallSheet } from "@/components/calls/log-call-sheet";
import { refreshQueue } from "@/components/queue/queue-context";
import { Button } from "@/components/ui/button";
import { telLink } from "@/lib/domain/phone";

/**
 * Post-call logging (Section 6).
 *  - startCall(): remembers the tap time and opens the phone's dialer.
 *  - Coming back to the app (visibilitychange / focus) opens the "Log this call" sheet.
 *  - Dismissing it leaves a persistent "You have N unlogged calls" banner.
 *  - Duration = return time − tap time, stored as approximate.
 */

export type { CallTarget, PendingCall };

interface CallLoggerValue {
  startCall: (lead: CallTarget) => void;
  logWithoutDialling: (lead: CallTarget) => void;
  pending: PendingCall[];
}

const Ctx = createContext<CallLoggerValue | null>(null);
const MIN_AWAY_MS = 1500; // ignore focus blips right after tapping "Call"

export function CallLoggerProvider({
  userId,
  isAdmin,
  canAddStatus,
  escalationAttempts,
  forwardOnly,
  children,
}: {
  userId: string;
  isAdmin: boolean;
  canAddStatus: boolean;
  escalationAttempts: number;
  forwardOnly: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const store = useMemo(() => createPendingStore(userId), [userId]);
  const pending = useSyncExternalStore(store.subscribe, store.get, () => EMPTY_PENDING);
  const [active, setActive] = useState<string | null>(null); // clientCallId shown in the sheet
  const [awaiting, setAwaiting] = useState<string | null>(null); // dialled, not back yet

  // Back from the dialer → stamp the return time and open the sheet.
  useEffect(() => {
    if (!awaiting) return;
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      const call = store.get().find((c) => c.clientCallId === awaiting);
      if (!call || Date.now() - call.startedAt < MIN_AWAY_MS) return;
      store.update((list) =>
        list.map((c) => (c.clientCallId === awaiting && !c.returnedAt ? { ...c, returnedAt: Date.now() } : c)),
      );
      setAwaiting(null);
      setActive(awaiting);
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [awaiting, store]);

  const startCall = useCallback(
    (lead: CallTarget) => {
      const call: PendingCall = {
        clientCallId: crypto.randomUUID(),
        lead,
        startedAt: Date.now(),
        returnedAt: null,
        dialled: true,
      };
      store.update((list) => [...list, call]);
      setAwaiting(call.clientCallId);
      // Hand off to the dialer; works in browsers and installed PWAs.
      const a = document.createElement("a");
      a.href = telLink(lead.phone);
      a.click();
    },
    [store],
  );

  const logWithoutDialling = useCallback(
    (lead: CallTarget) => {
      const call: PendingCall = {
        clientCallId: crypto.randomUUID(),
        lead,
        startedAt: Date.now(),
        returnedAt: null,
        dialled: false,
      };
      store.update((list) => [...list, call]);
      setActive(call.clientCallId);
    },
    [store],
  );

  const discard = useCallback(
    (id: string) => store.update((list) => list.filter((c) => c.clientCallId !== id)),
    [store],
  );

  const activeCall = pending.find((c) => c.clientCallId === active) ?? null;
  const unlogged = pending.filter((c) => c.clientCallId !== active && c.clientCallId !== awaiting);
  const value = useMemo(() => ({ startCall, logWithoutDialling, pending }), [startCall, logWithoutDialling, pending]);

  return (
    <Ctx value={value}>
      {children}

      {unlogged.length > 0 && !activeCall && (
        <div
          role="status"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-amber-300 bg-amber-50 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-lg dark:border-amber-800 dark:bg-amber-950"
        >
          <div className="mx-auto flex max-w-3xl items-center gap-3">
            <PhoneMissed className="size-5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />
            <p className="min-w-0 flex-1 text-sm">
              <span className="font-medium">
                You have {unlogged.length} unlogged call{unlogged.length > 1 ? "s" : ""}
              </span>
              <span className="text-muted-foreground block truncate text-xs">
                {unlogged.map((c) => c.lead.fullName).join(", ")}
              </span>
            </p>
            <Button size="lg" className="shrink-0" onClick={() => setActive(unlogged[0].clientCallId)}>
              Log now
            </Button>
            <Button
              size="icon-lg"
              variant="ghost"
              className="shrink-0"
              aria-label={`Discard the unlogged call to ${unlogged[0].lead.fullName}`}
              title="I didn't actually call: discard"
              onClick={() => {
                if (window.confirm(`Discard the unlogged call to ${unlogged[0].lead.fullName}?`)) {
                  discard(unlogged[0].clientCallId);
                }
              }}
            >
              <X />
            </Button>
          </div>
        </div>
      )}

      {activeCall && (
        <LogCallSheet
          key={activeCall.clientCallId}
          call={activeCall}
          isAdmin={isAdmin}
          canAddStatus={canAddStatus}
          escalationAttempts={escalationAttempts}
          forwardOnly={forwardOnly}
          onClose={() => setActive(null)}
          onLogged={() => {
            discard(activeCall.clientCallId);
            setActive(null);
            refreshQueue();
            router.refresh();
          }}
        />
      )}
    </Ctx>
  );
}

export function useCallLogger(): CallLoggerValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useCallLogger must be used inside CallLoggerProvider");
  return ctx;
}
