"use client";

import { useActionState } from "react";
import { createPilotInviteAction, type PilotInviteFormState } from "@/app/actions/platformAccess";
import { PendingSubmitButton, TextField } from "@/modules/ui";

const idle: PilotInviteFormState = { ok: null, message: null, link: null };

/** Makes a pilot invitation link (owner, 28 Dec 2026). */
export function PilotInviteForm() {
  const [state, create] = useActionState(createPilotInviteAction, idle);
  return (
    <form action={create} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField label="Name" name="label" className="h-10 px-3" required maxLength={80} hint="Who it's for, e.g. Acme pilot." />
        <TextField label="Uses" name="maxUses" className="h-10 px-3" inputMode="numeric" hint="Blank: no limit." />
        <TextField label="Ends on" name="endsOn" type="date" className="h-10 px-3" hint="Blank: no end date." />
      </div>
      {state.message ? (
        <p role={state.ok ? "status" : "alert"} className={state.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>
          {state.message}
        </p>
      ) : null}
      {state.link ? (
        <code data-testid="pilot-invite-link" className="block select-all break-all rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
          {state.link}
        </code>
      ) : null}
      <PendingSubmitButton pendingLabel="Making…">Make invite link</PendingSubmitButton>
    </form>
  );
}
