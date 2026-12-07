import { route } from "@/lib/api";
import { loadManagedUser } from "@/lib/services/access";
import { updateUser } from "@/lib/services/users";
import { updateUserSchema } from "@/lib/validation/users";

export const GET = route({ auth: ["super_admin", "admin"] }, async ({ user, params }) => {
  const u = await loadManagedUser(user, String(params.id));
  return {
    user: {
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone,
      role: u.role,
      isActive: u.isActive,
      centreIds: u.centreIds,
    },
  };
});

export const PATCH = route(
  { auth: ["super_admin", "admin"], body: updateUserSchema },
  async ({ user, params, body, ip }) => {
    await updateUser(user, String(params.id), body, { ip });
    return { ok: true };
  },
);
