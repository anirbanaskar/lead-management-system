import { route } from "@/lib/api";
import { resubscribeMetaPage } from "@/lib/services/integrations";

export const POST = route({ auth: ["super_admin"] }, async ({ params }) => resubscribeMetaPage(String(params.id)));
