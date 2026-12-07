"use client";

/**
 * Unlogged calls, persisted in localStorage per user so they survive a reload (the browser
 * may discard the tab while the dialer is open) and stay in sync across tabs.
 * Exposed as an external store for useSyncExternalStore: no hydration mismatch, no effects.
 */

export interface CallTarget {
  id: string;
  fullName: string;
  phone: string;
}

export interface PendingCall {
  clientCallId: string;
  lead: CallTarget;
  /** ms epoch of the tap on "Call" (or of "Log a call" without dialling). */
  startedAt: number;
  /** ms epoch when the user came back to the app; null if not dialled or not back yet. */
  returnedAt: number | null;
  dialled: boolean;
}

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const EMPTY_PENDING: PendingCall[] = [];

export interface PendingStore {
  subscribe: (onChange: () => void) => () => void;
  get: () => PendingCall[];
  update: (fn: (list: PendingCall[]) => PendingCall[]) => void;
}

export function createPendingStore(userId: string): PendingStore {
  const key = `lms.pendingCalls.${userId}`;
  const listeners = new Set<() => void>();
  let cache: PendingCall[] | null = null;

  const read = (): PendingCall[] => {
    try {
      const raw = localStorage.getItem(key);
      const list = raw ? (JSON.parse(raw) as PendingCall[]) : [];
      return list.filter((c) => Date.now() - c.startedAt < MAX_AGE_MS);
    } catch {
      return [];
    }
  };
  const notify = () => listeners.forEach((l) => l());

  return {
    subscribe(onChange) {
      listeners.add(onChange);
      const onStorage = (e: StorageEvent) => {
        if (e.key === key) {
          cache = null;
          onChange();
        }
      };
      window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(onChange);
        window.removeEventListener("storage", onStorage);
      };
    },
    get() {
      return (cache ??= read());
    },
    update(fn) {
      cache = fn(cache ?? read());
      try {
        localStorage.setItem(key, JSON.stringify(cache));
      } catch {
        /* private mode / quota: keep the in-memory list for this tab */
      }
      notify();
    },
  };
}
