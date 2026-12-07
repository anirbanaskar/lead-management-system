import { route } from "@/lib/api";
import { phoneFromChatParam } from "@/lib/domain/wa-chat";
import { notFound } from "@/lib/errors";
import { sendChatTemplate, sendChatText } from "@/lib/services/wa-chat";
import { chatSendSchema } from "@/lib/validation/whatsapp";

/**
 * POST /api/whatsapp/chats/:digits/messages — { kind: "text", text } inside the 24-hour window,
 * or { kind: "template", templateId, body[], header?, url? } any time.
 */
export const POST = route({ auth: "user", body: chatSendSchema }, async ({ user, body, params }) => {
  const phone = phoneFromChatParam(String(params.phone));
  if (!phone) throw notFound("Chat not found.");
  return body.kind === "text" ? sendChatText(user, phone, body.text) : sendChatTemplate(user, phone, body);
});
