import { route } from "@/lib/api";
import { editSegment, getSegmentView } from "@/lib/services/whatsapp";
import { segmentUpdateSchema } from "@/lib/validation/whatsapp";

export const GET = route({ auth: "user" }, async ({ user, params }) => getSegmentView(user, String(params.id)));

/** Rename, archive or restore. Segments are never deleted (campaigns refer to them). */
export const PATCH = route({ auth: "user", body: segmentUpdateSchema }, async ({ user, params, body, ip }) =>
  editSegment(user, String(params.id), body, ip),
);
