"use client";

import { useEffect } from "react";
import "@/components/pwa/install-store"; // captures the install prompt as early as possible

/**
 * Registers /sw.js so the app can be installed and receive push notifications.
 * In development the worker runs with caching off (dev chunks aren't immutable), so push can
 * still be tried on http://localhost.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const url = process.env.NODE_ENV === "production" ? "/sw.js" : "/sw.js?cache=off";
    navigator.serviceWorker.register(url, { scope: "/" }).catch(() => {
      // Not fatal: the app works without the service worker (no install / push).
    });
  }, []);
  return null;
}
