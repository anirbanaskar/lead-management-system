import Link from "next/link";
import { GraduationCap } from "lucide-react";
import { Header } from "@/components/layout/header";
import { QueuePanel } from "@/components/layout/queue-panel";
import { SidebarNav } from "@/components/layout/sidebar-nav";
import { CallLoggerProvider } from "@/components/calls/call-logger";
import { QueueProvider } from "@/components/queue/queue-context";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/guards";
import { homePathFor, isAdminRole, ROLE_LABEL } from "@/lib/auth/roles";
import { getSetting } from "@/lib/db/queries/settings";
import { canEditTaxonomy } from "@/lib/services/settings";
import { navFor } from "@/lib/nav";
import { showWhatsAppNav } from "@/lib/whatsapp-nav";

/** Authenticated shell: left nav (desktop), header with search + bell, right work-queue panel. */
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  // The Super Admin works in one project at a time; without one, pick from the list.
  if (!user.projectId) redirect("/platform");
  // WhatsApp shows for the Super Admin (to set it up) and anyone given access once it's on.
  const nav = navFor(user.role).filter((i) => i.href !== "/whatsapp" || showWhatsAppNav(user));
  const admin = isAdminRole(user.role);
  const [escalationAttempts, forwardOnly, canAddStatus] = await Promise.all([
    getSetting("not_connected_escalation_attempts"),
    getSetting("auto_stage_forward_only"),
    admin ? canEditTaxonomy(user, "call-statuses") : Promise.resolve(false),
  ]);

  return (
    <QueueProvider>
      <CallLoggerProvider
        userId={user.id}
        isAdmin={admin}
        canAddStatus={canAddStatus}
        escalationAttempts={escalationAttempts}
        forwardOnly={forwardOnly}
      >
        <div className="flex min-h-dvh">
          <aside className="bg-sidebar sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r lg:flex">
            <Link href={homePathFor(user.role)} className="flex h-14 items-center gap-2 border-b px-4 font-semibold">
              <GraduationCap className="text-primary size-5 shrink-0" aria-hidden />
              <span className="flex min-w-0 flex-col leading-tight">
                <span>Admissions CRM</span>
                <span className="text-muted-foreground truncate text-xs font-normal">{user.projectName}</span>
              </span>
            </Link>
            <div className="flex-1 overflow-y-auto p-3">
              <SidebarNav items={nav} />
            </div>
            <div className="text-muted-foreground border-t p-4 text-xs">
              Signed in as <span className="text-foreground font-medium">{ROLE_LABEL[user.role]}</span>
            </div>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col">
            <Header
              user={{ name: user.name, email: user.email, role: user.role, projectName: user.projectName }}
              nav={nav}
            />
            <div className="flex flex-1">
              <main className="min-w-0 flex-1 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:p-6">{children}</main>
              <aside
                aria-label="Work queue"
                className="sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-80 shrink-0 overflow-y-auto border-l p-4 xl:block"
              >
                <QueuePanel isAdmin={admin} />
              </aside>
            </div>
          </div>
        </div>
      </CallLoggerProvider>
    </QueueProvider>
  );
}
