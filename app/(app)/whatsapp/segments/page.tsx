import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FileSpreadsheet, Filter, Users } from "lucide-react";
import { SegmentUpload } from "@/components/whatsapp/segment-upload";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/guards";
import { fmtDate } from "@/lib/format";
import { canUseWhatsApp, listSegmentViews } from "@/lib/services/whatsapp";

export const metadata: Metadata = { title: "WhatsApp segments" };

const n = (v: number) => v.toLocaleString("en-IN");

export default async function SegmentsPage({ searchParams }: PageProps<"/whatsapp/segments">) {
  const user = await requireUser();
  if (!canUseWhatsApp(user)) redirect("/whatsapp");
  const archived = (await searchParams).archived === "1";
  const segments = await listSegmentViews(user, archived);
  const showOwner = user.role !== "caller";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-muted-foreground max-w-2xl text-sm">
          Who a campaign goes to. Upload a list of numbers, or filter the{" "}
          <Link href="/leads" className="underline">
            Leads
          </Link>{" "}
          list and choose <strong>Save as WhatsApp segment</strong> (that kind stays up to date: it is worked out again
          when a campaign is sent). Opted-out numbers are always skipped.
        </p>
        <SegmentUpload />
      </div>

      <div className="flex gap-2">
        <Button size="sm" variant={archived ? "outline" : "secondary"} render={<Link href="/whatsapp/segments" />}>
          Active
        </Button>
        <Button
          size="sm"
          variant={archived ? "secondary" : "outline"}
          render={<Link href="/whatsapp/segments?archived=1" />}
        >
          Archived
        </Button>
      </div>

      {segments.length === 0 ? (
        <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-lg border p-10 text-center text-sm">
          <Users className="size-6" aria-hidden />
          {archived ? "No archived segments." : "No segments yet. Upload a list of numbers to start."}
        </div>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Segment</TableHead>
                <TableHead className="text-right">Numbers</TableHead>
                <TableHead className="hidden text-right sm:table-cell">CRM leads</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Opted out</TableHead>
                {showOwner && <TableHead className="hidden md:table-cell">Created by</TableHead>}
                <TableHead className="hidden md:table-cell">Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {segments.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <Link href={`/whatsapp/segments/${s.id}`} className="font-medium hover:underline">
                      {s.name}
                    </Link>
                    <div className="text-muted-foreground mt-0.5 flex items-center gap-1 text-xs">
                      {s.kind === "upload" ? (
                        <>
                          <FileSpreadsheet className="size-3" aria-hidden /> {s.fileName ?? "Uploaded list"}
                        </>
                      ) : (
                        <>
                          <Filter className="size-3" aria-hidden /> Lead filters
                          <Badge variant="outline" className="ml-1">
                            live
                          </Badge>
                        </>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{n(s.memberCount)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">{n(s.matchedLeads)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">{n(s.optedOut)}</TableCell>
                  {showOwner && <TableCell className="hidden md:table-cell">{s.ownerName}</TableCell>}
                  <TableCell className="hidden md:table-cell">{fmtDate(s.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
