"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { deleteAccountAction } from "@/app/actions/auth";
import { Button, LinkButton, TextField } from "@/modules/ui";

export function DeleteAccountForm({ hasPassword, closes }: { hasPassword: boolean; closes: string[] }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [typedEmail, setTypedEmail] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const result = await deleteAccountAction({ confirm, password: hasPassword ? password : undefined, email: hasPassword ? undefined : typedEmail });
    if (!result.ok) {
      setSubmitting(false);
      setError(result.error);
      return;
    }
    // The session is gone, so this page can't show again: the sign-in page says it is done, and whether the email went.
    if (result.signInUrl.startsWith("/")) router.replace(result.signInUrl);
    else window.location.href = result.signInUrl; // the main address, from an organization's own one
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {closes.length ? (
        <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-foreground">
          {closes.join(", ")} {closes.length === 1 ? "has" : "have"} no other members and will be closed too. Nobody will be able to sign in to {closes.length === 1 ? "it" : "them"}.
        </p>
      ) : null}
      {hasPassword ? (
        <TextField label="Your password" name="password" type="password" autoComplete="current-password" className="h-10 px-3" required value={password} onChange={(e) => setPassword(e.target.value)} />
      ) : (
        <TextField label="Your email address" name="email" type="email" autoComplete="off" className="h-10 px-3" required value={typedEmail} onChange={(e) => setTypedEmail(e.target.value)} />
      )}
      <TextField label="Type DELETE to confirm" name="confirm" autoComplete="off" className="h-10 px-3" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />

      {error ? (
        <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <Button type="submit" variant="destructive" disabled={submitting || confirm.trim() !== "DELETE"} className="w-full">
        {submitting ? "Deleting…" : "Delete my account"}
      </Button>
      <LinkButton href="/" variant="ghost" className="w-full">
        Cancel
      </LinkButton>
    </form>
  );
}
