import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { GraduationCap } from "lucide-react";
import { LoginForm } from "@/components/auth/login-form";
import { homePathFor } from "@/lib/auth/roles";
import { getSessionUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Sign in" };

/** Only allow same-site relative paths, so `?next=` can't be used as an open redirect. */
function safeNext(next: string | string[] | undefined): string | null {
  const v = Array.isArray(next) ? next[0] : next;
  return v && v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") ? v : null;
}

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const user = await getSessionUser();
  const next = safeNext((await searchParams).next);
  if (user) redirect(next ?? homePathFor(user.role));

  return (
    <main className="bg-muted/40 flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <div className="bg-primary text-primary-foreground flex size-12 items-center justify-center rounded-xl">
            <GraduationCap className="size-6" aria-hidden />
          </div>
          <h1 className="text-xl font-semibold">Admissions CRM</h1>
          <p className="text-muted-foreground text-sm">Sign in with your work email</p>
        </div>
        <LoginForm next={next} />
      </div>
    </main>
  );
}
