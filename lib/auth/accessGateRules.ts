/**
 * Pure part of the "Coming soon" switches (lib/auth/accessGate.ts), safe for
 * client code and tested on its own.
 */
export type AccessGate = {
  signUpOpen: boolean;
  signInOpen: boolean;
  /** When a platform administrator last saved the switches; null when never saved. */
  updatedAt: string | null;
  /** True when the stored setting couldn't be read, so both fell back to open. */
  unavailable: boolean;
};

/** No row (never saved) or an unreadable store: open, the behaviour from before the switches. */
export function resolveAccessGate(row: { sign_up_open: boolean; sign_in_open: boolean; updated_at: string | null } | null, unavailable = false): AccessGate {
  return {
    signUpOpen: row ? row.sign_up_open !== false : true,
    signInOpen: row ? row.sign_in_open !== false : true,
    updatedAt: row?.updated_at ?? null,
    unavailable,
  };
}

export const SIGN_UP_COMING_SOON = "Sign-up is coming soon.";
export const SIGN_IN_COMING_SOON = "Sign-in is coming soon. Only pilot users and platform administrators can sign in for now.";
