import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/guards";
import { homePathFor } from "@/lib/auth/roles";
import { switchProject } from "@/lib/services/projects";

/** Only same-site relative paths, so `?next=` can't be used as an open redirect. */
function safeNext(v: string | string[] | undefined): string | null {
  const s = Array.isArray(v) ? v[0] : v;
  return s && s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") ? s : null;
}

/**
 * The Super Admin's notifications link here: switch to the project the alert belongs to, then
 * go to the lead (or page) it is about.
 */
export default async function OpenProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole("super_admin");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const ok = await switchProject(user, id).then(
    () => true,
    () => false,
  );
  redirect(ok ? (safeNext(sp.next) ?? homePathFor(user.role)) : "/platform");
}
