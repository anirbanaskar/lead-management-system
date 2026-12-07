import { route } from "@/lib/api";
import { connectMetaPage } from "@/lib/services/integrations";
import { connectPageSchema } from "@/lib/validation/integrations";

/** Connect (or re-connect with a new token) a Facebook Page: verify, store encrypted, subscribe, pull forms. */
export const POST = route({ auth: ["super_admin"], body: connectPageSchema }, async ({ user, body }) =>
  connectMetaPage(user, body),
);
