"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckCircle2, CircleAlert, Loader2, PlugZap } from "lucide-react";
import { toast } from "sonner";
import { CopyField } from "@/components/forms/copy-field";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import { fmtDateTime } from "@/lib/format";
import type { WaSettingsView } from "@/lib/services/whatsapp";

const QUALITY: Record<string, { label: string; className: string }> = {
  GREEN: { label: "High", className: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  YELLOW: { label: "Medium", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  RED: { label: "Low", className: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" },
};

const limitLabel = (t: string | null) =>
  !t
    ? "—"
    : t === "TIER_UNLIMITED"
      ? "Unlimited"
      : t
          .replace(/^TIER_/, "")
          .replace(/K$/, ",000")
          .replace(/^(\d+)$/, "$1") + " people / 24 h";

export function WaSettings({ initial }: { initial: WaSettingsView }) {
  const router = useRouter();
  const [s, setS] = useState(initial);
  const [wabaId, setWabaId] = useState(initial.wabaId ?? "");
  const [phoneNumberId, setPhoneNumberId] = useState(initial.phoneNumberId ?? "");
  const [token, setToken] = useState("");
  const [costMarketing, setCostMarketing] = useState(String(initial.costMarketing));
  const [costUtility, setCostUtility] = useState(String(initial.costUtility));
  const [busy, setBusy] = useState<null | "save" | "test" | "toggle" | "costs">(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const dirty = wabaId !== (s.wabaId ?? "") || phoneNumberId !== (s.phoneNumberId ?? "") || token !== "";

  async function run<T>(kind: typeof busy, fn: () => Promise<T>, ok: string) {
    setBusy(kind);
    setErrors({});
    try {
      const next = (await fn()) as WaSettingsView;
      setS(next);
      toast.success(ok);
      router.refresh();
      return true;
    } catch (err) {
      if (err instanceof ApiError) {
        const fe = (err.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors ?? {};
        setErrors(Object.fromEntries(Object.entries(fe).map(([k, v]) => [k, v[0]])));
        toast.error(err.message);
      } else toast.error("Something went wrong.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function saveConnection() {
    const ok = await run(
      "save",
      () =>
        apiFetch<WaSettingsView>("/api/whatsapp/account", {
          method: "PATCH",
          json: { wabaId, phoneNumberId, ...(token ? { token } : {}) },
        }),
      "Saved. Now test the connection.",
    );
    if (ok) {
      setToken("");
      await run(
        "test",
        () => apiFetch<WaSettingsView>("/api/whatsapp/account/test", { json: {} }),
        "Connected to WhatsApp",
      );
    }
  }

  const quality = s.qualityRating ? QUALITY[s.qualityRating] : null;

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            WhatsApp campaigns
            {s.enabled ? <Badge>On</Badge> : <Badge variant="outline">Off</Badge>}
          </CardTitle>
          <CardDescription>
            When on, the people you give access to (WhatsApp → Access) can upload segments, use approved templates and
            send campaigns. Switching off hides the section and stops sending.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex items-center gap-3">
          <Switch
            id="wa-enabled"
            checked={s.enabled}
            disabled={busy !== null || (!s.enabled && !s.connected)}
            onCheckedChange={(on) =>
              run(
                "toggle",
                () => apiFetch<WaSettingsView>("/api/whatsapp/account", { method: "PATCH", json: { enabled: on } }),
                on ? "WhatsApp switched on" : "WhatsApp switched off",
              )
            }
          />
          <Label htmlFor="wa-enabled">{s.enabled ? "On for this account" : "Off"}</Label>
          {!s.enabled && !s.connected && (
            <span className="text-muted-foreground text-sm">Connect and test the number first.</span>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Connection</CardTitle>
          <CardDescription>
            From Meta Business Suite → WhatsApp Manager → API Setup, and a permanent token from Business settings →
            System users (permissions <code>whatsapp_business_management</code> and{" "}
            <code>whatsapp_business_messaging</code>, with the WhatsApp account assigned).
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {s.displayPhoneNumber && !s.lastError && (
            <div className="bg-muted/50 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border p-3 text-sm">
              <span className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="size-4 text-emerald-600" aria-hidden />
                {s.verifiedName ?? "Connected"} · {s.displayPhoneNumber}
              </span>
              <span>
                Quality:{" "}
                {quality ? (
                  <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${quality.className}`}>
                    {quality.label}
                  </span>
                ) : (
                  "—"
                )}
              </span>
              <span>Sending limit: {limitLabel(s.messagingLimit)}</span>
              {s.wabaName && <span>Account: {s.wabaName}</span>}
              <span className="text-muted-foreground">
                {s.webhooksSubscribed ? "Webhooks subscribed" : "Webhooks not subscribed"} · checked{" "}
                {fmtDateTime(s.lastCheckedAt)}
              </span>
            </div>
          )}
          {s.lastError && (
            <Alert variant="destructive">
              <CircleAlert aria-hidden />
              <AlertTitle>Connection problem</AlertTitle>
              <AlertDescription>{s.lastError}</AlertDescription>
            </Alert>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="waba">WhatsApp Business Account ID</Label>
              <Input
                id="waba"
                inputMode="numeric"
                value={wabaId}
                onChange={(e) => setWabaId(e.target.value.trim())}
                aria-invalid={!!errors.wabaId}
              />
              {errors.wabaId && <p className="text-destructive text-xs">{errors.wabaId}</p>}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="pnid">Phone number ID</Label>
              <Input
                id="pnid"
                inputMode="numeric"
                value={phoneNumberId}
                onChange={(e) => setPhoneNumberId(e.target.value.trim())}
                aria-invalid={!!errors.phoneNumberId}
              />
              {errors.phoneNumberId && <p className="text-destructive text-xs">{errors.phoneNumberId}</p>}
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="token">Permanent access token</Label>
              <Input
                id="token"
                type="password"
                autoComplete="off"
                placeholder={s.hasToken ? `Saved (ends …${s.tokenLast4}). Paste a new one to replace it.` : "EAAG…"}
                value={token}
                onChange={(e) => setToken(e.target.value.trim())}
                aria-invalid={!!errors.token}
              />
              {errors.token && <p className="text-destructive text-xs">{errors.token}</p>}
              <p className="text-muted-foreground text-xs">Stored encrypted. It is never shown again.</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={saveConnection}
              disabled={busy !== null || !dirty || !wabaId || !phoneNumberId || (!s.hasToken && !token)}
            >
              {busy === "save" ? <Loader2 className="animate-spin" aria-hidden /> : null} Save and test
            </Button>
            <Button
              variant="outline"
              disabled={busy !== null || dirty || !s.hasToken}
              onClick={() =>
                run(
                  "test",
                  () => apiFetch<WaSettingsView>("/api/whatsapp/account/test", { json: {} }),
                  "Connected to WhatsApp",
                )
              }
            >
              {busy === "test" ? <Loader2 className="animate-spin" aria-hidden /> : <PlugZap aria-hidden />} Test
              connection
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Webhook</CardTitle>
          <CardDescription>
            Delivery reports, replies, opt-outs and template approvals arrive here. In developers.facebook.com → your
            app → WhatsApp → Configuration: paste the callback URL and verify token, then subscribe to{" "}
            <code>messages</code>, <code>message_template_status_update</code> and{" "}
            <code>phone_number_quality_update</code>.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <CopyField label="Callback URL" value={s.webhook.url} />
          <div className="flex flex-col gap-1">
            <span className="text-muted-foreground text-xs">Verify token</span>
            <span className="text-sm">
              {s.webhook.verifyTokenSet ? (
                <>
                  The server&apos;s <code>META_VERIFY_TOKEN</code> (in /etc/lms/lms.env)
                </>
              ) : (
                <span className="text-destructive">META_VERIFY_TOKEN is not set on the server</span>
              )}
            </span>
          </div>
          {!s.webhook.appSecretSet && (
            <Alert variant="destructive" className="sm:col-span-2">
              <CircleAlert aria-hidden />
              <AlertTitle>META_APP_SECRET is missing</AlertTitle>
              <AlertDescription>
                The webhook can&apos;t check that messages really come from Meta, so it refuses them. Set the Meta app
                settings (META_APP_ID, META_APP_SECRET, META_VERIFY_TOKEN) in the server&apos;s env file and restart.
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Cost estimates</CardTitle>
          <CardDescription>
            Shown before a campaign is sent. Meta bills per delivered template message; check WhatsApp Manager → Pricing
            for today&apos;s rates in your currency.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="cm">Marketing (₹ per message)</Label>
            <Input
              id="cm"
              type="number"
              step="0.01"
              min="0"
              className="w-40"
              value={costMarketing}
              onChange={(e) => setCostMarketing(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="cu">Utility (₹ per message)</Label>
            <Input
              id="cu"
              type="number"
              step="0.01"
              min="0"
              className="w-40"
              value={costUtility}
              onChange={(e) => setCostUtility(e.target.value)}
            />
          </div>
          <Button
            variant="outline"
            disabled={
              busy !== null ||
              (Number(costMarketing) === s.costMarketing && Number(costUtility) === s.costUtility) ||
              !(Number(costMarketing) >= 0) ||
              !(Number(costUtility) >= 0)
            }
            onClick={() =>
              run(
                "costs",
                () =>
                  apiFetch<WaSettingsView>("/api/whatsapp/account", {
                    method: "PATCH",
                    json: { costMarketing: Number(costMarketing), costUtility: Number(costUtility) },
                  }),
                "Saved",
              )
            }
          >
            Save rates
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
