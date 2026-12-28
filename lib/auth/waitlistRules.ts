/** Pure part of the waitlist (lib/auth/waitlist.ts), tested on its own. */

/** Trimmed and lower-cased, or null when it isn't a plausible address (the table's own check matches). */
export function normalizeWaitlistEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  if (email.length < 3 || email.length > 254) return null;
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null;
}

/** One answer whether or not the address was already on the list, so the form reveals nothing. */
export const WAITLIST_JOINED = "You're on the list. We'll email you when WonderID opens.";
