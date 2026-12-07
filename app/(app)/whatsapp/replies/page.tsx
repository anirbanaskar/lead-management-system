import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Inbox } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { FilterChips, Pager, SearchBox } from "@/components/whatsapp/list-bits";
import { requireUser } from "@/lib/auth/guards";
import { formatPhone, whatsappLink } from "@/lib/domain/phone";
import { inboundText, REPLY_SHOW, REPLY_SHOW_LABEL } from "@/lib/domain/wa-reports";
import { fmtDateTime } from "@/lib/format";
import { canUseWhatsApp } from "@/lib/services/whatsapp";
import { listReplies, REPORT_PAGE } from "@/lib/services/wa-reports";
import { repliesQuerySchema } from "@/lib/validation/whatsapp";

export const metadata: Metadata = { title: "WhatsApp replies" };

export default async function RepliesPage({ searchParams }: PageProps<"/whatsapp/replies">) {
  const user = await requireUser();
  if (!canUseWhatsApp(user)) redirect("/whatsapp");
  const f = repliesQuerySchema.parse(await searchParams);
  const { rows, total } = await listReplies(user, f);
  const params = { show: f.show, q: f.q, campaign: f.campaign, page: f.page };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground max-w-3xl text-sm">
        Messages people sent to the business number: replies and button taps on{" "}
        {user.role === "caller" ? "your campaigns, and messages from your leads" : "campaigns you can see"}. They also
        appear on the lead&apos;s activity. To answer, open the chat in WhatsApp on your phone — the campaign number
        can&apos;t chat from the CRM yet.
      </p>
      <FilterChips
        label="Show messages"
        options={REPLY_SHOW.map((v) => ({ value: v, label: REPLY_SHOW_LABEL[v] }))}
        current={f.show}
        params={params}
      />
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox q={f.q} placeholder="Search text, name or number" keep={params} />
        {f.campaign && (
          <Link
            href={`?${new URLSearchParams(f.show === "all" ? {} : { show: f.show })}`}
            className="text-sm underline"
          >
            Showing one campaign — show all
          </Link>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-lg border p-10 text-center text-sm">
          <Inbox className="size-6" aria-hidden />
          {f.q || f.show !== "all" ? "Nothing matches." : "No replies yet."}
        </div>
      ) : (
        <ul className="divide-y rounded-lg border">
          {rows.map((r) => (
            <li
              key={r.id}
              className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {r.leadId ? (
                    <Link href={`/leads/${r.leadId}`} className="font-medium hover:underline">
                      {r.leadName}
                    </Link>
                  ) : (
                    <span className="font-medium">{r.profileName ?? formatPhone(r.phone)}</span>
                  )}
                  <a
                    href={whatsappLink(r.phone)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-muted-foreground text-xs tabular-nums hover:underline"
                  >
                    {formatPhone(r.phone)}
                  </a>
                  {(r.type === "button" || r.type === "interactive") && <Badge variant="secondary">Button</Badge>}
                  {r.optIntent === "out" && <Badge variant="destructive">Opted out</Badge>}
                  {r.optIntent === "in" && <Badge variant="outline">Opted back in</Badge>}
                </div>
                <p className="mt-1 text-sm break-words whitespace-pre-wrap">{inboundText(r.type, r.body)}</p>
                {r.campaignId && (
                  <p className="text-muted-foreground mt-0.5 text-xs">
                    Reply to{" "}
                    <Link href={`/whatsapp/campaigns/${r.campaignId}`} className="hover:underline">
                      {r.campaignName}
                    </Link>
                  </p>
                )}
              </div>
              <time
                className="text-muted-foreground shrink-0 text-xs whitespace-nowrap"
                dateTime={new Date(r.receivedAt).toISOString()}
              >
                {fmtDateTime(r.receivedAt)}
              </time>
            </li>
          ))}
        </ul>
      )}
      <Pager page={f.page} pageSize={REPORT_PAGE} total={total} params={params} noun={["message", "messages"]} />
    </div>
  );
}
