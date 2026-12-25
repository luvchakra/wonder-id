import "server-only";

/**
 * ID-27, owner choice 2026-12-25: Cloudflare Turnstile (free) on the
 * sign-up form. On only when both keys are set; until then sign-up works as
 * before. Only sign-up is checked, so password sign-in, automation
 * credentials and the end-to-end suite are unaffected.
 */
const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 5_000;

export function turnstileEnabled(): boolean {
  return !!process.env.TURNSTILE_SECRET_KEY && !!process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
}

/**
 * Asks Cloudflare whether the widget's token is genuine. Fails closed: a
 * missing token, a refusal or an unreachable Cloudflare all answer false.
 * The secret goes only to Cloudflare's fixed address (§18.5).
 */
export async function verifyTurnstile(token: string | undefined, remoteIp?: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret || !token) return false;
  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp && remoteIp !== "unknown") body.set("remoteip", remoteIp);
  try {
    const res = await fetch(SITEVERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: unknown };
    return data.success === true;
  } catch (err) {
    console.error("verifyTurnstile: Cloudflare unreachable", { err: err instanceof Error ? err.name : "unknown" });
    return false;
  }
}
