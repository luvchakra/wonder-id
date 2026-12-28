"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signUpAction } from "@/app/actions/auth";
import { AuthShell, Button, SocialAuthButtons, TextField } from "@/modules/ui";
import { TurnstileWidget } from "./TurnstileWidget";
import { WaitlistForm } from "./WaitlistForm";
import { forgetHeldMemberSource, readHeldMemberSource } from "@/modules/ui/MemberSourceCapture";

/**
 * The sign-up form. `turnstileSiteKey` is set when the robot check is on (ID-27).
 * `comingSoon`: sign-up is switched off in the vendor console (owner, 28 Dec
 * 2026), so everything shows greyed out; the server refuses it too.
 */
export function SignUpForm({
  turnstileSiteKey,
  comingSoon = false,
  pilot = false,
  inviteInvalid = false,
}: {
  turnstileSiteKey: string | null;
  comingSoon?: boolean;
  /** A pilot invitation is open in this browser (owner, 28 Dec 2026). */
  pilot?: boolean;
  /** The visitor followed an invitation link that is switched off, ended or used up. */
  inviteInvalid?: boolean;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);

  // FOUNDATION-P0-05.3 — routed through a server action so a per-email/
  // per-IP rate limit can be enforced before Supabase Auth is called.
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    // ID-55: sent with the request, since the confirmation link may open in another tab or on a phone.
    const result = await signUpAction(email, password, captchaToken ?? undefined, readHeldMemberSource() ?? undefined);
    setSubmitting(false);
    if (result.ok) forgetHeldMemberSource();
    if (!result.ok) {
      setError(result.error);
      // A Turnstile token is accepted once; get a fresh one for the next try.
      if (turnstileSiteKey) setCaptchaReset((n) => n + 1);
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
          We&apos;ve sent a confirmation link to {sentTo}. Open it on this device to continue. If it doesn&apos;t arrive in a few minutes, check your spam
          folder.
        </p>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={comingSoon ? "Sign-up is coming soon" : "Create your WonderID account"}
      subtitle={comingSoon ? "WonderID opens to everyone soon." : "Start governing your AI agents in minutes."}
      footer={
        <>
          Already have an account?{" "}
          <Link href="/sign-in" className="font-medium text-primary hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      {pilot ? (
        <p role="status" data-testid="sign-up-pilot" className="mb-4 rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-sm text-foreground">
          You&apos;re invited to the WonderID pilot. Sign up below.
        </p>
      ) : null}
      {inviteInvalid && !pilot ? (
        <p role="alert" className="mb-4 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-foreground">
          That invitation link has ended, been used up or been switched off. Ask whoever sent it for a new one.
        </p>
      ) : null}
      {comingSoon ? (
        <div className="mb-6 space-y-3">
          <p role="status" data-testid="sign-up-coming-soon" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-foreground">
            Coming soon. Leave your email and we&apos;ll tell you when sign-up opens.
          </p>
          <WaitlistForm turnstileSiteKey={turnstileSiteKey} />
        </div>
      ) : null}
      <form onSubmit={handleSubmit} className="space-y-4">
        <fieldset disabled={comingSoon} className="space-y-4 disabled:opacity-60">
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

          {turnstileSiteKey && !comingSoon ? <TurnstileWidget siteKey={turnstileSiteKey} onToken={setCaptchaToken} resetKey={captchaReset} /> : null}

          {error ? (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <Button type="submit" disabled={submitting || (!!turnstileSiteKey && !captchaToken)} className="w-full">
            {submitting ? "Creating account…" : "Sign up"}
          </Button>
        </fieldset>
      </form>

      <div className="my-5 flex items-center gap-3">
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
        <span className="text-xs uppercase tracking-[0.14em] text-muted-foreground">or</span>
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
      </div>

      <fieldset disabled={comingSoon} className="disabled:opacity-60">
        <SocialAuthButtons verb="Sign up" />
      </fieldset>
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
