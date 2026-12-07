"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import type { AppSettings } from "@/lib/services/settings";

const NUMBERS: { key: keyof AppSettings; label: string; unit: string; hint: string; min: number; max: number }[] = [
  {
    key: "unattended_sla_minutes",
    label: "Unattended lead alert",
    unit: "minutes",
    hint: "A new lead turns red in the work queue after this long without a call.",
    min: 5,
    max: 10080,
  },
  {
    key: "not_connected_escalation_attempts",
    label: "Suggest “Not Reachable – Closed” after",
    unit: "failed attempts",
    hint: "Only a suggestion: the caller still decides.",
    min: 1,
    max: 50,
  },
  {
    key: "never_called_alert_hours",
    label: "Never-called warning on dashboard",
    unit: "hours",
    hint: "Leads older than this with no call show under follow-up health.",
    min: 1,
    max: 720,
  },
  {
    key: "follow_up_on_time_grace_minutes",
    label: "Follow-up counts as on time within",
    unit: "minutes",
    hint: "Grace period after the scheduled time.",
    min: 0,
    max: 1440,
  },
  {
    key: "follow_up_reminder_minutes",
    label: "Remind callers before a follow-up",
    unit: "minutes",
    hint: "Push and in-app reminder lead time.",
    min: 5,
    max: 240,
  },
  {
    key: "daily_digest_hour_ist",
    label: "Morning summary push at",
    unit: "o'clock IST (−1 = off)",
    hint: "Each caller gets one notification with today's overdue, due and new counts.",
    min: -1,
    max: 23,
  },
];

export function AppSettingsForm({ initial, canEdit }: { initial: AppSettings; canEdit: boolean }) {
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [pending, setPending] = useState(false);
  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => setValues((s) => ({ ...s, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      await apiFetch("/api/settings/app", { method: "PATCH", json: values });
      toast.success("Settings saved");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save settings.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {!canEdit && (
        <p className="text-muted-foreground flex items-center gap-1 text-sm">
          <Lock className="size-3.5" aria-hidden /> Only the Super Admin can change these.
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Permissions</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Label htmlFor="taxonomy">Admins can add call statuses, sources and programs</Label>
              <p className="text-muted-foreground text-xs">
                Centres, classes and stages always stay with the Super Admin.
              </p>
            </div>
            <Switch
              id="taxonomy"
              checked={values.admins_can_manage_taxonomy}
              disabled={!canEdit}
              onCheckedChange={(v) => set("admins_can_manage_taxonomy", v)}
            />
          </div>
          <div className="flex items-start justify-between gap-4">
            <div>
              <Label htmlFor="forward">Call statuses only move leads forward in the pipeline</Label>
              <p className="text-muted-foreground text-xs">
                E.g. a later “Interested” won’t pull a lead back from “Campus Visit Done”. Lost and Admitted always
                apply.
              </p>
            </div>
            <Switch
              id="forward"
              checked={values.auto_stage_forward_only}
              disabled={!canEdit}
              onCheckedChange={(v) => set("auto_stage_forward_only", v)}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Calling and follow-ups</CardTitle>
          <CardDescription>Used by the work queue (Milestone 3) and dashboard (Milestone 5).</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          {NUMBERS.map((n) => (
            <Field key={n.key} id={n.key} label={n.label} hint={n.hint}>
              <div className="flex items-center gap-2">
                <Input
                  id={n.key}
                  type="number"
                  inputMode="numeric"
                  min={n.min}
                  max={n.max}
                  required
                  disabled={!canEdit}
                  value={String(values[n.key])}
                  onChange={(e) => set(n.key, Number(e.target.value) as never)}
                  className="h-10 w-28"
                />
                <span className="text-muted-foreground text-sm">{n.unit}</span>
              </div>
            </Field>
          ))}
        </CardContent>
      </Card>

      {canEdit && (
        <div>
          <Button type="submit" disabled={pending}>
            Save settings
          </Button>
        </div>
      )}
    </form>
  );
}
