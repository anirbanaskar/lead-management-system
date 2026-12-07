"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ROLE_LABEL, type Role } from "@/lib/auth/roles";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";

interface Choice {
  projectId: string;
  projectName: string;
  role: string;
}

type LoginResponse = { redirectTo: string; chooseProject?: undefined } | { chooseProject: Choice[] };

export function LoginForm({ next }: { next: string | null }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Same email and password in several projects: pick one.
  const [choices, setChoices] = useState<{ email: string; password: string; list: Choice[] } | null>(null);

  async function signIn(email: string, password: string, projectId?: string) {
    setPending(true);
    setError(null);
    try {
      const res = await apiFetch<LoginResponse>("/api/auth/login", { json: { email, password, projectId } });
      if (res.chooseProject) {
        setChoices({ email, password, list: res.chooseProject });
        setPending(false);
        return;
      }
      router.replace(next ?? res.redirectTo);
      router.refresh();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Could not sign in. Please try again.";
      setError(message);
      toast.error(message);
      setChoices(null);
      setPending(false);
    }
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void signIn(String(form.get("email") ?? ""), String(form.get("password") ?? ""));
  }

  if (choices)
    return (
      <Card>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm font-medium">Which one do you want to open?</p>
          <p className="text-muted-foreground text-xs">Your email is set up in more than one CRM.</p>
          {choices.list.map((c) => (
            <Button
              key={c.projectId}
              variant="outline"
              size="lg"
              className="h-auto justify-between py-3"
              disabled={pending}
              onClick={() => void signIn(choices.email, choices.password, c.projectId)}
            >
              <span className="truncate">{c.projectName}</span>
              <span className="text-muted-foreground text-xs">{ROLE_LABEL[c.role as Role] ?? c.role}</span>
            </Button>
          ))}
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => setChoices(null)}>
            Back
          </Button>
        </CardContent>
      </Card>
    );

  return (
    <Card>
      <CardContent>
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate={false}>
          <div className="flex flex-col gap-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              inputMode="email"
              required
              autoFocus
              className="h-11"
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              className="h-11"
            />
          </div>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" className="h-11" disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            Sign in
          </Button>
          <p className="text-muted-foreground text-center text-xs">Forgot your password? Ask your admin to reset it.</p>
        </form>
      </CardContent>
    </Card>
  );
}
