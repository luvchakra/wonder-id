/**
 * Feedback / complaints (owner request, 29 Dec 2026): the pure rules of the
 * /feedback form and its hand-over to the WonderApps portal's customer
 * tickets (spec v1, /mnt/project-files/customer-tickets/READ-FIRST.md in the
 * project). Tested on their own; lib/feedback/store.ts and handover.ts do the I/O.
 */

export const FEEDBACK_KINDS = [
  { value: "feedback", label: "Feedback" },
  { value: "complaint", label: "Complaint" },
] as const;

export type FeedbackKind = (typeof FEEDBACK_KINDS)[number]["value"];

export const FEEDBACK_MAX_LENGTH = 4000;

export const FEEDBACK_THANKS = "Thank you. We've received it and will look into it.";

export function isFeedbackKind(value: unknown): value is FeedbackKind {
  return FEEDBACK_KINDS.some((k) => k.value === value);
}

/** A time as the console shows it, in IST. */
export function istTime(iso: string): string {
  return `${new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST`;
}

export function feedbackKindLabel(kind: string): string {
  return FEEDBACK_KINDS.find((k) => k.value === kind)?.label ?? kind;
}

/** Trimmed and lower-cased, or null when it isn't a plausible address (the table's own check matches). */
export function normalizeFeedbackEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  if (email.length < 3 || email.length > 254) return null;
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null;
}

/** A WonderID path the form was opened from, or null. Never a full address, so nothing outside WonderID is stored. */
export function normalizeFeedbackPage(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const page = raw.trim();
  if (!page.startsWith("/") || page.startsWith("//") || page.length > 200) return null;
  return /^\/[A-Za-z0-9\-._~/]*$/.test(page) ? page : null;
}

export type FeedbackInput = { kind: FeedbackKind; message: string; email: string | null; page: string | null };

/**
 * Checks what the form sent. `sessionEmail` is the signed-in account's own
 * address, which always wins over a typed one; signed out, an address is
 * needed so the team can answer.
 */
export function parseFeedback(raw: { kind?: unknown; message?: unknown; email?: unknown; page?: unknown }, signedIn: { email: string | null } | null): { ok: true; value: FeedbackInput } | { ok: false; error: string } {
  if (!isFeedbackKind(raw.kind)) return { ok: false, error: "Choose Feedback or Complaint." };
  const message = typeof raw.message === "string" ? raw.message.trim() : "";
  if (!message) return { ok: false, error: "Write your message." };
  if (message.length > FEEDBACK_MAX_LENGTH) return { ok: false, error: `Keep it under ${FEEDBACK_MAX_LENGTH.toLocaleString("en")} characters.` };
  const email = signedIn ? normalizeFeedbackEmail(signedIn.email) : normalizeFeedbackEmail(raw.email);
  if (!signedIn && !email) return { ok: false, error: "Enter a valid email address, so we can answer you." };
  return { ok: true, value: { kind: raw.kind, message, email, page: normalizeFeedbackPage(raw.page) } };
}

// ── Hand-over to the WonderApps portal (customer-tickets spec v1) ──

export const CUSTOMER_TICKETS_URL = "https://wonderapps.biz/api/customer-tickets";
export const CUSTOMER_TICKETS_TIMEOUT_MS = 8_000;
/** After seven days without success WonderID stops trying and tells the platform administrators. */
export const HANDOVER_GIVE_UP_MS = 7 * 24 * 60 * 60 * 1000;

export type TicketBody = { ref: string; kind: FeedbackKind; text: string; at: string; link?: string };

/**
 * Exactly the spec's fields, nothing else: no name, address, account or
 * organization. `ref` is the row's own uuid; `link` is the console page,
 * when the main address is known.
 */
export function ticketBody(row: { id: string; kind: FeedbackKind; message: string; created_at: string; number: number }, baseHost: string | null): TicketBody {
  const text = row.message.length > FEEDBACK_MAX_LENGTH ? `${row.message.slice(0, FEEDBACK_MAX_LENGTH - 1)}…` : row.message;
  const body: TicketBody = { ref: row.id, kind: row.kind, text, at: new Date(row.created_at).toISOString() };
  if (baseHost) body.link = `https://${baseHost}/platform-admin/feedback/${row.number}`;
  return body;
}

export type HandoverOutcome = { kind: "done"; ticket: string } | { kind: "stop" } | { kind: "retry" };

/** What one answer from the portal means (the spec's answers table). */
export function handoverOutcome(status: number, json: unknown): HandoverOutcome {
  if (status === 200) {
    const ticket = (json as { ok?: unknown; ticket?: unknown } | null)?.ticket;
    if ((json as { ok?: unknown } | null)?.ok === true && typeof ticket === "string" && ticket.length >= 1 && ticket.length <= 40) return { kind: "done", ticket };
    return { kind: "retry" };
  }
  if (status === 400 || status === 413) return { kind: "stop" };
  return { kind: "retry" };
}

/** True once a message has waited longer than the spec allows. */
export function handoverExpired(createdAt: string, now: number): boolean {
  return now - new Date(createdAt).getTime() > HANDOVER_GIVE_UP_MS;
}

/**
 * The hand-over runs only with the key and the switch, both set on the live
 * site alone (spec: a test site sends nothing; WonderApps says when the
 * portal is live).
 */
export function customerTicketsOn(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.PORTAL_EMAIL_KEY?.trim()) && env.CUSTOMER_TICKETS_ON?.trim().toLowerCase() === "true";
}
