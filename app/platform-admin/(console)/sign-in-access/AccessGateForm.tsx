"use client";

import { useActionState } from "react";
import { saveAccessGateAction, type AccessFormState } from "@/app/actions/platformAccess";
import { PendingSubmitButton } from "@/modules/ui";

const idle: AccessFormState = { ok: null, message: null };

/** The two "Coming soon" switches (owner request, 28 Dec 2026). */
export function AccessGateForm({ signUpOpen, signInOpen }: { signUpOpen: boolean; signInOpen: boolean }) {
  const [state, save] = useActionState(saveAccessGateAction, idle);
  return (
    <form action={save} className="space-y-4">
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" name="signUpOpen" defaultChecked={signUpOpen} className="mt-0.5 size-4" />
        <span>
          <span className="font-medium text-foreground">Sign-up is open</span>
          <span className="block text-muted-foreground">Off: the sign-up page and every Get started button show Coming soon with a waitlist, and only a pilot invite link can make a new account.</span>
        </span>
      </label>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" name="signInOpen" defaultChecked={signInOpen} className="mt-0.5 size-4" />
        <span>
          <span className="font-medium text-foreground">Sign-in is open</span>
          <span className="block text-muted-foreground">Off: the sign-in page shows Coming soon, and only pilot users and platform administrators can sign in, through the link at its foot.</span>
        </span>
      </label>
      {state.message ? (
        <p role={state.ok ? "status" : "alert"} className={state.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>
          {state.message}
        </p>
      ) : null}
      <PendingSubmitButton pendingLabel="Saving…">Save</PendingSubmitButton>
    </form>
  );
}
