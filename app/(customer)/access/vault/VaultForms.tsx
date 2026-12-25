"use client";

import { useActionState, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  createVaultCredentialAction,
  decideCheckoutAction,
  requestCheckoutAction,
  revealCheckoutAction,
  rotateVaultCredentialAction,
  type RevealState,
  type VaultActionState,
} from "@/app/actions/vault";
import { Button, SelectField, fieldInputClass, fieldLabelClass } from "@/modules/ui";

// ACCESS-P0-45 — the vault's forms. Password fields are write-only: never
// prefilled, never echoed back. A revealed password lives only in this
// component's state and is hidden again when the window ends or on "Hide".

const IDLE: VaultActionState = { status: "idle" };

function Status({ state }: { state: VaultActionState }) {
  if (state.status === "error")
    return (
      <p role="alert" className="text-xs text-destructive">
        {state.message}
      </p>
    );
  if (state.status === "saved") return <p className="text-xs text-success">{state.message}</p>;
  return null;
}

function Submit({ pending, children, variant }: { pending: boolean; children: React.ReactNode; variant?: "secondary" | "outline" }) {
  return (
    <Button type="submit" disabled={pending} variant={variant}>
      {pending ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
      {children}
    </Button>
  );
}

function PasswordField({ label = "Password" }: { label?: string }) {
  return (
    <div>
      <label htmlFor="vault-password" className={fieldLabelClass}>
        {label}
      </label>
      <input id="vault-password" name="password" type="password" required autoComplete="new-password" maxLength={1024} className={fieldInputClass} />
    </div>
  );
}

export function AddCredentialForm({ accounts }: { accounts: { id: string; label: string }[] }) {
  const [state, action, pending] = useActionState(createVaultCredentialAction, IDLE);
  return (
    <form action={action} className="space-y-3">
      <div>
        <label htmlFor="vault-name" className={fieldLabelClass}>
          Name
        </label>
        <input id="vault-name" name="name" required maxLength={200} placeholder="Production database superuser" className={fieldInputClass} />
      </div>
      <SelectField label="Account" name="accountId" defaultValue="" hint="The privileged account this password signs in as">
        <option value="">None</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.label}
          </option>
        ))}
      </SelectField>
      <PasswordField />
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Rotation and checkout</summary>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="vault-rotation" className={fieldLabelClass}>
              Rotate every (days)
            </label>
            <input id="vault-rotation" name="rotationDays" type="number" min={1} max={365} defaultValue={90} className={fieldInputClass} />
          </div>
          <div>
            <label htmlFor="vault-window" className={fieldLabelClass}>
              Longest checkout (minutes)
            </label>
            <input id="vault-window" name="checkoutMinutes" type="number" min={5} max={480} defaultValue={60} className={fieldInputClass} />
          </div>
        </div>
      </details>
      <div className="flex flex-wrap items-center gap-3">
        <Submit pending={pending}>Add to vault</Submit>
        <Status state={state} />
      </div>
    </form>
  );
}

export function RotateForm({ credentialId }: { credentialId: string }) {
  const [state, action, pending] = useActionState(rotateVaultCredentialAction, IDLE);
  return (
    <form action={action} className="space-y-3" key={state.status === "saved" ? state.message : "form"}>
      <input type="hidden" name="credentialId" value={credentialId} />
      <PasswordField label="New password" />
      <p className="text-xs text-muted-foreground">Change it on the system first, then store it here.</p>
      <div className="flex flex-wrap items-center gap-3">
        <Submit pending={pending} variant="secondary">
          Store new password
        </Submit>
        <Status state={state} />
      </div>
    </form>
  );
}

export function RequestCheckoutForm({ credentialId, maxMinutes }: { credentialId: string; maxMinutes: number }) {
  const [state, action, pending] = useActionState(requestCheckoutAction, IDLE);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="credentialId" value={credentialId} />
      <div>
        <label htmlFor="checkout-reason" className={fieldLabelClass}>
          Why do you need it?
        </label>
        <input id="checkout-reason" name="reason" required minLength={10} maxLength={1000} placeholder="Change ticket CHG-1234: patch the database" className={fieldInputClass} />
      </div>
      <div className="max-w-[12rem]">
        <label htmlFor="checkout-window" className={fieldLabelClass}>
          For (minutes)
        </label>
        <input id="checkout-window" name="windowMinutes" type="number" min={5} max={maxMinutes} defaultValue={maxMinutes} className={fieldInputClass} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Submit pending={pending}>Request checkout</Submit>
        <Status state={state} />
      </div>
    </form>
  );
}

export function DecideForm({ checkoutId, credentialId }: { checkoutId: string; credentialId: string }) {
  const [state, action, pending] = useActionState(decideCheckoutAction, IDLE);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="checkoutId" value={checkoutId} />
      <input type="hidden" name="credentialId" value={credentialId} />
      <Button type="submit" name="decision" value="approve" size="sm" disabled={pending}>
        Approve
      </Button>
      <Button type="submit" name="decision" value="reject" size="sm" variant="outline" disabled={pending}>
        Reject
      </Button>
      <Status state={state} />
    </form>
  );
}

const REVEAL_IDLE: RevealState = { status: "idle" };

/**
 * Shows the password once. It stays only in this component, and is hidden at
 * the window's end. `shown`: the server has recorded the reveal, so a fresh
 * render (another visit) offers nothing; this render keeps what it was given.
 */
export function RevealForm({ checkoutId, shown }: { checkoutId: string; shown: boolean }) {
  const [state, action, pending] = useActionState(revealCheckoutAction, REVEAL_IDLE);
  const [hidden, setHidden] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (state.status !== "revealed") return;
    const ms = Date.parse(state.until) - Date.now();
    const t = setTimeout(() => setHidden(true), Math.max(0, Math.min(ms, 2_147_000_000)));
    return () => clearTimeout(t);
  }, [state]);
  if (state.status === "revealed") {
    if (hidden) return <p className="text-sm text-muted-foreground">Hidden. It was shown once; ask again to see it again.</p>;
    return (
      <div className="space-y-2">
        <code className="block select-all break-all rounded-md border border-border bg-muted px-3 py-2 font-mono text-sm">{state.password}</code>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(state.password);
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy"}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setHidden(true)}>
            Hide
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Shown once. The password is now due for rotation; check in when you are done.</p>
      </div>
    );
  }
  if (shown) return null;
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="checkoutId" value={checkoutId} />
      <Submit pending={pending}>Show password</Submit>
      {state.status === "error" ? (
        <p role="alert" className="text-xs text-destructive">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}

