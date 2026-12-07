import { SettingsNav } from "@/components/settings/settings-nav";
import { requireRole } from "@/lib/auth/guards";

export default async function SettingsLayout({ children }: LayoutProps<"/settings">) {
  const user = await requireRole("super_admin", "admin");
  return (
    <div className="flex max-w-5xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-muted-foreground text-sm">
          Lists used across the app. Items are switched off, never deleted.
        </p>
      </div>
      <SettingsNav isSuperAdmin={user.role === "super_admin"} />
      {children}
    </div>
  );
}
