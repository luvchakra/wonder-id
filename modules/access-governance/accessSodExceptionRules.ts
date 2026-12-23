/**
 * ACCESS-P0-22 part 2 — exceptions to access-combination separation of
 * duties. Pure (#9).
 *
 * When someone holds access a rule says must not be combined, the
 * organization either removes one side or accepts the combination for a
 * limited time: a named owner, a compensating control that watches the risk,
 * and an expiry at most a year away. Someone asks (pending), and a second
 * person with risk management decides. While an approved exception is in
 * force the combination is "mitigated": the detective list says so, and a
 * blocking rule lets that identity's access through, recorded. When it
 * expires or is revoked the combination is a violation again, with no job
 * needed: the state is worked out on every read.
 */

export const MAX_EXCEPTION_DAYS = 365;
const DAY_MS = 86_400_000;

export type SodExceptionStatus = "pending" | "active" | "rejected" | "revoked";

export type SodExceptionRow = {
  id: string;
  identityId: string;
  ruleId: string;
  status: SodExceptionStatus;
  expiresAt: string;
  requestedBy: string;
};

export type SodExceptionInput = { reason: string; compensatingControl: string; expiresAt: string };

/** Checks a request's text and expiry: both texts at least 10 characters, expiry in the future and within a year. */
export function validateSodExceptionInput(raw: { reason?: unknown; compensatingControl?: unknown; expiresOn?: unknown }, now: Date): { ok: true; value: SodExceptionInput } | { ok: false; message: string } {
  const reason = typeof raw.reason === "string" ? raw.reason.trim() : "";
  const control = typeof raw.compensatingControl === "string" ? raw.compensatingControl.trim() : "";
  const on = typeof raw.expiresOn === "string" ? raw.expiresOn.trim() : "";
  if (reason.length < 10) return { ok: false, message: "Say why the combination is needed (at least 10 characters)." };
  if (reason.length > 1000) return { ok: false, message: "Keep the reason under 1,000 characters." };
  if (control.length < 10) return { ok: false, message: "Describe the compensating control (at least 10 characters)." };
  if (control.length > 1000) return { ok: false, message: "Keep the compensating control under 1,000 characters." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) return { ok: false, message: "Choose the date the exception ends." };
  // The exception lasts to the end of the chosen day (UTC).
  const end = new Date(`${on}T23:59:59.000Z`);
  if (Number.isNaN(end.getTime())) return { ok: false, message: "Choose the date the exception ends." };
  if (end.getTime() <= now.getTime()) return { ok: false, message: "The end date must be in the future." };
  if (end.getTime() - now.getTime() > MAX_EXCEPTION_DAYS * DAY_MS) return { ok: false, message: `An exception lasts at most ${MAX_EXCEPTION_DAYS} days.` };
  return { ok: true, value: { reason, compensatingControl: control, expiresAt: end.toISOString() } };
}

/**
 * Why `actorId` may not ask for an exception for this identity, or null.
 * Nobody asks to keep their own conflicting access.
 */
export function requestRefusal(actorId: string, identityUserId: string | null): { code: string; message: string } | null {
  if (identityUserId && identityUserId === actorId) return { code: "SELF_DECISION", message: "You can't ask for an exception to your own access." };
  return null;
}

/**
 * Why `actorId` may not decide this request, or null. The decider is never
 * the person who asked (four-eyes) and never the identity holding the
 * combination; only a pending request is decided.
 */
export function decisionRefusal(actorId: string, row: Pick<SodExceptionRow, "status" | "requestedBy">, identityUserId: string | null): { code: string; message: string } | null {
  if (row.status !== "pending") return { code: "NOT_PENDING", message: "This exception has already been decided." };
  if (row.requestedBy === actorId) return { code: "SELF_APPROVAL", message: "Someone other than the requester decides an exception." };
  if (identityUserId && identityUserId === actorId) return { code: "SELF_DECISION", message: "You can't decide an exception to your own access." };
  return null;
}

/** Whether an exception covers its identity and rule right now. */
export function exceptionInForce(row: Pick<SodExceptionRow, "status" | "expiresAt">, now: Date): boolean {
  return row.status === "active" && new Date(row.expiresAt).getTime() > now.getTime();
}

const key = (identityId: string, ruleId: string) => `${identityId}|${ruleId}`;

/** identity|rule keys of the exceptions in force. */
export function inForceKeys(rows: SodExceptionRow[], now: Date): Set<string> {
  return new Set(rows.filter((r) => exceptionInForce(r, now)).map((r) => key(r.identityId, r.ruleId)));
}

export function isCovered(keys: Set<string>, identityId: string, ruleId: string): boolean {
  return keys.has(key(identityId, ruleId));
}

export type ViolationState =
  | { kind: "open" }
  | { kind: "pending"; exceptionId: string; requestedBy: string }
  | { kind: "mitigated"; exceptionId: string; expiresAt: string };

/**
 * The state of a combination an identity holds now: mitigated by an
 * exception in force, waiting on a pending request, or open. An expired
 * approval counts as nothing, so the combination is open again.
 */
export function violationState(rows: SodExceptionRow[], identityId: string, ruleId: string, now: Date): ViolationState {
  const mine = rows.filter((r) => r.identityId === identityId && r.ruleId === ruleId);
  const active = mine.find((r) => exceptionInForce(r, now));
  if (active) return { kind: "mitigated", exceptionId: active.id, expiresAt: active.expiresAt };
  const pending = mine.find((r) => r.status === "pending");
  if (pending) return { kind: "pending", exceptionId: pending.id, requestedBy: pending.requestedBy };
  return { kind: "open" };
}
