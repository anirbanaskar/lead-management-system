import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LeadForm } from "@/components/leads/lead-form";
import type { LeadFormValues } from "@/lib/lead-form-values";
import { requireUser } from "@/lib/auth/guards";
import { isAdminRole, scopeFor } from "@/lib/auth/roles";
import { getLeadDetail } from "@/lib/db/queries/leads";
import { getLookups } from "@/lib/db/queries/taxonomy";
import { leadInScope } from "@/lib/db/sql";
import { formatPhone } from "@/lib/domain/phone";

export const metadata: Metadata = { title: "Edit lead" };

export default async function EditLeadPage({ params }: PageProps<"/leads/[id]/edit">) {
  const user = await requireUser();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const lead = await getLeadDetail(id);
  if (!lead || !leadInScope(scopeFor(user), lead)) notFound();

  const lookups = await getLookups();
  const limitTo = user.role === "super_admin" || user.centreIds.length === 0 ? null : user.centreIds;
  if (limitTo) lookups.centres = lookups.centres.filter((c) => limitTo.includes(c.id) || c.id === lead.centreId);

  const initial: LeadFormValues = {
    fullName: lead.fullName,
    phone: formatPhone(lead.phone),
    altPhone: lead.altPhone ? formatPhone(lead.altPhone) : "",
    email: lead.email ?? "",
    city: lead.city ?? "",
    state: lead.state ?? "",
    centreId: lead.centreId ?? "",
    classId: lead.classId ?? "",
    programId: lead.programId ?? "",
    schoolName: lead.schoolName ?? "",
    board: lead.board ?? "",
    medium: lead.medium ?? "",
    marksPercentage: lead.marksPercentage ? String(Number(lead.marksPercentage)) : "",
    parentName: lead.parentName ?? "",
    parentPhone: lead.parentPhone ? formatPhone(lead.parentPhone) : "",
    sourceId: lead.sourceId,
    priority: lead.priority,
    assignTo: "auto",
    remarks: "",
  };

  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-2xl font-semibold tracking-tight">Edit {lead.fullName}</h1>
      <LeadForm
        mode="edit"
        leadId={lead.id}
        initial={initial}
        lookups={lookups}
        callers={[]}
        canAssign={false}
        canEditSource={isAdminRole(user.role)}
      />
    </div>
  );
}
