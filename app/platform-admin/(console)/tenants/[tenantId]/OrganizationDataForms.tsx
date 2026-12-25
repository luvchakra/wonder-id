"use client";

import { useActionState } from "react";
import { approvePurgeAction, cancelPurgeAction, requestPurgeAction, type TenantSettingState } from "@/app/actions/platform";
import { Button, fieldInputClass } from "@/modules/ui";
import { cn } from "@/lib/utils";

const INITIAL: TenantSettingState = { ok: false, message: null };

function Result({ state }: { state: TenantSettingState }) {
  if (!state.message) return null;
  return (
    <p role={state.ok ? "status" : "alert"} className={cn("text-xs", state.ok ? "text-success" : "text-destructive")}>
      {state.message}
    </p>
  );
}

/** ID-26: ask for the deletion; a second platform administrator approves it. */
export function RequestPurgeForm({ tenantId }: { tenantId: string }) {
  const [state, action, pending] = useActionState<TenantSettingState, FormData>(requestPurgeAction.bind(null, tenantId), INITIAL);
  return (
    <details>
      <summary className="cursor-pointer text-sm font-medium text-destructive">Ask to delete…</summary>
      <form action={action} className="mt-2 space-y-1.5">
        <textarea name="reason" aria-label="Reason for deleting" required minLength={3} maxLength={500} rows={2} placeholder="Why this organization's data should be deleted" className={fieldInputClass} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" variant="outline" disabled={pending}>
            {pending ? "Asking…" : "Ask to delete"}
          </Button>
          <Result state={state} />
        </div>
      </form>
    </details>
  );
}

export function DecidePurgeForms({ tenantId, mine, enabled }: { tenantId: string; mine: boolean; enabled: boolean }) {
  const [approved, approve, approving] = useActionState<TenantSettingState>(approvePurgeAction.bind(null, tenantId), INITIAL);
  const [cancelled, cancel, cancelling] = useActionState<TenantSettingState>(cancelPurgeAction.bind(null, tenantId), INITIAL);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!mine ? (
        <form action={approve}>
          <Button type="submit" size="sm" variant="destructive" disabled={approving || !enabled}>
            {approving ? "Deleting…" : "Approve and delete"}
          </Button>
        </form>
      ) : null}
      <form action={cancel}>
        <Button type="submit" size="sm" variant="outline" disabled={cancelling}>
          {cancelling ? "Cancelling…" : "Cancel request"}
        </Button>
      </form>
      <Result state={approved.message ? approved : cancelled} />
    </div>
  );
}
