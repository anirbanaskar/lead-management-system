"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ArrowRight, Building2, LogOut, MoreHorizontal, Plus } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import { PASSWORD_MIN_LENGTH } from "@/lib/auth/password-rules";

export interface ProjectItem {
  id: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  users: number;
  admins: number;
  leads: number;
  lastLeadAt: string | null;
}

const fmt = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Kolkata",
      }).format(new Date(iso))
    : "—";

const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

export function PlatformSignOut() {
  const router = useRouter();
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={async () => {
        await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
        router.replace("/login");
        router.refresh();
      }}
    >
      <LogOut aria-hidden /> Sign out
    </Button>
  );
}

type Dialogs =
  { kind: "create" } | { kind: "rename"; project: ProjectItem } | { kind: "deactivate"; project: ProjectItem } | null;

export function ProjectsManager({ projects, currentId }: { projects: ProjectItem[]; currentId: string | null }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function open(id: string) {
    setBusy(id);
    try {
      const res = await apiFetch<{ redirectTo: string }>("/api/platform/switch", { json: { projectId: id } });
      router.replace(res.redirectTo);
      router.refresh();
    } catch (err) {
      toast.error(errText(err, "Could not open the project."));
      setBusy(null);
    }
  }

  async function setActive(p: ProjectItem, isActive: boolean) {
    try {
      await apiFetch(`/api/platform/projects/${p.id}`, { method: "PATCH", json: { isActive } });
      toast.success(isActive ? `${p.name} reactivated` : `${p.name} deactivated`);
      setDialog(null);
      router.refresh();
    } catch (err) {
      toast.error(errText(err, "Could not save."));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Projects</h1>
          <p className="text-muted-foreground text-sm">
            One project per client. Each has its own team, leads, settings and integrations.
          </p>
        </div>
        <Button onClick={() => setDialog({ kind: "create" })}>
          <Plus aria-hidden /> New project
        </Button>
      </div>

      {projects.length === 0 ? (
        <Card>
          <CardContent className="text-muted-foreground py-10 text-center text-sm">
            No projects yet. Create one for your first client.
          </CardContent>
        </Card>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {projects.map((p) => (
            <li key={p.id}>
              <Card className={p.isActive ? "" : "opacity-70"}>
                <CardContent className="flex flex-col gap-3">
                  <div className="flex items-start gap-2">
                    <Building2 className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{p.name}</p>
                      <p className="text-muted-foreground text-xs">Created {fmt(p.createdAt)}</p>
                    </div>
                    {p.id === currentId && <Badge variant="secondary">Open now</Badge>}
                    {!p.isActive && <Badge variant="outline">Deactivated</Badge>}
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button variant="ghost" size="icon-sm" aria-label={`More for ${p.name}`}>
                            <MoreHorizontal aria-hidden />
                          </Button>
                        }
                      />
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => setDialog({ kind: "rename", project: p })}>
                          Rename
                        </DropdownMenuItem>
                        {p.isActive ? (
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => setDialog({ kind: "deactivate", project: p })}
                          >
                            Deactivate
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem onClick={() => void setActive(p, true)}>Reactivate</DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  <dl className="grid grid-cols-3 gap-2 text-center">
                    <Stat label="Leads" value={p.leads.toLocaleString("en-IN")} />
                    <Stat label="Users" value={`${p.users}`} hint={`${p.admins} admin${p.admins === 1 ? "" : "s"}`} />
                    <Stat label="Last lead" value={fmt(p.lastLeadAt)} />
                  </dl>
                  <Button
                    variant={p.id === currentId ? "default" : "outline"}
                    disabled={!p.isActive || busy !== null}
                    onClick={() => void open(p.id)}
                  >
                    Open <ArrowRight aria-hidden />
                  </Button>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {dialog?.kind === "create" && (
        <CreateProjectDialog
          onClose={() => setDialog(null)}
          onCreated={() => {
            setDialog(null);
            router.refresh();
          }}
        />
      )}
      {dialog?.kind === "rename" && (
        <RenameDialog
          project={dialog.project}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            router.refresh();
          }}
        />
      )}
      {dialog?.kind === "deactivate" && (
        <Dialog open onOpenChange={(o) => !o && setDialog(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Deactivate {dialog.project.name}?</DialogTitle>
              <DialogDescription>
                Its people are signed out and can&apos;t sign in, and its webhooks stop taking leads. Nothing is deleted
                — reactivate it any time.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={() => void setActive(dialog.project, false)}>
                Deactivate
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-muted/50 rounded-md px-2 py-1.5">
      <dt className="text-muted-foreground text-[11px]">{label}</dt>
      <dd className="truncate text-sm font-medium">{value}</dd>
      {hint && <dd className="text-muted-foreground text-[11px]">{hint}</dd>}
    </div>
  );
}

function Field({ id, label, ...props }: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={id} {...props} />
    </div>
  );
}

function CreateProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? "");
    setPending(true);
    setError(null);
    try {
      await apiFetch("/api/platform/projects", {
        json: {
          name: v("name"),
          admin: {
            name: v("adminName"),
            email: v("adminEmail"),
            phone: v("adminPhone") || null,
            password: v("adminPassword"),
          },
        },
      });
      toast.success(`${v("name")} created`);
      onCreated();
    } catch (err) {
      setError(errText(err, "Could not create the project."));
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>
            A separate CRM for one client, with the default stages, call statuses and sources. Their first Admin adds
            the rest of the team.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <Field id="name" label="Client / project name" required maxLength={120} autoFocus />
          <fieldset className="flex flex-col gap-3 rounded-md border p-3">
            <legend className="px-1 text-sm font-medium">First Admin</legend>
            <Field id="adminName" label="Name" required minLength={2} maxLength={120} />
            <Field id="adminEmail" label="Email" type="email" required maxLength={254} />
            <Field id="adminPhone" label="Phone (optional)" type="tel" maxLength={30} />
            <Field
              id="adminPassword"
              label="Password"
              type="text"
              required
              minLength={PASSWORD_MIN_LENGTH}
              autoComplete="off"
              aria-describedby="pw-hint"
            />
            <p id="pw-hint" className="text-muted-foreground text-xs">
              At least {PASSWORD_MIN_LENGTH} characters with letters and a number. Share it with them; they sign in at
              the same address as everyone else.
            </p>
          </fieldset>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              Create project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenameDialog({
  project,
  onClose,
  onSaved,
}: {
  project: ProjectItem;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [pending, setPending] = useState(false);
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name") ?? "");
    setPending(true);
    try {
      await apiFetch(`/api/platform/projects/${project.id}`, { method: "PATCH", json: { name } });
      toast.success("Renamed");
      onSaved();
    } catch (err) {
      toast.error(errText(err, "Could not rename."));
      setPending(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rename {project.name}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <Field id="name" label="Name" defaultValue={project.name} required maxLength={120} autoFocus />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
