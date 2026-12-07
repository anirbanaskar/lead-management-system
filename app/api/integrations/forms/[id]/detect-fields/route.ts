import { route } from "@/lib/api";
import { detectFormFields } from "@/lib/services/integrations";

export const POST = route({ auth: ["super_admin"] }, async ({ params }) => detectFormFields(String(params.id)));
