import { route } from "@/lib/api";
import { rotateGoogleKey } from "@/lib/services/integrations";

export const POST = route({ auth: ["super_admin"] }, async ({ user, params }) =>
  rotateGoogleKey(user, String(params.id)),
);
