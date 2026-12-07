import type { Role } from "@/lib/auth/roles";

export type NavIcon =
  "my-day" | "dashboard" | "leads" | "calls" | "whatsapp" | "imports" | "users" | "settings" | "sync" | "projects";

export interface NavItem {
  href: string;
  label: string;
  icon: NavIcon;
  roles: readonly Role[];
}

const ADMINS = ["super_admin", "admin"] as const;
const EVERYONE = ["super_admin", "admin", "caller"] as const;

export const NAV_ITEMS: NavItem[] = [
  { href: "/my-day", label: "My Day", icon: "my-day", roles: ["caller"] },
  { href: "/dashboard", label: "Dashboard", icon: "dashboard", roles: EVERYONE },
  { href: "/leads", label: "Leads", icon: "leads", roles: EVERYONE },
  { href: "/calls", label: "Calls", icon: "calls", roles: ADMINS },
  { href: "/whatsapp", label: "WhatsApp", icon: "whatsapp", roles: EVERYONE },
  { href: "/imports", label: "Import leads", icon: "imports", roles: ADMINS },
  { href: "/users", label: "Users", icon: "users", roles: ADMINS },
  { href: "/settings", label: "Settings", icon: "settings", roles: ADMINS },
  { href: "/sync", label: "Sheets sync", icon: "sync", roles: ADMINS },
  // The Super Admin's list of client projects (outside any one project).
  { href: "/platform", label: "All projects", icon: "projects", roles: ["super_admin"] },
];

export const navFor = (role: Role) => NAV_ITEMS.filter((i) => i.roles.includes(role));
