"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { KeyRound, Pencil, Plus, RefreshCw, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { FormDialog, type FormOptions } from "@/components/integrations/form-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { CopyField } from "@/components/forms/copy-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import type { IntakeListItem, IntakeOutcome } from "@/lib/db/queries/intakes";
import type { IntegrationForm, MetaPage } from "@/lib/db/queries/integrations";
import type { RefTarget } from "@/lib/domain/lead-fields";
import { fmtDateTime, fmtRelative } from "@/lib/format";

interface Props {
  appUrl: string;
  status: { meta: boolean; webhook: boolean; failing: number; last24h: number };
  pages: MetaPage[];
  forms: IntegrationForm[];
  intakes: IntakeListItem[];
  unmatched: { formId: string; target: RefTarget; text: string; count: number }[];
  options: FormOptions;
}

const OUTCOME: Record<IntakeOutcome, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> =
  {
    pending: { label: "Processing", variant: "outline" },
    created: { label: "New lead", variant: "default" },
    reenquiry: { label: "Re-enquiry", variant: "secondary" },
    updated: { label: "Updated", variant: "secondary" },
    invalid: { label: "Rejected", variant: "destructive" },
    error: { label: "Failed — retrying", variant: "destructive" },
    test: { label: "Test lead", variant: "outline" },
    skipped: { label: "Skipped", variant: "outline" },
  };
const CHANNEL: Record<string, string> = { meta: "Meta", google_ads: "Google Ads", webhook: "Website" };

