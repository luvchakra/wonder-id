import "server-only";
import { createHash } from "node:crypto";
import { supabaseServiceRole } from "@/lib/db/supabaseServer";

/**
 * ID-27 follow-up (28 Dec 2026): the one-time ticket the sign-up form leaves
 * after its robot check, so Supabase's "before user created" hook
 * (migration 0231) lets this email sign-up through and refuses one made
 * directly against Supabase. Only the email's hash is stored.
 */
export const SIGNUP_TICKET_MINUTES = 10;

/** SHA-256 of the trimmed, lower-cased address: the same value the hook computes. */
export function signupEmailHash(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase(), "utf8").digest("hex");
}

/**
 * Leaves the ticket. A failure is logged, not fatal: while the hook is off
 * the ticket isn't needed, and while it is on Supabase refuses the sign-up
 * itself, which the form reports.
 */
export async function issueSignupTicket(email: string, now = Date.now()): Promise<boolean> {
  try {
    const { error } = await supabaseServiceRole()
      .from("auth_signup_tickets")
      .upsert({ email_hash: signupEmailHash(email), expires_at: new Date(now + SIGNUP_TICKET_MINUTES * 60_000).toISOString() });
    if (error) {
      console.warn("sign-up ticket not saved", { code: error.code });
      return false;
    }
    return true;
  } catch {
    console.warn("sign-up ticket not saved");
    return false;
  }
}

/** Supabase couldn't run the "before user created" hook (an error or timeout, not its refusal). */
export function isSignupHookFailure(error: { message: string; status?: number }): boolean {
  return /error running hook/i.test(error.message) || (/hook/i.test(error.message) && (error.status ?? 0) >= 500);
}
