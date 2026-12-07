import type { Metadata } from "next";
import { requestTime } from "@/lib/request-time";
import { UsersManager } from "@/components/users/users-manager";
import { requireRole } from "@/lib/auth/guards";
import { creatableRoles } from "@/lib/auth/roles";
import { listCentres } from "@/lib/db/queries/centres";
import { listActiveCallers, listManagedUsers } from "@/lib/db/queries/user-admin";

export const metadata: Metadata = { title: "Users" };

export default async function UsersPage() {
  const user = await requireRole("super_admin", "admin");
  const scoped = user.role === "admin" && user.centreIds.length > 0;
  const [users, centres, callers] = await Promise.all([
    listManagedUsers(user),
    listCentres(scoped ? { ids: user.centreIds, activeOnly: true } : { activeOnly: true }),
    listActiveCallers(scoped ? user.centreIds : null),
  ]);

  return (
    <UsersManager
      viewer={{ id: user.id, role: user.role }}
      users={users}
      centres={centres.map((c) => ({ id: c.id, name: c.name }))}
      callers={callers}
      now={requestTime()}
      creatable={creatableRoles(user.role).filter((r): r is "admin" | "caller" => r !== "super_admin")}
    />
  );
}
