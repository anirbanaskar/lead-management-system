import type { Metadata } from "next";
import { AppSettingsForm } from "@/components/settings/app-settings-form";
import { requireRole } from "@/lib/auth/guards";
import { getAppSettings } from "@/lib/services/settings";

export const metadata: Metadata = { title: "General settings" };

export default async function GeneralSettingsPage() {
  const user = await requireRole("super_admin", "admin");
  return <AppSettingsForm initial={await getAppSettings()} canEdit={user.role === "super_admin"} />;
}
