import { route } from "@/lib/api";
import { scopeFor } from "@/lib/auth/roles";

export const GET = route({ auth: "user" }, async ({ user }) => ({
  user: { id: user.id, name: user.name, email: user.email, role: user.role, centreIds: user.centreIds },
  scope: scopeFor(user),
}));
