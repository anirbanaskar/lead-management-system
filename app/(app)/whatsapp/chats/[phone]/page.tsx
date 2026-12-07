import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, UserPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChatComposer } from "@/components/whatsapp/chat-composer";
import { ChatThread } from "@/components/whatsapp/chat-thread";
import { requireUser } from "@/lib/auth/guards";
import { formatPhone } from "@/lib/domain/phone";
import { chatPath, phoneFromChatParam, windowLeft } from "@/lib/domain/wa-chat";
import { HttpError } from "@/lib/errors";
import { fmtDateTime } from "@/lib/format";
import { canUseWhatsApp } from "@/lib/services/whatsapp";
import { openChat } from "@/lib/services/wa-chat";

export const metadata: Metadata = { title: "WhatsApp chat" };

export default async function ChatPage({ params }: PageProps<"/whatsapp/chats/[phone]">) {
  const user = await requireUser();
  if (!canUseWhatsApp(user)) redirect("/whatsapp");
  const phone = phoneFromChatParam((await params).phone);
  if (!phone) notFound();
  const chat = await openChat(user, phone).catch((err) => {
    if (err instanceof HttpError && err.status === 404) notFound();
    throw err;
  });
  const { header: h, window: w } = chat;
  const name = h.leadName ?? h.profileName ?? formatPhone(phone);
  const windowNote = w.open
    ? `You can reply freely — ${windowLeft(w.closesAt!)} (24 h after their last message).`
    : h.lastInboundAt
      ? `Their last message was more than 24 hours ago (${fmtDateTime(h.lastInboundAt)}), so only an approved template can be sent. Free replies open again when they write.`
      : "They haven't written to this number, so the conversation must start with an approved template.";

  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/whatsapp/chats"
        className="text-muted-foreground inline-flex items-center gap-1 text-sm hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden /> Chats
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
            {name}
            {w.open ? (
              <Badge className="border-transparent bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                Can reply · {windowLeft(w.closesAt!)}
              </Badge>
            ) : (
              <Badge variant="secondary">Template only</Badge>
            )}
            {h.optedOut && <Badge variant="outline">Opted out of campaigns</Badge>}
          </h2>
          <p className="text-muted-foreground text-sm">
            {formatPhone(phone)}
            {h.profileName && h.leadName && h.profileName !== h.leadName && ` · WhatsApp name “${h.profileName}”`}
            {h.assigneeName && ` · Owner ${h.assigneeName}`}
          </p>
        </div>
        {h.leadId ? (
          <Button variant="outline" size="sm" render={<Link href={`/leads/${h.leadId}`} />}>
            Open lead
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            render={
              <Link
                href={`/leads/new?${new URLSearchParams({ phone, ...(h.profileName ? { name: h.profileName } : {}) })}`}
              />
            }
          >
            <UserPlus aria-hidden /> Add as lead
          </Button>
        )}
      </div>

      <ChatThread items={chat.thread} />
      <ChatComposer
        apiPath={`/api/whatsapp${chatPath(phone).replace("/whatsapp", "")}/messages`}
        windowOpen={w.open}
        windowNote={windowNote}
        optedOut={h.optedOut}
        templates={chat.templates}
        fields={h.leadFields ?? {}}
      />
    </div>
  );
}
