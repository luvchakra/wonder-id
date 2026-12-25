"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signUpAction } from "@/app/actions/auth";
import { AuthShell, Button, SocialAuthButtons, TextField } from "@/modules/ui";

export default function SignUpPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  // FOUNDATION-P0-05.3 — routed through a server action so a per-email/
  // per-IP rate limit can be enforced before Supabase Auth is called.
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const result = await signUpAction(email, password);
    setSubmitting(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    // Email confirmation required: no session yet, so moving on would
    // only bounce to sign-in. Say where the link went instead.
    if (result.needsConfirmation) {
      setSentTo(email);
      return;
    }
    router.push("/onboarding/start");
  }

  if (sentTo) {
    return (
      <AuthShell
        title="Check your email"
        subtitle="Confirm your address to finish creating your account."
        footer={
          <>
            Already confirmed?{" "}
            <Link href="/sign-in" className="font-medium text-primary hover:underline">
              Sign in
            </Link>
          </>
        }
      >
        <p role="status" className="text-sm text-muted-foreground">
          We&apos;ve sent a confirmation link to {sentTo}. Open it on this device to continue. If it doesn&apos;t arrive in a few
          minutes, check your spam folder.
        </p>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Create your WonderID account"
      subtitle="Start governing your AI agents in minutes."
      footer={
        <>
          Already have an account?{" "}
          <Link href="/sign-in" className="font-medium text-primary hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <TextField
          label="Email"
          name="email"
          className="h-10 px-3"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <TextField
          label="Password"
          name="password"
          className="h-10 px-3"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          hint="At least 8 characters."
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />

        {error ? (
          <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        ) : null}

        <Button type="submit" disabled={submitting} className="w-full">
          {submitting ? "Creating account…" : "Sign up"}
        </Button>
      </form>

      <div className="my-5 flex items-center gap-3">
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
        <span className="text-xs uppercase tracking-[0.14em] text-muted-foreground">or</span>
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
      </div>

      <SocialAuthButtons verb="Sign up" />
      <p className="mt-5 text-center text-xs text-muted-foreground">
        By signing up, you agree to the{" "}
        <Link href="/terms" className="underline hover:text-foreground">
          Terms of Service
        </Link>{" "}
        and{" "}
        <Link href="/privacy" className="underline hover:text-foreground">
          Privacy Policy
        </Link>
        .
      </p>
    </AuthShell>
  );
}
