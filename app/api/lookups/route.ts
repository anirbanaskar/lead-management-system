import { route } from "@/lib/api";
import { getLookups } from "@/lib/db/queries/taxonomy";

/** Active dropdown values (centres, classes, programs, sources, stages, statuses). */
export const GET = route({ auth: "user" }, async () => getLookups());
