import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BellOff } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pager, SearchBox } from "@/components/whatsapp/list-bits";
import { AddOptOuts, AllowAgain } from "@/components/whatsapp/opt-out-actions";
import { requireUser } from "@/lib/auth/guards";
import { formatPhone } from "@/lib/domain/phone";
import { fmtDateTime } from "@/lib/format";
import { canUseWhatsApp } from "@/lib/services/whatsapp";
import { listOptOutsView, REPORT_PAGE } from "@/lib/services/wa-reports";
import { optOutsQuerySchema } from "@/lib/validation/whatsapp";

export const metadata: Metadata = { title: "WhatsApp opt-outs" };

const HOW: Record<string, string> = {
  reply: "Replied STOP",
  button: "Tapped “Stop promotions”",
  manual: "Added by staff",
};

export default async function OptOutsPage({ searchParams }: PageProps<"/whatsapp/opt-outs">) {
  const user = await requireUser();
  if (!canUseWhatsApp(user) || user.role === "caller") redirect("/whatsapp");
  const f = optOutsQuerySchema.parse(await searchParams);
  const { rows, total } = await listOptOutsView(user, f);
  const params = { q: f.q, page: f.page };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-muted-foreground max-w-2xl text-sm">
          Numbers that never get WhatsApp campaigns — from anyone, including campaigns already sending. People are added
          when they reply STOP (or बंद / বন্ধ) or tap &ldquo;Stop promotions&rdquo;, and removed when they reply START.
          Staff can add numbers here or from a lead&apos;s page.
        </p>
        <AddOptOuts />
      </div>
      <SearchBox q={f.q} placeholder="Search number, name or note" keep={params} />

      {rows.length === 0 ? (
        <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-lg border p-10 text-center text-sm">
          <BellOff className="size-6" aria-hidden />
          {f.q ? "No opted-out number matches." : "Nobody has opted out."}
        </div>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Mobile</TableHead>
                <TableHead className="hidden md:table-cell">CRM lead</TableHead>
                <TableHead>How</TableHead>
                <TableHead className="hidden 2xl:table-cell">When</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.phone}>
                  <TableCell className="align-top whitespace-nowrap tabular-nums">
                    {formatPhone(r.phone)}
                    {r.leadId && (
                      <Link
                        href={`/leads/${r.leadId}`}
                        className="text-muted-foreground block text-xs hover:underline md:hidden"
                      >
                        {r.leadName}
                      </Link>
                    )}
                  </TableCell>
                  <TableCell className="hidden align-top md:table-cell">
                    {r.leadId ? (
                      <Link href={`/leads/${r.leadId}`} className="hover:underline">
                        {r.leadName}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="align-top whitespace-normal">
                    <div>{HOW[r.reason] ?? r.reason}</div>
                    {(r.createdByName || r.note) && (
                      <div className="text-muted-foreground max-w-80 text-xs break-words">
                        {[r.createdByName, r.note].filter(Boolean).join(" · ")}
                      </div>
                    )}
                    <div className="text-muted-foreground text-xs 2xl:hidden">{fmtDateTime(r.createdAt)}</div>
                  </TableCell>
                  <TableCell className="hidden align-top text-sm whitespace-nowrap 2xl:table-cell">
                    {fmtDateTime(r.createdAt)}
                  </TableCell>
                  <TableCell className="text-right align-top">
                    <AllowAgain phone={r.phone} display={formatPhone(r.phone)} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Pager page={f.page} pageSize={REPORT_PAGE} total={total} params={params} noun={["number", "numbers"]} />
    </div>
  );
}
