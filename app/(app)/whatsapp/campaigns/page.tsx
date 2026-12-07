import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Megaphone, Plus } from "lucide-react";
import { CampaignStatusBadge } from "@/components/whatsapp/campaign-status";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/guards";
import { fmtDateTime } from "@/lib/format";
import { canUseWhatsApp } from "@/lib/services/whatsapp";
import { listCampaignViews } from "@/lib/services/wa-campaigns";

export const metadata: Metadata = { title: "WhatsApp campaigns" };
const n = (v: number) => v.toLocaleString("en-IN");

export default async function CampaignsPage() {
  const user = await requireUser();
  if (!canUseWhatsApp(user)) redirect("/whatsapp");
  const campaigns = await listCampaignViews(user);
  const showOwner = user.role !== "caller";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-muted-foreground max-w-2xl text-sm">
          {user.role === "caller"
            ? "Your campaigns."
            : user.role === "admin" && user.centreIds.length
              ? "Campaigns by you and the people in your centres."
              : "Every campaign."}{" "}
          Choose a segment and an approved template, check the preview and cost, then send or schedule.
        </p>
        <Button size="lg" render={<Link href="/whatsapp/campaigns/new" />}>
          <Plus aria-hidden /> New campaign
        </Button>
      </div>
      {campaigns.length === 0 ? (
        <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-lg border p-10 text-center text-sm">
          <Megaphone className="size-6" aria-hidden />
          No campaigns yet.
        </div>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Campaign</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Sent</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Delivered</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Read</TableHead>
                <TableHead className="hidden text-right md:table-cell">Failed</TableHead>
                {showOwner && <TableHead className="hidden lg:table-cell">By</TableHead>}
                <TableHead className="hidden lg:table-cell">When</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {campaigns.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <Link href={`/whatsapp/campaigns/${c.id}`} className="font-medium hover:underline">
                      {c.name}
                    </Link>
                    <div className="text-muted-foreground text-xs">
                      {c.segmentName} · {c.templateName}
                    </div>
                  </TableCell>
                  <TableCell>
                    <CampaignStatusBadge status={c.status} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{n(c.counts.sent)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">
                    {n(c.counts.delivered)}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">{n(c.counts.read)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{n(c.counts.failed)}</TableCell>
                  {showOwner && <TableCell className="hidden lg:table-cell">{c.ownerName}</TableCell>}
                  <TableCell className="hidden whitespace-nowrap lg:table-cell">
                    {fmtDateTime(c.startedAt ?? c.scheduledAt ?? c.createdAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
