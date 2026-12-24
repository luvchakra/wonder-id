/** ID-25: rules for changing a password, shared by the server action, the page and the form. */

/** Server-side minimum; the form's 8-character hint is only a convenience (ID-25). */
export const MIN_PASSWORD_LENGTH = 8;
/** How long after opening a reset link the new password may be set without the current one. */
export const RECOVERY_WINDOW_SECONDS = 15 * 60;

type AmrEntry = { method?: unknown; timestamp?: unknown };

/**
 * ID-25: true only for a session that came from a password reset link
 * (Supabase records the sign-in method "recovery" in the token's `amr`),
 * opened within the last RECOVERY_WINDOW_SECONDS. Any other session must
 * give the current password, so a stolen session cannot take the account.
 */
export function isFreshRecoverySession(amr: unknown, nowSeconds: number = Math.floor(Date.now() / 1000)): boolean {
  if (!Array.isArray(amr)) return false;
  return (amr as AmrEntry[]).some(
    (e) => e?.method === "recovery" && typeof e.timestamp === "number" && nowSeconds - e.timestamp <= RECOVERY_WINDOW_SECONDS,
  );
}
