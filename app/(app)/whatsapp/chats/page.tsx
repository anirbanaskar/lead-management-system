import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MessagesSquare } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { FilterChips, Pager, SearchBox } from "@/components/whatsapp/list-bits";
import { requireUser } from "@/lib/auth/guards";
import { formatPhone } from "@/lib/domain/phone";
import { chatPath, replyWindow } from "@/lib/domain/wa-chat";
import { inboundText } from "@/lib/domain/wa-reports";
import { fmtRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { canUseWhatsApp } from "@/lib/services/whatsapp";
import { CHAT_PAGE, listChats } from "@/lib/services/wa-chat";
import { chatsQuerySchema } from "@/lib/validation/whatsapp";

export const metadata: Metadata = { title: "WhatsApp chats" };

const SHOW = [
  { value: "all", label: "All chats" },
  { value: "unread", label: "Unread" },
  { value: "open", label: "Can reply freely (24 h)" },
] as const;

export default async function ChatsPage({ searchParams }: PageProps<"/whatsapp/chats">) {
  const user = await requireUser();
  if (!canUseWhatsApp(user)) redirect("/whatsapp");
  const f = chatsQuerySchema.parse(await searchParams);
  const { rows, total, now } = await listChats(user, f);
  const params = { show: f.show, q: f.q, page: f.page };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-muted-foreground max-w-3xl text-sm">
          Conversations on the business WhatsApp number —{" "}
          {user.role === "super_admin" || (user.role === "admin" && user.centreIds.length === 0)
            ? "everyone's"
            : user.role === "caller"
              ? "with your leads and the people your campaigns reached"
              : "with your centres' leads and the people your centres' campaigns reached"}
          . Reply freely within 24 hours of their last message; after that, send a template. To start a chat, open a
          lead and choose <span className="font-medium">Chat</span>.
        </p>
        <Link href="/whatsapp/replies" className="text-sm underline-offset-2 hover:underline">
          Replies log
        </Link>
      </div>
      <FilterChips label="Show chats" options={SHOW} current={f.show} params={params} />
      <SearchBox q={f.q} placeholder="Search name or number" keep={params} />

      {rows.length === 0 ? (
        <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-lg border p-10 text-center text-sm">
          <MessagesSquare className="size-6" aria-hidden />
          {f.q || f.show !== "all" ? "No chat matches." : "No conversations yet."}
        </div>
      ) : (
        <ul className="divide-y rounded-lg border">
          {rows.map((c) => {
            const open = replyWindow(c.lastInboundAt, now).open;
            const name = c.leadName ?? c.profileName ?? formatPhone(c.phone);
            return (
              <li key={c.phone}>
                <Link
                  href={chatPath(c.phone)}
                  className="hover:bg-muted/50 flex items-start gap-3 px-4 py-3 focus-visible:outline-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className={cn("truncate", c.unread > 0 ? "font-semibold" : "font-medium")}>{name}</span>
                      {name !== formatPhone(c.phone) && (
                        <span className="text-muted-foreground text-xs tabular-nums">{formatPhone(c.phone)}</span>
                      )}
                      {!c.leadId && <Badge variant="outline">Not a lead</Badge>}
                      {c.optedOut && <Badge variant="secondary">Opted out</Badge>}
                    </div>
                    <p
                      className={cn(
                        "mt-0.5 truncate text-sm",
                        c.unread > 0 ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {c.lastDir === "out" && <span className="text-muted-foreground">You: </span>}
                      {c.lastDir === "out" ? (c.lastBody ?? "") : inboundText(c.lastType, c.lastBody)}
                    </p>
                    {c.assigneeName && user.role !== "caller" && (
                      <p className="text-muted-foreground text-xs">Owner: {c.assigneeName}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <time className="text-muted-foreground text-xs" dateTime={new Date(c.lastAt).toISOString()}>
                      {fmtRelative(c.lastAt, now)}
                    </time>
                    <div className="flex items-center gap-1">
                      {open && (
                        <span
                          className="size-2 rounded-full bg-emerald-500"
                          title="Can reply freely"
                          aria-label="Can reply freely"
                        />
                      )}
                      {c.unread > 0 && (
                        <span className="bg-primary text-primary-foreground min-w-5 rounded-full px-1.5 text-center text-xs font-medium tabular-nums">
                          {c.unread}
                        </span>
                      )}
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <Pager page={f.page} pageSize={CHAT_PAGE} total={total} params={params} noun={["chat", "chats"]} />
    </div>
  );
}
