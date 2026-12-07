import { z } from "zod";
import { route } from "@/lib/api";
import { getLeadDetail } from "@/lib/db/queries/leads";
import { notFound } from "@/lib/errors";
import { assertLeadVisible, updateLead } from "@/lib/services/leads";
import { updateLeadSchema } from "@/lib/validation/leads";

const leadId = (v: string | string[]) => {
  const id = String(v);
  if (!z.uuid().safeParse(id).success) throw notFound("Lead not found.");
  return id;
};

export const GET = route({ auth: "user" }, async ({ user, params }) => {
  const lead = await getLeadDetail(leadId(params.id));
  await assertLeadVisible(user, lead);
  return { lead };
});

export const PATCH = route({ auth: "user", body: updateLeadSchema }, async ({ user, params, body, ip }) =>
  updateLead(user, leadId(params.id), body, { ip }),
);

// Leads can never be deleted: there is deliberately no DELETE handler (Next answers 405).
