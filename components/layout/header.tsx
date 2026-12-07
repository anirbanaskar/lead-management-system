"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { GraduationCap, ListTodo, LogOut, Menu } from "lucide-react";
import { toast } from "sonner";
import { GlobalSearch } from "@/components/layout/global-search";
import { NotificationsBell } from "@/components/layout/notifications-bell";
import { DeviceMenuItems } from "@/components/pwa/device-menu-items";
import { forgetPushOnThisDevice } from "@/components/pwa/push-store";
import { QueuePanel } from "@/components/layout/queue-panel";
import { useQueue } from "@/components/queue/queue-context";
import { SidebarNav } from "@/components/layout/sidebar-nav";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ROLE_LABEL, type Role } from "@/lib/auth/roles";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import type { NavItem } from "@/lib/nav";

export interface HeaderUser {
  name: string;
  email: string;
  projectName: string | null;
  role: Role;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");

export function Header({ user, nav }: { user: HeaderUser; nav: NavItem[] }) {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);

  async function logout() {
    try {
      await forgetPushOnThisDevice();
      await apiFetch("/api/auth/logout", { method: "POST" });
      router.replace("/login");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not sign out.");
    }
  }

  return (
    <header className="bg-background/95 supports-[backdrop-filter]:bg-background/80 sticky top-0 z-30 flex h-14 items-center gap-2 border-b px-3 backdrop-blur sm:px-4">
      <Button
        variant="ghost"
        size="icon-lg"
        className="lg:hidden"
        aria-label="Open menu"
        onClick={() => setMenuOpen(true)}
      >
        <Menu />
      </Button>

      <GlobalSearch />

      <div className="ml-auto flex items-center gap-1">
        <QueueButton onClick={() => setQueueOpen(true)} />
        <NotificationsBell />

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button variant="ghost" size="icon-lg" className="rounded-full" aria-label="Account menu">
                <Avatar className="size-8">
                  <AvatarFallback className="text-xs">{initials(user.name)}</AvatarFallback>
                </Avatar>
              </Button>
            }
          />
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel>
                <div className="flex flex-col">
                  <span className="text-foreground truncate font-medium">{user.name}</span>
                  <span className="truncate text-xs font-normal">{user.email}</span>
                  <span className="mt-1 text-xs font-normal">
                    {ROLE_LABEL[user.role]}
                    {user.projectName ? ` · ${user.projectName}` : ""}
                  </span>
                </div>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DeviceMenuItems />
            <DropdownMenuItem onClick={logout}>
              <LogOut aria-hidden />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent side="left" className="p-0 data-[side=left]:w-72">
          <SheetHeader className="border-b">
            <SheetTitle className="flex items-center gap-2">
              <GraduationCap className="text-primary size-5" aria-hidden /> Admissions CRM
            </SheetTitle>
          </SheetHeader>
          <div className="p-3">
            <SidebarNav items={nav} onNavigate={() => setMenuOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>

      <Sheet open={queueOpen} onOpenChange={setQueueOpen}>
        <SheetContent side="right" className="overflow-y-auto data-[side=right]:w-[88vw] data-[side=right]:max-w-sm">
          <SheetHeader className="sr-only">
            <SheetTitle>Work queue</SheetTitle>
          </SheetHeader>
          <div className="p-4 pt-12">
            <QueuePanel isAdmin={user.role !== "caller"} onNavigate={() => setQueueOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>
    </header>
  );
}

/** Mobile/tablet: opens the work-queue drawer; the badge shows what needs action now. */
function QueueButton({ onClick }: { onClick: () => void }) {
  const { data } = useQueue();
  const urgent = data ? data.counts.overdue + data.counts.unattended : 0;
  return (
    <Button
      variant="ghost"
      size="icon-lg"
      className="relative xl:hidden"
      aria-label={urgent ? `Open work queue, ${urgent} need action` : "Open work queue"}
      onClick={onClick}
    >
      <ListTodo />
      {urgent > 0 && (
        <span className="bg-destructive absolute -top-0.5 -right-0.5 min-w-5 rounded-full px-1 text-[11px] leading-5 font-semibold text-white">
          {urgent > 99 ? "99+" : urgent}
        </span>
      )}
    </Button>
  );
}