export function IntegrationsManager({ appUrl, status, pages, forms, intakes, unmatched, options }: Props) {
  const router = useRouter();
  const refresh = () => router.refresh();
  const [editing, setEditing] = useState<IntegrationForm | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [addingGoogle, setAddingGoogle] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  async function act(key: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(key);
    try {
      await fn();
      if (ok) toast.success(ok);
      refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  }

  const metaForms = forms.filter((f) => f.platform === "meta");
  const googleForms = forms.filter((f) => f.platform === "google_ads");
  const metaUrl = `${appUrl}/api/integrations/meta/webhook`;
  const googleUrl = `${appUrl}/api/integrations/google-ads/webhook`;
  const webhookUrl = `${appUrl}/api/webhooks/leads`;

  return (
    <section className="flex flex-col gap-6">
      <div>
        <h2 className="text-lg font-semibold">Integrations</h2>
        <p className="text-muted-foreground max-w-2xl text-sm">
          Leads from Meta, Google Ads and your website arrive here automatically, go round-robin to the centre’s Callers
          and send them a push. A phone number we already have becomes a re-enquiry on the existing lead.
        </p>
        <p className="text-muted-foreground mt-1 text-xs">
          {status.last24h} received in the last 24 hours
          {status.failing > 0 && <span className="text-destructive"> · {status.failing} failing (see Deliveries)</span>}
        </p>
      </div>

      {/* ---------------- Meta ---------------- */}
      <Card>
        <CardHeader>
          <CardTitle>Meta Lead Ads (Facebook &amp; Instagram)</CardTitle>
          <CardDescription>
            Connect each Facebook Page that runs lead ads. Setup steps are in the README.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {!status.meta && (
            <Alert>
              <KeyRound aria-hidden />
              <AlertTitle>Not configured on the server</AlertTitle>
              <AlertDescription>
                Set META_APP_ID, META_APP_SECRET and META_VERIFY_TOKEN in the server environment and restart the app.
              </AlertDescription>
            </Alert>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <CopyField label="Callback URL (Meta app → Webhooks → Page)" value={metaUrl} />
            <div className="text-muted-foreground flex flex-col gap-1 text-xs">
              <span>Verify token</span>
              <span className="py-1.5">The value of META_VERIFY_TOKEN. Subscribe to the “leadgen” field.</span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Pages</h3>
            <Button size="sm" disabled={!status.meta} onClick={() => setConnecting(true)}>
              <Plus aria-hidden /> Connect a Page
            </Button>
          </div>
          {pages.length === 0 ? (
            <p className="text-muted-foreground rounded-lg border p-4 text-sm">No Pages connected yet.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {pages.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{p.pageName ?? p.pageId}</span>
                      {p.isSubscribed ? (
                        <Badge variant="secondary">Receiving leads</Badge>
                      ) : (
                        <Badge variant="destructive">Not subscribed</Badge>
                      )}
                      {!p.isActive && <Badge variant="outline">off</Badge>}
                    </div>
                    <p className="text-muted-foreground text-xs">
                      Page {p.pageId} · {p.formCount} form{p.formCount === 1 ? "" : "s"}
                      {p.lastVerifiedAt ? ` · checked ${fmtRelative(p.lastVerifiedAt)}` : ""}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() =>
                      act(`sync:${p.id}`, async () => {
                        const r = await apiFetch<{ total: number; created: number }>(
                          `/api/integrations/meta/pages/${p.id}/sync-forms`,
                          { method: "POST" },
                        );
                        toast.success(`${r.total} forms found, ${r.created} new`);
                      })
                    }
                  >
                    <RefreshCw className={busy === `sync:${p.id}` ? "animate-spin" : undefined} aria-hidden /> Sync
                    forms
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() =>
                      act(
                        `sub:${p.id}`,
                        () => apiFetch(`/api/integrations/meta/pages/${p.id}/subscribe`, { method: "POST" }),
                        "Subscription checked",
                      )
                    }
                  >
                    Re-subscribe
                  </Button>
                  <Switch
                    aria-label={`${p.pageName ?? p.pageId} on`}
                    checked={p.isActive}
                    onCheckedChange={(v) =>
                      act(`act:${p.id}`, () =>
                        apiFetch(`/api/integrations/meta/pages/${p.id}`, { method: "PATCH", json: { isActive: v } }),
                      )
                    }
                  />
                </li>
              ))}
            </ul>
          )}

          <FormsTable
            title="Meta forms"
            forms={metaForms}
            empty="Forms appear here after “Sync forms”, or when their first lead arrives."
            onEdit={setEditing}
            renderActions={(f) => <BackfillButton form={f} onDone={refresh} />}
          />
        </CardContent>
      </Card>

      {/* ---------------- Google Ads ---------------- */}
      <Card>
        <CardHeader>
          <CardTitle>Google Ads lead forms</CardTitle>
          <CardDescription>
            In Google Ads: the lead form asset → Lead delivery → Webhook integration. Paste the URL and the form’s key,
            then press “Send test data”.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <CopyField label="Webhook URL" value={googleUrl} />
          <FormsTable
            title="Forms"
            forms={googleForms}
            empty="Add a form to get its key."
            onEdit={setEditing}
            action={
              <Button size="sm" onClick={() => setAddingGoogle(true)}>
                <Plus aria-hidden /> Add Google form
              </Button>
            }
            renderExtra={(f) => (
              <div className="mt-2 max-w-md">
                <CopyField label="Key" value={f.googleKey ?? ""} secret />
              </div>
            )}
            renderActions={(f) => (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy !== null}
                onClick={() => {
                  if (
                    !window.confirm(
                      "Make a new key? Leads sent with the old key will be refused until you update Google Ads.",
                    )
                  )
                    return;
                  void act(
                    `rot:${f.id}`,
                    () => apiFetch(`/api/integrations/forms/${f.id}/rotate-key`, { method: "POST" }),
                    "New key created",
                  );
                }}
              >
                <RotateCcw aria-hidden /> New key
              </Button>
            )}
          />
        </CardContent>
      </Card>

      {/* ---------------- Website ---------------- */}
      <Card>
        <CardHeader>
          <CardTitle>Website &amp; landing pages</CardTitle>
          <CardDescription>
            Your web developer posts each enquiry here. Field names are matched loosely (name, phone / mobile, email,
            class, program / course, centre, city, utm_*); anything else is kept on the lead.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {!status.webhook && (
            <Alert>
              <KeyRound aria-hidden />
              <AlertTitle>Not configured on the server</AlertTitle>
              <AlertDescription>
                Set INBOUND_WEBHOOK_SECRET (24+ random characters) and restart the app.
              </AlertDescription>
            </Alert>
          )}
          <CopyField label="Webhook URL" value={webhookUrl} />
          <pre className="bg-muted overflow-x-auto rounded-lg p-3 text-xs leading-relaxed">{`curl -X POST ${webhookUrl} \\
  -H "content-type: application/json" \\
  -H "x-webhook-secret: $INBOUND_WEBHOOK_SECRET" \\
  -d '{"name":"Asha Rao","phone":"9876543210","class":"Class 10",
       "program":"NEET","centre":"Salt Lake","external_id":"web-123"}'`}</pre>
          <p className="text-muted-foreground text-xs">
            Replies 201 for a new lead, 200 for a re-enquiry and 422 with the reason when the phone is missing or
            invalid. Send the same <code>external_id</code> again and nothing is created twice.
          </p>
        </CardContent>
      </Card>

      {/* ---------------- Deliveries ---------------- */}
      <Card>
        <CardHeader>
          <CardTitle>Recent deliveries</CardTitle>
          <CardDescription>The last 40 leads received from Meta, Google and the website.</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          {intakes.length === 0 ? (
            <p className="text-muted-foreground p-6 text-sm">Nothing received yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>From</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>Lead</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {intakes.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell className="text-xs whitespace-nowrap">{fmtDateTime(i.receivedAt)}</TableCell>
                    <TableCell className="text-xs">
                      {CHANNEL[i.channel] ?? i.channel}
                      {i.formName && <div className="text-muted-foreground max-w-48 truncate">{i.formName}</div>}
                    </TableCell>
                    <TableCell>
                      <Badge variant={OUTCOME[i.outcome].variant}>{OUTCOME[i.outcome].label}</Badge>
                      {i.error && i.outcome !== "test" && (
                        <div className="text-muted-foreground mt-1 max-w-72 text-xs">{i.error}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm">
                      {i.leadId ? (
                        <Link href={`/leads/${i.leadId}`} className="text-primary hover:underline">
                          {i.leadName}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>
                      {(i.outcome === "error" || i.outcome === "invalid") && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy !== null}
                          onClick={() =>
                            act(`retry:${i.id}`, async () => {
                              const r = await apiFetch<{ outcome: string; error?: string }>(
                                `/api/integrations/intakes/${i.id}/retry`,
                                { method: "POST" },
                              );
                              if (r.error) toast.error(r.error);
                              else toast.success(r.outcome === "created" ? "Lead created" : "Done");
                            })
                          }
                        >
                          Retry
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {editing && (
        <FormDialog
          form={editing}
          options={options}
          unmatched={unmatched.filter((u) => u.formId === editing.id)}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      )}
      {connecting && <ConnectPageDialog onClose={() => setConnecting(false)} onDone={refresh} />}
      {addingGoogle && <AddGoogleDialog onClose={() => setAddingGoogle(false)} onDone={refresh} />}
    </section>
  );
}

function FormsTable({
  title,
  forms,
  empty,
  action,
  onEdit,
  renderExtra,
  renderActions,
}: {
  title: string;
  forms: IntegrationForm[];
  empty: string;
  action?: ReactNode;
  onEdit: (f: IntegrationForm) => void;
  renderExtra?: (f: IntegrationForm) => ReactNode;
  renderActions?: (f: IntegrationForm) => ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {action}
      </div>
      {forms.length === 0 ? (
        <p className="text-muted-foreground rounded-lg border p-4 text-sm">{empty}</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {forms.map((f) => {
            const mapped = Object.values(f.fieldMapping).includes("phone");
            return (
              <li key={f.id} className="flex flex-wrap items-start gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{f.formName ?? f.externalFormId}</span>
                    {!f.isActive && <Badge variant="outline">off</Badge>}
                    {!mapped && <Badge variant="destructive">Phone not mapped</Badge>}
                  </div>
                  <p className="text-muted-foreground text-xs">
                    {f.leadCount.toLocaleString("en-IN")} lead{f.leadCount === 1 ? "" : "s"}
                    {f.lastLeadAt ? ` · last ${fmtRelative(f.lastLeadAt)}` : " · none yet"}
                    {f.lastTestAt ? ` · test received ${fmtRelative(f.lastTestAt)}` : ""}
                    {f.pageName ? ` · ${f.pageName}` : ""}
                  </p>
                  {renderExtra?.(f)}
                </div>
                {renderActions?.(f)}
                <Button variant="outline" size="sm" onClick={() => onEdit(f)}>
                  <Pencil aria-hidden /> Mapping &amp; defaults
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function BackfillButton({ form, onDone }: { form: IntegrationForm; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  async function run(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await apiFetch<{
        fetched: number;
        alreadyHad: number;
        created: number;
        reenquiry: number;
        invalid: number;
        test: number;
        failed: number;
      }>(`/api/integrations/forms/${form.id}/backfill`, { json: { days } });
      toast.success(
        `Fetched ${r.fetched}: ${r.created} new, ${r.reenquiry} re-enquiries, ${r.alreadyHad} already here` +
          (r.invalid + r.failed ? `, ${r.invalid + r.failed} problems (see Deliveries)` : ""),
      );
      setOpen(false);
      onDone();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Backfill failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        Backfill
      </Button>
      {open && (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Backfill “{form.formName}”</DialogTitle>
              <DialogDescription>
                Fetches this form’s leads from Facebook and adds any we missed (for example while the server was down).
                Leads already received are not duplicated.
                {form.lastBackfillAt ? ` Last backfill ${fmtRelative(form.lastBackfillAt)}.` : ""}
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={run} className="flex flex-col gap-4">
              <Field id="bf-days" label="How many days back" hint="Facebook keeps leads for 90 days">
                <Input
                  id="bf-days"
                  type="number"
                  min={1}
                  max={90}
                  value={days}
                  onChange={(e) => setDays(Math.max(1, Math.min(90, Number(e.target.value) || 1)))}
                  className="w-28"
                />
              </Field>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy}>
                  {busy ? "Fetching…" : "Fetch leads"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function ConnectPageDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [pageId, setPageId] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await apiFetch<{
        pageName: string;
        subscribed: boolean;
        subscribeError: string | null;
        forms: number;
        formsError: string | null;
      }>("/api/integrations/meta/pages", { json: { pageId, accessToken: token } });
      toast.success(`${r.pageName} connected · ${r.forms} form${r.forms === 1 ? "" : "s"}`);
      if (!r.subscribed) toast.error(`Not subscribed to leads yet: ${r.subscribeError ?? "unknown error"}`);
      if (r.formsError) toast.error(r.formsError);
      onDone();
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not connect the Page.");
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Connect a Facebook Page</DialogTitle>
          <DialogDescription>
            Use a long-lived Page access token with leads_retrieval, pages_manage_metadata, pages_show_list and
            pages_read_engagement (README → Meta setup). It is stored encrypted and never shown again.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field id="cp-id" label="Page ID" required>
            <Input
              id="cp-id"
              inputMode="numeric"
              value={pageId}
              onChange={(e) => setPageId(e.target.value.trim())}
              required
            />
          </Field>
          <Field id="cp-token" label="Page access token" required>
            <Textarea
              id="cp-token"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              rows={3}
              required
              autoComplete="off"
              spellCheck={false}
              className="font-mono text-xs"
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Checking with Facebook…" : "Connect"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AddGoogleDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [formName, setFormName] = useState("");
  const [externalFormId, setExternalFormId] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch("/api/integrations/forms", { json: { formName, externalFormId } });
      toast.success("Form added — copy its key into Google Ads");
      onDone();
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not add the form.");
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a Google Ads lead form</DialogTitle>
          <DialogDescription>
            We create a key for it. The form id is picked up from the first lead Google sends.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field id="g-name" label="Name" required hint="For you, e.g. “NEET 2026 – Search campaign”">
            <Input id="g-name" value={formName} onChange={(e) => setFormName(e.target.value)} required />
          </Field>
          <Field id="g-id" label="Google form id (optional)">
            <Input id="g-id" value={externalFormId} onChange={(e) => setExternalFormId(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              Add form
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
