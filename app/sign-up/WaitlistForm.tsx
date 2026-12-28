"use client";

import { useState } from "react";
import { joinWaitlistAction } from "@/app/actions/auth";
import { Button, TextField } from "@/modules/ui";
import { TurnstileWidget } from "./TurnstileWidget";

/**
 * "Join the waitlist" beside "Coming soon" (owner, 28 Dec 2026): one email
 * field and one button. `turnstileSiteKey` is set when the robot check is on.
 */
export function WaitlistForm({ turnstileSiteKey }: { turnstileSiteKey: string | null }) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const result = await joinWaitlistAction(email, captchaToken ?? undefined);
    setSubmitting(false);
    if (result.ok) {
      setJoined(result.message);
      return;
    }
    setError(result.error);
    if (turnstileSiteKey) setCaptchaReset((n) => n + 1);
  }

  if (joined) {
    return (
      <p role="status" data-testid="waitlist-joined" className="rounded-md border border-success/30 bg-success/10 px-3 py-2 text-sm text-foreground">
        {joined}
      </p>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3" data-testid="waitlist-form" aria-label="Join the waitlist">
      <TextField label="Email for the waitlist" name="waitlistEmail" className="h-10 px-3" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      {turnstileSiteKey ? <TurnstileWidget siteKey={turnstileSiteKey} onToken={setCaptchaToken} resetKey={captchaReset} /> : null}
      {error ? (
        <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={submitting || (!!turnstileSiteKey && !captchaToken)} className="w-full">
        {submitting ? "Joining…" : "Join the waitlist"}
      </Button>
    </form>
  );
}
