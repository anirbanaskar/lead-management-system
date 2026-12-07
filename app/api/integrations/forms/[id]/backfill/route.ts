import { route } from "@/lib/api";
import { backfillForm } from "@/lib/services/integrations";
import { backfillSchema } from "@/lib/validation/integrations";

export const maxDuration = 300;

/** Pull the last N days (≤ 90) of leads for a Meta form; already-received leads are skipped. */
export const POST = route({ auth: ["super_admin"], body: backfillSchema }, async ({ user, params, body }) =>
  backfillForm(user, String(params.id), body.days),
);
