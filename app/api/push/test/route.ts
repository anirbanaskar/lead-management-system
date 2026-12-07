import { route } from "@/lib/api";
import { badRequest } from "@/lib/errors";
import { pushConfigured, sendPushToUsers } from "@/lib/push/web-push";

/** Sends a test notification to all of my signed-in devices. */
export const POST = route({ auth: "user" }, async ({ user }) => {
  if (!pushConfigured()) throw badRequest("Push notifications aren't set up on the server yet.");
  const delivered = await sendPushToUsers(
    new Map([
      [
        user.id,
        [
          {
            title: "Notifications are working",
            body: "You'll get new leads and follow-up reminders here.",
            url: "/",
            tag: "test",
          },
        ],
      ],
    ]),
  );
  if (!delivered.has(user.id)) throw badRequest("No device received it. Turn notifications on for this device first.");
  return { ok: true };
});
