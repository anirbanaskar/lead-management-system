"use client";

import { useSyncExternalStore } from "react";
import { isIOS, isStandalone } from "@/components/pwa/install-store";
import { apiFetch } from "@/lib/client/api-fetch";

/**
 * Push notifications on this device, as a small shared store (header menu, My Day card).
 *   unsupported   browser can't do web push
 *   needs-install iPhone/iPad: push only works in the installed (home-screen) app
 *   server-off    VAPID keys not configured on the server yet
 *   denied        the user blocked notifications in browser settings
 *   off / on
 * If permission was granted before, we (re)subscribe silently on load — e.g. after signing in
 * again — so the device keeps getting pushes without asking twice.
 */
export type PushStatus = "loading" | "unsupported" | "needs-install" | "server-off" | "denied" | "off" | "on";

let status: PushStatus = "loading";
let publicKey: string | null = null;
let started = false;
const listeners = new Set<() => void>();

function set(next: PushStatus) {
  status = next;
  listeners.forEach((l) => l());
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(sub: PushSubscription, key: Uint8Array): boolean {
  const current = sub.options.applicationServerKey;
  if (!current) return false;
  const a = new Uint8Array(current);
  return a.length === key.length && a.every((b, i) => b === key[i]);
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), 10_000));
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

/** Subscribes this browser (rotated server key → fresh subscription) and tells the server. */
async function subscribeAndSync(reg: ServiceWorkerRegistration): Promise<void> {
  const key = keyBytes(publicKey!);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await apiFetch("/api/push/subscribe", { json: sub.toJSON() });
}

async function init(): Promise<void> {
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (!supported) return set(isIOS() && !isStandalone() ? "needs-install" : "unsupported");
  try {
    const config = await apiFetch<{ enabled: boolean; publicKey: string | null }>("/api/push/config");
    if (!config.enabled || !config.publicKey) return set("server-off");
    publicKey = config.publicKey;
    if (Notification.permission === "denied") return set("denied");
    const reg = await registration();
    if (!reg) return set("unsupported");
    if (Notification.permission === "granted") {
      await subscribeAndSync(reg);
      return set("on");
    }
    set("off");
  } catch {
    set("off");
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  if (!started) {
    started = true;
    void init();
  }
  return () => listeners.delete(cb);
}

export function usePushStatus(): PushStatus {
  return useSyncExternalStore(
    subscribe,
    () => status,
    () => "loading",
  );
}

/** Asks for permission (must be called from a tap) and subscribes. */
export async function enablePush(): Promise<PushStatus> {
  if (!publicKey) return status;
  const permission = await Notification.requestPermission();
  if (permission === "denied") {
    set("denied");
    return status;
  }
  if (permission !== "granted") return status;
  const reg = await registration();
  if (!reg) {
    set("unsupported");
    return status;
  }
  await subscribeAndSync(reg);
  set("on");
  return status;
}

export async function disablePush(): Promise<void> {
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await apiFetch("/api/push/unsubscribe", { json: { endpoint: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe();
  }
  set("off");
}

export async function sendTestPush(): Promise<void> {
  await apiFetch("/api/push/test", { method: "POST" });
}

/** Called on Sign out: this browser stops receiving pushes (the server also drops it). */
export async function forgetPushOnThisDevice(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    await sub?.unsubscribe();
  } catch {
    // ignore: signing out must not fail because of push
  }
  started = false;
  status = "loading";
}
