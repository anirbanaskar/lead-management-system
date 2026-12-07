import type { Metadata } from "next";
import { WifiOff } from "lucide-react";

export const metadata: Metadata = { title: "Offline" };
export const dynamic = "force-static";

export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
      <WifiOff className="text-muted-foreground size-10" aria-hidden />
      <h1 className="text-lg font-semibold">You’re offline</h1>
      <p className="text-muted-foreground max-w-xs text-sm">
        Check your mobile data or Wi-Fi. Your calls can be logged as soon as you’re back online.
      </p>
    </main>
  );
}
