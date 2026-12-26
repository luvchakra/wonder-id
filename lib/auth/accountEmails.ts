/** Account emails WonderID sends itself, outside Supabase Auth's hook (owner request 2026-12-26). */

export type AccountEmail = { to: string; subject: string; text: string };

/** Sent after a person deletes their own account, to the address it had. */
export function accountDeletedEmail(to: string, organizationsClosed: number): AccountEmail {
  const closed =
    organizationsClosed > 0
      ? `\n\n${organizationsClosed === 1 ? "The organization only you belonged to was" : `The ${organizationsClosed} organizations only you belonged to were`} closed at the same time. Nobody can sign in to ${organizationsClosed === 1 ? "it" : "them"}, and ${organizationsClosed === 1 ? "its" : "their"} data is kept for a while before it is deleted. To get it back, contact support at {{support_email}} soon.`
      : "";
  return {
    to,
    subject: "Your WonderID account has been deleted",
    text: `Your WonderID account has been deleted, as you asked. You have been signed out everywhere, and this email address can no longer sign in.${closed}\n\nYou can create a new account with this address at any time.\n\nIf you didn't delete your account, contact support at {{support_email}} straight away.\n\nWonderID`,
  };
}
