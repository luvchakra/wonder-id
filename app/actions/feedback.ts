"use server";

import { after } from "next/server";
import { headers } from "next/headers";
import { getSessionUser } from "@/lib/tenant/session";
import { activeTurnstileKeys, verifyTurnstile } from "@/lib/security/turnstile";
import { checkAndRecordAttempt, isDistinguishingClientIp, type RateLimitResult } from "@/lib/security/rateLimiter";
import { FEEDBACK_THANKS, parseFeedback } from "@/lib/feedback/rules";
import { saveFeedback } from "@/lib/feedback/store";
import { handOverFeedback } from "@/lib/feedback/handover";

const FEEDBACK_LIMIT = { maxAttempts: 5, windowSeconds: 60 * 60 };

/**
 * Feedback / complaints (owner request, 29 Dec 2026). Anyone can send one,
 * signed in or not. Signed in, the account's own address is used, never a
 * typed one. Limited per person or address and per client IP; signed out,
 * behind the robot check once it is on. Saved first and thanked for; the
 * hand-over to the WonderApps portal runs afterwards, so the person never
 * waits for it or sees its errors.
 */
export async function submitFeedbackAction(raw: { kind?: unknown; message?: unknown; email?: unknown; page?: unknown }, captchaToken?: string): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const user = await getSessionUser();
  const parsed = parseFeedback(raw, user ? { email: user.email ?? null } : null);
  if (!parsed.ok) return parsed;
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const subject = user ? `user:${user.id}` : `email:${parsed.value.email}`;
  const checks: Promise<RateLimitResult>[] = [checkAndRecordAttempt("feedback:subject", subject, FEEDBACK_LIMIT)];
  if (isDistinguishingClientIp(ip)) checks.push(checkAndRecordAttempt("feedback:ip", ip, FEEDBACK_LIMIT));
  if ((await Promise.all(checks)).some((r) => !r.allowed)) return { ok: false, error: "Too many messages from here. Please try again in an hour." };
  if (!user) {
    const turnstile = await activeTurnstileKeys();
    if (turnstile && !(await verifyTurnstile(turnstile.secret, captchaToken, ip))) {
      return { ok: false, error: "We couldn't confirm you're not a robot. Complete the check and try again." };
    }
  }
  let row;
  try {
    row = await saveFeedback(parsed.value, user?.id ?? null);
  } catch (err) {
    console.error("feedback: not saved", { err: err instanceof Error ? err.message : "unknown" });
    return { ok: false, error: "We couldn't send it just now. Please try again in a few minutes." };
  }
  after(() => handOverFeedback(row).then(() => undefined));
  return { ok: true, message: FEEDBACK_THANKS };
}
