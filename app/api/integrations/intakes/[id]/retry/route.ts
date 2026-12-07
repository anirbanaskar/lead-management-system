import { route } from "@/lib/api";
import { scheduleIntakeRetry } from "@/lib/db/queries/intakes";
import { badRequest } from "@/lib/errors";
import { processIntake } from "@/lib/services/intake-processor";

/** "Retry now" for a delivery that failed (e.g. the Page token was fixed). */
export const POST = route({ auth: ["super_admin"] }, async ({ params }) => {
  const id = String(params.id);
  if (!(await scheduleIntakeRetry(id))) throw badRequest("Only failed or rejected deliveries can be retried.");
  return processIntake(id);
});
