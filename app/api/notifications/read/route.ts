import { route } from "@/lib/api";
import { markNotificationsRead } from "@/lib/db/queries/notifications";
import { markReadSchema } from "@/lib/validation/push";

/** Marks the given notifications read, or all of mine when no ids are sent. */
export const POST = route({ auth: "user", body: markReadSchema }, async ({ user, body }) => ({
  updated: await markNotificationsRead(user.id, body.ids),
}));
