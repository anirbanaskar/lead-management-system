import type { Metadata } from "next";
import { RulesManager } from "@/components/settings/rules-manager";
import { requireRole } from "@/lib/auth/guards";
import { listAssignmentRules } from "@/lib/db/queries/assignment";
import { getLookups } from "@/lib/db/queries/taxonomy";
import { listActiveCallers } from "@/lib/db/queries/user-admin";

export const metadata: Metadata = { title: "Assignment rules" };

export default async function AssignmentPage() {
  const user = await requireRole("super_admin", "admin");
  const scoped = user.role === "admin" && user.centreIds.length > 0;
  const [rules, lookups, callers] = await Promise.all([
    listAssignmentRules(),
    getLookups(),
    listActiveCallers(scoped ? user.centreIds : null),
  ]);
  return (
    <RulesManager
      rules={rules}
      centres={scoped ? lookups.centres.filter((c) => user.centreIds.includes(c.id)) : lookups.centres}
      programs={lookups.programs}
      sources={lookups.sources}
      callers={callers}
      editableCentreIds={scoped ? user.centreIds : null}
    />
  );
}
