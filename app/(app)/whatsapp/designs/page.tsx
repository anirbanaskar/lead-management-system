import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ImagePlus, Images } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/guards";
import { fmtDate } from "@/lib/format";
import { canManageTemplates, listDesignViews } from "@/lib/services/wa-templates";

export const metadata: Metadata = { title: "Picture designs" };

export default async function DesignsPage() {
  const user = await requireUser();
  if (!canManageTemplates(user)) redirect("/whatsapp");
  const designs = await listDesignViews(user);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-muted-foreground max-w-2xl text-sm">
          A personalised picture is your picture with text on it — the student&apos;s name, centre, course or any
          uploaded column — made separately for every recipient. Use one as the picture of an image template.
        </p>
        <Button size="lg" render={<Link href="/whatsapp/designs/new" />}>
          <ImagePlus aria-hidden /> New design
        </Button>
      </div>
      {designs.length === 0 ? (
        <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-lg border p-10 text-center text-sm">
          <Images className="size-6" aria-hidden />
          No designs yet.
        </div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {designs.map((d) => (
            <li key={d.id}>
              <Link
                href={`/whatsapp/designs/${d.id}`}
                className="hover:bg-muted block overflow-hidden rounded-lg border"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/whatsapp/images/${d.baseImageId}`}
                  alt=""
                  className="aspect-video w-full object-cover"
                />
                <div className="p-3">
                  <div className="font-medium">{d.name}</div>
                  <div className="text-muted-foreground text-xs">
                    {d.layers.length} text box{d.layers.length === 1 ? "" : "es"} · {d.createdByName} ·{" "}
                    {fmtDate(d.updatedAt)}
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
