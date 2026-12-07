import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/guards";
import { homePathFor } from "@/lib/auth/roles";
import { waTabsFor } from "@/lib/whatsapp-nav";

export default async function WhatsAppHome() {
  const user = await requireUser();
  if (user.role === "super_admin" && !user.waEnabled) redirect("/whatsapp/settings");
  redirect(waTabsFor(user)[0]?.href ?? homePathFor(user.role));
}
