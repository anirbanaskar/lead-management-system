import type { Metadata } from "next";
import { LeadForm } from "@/components/leads/lead-form";
import { emptyLeadValues } from "@/lib/lead-form-values";
import { requireUser } from "@/lib/auth/guards";
import { isAdminRole } from "@/lib/auth/roles";
import { getLookups } from "@/lib/db/queries/taxonomy";
import { listActiveCallers } from "@/lib/db/queries/user-admin";

export const metadata: Metadata = { title: "New lead" };

export default async function NewLeadPage({ searchParams }: PageProps<"/leads/new">) {
  // Prefill from a WhatsApp chat ("Add as lead"): ?phone=+91…&name=…
  const sp = await searchParams;
  const pre = (k: string, max: number) => (typeof sp[k] === "string" ? (sp[k] as string).trim().slice(0, max) : "");
  const user = await requireUser();
  const admin = isAdminRole(user.role);
  const limitTo = user.role === "super_admin" || user.centreIds.length === 0 ? null : user.centreIds;
  const [lookups, callers] = await Promise.all([
    getLookups(),
    admin ? listActiveCallers(limitTo) : Promise.resolve([]),
  ]);
  if (limitTo) lookups.centres = lookups.centres.filter((c) => limitTo.includes(c.id));

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">New lead</h1>
        <p className="text-muted-foreground text-sm">
          {user.role === "caller"
            ? "The lead will be assigned to you."
            : "We check the mobile number for duplicates as you type."}
        </p>
      </div>
      {lookups.centres.length === 0 ? (
        <p className="text-muted-foreground rounded-lg border p-6 text-sm">
          No centres are available.{" "}
          {user.role === "super_admin"
            ? "Add one in Settings → Centres."
            : "Ask the Super Admin to add you to a centre."}
        </p>
      ) : (
        <LeadForm
          mode="create"
          initial={{ ...emptyLeadValues(lookups), fullName: pre("name", 120), phone: pre("phone", 20) }}
          lookups={lookups}
          callers={callers}
          canAssign={admin}
          canEditSource
        />
      )}
    </div>
  );
}
