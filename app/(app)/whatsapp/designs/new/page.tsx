import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DesignEditor } from "@/components/whatsapp/design-editor";
import { requireUser } from "@/lib/auth/guards";
import { canManageTemplates } from "@/lib/services/wa-templates";

export const metadata: Metadata = { title: "New picture design" };

export default async function NewDesignPage() {
  const user = await requireUser();
  if (!canManageTemplates(user)) redirect("/whatsapp");
  return <DesignEditor />;
}
