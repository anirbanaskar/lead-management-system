import { route } from "@/lib/api";
import { addNote } from "@/lib/services/leads";
import { noteSchema } from "@/lib/validation/leads";

export const POST = route({ auth: "user", body: noteSchema }, async ({ user, params, body }) =>
  addNote(user, String(params.id), body.body),
);
