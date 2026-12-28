"use client";

import { useActionState } from "react";
import { PendingSubmitButton } from "@/modules/ui";
import type { SmtpFormState } from "@/app/actions/smtp";
import { sendTestAlertAction } from "@/app/actions/platformSmtp";

/** One test of the job-failure alert, to whoever the WonderApps portal names (else the platform administrators). */
export function TestAlertForm() {
  const [state, send] = useActionState<SmtpFormState>(sendTestAlertAction, { ok: true, message: null });
  return (
    <form action={send} className="space-y-2">
      <PendingSubmitButton size="sm" variant="secondary" pendingLabel="Sending…">
        Send a test alert
      </PendingSubmitButton>
      {state.message ? (
        <p role="status" className={state.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
