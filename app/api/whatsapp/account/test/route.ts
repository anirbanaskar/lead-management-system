import { route } from "@/lib/api";
import { testWaConnection } from "@/lib/services/whatsapp";

/** Checks the saved credentials with Meta and subscribes the app to the account's webhooks. */
export const POST = route({ auth: ["super_admin"] }, async ({ user, ip }) => testWaConnection(user, ip));
