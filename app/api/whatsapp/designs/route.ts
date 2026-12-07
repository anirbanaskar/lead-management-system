import { route } from "@/lib/api";
import { listDesignViews, saveDesign } from "@/lib/services/wa-templates";
import { designInputSchema } from "@/lib/validation/whatsapp";

export const GET = route({ auth: ["super_admin", "admin"] }, async ({ user }) => ({
  designs: await listDesignViews(user),
}));

export const POST = route({ auth: ["super_admin", "admin"], body: designInputSchema }, async ({ user, body, ip }) =>
  saveDesign(user, null, body, ip),
);
