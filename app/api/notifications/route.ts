import { route } from "@/lib/api";
import { listNotifications } from "@/lib/db/queries/notifications";

export const GET = route({ auth: "user" }, async ({ user }) => listNotifications(user.id, 30));
