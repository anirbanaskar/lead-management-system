"use client";

import { BellOff, BellRing, Download, Send } from "lucide-react";
import { toast } from "sonner";
import { promptInstall, useInstallState } from "@/components/pwa/install-store";
import { disablePush, enablePush, sendTestPush, usePushStatus } from "@/components/pwa/push-store";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { ApiError } from "@/lib/client/api-fetch";

const errorText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

/** Account-menu entries for this device: install the app, notifications on/off, test push. */
export function DeviceMenuItems() {
  const install = useInstallState();
  const push = usePushStatus();
  const showInstall = !install.installed && (install.canPrompt || install.ios);
  const showPush = push === "on" || push === "off" || push === "denied";
  if (!showInstall && !showPush) return null;

  return (
    <>
      {showInstall && (
        <DropdownMenuItem
          onClick={() => {
            if (install.canPrompt) void promptInstall();
            else
              toast.info("In Safari, tap Share, then “Add to Home Screen”.", {
                id: "ios-install",
                duration: 8000,
              });
          }}
        >
          <Download aria-hidden /> Install app
        </DropdownMenuItem>
      )}
      {push === "off" && (
        <DropdownMenuItem
          onClick={async () => {
            try {
              const r = await enablePush();
              if (r === "on") toast.success("Notifications are on for this device.");
              else if (r === "denied") toast.error("Notifications are blocked in your browser settings.");
            } catch (err) {
              toast.error(errorText(err, "Couldn't turn on notifications."));
            }
          }}
        >
          <BellRing aria-hidden /> Turn on notifications
        </DropdownMenuItem>
      )}
      {push === "denied" && (
        <DropdownMenuItem
          onClick={() =>
            toast.info("Allow notifications for this site in your browser or phone settings, then reload.")
          }
        >
          <BellOff aria-hidden /> Notifications blocked
        </DropdownMenuItem>
      )}
      {push === "on" && (
        <>
          <DropdownMenuItem
            onClick={() =>
              sendTestPush().then(
                () => toast.success("Test sent. It should appear in a few seconds."),
                (err) => toast.error(errorText(err, "Couldn't send a test notification.")),
              )
            }
          >
            <Send aria-hidden /> Send test notification
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() =>
              disablePush().then(
                () => toast.success("Notifications are off for this device."),
                () => toast.error("Couldn't turn notifications off."),
              )
            }
          >
            <BellOff aria-hidden /> Turn off notifications
          </DropdownMenuItem>
        </>
      )}
      <DropdownMenuSeparator />
    </>
  );
}
