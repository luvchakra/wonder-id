/** Pure part of pilot invitations (lib/auth/pilotInvites.ts), tested on its own. */

/** The cookie that carries an opened invitation through sign-up, Google and SSO included. */
export const PILOT_INVITE_COOKIE = "wid_pilot_invite";
export const PILOT_INVITE_COOKIE_SECONDS = 60 * 60;

/** 32 random bytes, base64url: 43 characters. Anything else is not a token. */
export function isPilotTokenShape(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);
}

export type PilotInviteRow = { max_uses: number | null; uses: number; expires_at: string | null; disabled_at: string | null };
export type PilotInviteStatus = "on" | "off" | "expired" | "used_up";

/** Whether a link can still be used (the database's redeem_pilot_invite applies the same rule). */
export function pilotInviteStatus(link: PilotInviteRow, now = Date.now()): PilotInviteStatus {
  if (link.disabled_at) return "off";
  if (link.expires_at && Date.parse(link.expires_at) <= now) return "expired";
  if (link.max_uses !== null && link.uses >= link.max_uses) return "used_up";
  return "on";
}

export const PILOT_STATUS_LABEL: Record<PilotInviteStatus, string> = { on: "On", off: "Switched off", expired: "Ended", used_up: "Used up" };

/** A new account (created within this window) without an invitation is removed again while sign-up is "Coming soon". */
export const FRESH_ACCOUNT_MS = 10 * 60_000;

export function isFreshAccount(createdAt: string | undefined, now = Date.now()): boolean {
  if (!createdAt) return false;
  const at = Date.parse(createdAt);
  return Number.isFinite(at) && now - at < FRESH_ACCOUNT_MS;
}
