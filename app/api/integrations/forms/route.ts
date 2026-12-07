import { route } from "@/lib/api";
import { addGoogleForm } from "@/lib/services/integrations";
import { createGoogleFormSchema } from "@/lib/validation/integrations";

/** Adds a Google Ads lead form connection and generates its webhook key. (Meta forms come from "Sync forms".) */
export const POST = route({ auth: ["super_admin"], body: createGoogleFormSchema }, async ({ user, body }) =>
  addGoogleForm(user, body),
);
