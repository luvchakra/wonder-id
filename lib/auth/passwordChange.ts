/** ID-25: rules for changing a password, shared by the server action, the page and the form. */

/** Server-side minimum; the form's 8-character hint is only a convenience (ID-25). */
export const MIN_PASSWORD_LENGTH = 8;
/** How long after opening a reset link the new password may be set without the current one. */
export const RECOVERY_WINDOW_SECONDS = 15 * 60;

type AmrEntry = { method?: unknown; timestamp?: unknown };

/**
 * ID-25: true only for a session that came from a password reset link,
 * opened within the last RECOVERY_WINDOW_SECONDS. Supabase records the
 * sign-in method "recovery" for a link exchanged by code, and "otp" for one
 * verified by its token hash in /auth/callback (the emailed links since
 * 26 Dec 2026, which work on any device). Both prove the same thing, that
 * the person holds the mailbox, which is what a reset link proves. Any other session must
 * give the current password, so a stolen session cannot take the account.
 */
export function isFreshRecoverySession(amr: unknown, nowSeconds: number = Math.floor(Date.now() / 1000)): boolean {
  if (!Array.isArray(amr)) return false;
  return (amr as AmrEntry[]).some(
    (e) => (e?.method === "recovery" || e?.method === "otp") && typeof e.timestamp === "number" && nowSeconds - e.timestamp <= RECOVERY_WINDOW_SECONDS,
  );
}
