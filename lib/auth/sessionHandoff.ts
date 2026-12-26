import { randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Session hand-off from the main address to an organization's own address
 * (26 Dec 2026). Sessions are per address, so someone who signs in on the
 * main address (Google, Microsoft or password) was sent on to their
 * organization's sign-in page and had to sign in a second time; to them it
 * looked like being thrown back to sign-in.
 *
 * The hand-off gives the organization's address a session of its own,
 * still per address (no cookie is shared across hosts):
 * 1. `<org>/auth/handoff` sets a random nonce in a host-only cookie and goes
 *    to the main address with that nonce.
 * 2. The main address checks the session and that the person is an active
 *    member of that organization, then mints a one-time sign-in token for
 *    the same account and goes back to `<org>/auth/callback` with it.
 * 3. The callback uses the token only when the nonce matches the cookie set
 *    in step 1, so a link made by someone else cannot sign this browser in
 *    to their account (login CSRF). The address still never authorizes: the
 *    callback refuses a non-member as before (non-negotiable #2).
 */
export const HANDOFF_COOKIE = "wid_handoff";

/** How long step 1's nonce lives, in seconds. */
export const HANDOFF_MAX_AGE = 120;

const NONCE_RE = /^[A-Za-z0-9_-]{32,64}$/;

export function newHandoffNonce(): string {
  return randomBytes(24).toString("base64url");
}

export function isHandoffNonce(value: string | null | undefined): value is string {
  return typeof value === "string" && NONCE_RE.test(value);
}

/** True only when the URL's nonce is well formed and equals the cookie's, compared in constant time. */
export function handoffMatches(cookie: string | null | undefined, param: string | null | undefined): boolean {
  if (!isHandoffNonce(cookie) || !isHandoffNonce(param)) return false;
  const a = Buffer.from(cookie);
  const b = Buffer.from(param);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The address a request came to. `request.url` can name the server's own
 * hostname rather than the organization's address (a local `next start`),
 * so the sign-in redirects are built from the Host header the browser sent.
 */
export function requestBase(request: { url: string; headers: Headers; nextUrl: { protocol: string } }): string {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!host) return request.url;
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto = forwarded === "http" || forwarded === "https" ? forwarded : request.nextUrl.protocol.replace(":", "");
  return `${proto}://${host}`;
}
