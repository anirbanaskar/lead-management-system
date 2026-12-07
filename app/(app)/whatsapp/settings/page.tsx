import type { Metadata } from "next";
import { WaSettings } from "@/components/whatsapp/wa-settings";
import { requireRole } from "@/lib/auth/guards";
import { getWaSettings } from "@/lib/services/whatsapp";

export const metadata: Metadata = { title: "WhatsApp settings" };

export default async function WaSettingsPage() {
  await requireRole("super_admin");
  return <WaSettings initial={await getWaSettings()} />;
}
