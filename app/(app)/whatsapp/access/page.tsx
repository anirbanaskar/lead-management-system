import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { WaAccess } from "@/components/whatsapp/wa-access";
import { requireRole } from "@/lib/auth/guards";
import { listAccess } from "@/lib/services/whatsapp";

export const metadata: Metadata = { title: "WhatsApp access" };

export default async function WaAccessPage() {
  const user = await requireRole("super_admin", "admin");
  if (user.role === "admin" && !(user.waEnabled && user.waAccess)) redirect("/whatsapp");
  return <WaAccess users={await listAccess(user)} isSuperAdmin={user.role === "super_admin"} />;
}
