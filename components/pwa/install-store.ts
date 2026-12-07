"use client";

import { useSyncExternalStore } from "react";

/**
 * "Install app" state. Chrome/Edge/Android fire `beforeinstallprompt` once, possibly before
 * React renders, so we capture it at module load (this module is imported by the root layout's
 * ServiceWorkerRegister) and replay it when the user taps Install.
 * iPhone/iPad Safari has no prompt: the user adds the app from the Share menu.
 */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // we show our own button instead of the browser's mini-infobar
    deferred = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    emit();
  });
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const mq = window.matchMedia("(display-mode: standalone)");
  mq.addEventListener("change", cb);
  return () => {
    listeners.delete(cb);
    mq.removeEventListener("change", cb);
  };
}

export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIOS(): boolean {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

export interface InstallState {
  /** Running as the installed app (home-screen icon). */
  installed: boolean;
  /** The browser offered an install prompt we can show. */
  canPrompt: boolean;
  /** iPhone/iPad: install via Share → Add to Home Screen. */
  ios: boolean;
}

const SERVER: InstallState = { installed: false, canPrompt: false, ios: false };
let cached: InstallState = SERVER;

function snapshot(): InstallState {
  const next = { installed: isStandalone(), canPrompt: deferred !== null, ios: isIOS() };
  if (next.installed !== cached.installed || next.canPrompt !== cached.canPrompt || next.ios !== cached.ios) {
    cached = next;
  }
  return cached;
}

export function useInstallState(): InstallState {
  return useSyncExternalStore(subscribe, snapshot, () => SERVER);
}

/** Shows the browser's install dialog. Resolves true if the user accepted. */
export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  const e = deferred;
  deferred = null;
  emit();
  await e.prompt();
  return (await e.userChoice).outcome === "accepted";
}
