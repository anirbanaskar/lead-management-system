"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import type { WaAccessRow } from "@/lib/db/queries/whatsapp";
import { fmtDate } from "@/lib/format";

/**
 * Who may send WhatsApp campaigns. Super Admin: Admins and Callers. Admins: their centres' Callers.
 * The daily limit caps how many messages that person can send per day (blank = no limit).
 */
export function WaAccess({ users, isSuperAdmin }: { users: WaAccessRow[]; isSuperAdmin: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [limits, setLimits] = useState<Record<string, string>>(
    Object.fromEntries(users.map((u) => [u.id, u.dailyLimit === null ? "" : String(u.dailyLimit)])),
  );

  async function save(u: WaAccessRow, access: boolean, limitText?: string) {
    const raw = (limitText ?? limits[u.id] ?? "").trim();
    const dailyLimit = raw === "" ? null : Number(raw);
    if (dailyLimit !== null && (!Number.isInteger(dailyLimit) || dailyLimit < 0)) {
      toast.error("The daily limit must be a whole number, or blank for no limit.");
      return;
    }
    setBusy(u.id);
    try {
      await apiFetch(`/api/whatsapp/access/${u.id}`, {
        method: "PATCH",
        // First grant without a typed limit: the server applies the default for Callers.
        json: { access, ...(access && !u.whatsappAccess && raw === "" ? {} : { dailyLimit }) },
      });
      toast.success(
        access ? (u.whatsappAccess ? "Limit saved" : `${u.name} can now use WhatsApp`) : `Access removed for ${u.name}`,
      );
      router.refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save.");
    } finally {
      setBusy(null);
    }
  }

  if (users.length === 0) {
    return (
      <p className="text-muted-foreground rounded-lg border p-8 text-center text-sm">
        {isSuperAdmin ? "No Admins or Callers yet." : "No Callers in your centres yet."}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-sm">
        {isSuperAdmin
          ? "Admins you switch on can send campaigns, see every campaign in their centres and give access to their Callers."
          : "Callers you switch on can send campaigns with approved templates and see their own reports."}{" "}
        The daily limit is the most messages that person can send in a day (blank = no limit).
      </p>
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Person</TableHead>
              <TableHead className="hidden md:table-cell">Centres</TableHead>
              <TableHead>WhatsApp</TableHead>
              <TableHead>Daily limit</TableHead>
              <TableHead className="hidden lg:table-cell">Given by</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((u) => {
              const changed = (limits[u.id] ?? "") !== (u.dailyLimit === null ? "" : String(u.dailyLimit));
              return (
                <TableRow key={u.id} className={u.isActive ? undefined : "opacity-60"}>
                  <TableCell>
                    <div className="font-medium">{u.name}</div>
                    <div className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
                      {u.email}
                      <Badge variant="outline" className="ml-1">
                        {u.role === "admin" ? "Admin" : "Caller"}
                      </Badge>
                      {!u.isActive && <Badge variant="secondary">Deactivated</Badge>}
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-sm md:table-cell">
                    {u.centreNames.length ? u.centreNames.join(", ") : "All centres"}
                  </TableCell>
                  <TableCell>
                    <Switch
                      aria-label={`WhatsApp access for ${u.name}`}
                      checked={u.whatsappAccess}
                      disabled={busy === u.id || (!u.isActive && !u.whatsappAccess)}
                      onCheckedChange={(on) => save(u, on)}
                    />
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Input
                        aria-label={`Daily message limit for ${u.name}`}
                        type="number"
                        min={0}
                        step={50}
                        placeholder="No limit"
                        className="w-28"
                        disabled={!u.whatsappAccess || busy === u.id}
                        value={limits[u.id] ?? ""}
                        onChange={(e) => setLimits((l) => ({ ...l, [u.id]: e.target.value }))}
                      />
                      {changed && u.whatsappAccess && (
                        <Button size="sm" variant="outline" disabled={busy === u.id} onClick={() => save(u, true)}>
                          Save
                        </Button>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden text-xs lg:table-cell">
                    {u.whatsappAccess && u.grantedByName ? `${u.grantedByName}, ${fmtDate(u.grantedAt)}` : "—"}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
