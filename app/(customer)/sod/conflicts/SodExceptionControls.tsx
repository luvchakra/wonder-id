"use client";

import { useActionState, useId } from "react";
import { Loader2 } from "lucide-react";
import { decideSodExceptionAction, requestSodExceptionAction, revokeSodExceptionAction, type SodExceptionState } from "@/app/actions/access";
import { Button, fieldInputClass, fieldLabelClass } from "@/modules/ui";

// ACCESS-P0-22 part 2 — the one action on a held combination, by its state:
// open → ask to accept it with a compensating control until a date; waiting
// → decide (someone other than the requester); mitigated → revoke. Folded in
// a <details> so the list stays one line per row (§19.5).

const IDLE: SodExceptionState = { status: "idle" };

function Result({ state }: { state: SodExceptionState }) {
  if (state.status === "error")
    return (
      <p role="alert" className="text-xs text-destructive">
        {state.message}
      </p>
    );
  if (state.status === "saved")
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {state.message}
      </p>
    );
  return null;
}

const Spinner = ({ on }: { on: boolean }) => (on ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null);

export function RequestSodException({ identityId, ruleId, maxDate, defaultDate }: { identityId: string; ruleId: string; maxDate: string; defaultDate: string }) {
  const [state, action, pending] = useActionState(requestSodExceptionAction, IDLE);
  const id = useId();
  if (state.status === "saved") return <Result state={state} />;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-primary hover:underline">Accept with a control…</summary>
      <form action={action} className="mt-2 w-72 max-w-full space-y-2">
        <input type="hidden" name="identityId" value={identityId} />
        <input type="hidden" name="ruleId" value={ruleId} />
        <div>
          <label htmlFor={`${id}-reason`} className={fieldLabelClass}>
            Why it is needed
          </label>
          <textarea id={`${id}-reason`} name="reason" required minLength={10} maxLength={1000} rows={2} className={fieldInputClass} />
        </div>
        <div>
          <label htmlFor={`${id}-control`} className={fieldLabelClass}>
            Compensating control
          </label>
          <textarea id={`${id}-control`} name="compensatingControl" required minLength={10} maxLength={1000} rows={2} placeholder="e.g. Finance reviews every payment this person approves, monthly" className={fieldInputClass} />
        </div>
        <div>
          <label htmlFor={`${id}-until`} className={fieldLabelClass}>
            Ends on
          </label>
          <input id={`${id}-until`} type="date" name="expiresOn" required defaultValue={defaultDate} max={maxDate} className={fieldInputClass} />
        </div>
        <Button type="submit" size="sm" disabled={pending}>
          <Spinner on={pending} />
          Ask for approval
        </Button>
        <Result state={state} />
      </form>
    </details>
  );
}

export function DecideSodException({ exceptionId, reason, control, until }: { exceptionId: string; reason: string; control: string; until: string }) {
  const [state, action, pending] = useActionState(decideSodExceptionAction, IDLE);
  const id = useId();
  if (state.status === "saved") return <Result state={state} />;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-primary hover:underline">Decide…</summary>
      <form action={action} className="mt-2 w-72 max-w-full space-y-2">
        <input type="hidden" name="exceptionId" value={exceptionId} />
        <dl className="space-y-1 text-xs">
          <div>
            <dt className="font-medium text-foreground">Why</dt>
            <dd className="text-muted-foreground">{reason}</dd>
          </div>
          <div>
            <dt className="font-medium text-foreground">Control</dt>
            <dd className="text-muted-foreground">{control}</dd>
          </div>
          <div>
            <dt className="font-medium text-foreground">Until</dt>
            <dd className="text-muted-foreground">{until}</dd>
          </div>
        </dl>
        <div>
          <label htmlFor={`${id}-note`} className={fieldLabelClass}>
            Note (optional)
          </label>
          <input id={`${id}-note`} name="note" maxLength={1000} className={fieldInputClass} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" name="decision" value="approve" disabled={pending}>
            <Spinner on={pending} />
            Approve
          </Button>
          <Button type="submit" size="sm" variant="outline" name="decision" value="reject" disabled={pending}>
            Reject
          </Button>
        </div>
        <Result state={state} />
      </form>
    </details>
  );
}

export function RevokeSodException({ exceptionId }: { exceptionId: string }) {
  const [state, action, pending] = useActionState(revokeSodExceptionAction, IDLE);
  if (state.status === "saved") return <Result state={state} />;
  return (
    <form action={action} className="inline">
      <input type="hidden" name="exceptionId" value={exceptionId} />
      <Button type="submit" size="sm" variant="ghost" disabled={pending}>
        <Spinner on={pending} />
        Revoke
      </Button>
      <Result state={state} />
    </form>
  );
}
