"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import { KeyRound, LogOut, MoreHorizontal, Pencil, Plus, Search, UserCheck, UserX } from "lucide-react";
import { toast } from "sonner";
import { Field, fieldErrorsOf } from "@/components/forms/field";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PASSWORD_MIN_LENGTH } from "@/lib/auth/password-rules";
import { ROLE_LABEL, type Role } from "@/lib/auth/roles";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import type { CallerOption, UserListRow } from "@/lib/db/queries/user-admin";
import { formatPhone } from "@/lib/domain/phone";
import { fmtRelative, initials } from "@/lib/format";
import { cn } from "@/lib/utils";

type Centre = { id: string; name: string };
type Dialogs =
  | { kind: "create"; role: "admin" | "caller" }
  | { kind: "edit"; user: UserListRow }
  | { kind: "password"; user: UserListRow }
  | { kind: "deactivate"; user: UserListRow }
  | null;

export function UsersManager({
  viewer,
  users,
  centres,
  callers,
  creatable,
  now,
}: {
  viewer: { id: string; role: Role };
  users: UserListRow[];
  centres: Centre[];
  callers: CallerOption[];
  creatable: ("admin" | "caller")[];
  now: number;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"caller" | "admin">("caller");
  const [query, setQuery] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [dialog, setDialog] = useState<Dialogs>(null);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter(
      (u) =>
        u.role === tab &&
        (showInactive || u.isActive) &&
        (!q || u.name.toLowerCase().includes(q) || u.email.includes(q) || (u.phone ?? "").includes(q)),
    );
  }, [users, tab, query, showInactive]);
  const inactive = users.filter((u) => u.role === tab && !u.isActive).length;

  async function reactivate(u: UserListRow) {
    try {
      await apiFetch(`/api/users/${u.id}/reactivate`, { method: "POST" });
      toast.success(`${u.name} can sign in again`);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not reactivate.");
    }
  }

  async function signOutEverywhere(u: UserListRow) {
    if (!window.confirm(`Sign ${u.name} out of every phone and computer? They can sign in again with their password.`))
      return;
    try {
      await apiFetch(`/api/users/${u.id}/sign-out-everywhere`, { method: "POST" });
      toast.success(`${u.name} is signed out everywhere`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not sign out.");
    }
  }

  const done = (msg: string) => {
    setDialog(null);
    toast.success(msg);
    router.refresh();
  };

  return (
    <div className="flex max-w-5xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Users</h1>
          <p className="text-muted-foreground text-sm">
            {viewer.role === "super_admin"
              ? "You manage Admins and Callers. Deactivated users keep their history."
              : "You manage the Callers in your centres. Deactivated users keep their history."}
          </p>
        </div>
        <div className="flex gap-2">
          {creatable.map((r) => (
            <Button
              key={r}
              variant={r === tab ? "default" : "outline"}
              onClick={() => setDialog({ kind: "create", role: r })}
            >
              <Plus aria-hidden /> Add {ROLE_LABEL[r]}
            </Button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {viewer.role === "super_admin" && (
          <Tabs value={tab} onValueChange={(v) => setTab(v as "caller" | "admin")}>
            <TabsList>
              <TabsTrigger value="caller">
                Callers ({users.filter((u) => u.role === "caller" && u.isActive).length})
              </TabsTrigger>
              <TabsTrigger value="admin">
                Admins ({users.filter((u) => u.role === "admin" && u.isActive).length})
              </TabsTrigger>
            </TabsList>
          </Tabs>
        )}
        <div className="relative min-w-48 flex-1 sm:max-w-xs">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by name, email, phone"
            aria-label="Filter users"
            className="h-10 pl-9"
          />
        </div>
        {inactive > 0 && (
          <label className="text-muted-foreground flex items-center gap-2 text-sm">
            <Checkbox checked={showInactive} onCheckedChange={(v) => setShowInactive(!!v)} />
            Show {inactive} deactivated
          </label>
        )}
      </div>

      <ul className="divide-y rounded-lg border">
        {list.length === 0 && (
          <li className="text-muted-foreground p-8 text-center text-sm">
            No {tab === "admin" ? "Admins" : "Callers"} yet.
          </li>
        )}
        {list.map((u) => (
          <li key={u.id} className={cn("flex items-center gap-3 p-3", !u.isActive && "bg-muted/40")}>
            <Avatar className="size-9">
              <AvatarFallback className="text-xs">{initials(u.name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn("font-medium", !u.isActive && "text-muted-foreground")}>{u.name}</span>
                {!u.isActive && <Badge variant="secondary">Deactivated</Badge>}
              </div>
              <p className="text-muted-foreground truncate text-xs">
                {u.email}
                {u.phone ? ` · ${formatPhone(u.phone)}` : ""}
              </p>
              <p className="text-muted-foreground mt-0.5 text-xs">
                {u.centreNames.length ? u.centreNames.join(", ") : u.role === "admin" ? "All centres" : "No centre"}
                {u.role === "caller" && ` · ${u.openLeads} open lead${u.openLeads === 1 ? "" : "s"}`}
                {` · last sign-in ${u.lastLoginAt ? fmtRelative(u.lastLoginAt, now) : "never"}`}
              </p>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button variant="ghost" size="icon" aria-label={`Actions for ${u.name}`}>
                    <MoreHorizontal />
                  </Button>
                }
              />
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setDialog({ kind: "edit", user: u })}>
                  <Pencil aria-hidden /> Edit
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setDialog({ kind: "password", user: u })}>
                  <KeyRound aria-hidden /> Set new password
                </DropdownMenuItem>
                {u.isActive && (
                  <DropdownMenuItem onClick={() => signOutEverywhere(u)}>
                    <LogOut aria-hidden /> Sign out of all devices
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                {u.isActive ? (
                  <DropdownMenuItem variant="destructive" onClick={() => setDialog({ kind: "deactivate", user: u })}>
                    <UserX aria-hidden /> Deactivate
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem onClick={() => reactivate(u)}>
                    <UserCheck aria-hidden /> Reactivate
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        ))}
      </ul>

      {dialog?.kind === "create" && (
        <UserFormDialog
          role={dialog.role}
          centres={centres}
          onClose={() => setDialog(null)}
          onSaved={() => done(`${ROLE_LABEL[dialog.role]} created`)}
        />
      )}
      {dialog?.kind === "edit" && (
        <UserFormDialog
          role={dialog.user.role as "admin" | "caller"}
          user={dialog.user}
          centres={centres}
          onClose={() => setDialog(null)}
          onSaved={() => done("Saved")}
        />
      )}
      {dialog?.kind === "password" && (
        <PasswordDialog user={dialog.user} onClose={() => setDialog(null)} onSaved={() => done("Password updated")} />
      )}
      {dialog?.kind === "deactivate" && (
        <DeactivateDialog
          user={dialog.user}
          callers={callers.filter((c) => c.id !== dialog.user.id)}
          onClose={() => setDialog(null)}
          onDone={(msg) => done(msg)}
        />
      )}
    </div>
  );
}

function UserFormDialog({
  role,
  user,
  centres,
  onClose,
  onSaved,
}: {
  role: "admin" | "caller";
  user?: UserListRow;
  centres: Centre[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(user?.name ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [phone, setPhone] = useState(user?.phone ? formatPhone(user.phone) : "");
  const [password, setPassword] = useState("");
  const [centreIds, setCentreIds] = useState<string[]>(
    user?.centreIds.filter((id) => centres.some((c) => c.id === id)) ?? (centres.length === 1 ? [centres[0].id] : []),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setErrors({});
    try {
      if (user) {
        await apiFetch(`/api/users/${user.id}`, { method: "PATCH", json: { name, email, phone, centreIds } });
      } else {
        await apiFetch("/api/users", { json: { name, email, phone, role, password, centreIds } });
      }
      onSaved();
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(fieldErrorsOf(err.details));
        toast.error(err.message);
      } else toast.error("Could not save.");
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{user ? `Edit ${user.name}` : `New ${ROLE_LABEL[role]}`}</DialogTitle>
          {!user && (
            <DialogDescription>
              Share the email and password with them. They can sign in straight away.
            </DialogDescription>
          )}
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <Field id="u-name" label="Full name" required error={errors.name}>
            <Input id="u-name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
          </Field>
          <Field id="u-email" label="Email (sign-in)" required error={errors.email}>
            <Input
              id="u-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="off"
            />
          </Field>
          <Field id="u-phone" label="Mobile" error={errors.phone}>
            <Input id="u-phone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          {!user && (
            <Field
              id="u-password"
              label="Password"
              required
              error={errors.password}
              hint={`At least ${PASSWORD_MIN_LENGTH} characters, with letters and a number.`}
            >
              <Input
                id="u-password"
                type="text"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={PASSWORD_MIN_LENGTH}
                autoComplete="new-password"
              />
            </Field>
          )}
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">
              Centres
              {role === "caller" && <span className="text-destructive">*</span>}
            </legend>
            <p className="text-muted-foreground -mt-1 text-xs">
              {role === "admin"
                ? "Leave all unticked for access to every centre."
                : "The Caller gets leads from these centres."}
            </p>
            <div className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
              {centres.length === 0 && <p className="text-muted-foreground text-sm">Add centres in Settings first.</p>}
              {centres.map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={centreIds.includes(c.id)}
                    onCheckedChange={(v) => setCentreIds((s) => (v ? [...s, c.id] : s.filter((x) => x !== c.id)))}
                  />
                  {c.name}
                </label>
              ))}
            </div>
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {user ? "Save" : `Create ${ROLE_LABEL[role]}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PasswordDialog({ user, onClose, onSaved }: { user: UserListRow; onClose: () => void; onSaved: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      await apiFetch(`/api/users/${user.id}/password`, { json: { password } });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? (fieldErrorsOf(err.details).password ?? err.message) : "Could not update.");
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>New password for {user.name}</DialogTitle>
          <DialogDescription>They will be signed out on every device.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <Field id="pw" label="New password" required error={error}>
            <Input
              id="pw"
              type="text"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={PASSWORD_MIN_LENGTH}
              required
              autoFocus
              autoComplete="new-password"
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              Set password
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeactivateDialog({
  user,
  callers,
  onClose,
  onDone,
}: {
  user: UserListRow;
  callers: CallerOption[];
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const needsReassign = user.role === "caller" && user.openLeads > 0;
  const sameCentre = callers.filter((c) => c.centreIds.some((id) => user.centreIds.includes(id)));
  const [mode, setMode] = useState<"round_robin" | "user">("round_robin");
  const [target, setTarget] = useState(sameCentre[0]?.id ?? callers[0]?.id ?? "");
  const [pending, setPending] = useState(false);

  async function confirm() {
    setPending(true);
    try {
      const res = await apiFetch<{ reassigned: number; leftUnassigned: number }>(`/api/users/${user.id}/deactivate`, {
        json: needsReassign ? { reassign: mode === "user" ? { mode, userId: target } : { mode } } : {},
      });
      const extra =
        res.reassigned > 0
          ? ` · ${res.reassigned} lead(s) reassigned${res.leftUnassigned ? `, ${res.leftUnassigned} left in Unassigned` : ""}`
          : "";
      onDone(`${user.name} deactivated${extra}`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not deactivate.");
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Deactivate {user.name}?</DialogTitle>
          <DialogDescription>
            They can no longer sign in and are signed out now. Their calls and history stay. You can reactivate them
            later.
          </DialogDescription>
        </DialogHeader>
        {needsReassign && (
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 text-sm font-medium">
              {user.name} has {user.openLeads} open lead{user.openLeads === 1 ? "" : "s"}. Who takes them over?
            </legend>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="mode"
                className="mt-1"
                checked={mode === "round_robin"}
                onChange={() => setMode("round_robin")}
              />
              <span>
                Share them round-robin
                <span className="text-muted-foreground block text-xs">
                  Among the active Callers of each lead’s centre. Leads with nobody to take them go to Unassigned.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="mode"
                className="mt-1"
                checked={mode === "user"}
                onChange={() => setMode("user")}
              />
              <span className="flex-1">
                Give them all to one Caller
                {mode === "user" && (
                  <NativeSelect
                    className="mt-2"
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                    aria-label="Caller"
                  >
                    {callers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </span>
            </label>
          </fieldset>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={confirm}
            disabled={pending || (mode === "user" && needsReassign && !target)}
          >
            Deactivate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
