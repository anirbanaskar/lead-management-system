import Link from "next/link";
import { AlertCircle, Check, CheckCheck, Clock, FileText, Megaphone } from "lucide-react";
import { ChatLive } from "@/components/whatsapp/chat-live";
import { formatted } from "@/components/whatsapp/wa-bubble";
import { mediaLabel } from "@/lib/domain/wa-chat";
import { inboundText } from "@/lib/domain/wa-reports";
import type { ThreadView } from "@/lib/services/wa-chat";
import { fmtDate, IST } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatInTimeZone } from "date-fns-tz";

const time = (d: Date) => formatInTimeZone(new Date(d), IST, "h:mm a").replace("AM", "am").replace("PM", "pm");
const day = (d: Date) => formatInTimeZone(new Date(d), IST, "yyyy-MM-dd");

function Ticks({ status }: { status: string }) {
  if (status === "sending") return <Clock className="size-3.5" aria-label="Sending" />;
  if (status === "sent") return <Check className="size-3.5" aria-label="Sent" />;
  if (status === "delivered") return <CheckCheck className="size-3.5" aria-label="Delivered" />;
  if (status === "read") return <CheckCheck className="size-3.5 text-sky-600 dark:text-sky-400" aria-label="Read" />;
  if (status === "failed") return <AlertCircle className="text-destructive size-3.5" aria-label="Failed" />;
  return null;
}

function Media({ id, type, mime, name }: { id: string; type: string; mime: string | null; name: string | null }) {
  const src = `/api/whatsapp/chats/media/${id}`;
  const label = mediaLabel(type, mime);
  if (label === "Picture" || label === "Sticker")
    return (
      <a href={src} target="_blank" rel="noreferrer" className="block">
        {/* eslint-disable-next-line @next/next/no-img-element -- streamed through our API, not optimisable */}
        <img src={src} alt={label} loading="lazy" className="max-h-72 max-w-full rounded-md object-contain" />
      </a>
    );
  if (label === "Voice note") return <audio controls preload="none" src={src} className="max-w-full" />;
  if (label === "Video") return <video controls preload="none" src={src} className="max-h-72 max-w-full rounded-md" />;
  return (
    <a href={src} className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm hover:underline">
      <FileText className="size-4" aria-hidden /> {name ?? "Document"}
    </a>
  );
}

/** The conversation, oldest first, with day separators. Polls for new messages while open. */
export function ChatThread({ items }: { items: ThreadView }) {
  if (items.length === 0)
    return (
      <p className="text-muted-foreground rounded-lg border p-8 text-center text-sm">
        No messages with this number yet. Send a template to start the conversation.
      </p>
    );
  return (
    <ChatLive count={items.length} lastId={items[items.length - 1].id}>
      <ol className="flex flex-col gap-2">
        {items.map((i, idx) => {
          const d = day(i.at);
          const sep = idx === 0 || day(items[idx - 1].at) !== d;
          const out = i.kind !== "in";
          return (
            <li key={`${i.kind}-${i.id}`} className="flex flex-col">
              {sep && (
                <div className="text-muted-foreground my-2 self-center rounded-full border px-3 py-0.5 text-xs">
                  {fmtDate(i.at)}
                </div>
              )}
              <div
                className={cn(
                  "max-w-[85%] rounded-lg px-3 py-2 text-sm shadow-xs sm:max-w-[70%]",
                  out
                    ? "self-end bg-emerald-50 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-50"
                    : "bg-card self-start border",
                )}
              >
                {i.kind === "campaign" && (
                  <p className="text-muted-foreground mb-1 flex items-center gap-1 text-xs">
                    <Megaphone className="size-3" aria-hidden />
                    Campaign{" "}
                    <Link href={`/whatsapp/campaigns/${i.campaignId}`} className="hover:underline">
                      {i.campaignName}
                    </Link>
                  </p>
                )}
                {i.kind === "chat" && i.chatKind === "template" && (
                  <p className="text-muted-foreground mb-1 text-xs">Template</p>
                )}
                {i.kind === "in" && i.hasMedia && (
                  <div className="mb-1">
                    <Media id={i.id} type={i.type} mime={i.mediaMime} name={i.mediaName} />
                  </div>
                )}
                {i.kind === "in" ? (
                  (i.body || !i.hasMedia) && (
                    <p className="break-words whitespace-pre-wrap">{formatted(inboundText(i.type, i.body))}</p>
                  )
                ) : (
                  <p className="break-words whitespace-pre-wrap">
                    {formatted(i.kind === "chat" ? i.body : (i.text ?? ""))}
                  </p>
                )}
                {i.kind === "in" && i.optIntent && (
                  <p
                    className={cn("mt-1 text-xs", i.optIntent === "out" ? "text-destructive" : "text-muted-foreground")}
                  >
                    {i.optIntent === "out" ? "Opted out of campaigns" : "Opted back in"}
                  </p>
                )}
                {out && i.status === "failed" && i.errorText && (
                  <p className="text-destructive mt-1 text-xs">{i.errorText}</p>
                )}
                <p
                  className={cn(
                    "text-muted-foreground mt-1 flex items-center justify-end gap-1 text-[11px]",
                    out && "text-emerald-900/70 dark:text-emerald-100/70",
                  )}
                >
                  {i.kind === "chat" && <span className="mr-1 truncate">{i.byName} ·</span>}
                  {time(i.at)}
                  {out && <Ticks status={i.status} />}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </ChatLive>
  );
}
