import type { Metadata } from "next";
import Link from "next/link";
import { GraduationCap } from "lucide-react";
import { PlatformSignOut, ProjectsManager } from "@/components/platform/projects-manager";
import { requireRole } from "@/lib/auth/guards";
import { listAllProjects } from "@/lib/services/projects";

export const metadata: Metadata = { title: "Projects" };

/** Super Admin: every client project on this install. Open one to work in it. */
export default async function PlatformPage() {
  const user = await requireRole("super_admin");
  const projects = await listAllProjects(user);

  return (
    <div className="bg-muted/30 min-h-dvh">
      <header className="bg-background sticky top-0 z-30 flex h-14 items-center gap-2 border-b px-4">
        <Link href="/platform" className="flex items-center gap-2 font-semibold">
          <GraduationCap className="text-primary size-5" aria-hidden />
          Admissions CRM
        </Link>
        <span className="text-muted-foreground text-sm">· Projects</span>
        <div className="ml-auto flex items-center gap-3">
          <span className="text-muted-foreground hidden truncate text-sm sm:inline">{user.name}</span>
          <PlatformSignOut />
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl p-4 lg:p-6">
        <ProjectsManager
          currentId={user.projectId}
          projects={projects.map((p) => ({
            ...p,
            createdAt: p.createdAt.toISOString(),
            lastLeadAt: p.lastLeadAt?.toISOString() ?? null,
          }))}
        />
      </main>
    </div>
  );
}
