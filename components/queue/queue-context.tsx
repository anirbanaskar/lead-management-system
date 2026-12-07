"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import type { QueueItem, QueueSection } from "@/lib/db/queries/queue";

/** Fired after a call is logged / a lead changes, so every queue view refreshes at once. */
export const QUEUE_REFRESH_EVENT = "lms:queue-refresh";
export const refreshQueue = () => window.dispatchEvent(new Event(QUEUE_REFRESH_EVENT));

const REFRESH_MS = 60_000;

export interface QueueData {
  counts: Record<QueueSection, number>;
  items: QueueItem[];
  slaMinutes: number;
  serverTime: string;
}

interface QueueContextValue {
  data: QueueData | null;
  error: string | null;
  loading: boolean;
  filters: { caller: string; centre: string };
  setFilters: (f: { caller: string; centre: string }) => void;
  reload: () => void;
}

const QueueContext = createContext<QueueContextValue | null>(null);

/**
 * One fetcher for the whole app shell: the desktop side panel, the mobile drawer badge and
 * My Day all read the same data. Refreshes every 60 s, when the tab becomes visible again,
 * and immediately after a call is logged.
 */
export function QueueProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<QueueData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({ caller: "", centre: "" });
  const inFlight = useRef<AbortController | null>(null);

  const reload = useCallback(() => {
    inFlight.current?.abort();
    const ctrl = new AbortController();
    inFlight.current = ctrl;
    const qs = new URLSearchParams();
    if (filters.caller) qs.set("caller", filters.caller);
    if (filters.centre) qs.set("centre", filters.centre);
    apiFetch<QueueData>(`/api/queue?${qs}`, { signal: ctrl.signal })
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) setError(err instanceof Error ? err.message : "Could not load the queue.");
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
  }, [filters]);

  useEffect(() => {
    reload();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, REFRESH_MS);
    const onVisible = () => document.visibilityState === "visible" && reload();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(QUEUE_REFRESH_EVENT, reload);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(QUEUE_REFRESH_EVENT, reload);
      inFlight.current?.abort();
    };
  }, [reload]);

  const value = useMemo(
    () => ({ data, error, loading, filters, setFilters, reload }),
    [data, error, loading, filters, reload],
  );
  return <QueueContext value={value}>{children}</QueueContext>;
}

export function useQueue(): QueueContextValue {
  const ctx = useContext(QueueContext);
  if (!ctx) throw new Error("useQueue must be used inside QueueProvider");
  return ctx;
}
