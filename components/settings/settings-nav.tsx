"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export const SETTINGS_SECTIONS = [
  { href: "/settings/centres", label: "Centres" },
  { href: "/settings/classes", label: "Classes" },
  { href: "/settings/programs", label: "Programs" },
  { href: "/settings/sources", label: "Sources" },
  { href: "/settings/stages", label: "Stages" },
  { href: "/settings/call-statuses", label: "Call statuses" },
  { href: "/settings/assignment", label: "Assignment rules" },
  { href: "/settings/integrations", label: "Integrations", superAdminOnly: true },
  { href: "/settings/general", label: "General" },
] as const;

export function SettingsNav({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  const pathname = usePathname();
  const sections = SETTINGS_SECTIONS.filter((s) => isSuperAdmin || !("superAdminOnly" in s));
  return (
    <nav aria-label="Settings sections" className="-mx-4 overflow-x-auto px-4 lg:mx-0 lg:px-0">
      <ul className="flex min-w-max gap-1 border-b lg:min-w-0 lg:flex-wrap">
        {sections.map((s) => {
          const active = pathname === s.href;
          return (
            <li key={s.href}>
              <Link
                href={s.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "text-muted-foreground hover:text-foreground inline-flex h-10 items-center border-b-2 border-transparent px-3 text-sm font-medium",
                  active && "border-primary text-foreground",
                )}
              >
                {s.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
