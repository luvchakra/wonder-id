/**
 * ACCESS-P0-45 — pure rules (no I/O) for the privileged credential vault.
 *
 * Owner decisions of 2026-12-24: WonderID stores privileged passwords, and
 * shows one only to the person whose checkout someone else approved, once,
 * within the approved window. A revealed password is due for rotation.
 *
 * A checkout moves: pending → approved | rejected | cancelled;
 * approved → checked_in, or expired once its window ends. Expiry is read
 * from the clock (effectiveStatus), so no page writes to show it.
 */

export type CheckoutStatus = "pending" | "approved" | "rejected" | "cancelled" | "checked_in" | "expired";

export type CheckoutFacts = {
  status: CheckoutStatus;
  requestedBy: string;
  approvedUntil: string | null;
  revealedAt: string | null;
};

export type Refusal = { code: string; message: string; status: 400 | 403 | 409 };

export const PASSWORD_MAX = 1024;
export const NAME_MAX = 200;
export const REASON_MIN = 10;
export const REASON_MAX = 1000;
export const ROTATION_DAYS = { min: 1, max: 365, default: 90 } as const;
export const CHECKOUT_MINUTES = { min: 5, max: 480, default: 60 } as const;

/** An approved checkout whose window has ended is expired, whatever the stored status says. */
export function effectiveStatus(c: Pick<CheckoutFacts, "status" | "approvedUntil">, now: Date): CheckoutStatus {
  if (c.status === "approved" && c.approvedUntil && Date.parse(c.approvedUntil) <= now.getTime()) return "expired";
  return c.status;
}

/** Open checkouts hold the credential: one at a time. */
export function isOpen(c: Pick<CheckoutFacts, "status" | "approvedUntil">, now: Date): boolean {
  const s = effectiveStatus(c, now);
  return s === "pending" || s === "approved";
}

/** Who may approve or reject: someone with vault.approve who did not ask (four-eyes), while it is pending. */
export function decisionRefusal(actorId: string, c: CheckoutFacts, canApprove: boolean): Refusal | null {
  if (!canApprove) return { code: "FORBIDDEN", message: "Approving checkouts needs the Approve checkouts permission.", status: 403 };
  if (c.requestedBy === actorId) return { code: "SELF_APPROVAL", message: "Someone else must approve your checkout.", status: 403 };
  if (c.status !== "pending") return { code: "NOT_PENDING", message: "This checkout has already been decided.", status: 409 };
  return null;
}

/** Only the requester sees the password, once, inside the approved window. */
export function revealRefusal(actorId: string, c: CheckoutFacts, now: Date): Refusal | null {
  if (c.requestedBy !== actorId) return { code: "NOT_REQUESTER", message: "Only the person who asked can see this password.", status: 403 };
  const s = effectiveStatus(c, now);
  if (s === "expired") return { code: "EXPIRED", message: "This checkout's window has ended. Ask again.", status: 409 };
  if (s !== "approved") return { code: "NOT_APPROVED", message: "This checkout is not approved.", status: 409 };
  if (c.revealedAt) return { code: "ALREADY_REVEALED", message: "This password was already shown once. Ask again to see it again.", status: 409 };
  return null;
}

/** The requester, or someone who manages the vault, checks an approved (or expired) checkout back in. */
export function checkInRefusal(actorId: string, c: CheckoutFacts, canManage: boolean, now: Date): Refusal | null {
  if (c.requestedBy !== actorId && !canManage) return { code: "FORBIDDEN", message: "Only the requester or a vault manager can check this in.", status: 403 };
  const s = effectiveStatus(c, now);
  if (s !== "approved" && s !== "expired") return { code: "NOT_CHECKED_OUT", message: "This checkout is not out.", status: 409 };
  if (c.status !== "approved") return { code: "NOT_CHECKED_OUT", message: "This checkout is not out.", status: 409 };
  return null;
}

export function cancelRefusal(actorId: string, c: CheckoutFacts): Refusal | null {
  if (c.requestedBy !== actorId) return { code: "FORBIDDEN", message: "Only the requester can cancel this.", status: 403 };
  if (c.status !== "pending") return { code: "NOT_PENDING", message: "Only a pending checkout can be cancelled.", status: 409 };
  return null;
}

/** When an approved checkout's window ends. */
export function approvedUntil(now: Date, windowMinutes: number): string {
  return new Date(now.getTime() + windowMinutes * 60_000).toISOString();
}

/** Due for rotation: revealed since the last rotation, or older than its policy, or never set. */
export function rotationDue(c: { rotationDue: boolean; lastRotatedAt: string | null; rotationDays: number; currentVersion: number }, now: Date): boolean {
  if (c.currentVersion === 0) return false;
  if (c.rotationDue) return true;
  if (!c.lastRotatedAt) return true;
  return now.getTime() - Date.parse(c.lastRotatedAt) > c.rotationDays * 86_400_000;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

function intIn(v: unknown, range: { min: number; max: number; default: number }, label: string): number {
  const s = str(v).trim();
  if (s === "") return range.default;
  const n = Number(s);
  if (!Number.isInteger(n) || n < range.min || n > range.max) throw new VaultInputError(`${label} must be a whole number from ${range.min} to ${range.max}.`);
  return n;
}

export class VaultInputError extends Error {}

/** A password is kept exactly as typed: never trimmed, never logged. */
export function parsePassword(v: unknown): string {
  const p = str(v);
  if (p.length === 0) throw new VaultInputError("Enter the password.");
  if (p.length > PASSWORD_MAX) throw new VaultInputError(`A password can be at most ${PASSWORD_MAX} characters.`);
  return p;
}

export function parseCredentialInput(input: { name: unknown; description?: unknown; rotationDays?: unknown; checkoutMinutes?: unknown }) {
  const name = str(input.name).trim();
  if (!name) throw new VaultInputError("Give the credential a name.");
  if (name.length > NAME_MAX) throw new VaultInputError(`A name can be at most ${NAME_MAX} characters.`);
  const description = str(input.description).trim().slice(0, 1000) || null;
  return {
    name,
    description,
    rotationDays: intIn(input.rotationDays, ROTATION_DAYS, "Rotate every"),
    checkoutMinutes: intIn(input.checkoutMinutes, CHECKOUT_MINUTES, "Checkout length"),
  };
}

export function parseReason(v: unknown): string {
  const r = str(v).trim();
  if (r.length < REASON_MIN) throw new VaultInputError(`Say why you need it (at least ${REASON_MIN} characters).`);
  return r.slice(0, REASON_MAX);
}

/** The window asked for, never longer than the credential allows. */
export function parseWindow(v: unknown, maxMinutes: number): number {
  const s = str(v).trim();
  if (s === "") return maxMinutes;
  const n = Number(s);
  if (!Number.isInteger(n) || n < CHECKOUT_MINUTES.min || n > maxMinutes) throw new VaultInputError(`Ask for ${CHECKOUT_MINUTES.min} to ${maxMinutes} minutes.`);
  return n;
}
