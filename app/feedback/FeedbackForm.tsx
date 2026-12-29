"use client";

import { useState } from "react";
import { submitFeedbackAction } from "@/app/actions/feedback";
import { FEEDBACK_KINDS, FEEDBACK_MAX_LENGTH, type FeedbackKind } from "@/lib/feedback/rules";
import { Button, TextField, TextareaField } from "@/modules/ui";
import { TurnstileWidget } from "@/app/sign-up/TurnstileWidget";

/** The Feedback / complaints form: a choice, the message, and an address when signed out. */
export function FeedbackForm({ signedIn, initialKind, page, turnstileSiteKey }: { signedIn: boolean; initialKind: FeedbackKind; page: string | null; turnstileSiteKey: string | null }) {
  const [kind, setKind] = useState<FeedbackKind>(initialKind);
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const result = await submitFeedbackAction({ kind, message, email: signedIn ? undefined : email, page }, captchaToken ?? undefined);
    setSubmitting(false);
    if (result.ok) {
      setSent(result.message);
      return;
    }
    setError(result.error);
    if (turnstileSiteKey) setCaptchaReset((n) => n + 1);
  }

  if (sent) {
    return (
      <p role="status" data-testid="feedback-sent" className="rounded-md border border-success/30 bg-success/10 px-3 py-2 text-sm text-foreground">
        {sent}
      </p>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" data-testid="feedback-form" aria-label="Feedback / complaints">
      <fieldset>
        <legend className="mb-1 block text-sm font-medium text-muted-foreground">What is it?</legend>
        <div className="flex gap-2">
          {FEEDBACK_KINDS.map((k) => (
            <label
              key={k.value}
              className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-md border border-border px-3 py-2 text-sm text-foreground has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring"
            >
              <input type="radio" name="kind" value={k.value} checked={kind === k.value} onChange={() => setKind(k.value)} className="sr-only" />
              {k.label}
            </label>
          ))}
        </div>
      </fieldset>
      <TextareaField label="Your message" name="message" required rows={5} maxLength={FEEDBACK_MAX_LENGTH} value={message} onChange={(e) => setMessage(e.target.value)} className="px-3 py-2" />
      {signedIn ? null : (
        <TextField label="Your email, so we can answer" name="email" className="h-10 px-3" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      )}
      {!signedIn && turnstileSiteKey ? <TurnstileWidget siteKey={turnstileSiteKey} onToken={setCaptchaToken} resetKey={captchaReset} /> : null}
      {error ? (
        <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={submitting || (!signedIn && !!turnstileSiteKey && !captchaToken)} className="w-full">
        {submitting ? "Sending…" : "Send"}
      </Button>
    </form>
  );
}
