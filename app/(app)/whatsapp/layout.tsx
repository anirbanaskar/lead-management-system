import Link from "next/link";
import { redirect } from "next/navigation";
import { WaTabs } from "@/components/whatsapp/wa-tabs";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { requireUser } from "@/lib/auth/guards";
import { homePathFor } from "@/lib/auth/roles";
import { unreadChatCount } from "@/lib/services/wa-chat";
import { showWhatsAppNav, waTabsFor } from "@/lib/whatsapp-nav";

export default async function WhatsAppLayout({ children }: LayoutProps<"/whatsapp">) {
  const user = await requireUser();
  if (!showWhatsAppNav(user)) redirect(homePathFor(user.role));
  return (
    <div className="flex max-w-6xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">WhatsApp</h1>
        <p className="text-muted-foreground text-sm">
          Campaigns to uploaded number lists or CRM leads, with Meta-approved templates.
        </p>
      </div>
      {user.role === "super_admin" && !user.waEnabled && (
        <Alert>
          <AlertTitle>WhatsApp is switched off</AlertTitle>
          <AlertDescription>
            Connect your WhatsApp Business number and switch it on in{" "}
            <Link href="/whatsapp/settings" className="underline">
              Settings
            </Link>
            . Nobody else sees this section until then.
          </AlertDescription>
        </Alert>
      )}
      <WaTabs tabs={waTabsFor(user, await unreadChatCount(user))} />
      {children}
    </div>
  );
}
