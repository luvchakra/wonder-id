"use client";

import { useActionState, useState, useTransition } from "react";
import { Button, PendingSubmitButton, TextField } from "@/modules/ui";
import { TurnstileWidget } from "@/app/sign-up/TurnstileWidget";
import { disableTurnstileAction, enableTurnstileAction, saveTurnstileAction, type TurnstileFormState } from "@/app/actions/platformTurnstile";

const idle: TurnstileFormState = { ok: null, message: null };

function Message({ state }: { state: TurnstileFormState }) {
  if (!state.message) return null;
  return (
    <p role={state.ok ? "status" : "alert"} className={state.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>
      {state.message}
    </p>
  );
}

/** Keys, then a real check, then on (owner request, 2026-12-25). */
export function TurnstileSettingsForm({ savedSiteKey, enabled, fromConsole }: { savedSiteKey: string | null; enabled: boolean; fromConsole: boolean }) {
  const [saveState, save] = useActionState(saveTurnstileAction, idle);
  const [toggleState, setToggleState] = useState<TurnstileFormState>(idle);
  const [token, setToken] = useState<string | null>(null);
  const [reset, setReset] = useState(0);
  const [pending, startTransition] = useTransition();

  return (
    <div className="space-y-6">
      <form action={save} className="space-y-4">
        <TextField label="Site key" name="siteKey" className="h-10 px-3" required defaultValue={fromConsole ? (savedSiteKey ?? "") : ""} autoComplete="off" />
        <TextField
          label="Secret key"
          name="secretKey"
          type="password"
          className="h-10 px-3"
          autoComplete="off"
          hint={fromConsole ? "Saved. Leave blank to keep it." : "Stored encrypted and never shown again."}
        />
        <Message state={saveState} />
        <PendingSubmitButton pendingLabel="Saving…">Save keys</PendingSubmitButton>
      </form>

      {fromConsole && savedSiteKey ? (
        <div className="space-y-3 border-t border-border pt-4">
          {enabled ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => startTransition(async () => setToggleState(await disableTurnstileAction()))}
            >
              {pending ? "Turning off…" : "Turn off"}
            </Button>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">Complete the check with the saved keys, then turn it on.</p>
              <TurnstileWidget siteKey={savedSiteKey} onToken={setToken} resetKey={reset} />
              <Button
                type="button"
                disabled={pending || !token}
                onClick={() =>
                  startTransition(async () => {
                    const result = await enableTurnstileAction(token);
                    setToggleState(result);
                    if (!result.ok) setReset((n) => n + 1);
                  })
                }
              >
                {pending ? "Checking…" : "Check and turn on"}
              </Button>
            </>
          )}
          <Message state={toggleState} />
        </div>
      ) : null}
    </div>
  );
}
