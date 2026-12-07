"use client";

import { useSyncExternalStore, useState } from "react";
import { BellRing, Check, Download, Share, X } from "lucide-react";
import { toast } from "sonner";
import { promptInstall, useInstallState } from "@/components/pwa/install-store";
import { enablePush, usePushStatus } from "@/components/pwa/push-store";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/client/api-fetch";
import { cn } from "@/lib/utils";

const DISMISS_KEY = "lms.deviceSetupDismissed";
const dismissListeners = new Set<() => void>();

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

/** My Day card: "Set up this phone" — install the app, then turn on notifications. */
export function DeviceSetupCard() {
  const install = useInstallState();
  const push = usePushStatus();
  const dismissed = useSyncExternalStore(
    (cb) => {
      dismissListeners.add(cb);
      return () => dismissListeners.delete(cb);
    },
    readDismissed,
    () => true, // server: render nothing, avoids a flash
  );
  const [busy, setBusy] = useState(false);

  const pushDone = push === "on";
  const hidden =
    dismissed ||
    push === "loading" ||
    (install.installed && (pushDone || push === "server-off" || push === "unsupported"));
  if (hidden) return null;

  function dismiss() {
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // private mode: the card just comes back next time
    }
    dismissListeners.forEach((l) => l());
  }

  async function turnOn() {
    setBusy(true);
    try {
      const result = await enablePush();
      if (result === "on") toast.success("Notifications are on for this device.");
      else if (result === "denied")
        toast.error("Notifications are blocked. Allow them in your browser's site settings.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Couldn't turn on notifications.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="setup-h" className="bg-card relative rounded-lg border p-4">
      <button
        type="button"
        onClick={dismiss}
        aria-label="Hide this card"
        className="text-muted-foreground hover:bg-muted absolute top-2 right-2 rounded-md p-1.5"
      >
        <X className="size-4" />
      </button>
      <h2 id="setup-h" className="font-semibold">
        Set up this phone
      </h2>
      <p className="text-muted-foreground mb-3 text-sm">
        Open the CRM from your home screen and get new leads and follow-up reminders as notifications.
      </p>
      <ol className="flex flex-col gap-3">
        <Step n={1} done={install.installed} title="Install the app">
          {install.installed ? null : install.canPrompt ? (
            <Button size="sm" onClick={() => void promptInstall()}>
              <Download aria-hidden /> Install
            </Button>
          ) : install.ios ? (
            <p className="text-muted-foreground text-sm">
              Tap <Share className="inline size-4 align-text-bottom" aria-label="Share" /> in Safari, then{" "}
              <strong>Add to Home Screen</strong>. Open the app from the new icon.
            </p>
          ) : (
            <p className="text-muted-foreground text-sm">
              Use your browser menu → <strong>Install app</strong> (or <strong>Add to Home screen</strong>).
            </p>
          )}
        </Step>
        <Step n={2} done={pushDone} title="Turn on notifications">
          {push === "off" && (
            <Button size="sm" onClick={turnOn} disabled={busy}>
              <BellRing aria-hidden /> Turn on
            </Button>
          )}
          {push === "needs-install" && (
            <p className="text-muted-foreground text-sm">
              On iPhone, notifications work after you install the app (step 1).
            </p>
          )}
          {push === "denied" && (
            <p className="text-muted-foreground text-sm">
              Blocked. Allow notifications for this site in your browser or phone settings, then reload.
            </p>
          )}
          {push === "server-off" && (
            <p className="text-muted-foreground text-sm">Not set up on the server yet. Ask your admin.</p>
          )}
          {push === "unsupported" && (
            <p className="text-muted-foreground text-sm">This browser can&apos;t show notifications. Try Chrome.</p>
          )}
        </Step>
      </ol>
    </section>
  );
}

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold",
          done && "border-primary bg-primary text-primary-foreground",
        )}
        aria-hidden
      >
        {done ? <Check className="size-3.5" /> : n}
      </span>
      <div className="flex min-w-0 flex-col items-start gap-1.5">
        <span className={cn("text-sm font-medium", done && "text-muted-foreground line-through")}>
          {title}
          {done && <span className="sr-only"> (done)</span>}
        </span>
        {!done && children}
      </div>
    </li>
  );
}
