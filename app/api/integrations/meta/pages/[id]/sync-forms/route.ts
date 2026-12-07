import { route } from "@/lib/api";
import { syncPageForms } from "@/lib/services/integrations";

export const POST = route({ auth: ["super_admin"] }, async ({ params }) => syncPageForms(String(params.id)));
