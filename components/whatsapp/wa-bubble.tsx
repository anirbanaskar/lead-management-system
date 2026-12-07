import { ExternalLink, ImageIcon, Phone, Reply } from "lucide-react";
import type { WaButton } from "@/lib/domain/wa-templates";
import { cn } from "@/lib/utils";

/** WhatsApp's own formatting: *bold*, _italic_, ~strike~ (one level, like the app). */
export function formatted(text: string) {
  const parts = text.split(/(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g);
  return parts.map((p, i) => {
    if (/^\*[^*]+\*$/.test(p)) return <strong key={i}>{p.slice(1, -1)}</strong>;
    if (/^_[^_]+_$/.test(p)) return <em key={i}>{p.slice(1, -1)}</em>;
    if (/^~[^~]+~$/.test(p)) return <s key={i}>{p.slice(1, -1)}</s>;
    return <span key={i}>{p}</span>;
  });
}

/** How a template message looks on the phone. */
export function WaBubble({
  header,
  imageUrl,
  imagePlaceholder,
  body,
  footer,
  buttons = [],
  className,
}: {
  header?: string | null;
  imageUrl?: string | null;
  /** Shown when the message has a picture but no preview yet. */
  imagePlaceholder?: string;
  body: string;
  footer?: string | null;
  buttons?: WaButton[];
  className?: string;
}) {
  return (
    <div className={cn("rounded-xl bg-[#efeae2] p-3 dark:bg-[#0b141a]", className)}>
      <div className="max-w-sm overflow-hidden rounded-lg bg-white text-[14px] leading-snug text-[#111b21] shadow-sm dark:bg-[#202c33] dark:text-[#e9edef]">
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={imageUrl} alt="Message picture" className="w-full" />
        ) : imagePlaceholder ? (
          <div className="flex aspect-video flex-col items-center justify-center gap-1 bg-black/5 text-xs text-black/50 dark:bg-white/5 dark:text-white/50">
            <ImageIcon className="size-6" aria-hidden />
            {imagePlaceholder}
          </div>
        ) : null}
        <div className="flex flex-col gap-1 px-2.5 pt-2 pb-1.5">
          {header && <div className="font-semibold">{header}</div>}
          <div className="break-words whitespace-pre-wrap">{formatted(body || " ")}</div>
          {footer && <div className="text-[12px] text-black/50 dark:text-white/50">{footer}</div>}
        </div>
        {buttons.length > 0 && (
          <div className="border-t border-black/10 dark:border-white/10">
            {buttons.map((b, i) => (
              <div
                key={i}
                className="flex items-center justify-center gap-1.5 border-b border-black/10 py-2 text-[13px] font-medium text-[#008069] last:border-b-0 dark:border-white/10 dark:text-[#00a884]"
              >
                {b.type === "URL" ? (
                  <ExternalLink className="size-3.5" aria-hidden />
                ) : b.type === "PHONE_NUMBER" ? (
                  <Phone className="size-3.5" aria-hidden />
                ) : (
                  <Reply className="size-3.5" aria-hidden />
                )}
                {b.text || "Button"}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
