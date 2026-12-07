import type { SessionUser } from "@/lib/auth/session";

/** Tabs of the WhatsApp section a user can open (shared by the layout and the page guard). */
export function waTabsFor(u: Pick<SessionUser, "role" | "waEnabled" | "waAccess">, unreadChats = 0) {
  const using = u.waEnabled && u.waAccess;
  return [
    ...(using
      ? [
          { href: "/whatsapp/campaigns", label: "Campaigns" },
          {
            href: "/whatsapp/chats",
            label: unreadChats ? `Chats (${unreadChats > 99 ? "99+" : unreadChats})` : "Chats",
          },
          { href: "/whatsapp/segments", label: "Segments" },
          { href: "/whatsapp/templates", label: "Templates" },
        ]
      : []),
    ...(using && u.role !== "caller"
      ? [
          { href: "/whatsapp/designs", label: "Picture designs" },
          { href: "/whatsapp/opt-outs", label: "Opt-outs" },
        ]
      : []),
    ...(u.role === "super_admin" || (using && u.role === "admin")
      ? [{ href: "/whatsapp/access", label: "Access" }]
      : []),
    ...(u.role === "super_admin" ? [{ href: "/whatsapp/settings", label: "Settings" }] : []),
  ];
}

/** Sidebar shows WhatsApp to the Super Admin (to set it up) and to anyone who can use it. */
export const showWhatsAppNav = (u: Pick<SessionUser, "role" | "waEnabled" | "waAccess">) =>
  u.role === "super_admin" || (u.waEnabled && u.waAccess);
