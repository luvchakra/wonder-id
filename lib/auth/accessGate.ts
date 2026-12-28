import "server-only";

import { cache } from "react";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import { safeErrorMessage } from "@/lib/security/redact";
import { isListedPlatformAdmin, parsePlatformAdminEmails } from "@/lib/rbac/platformAdminEmails";
import { writePlatformAudit } from "@/modules/platform-admin/auditLog";
import { resolveAccessGate, type AccessGate } from "./accessGateRules";
import { isFreshAccount } from "./pilotInviteRules";
import { isPilotUser } from "./pilotInvites";

export { SIGN_IN_COMING_SOON, SIGN_UP_COMING_SOON, type AccessGate } from "./accessGateRules";
/**
 * "Coming soon" for sign-up and sign-in (owner request, 28 Dec 2026), set at
 * Platform admin › Sign-up and sign-in. One row in
 * `platform_access_settings` (0234); no row means both are open.
 *
 * Read once per request and kept for at most a minute per instance (§15.1
 * rule 5: not permission data, one entry). A save clears this instance's
 * copy at once. An unreadable store (the table not migrated yet, the
 * database unreachable) means open, logged: the setting's default is the
 * behaviour from before it existed (§19.11 rule 3).
 */
const TTL_MS = 60_000;
let memo: { at: number; gate: AccessGate } | null = null;

type Row = { sign_up_open: boolean; sign_in_open: boolean; updated_at: string | null };

async function readRow(): Promise<Row | null> {
  const { data, error } = await supabaseServiceRole({ actor: false })
    .from("platform_access_settings")
    .select("sign_up_open, sign_in_open, updated_at")
    .eq("id", true)
    .maybeSingle<Row>();
  if (error) throw new Error(`access settings unreadable: ${error.message}`);
  return data ?? null;
}

export const getAccessGate = cache(async (): Promise<AccessGate> => {
  if (memo && Date.now() - memo.at < TTL_MS) return memo.gate;
  let gate: AccessGate;
  try {
    gate = resolveAccessGate(await readRow());
  } catch (err) {
    console.error("access settings unavailable; sign-up and sign-in stay open", { err: safeErrorMessage(err) });
    return resolveAccessGate(null, true);
  }
  memo = { at: Date.now(), gate };
  return gate;
});

/** For the console: the stored state, never a cached copy. Throws when unreadable. */
export async function readAccessGate(): Promise<AccessGate> {
  return resolveAccessGate(await readRow());
}

/**
 * Who may still sign in while sign-in is "Coming soon": a `platform_admins`
 * entry, or the PLATFORM_ADMIN_EMAILS bootstrap address on an account whose
 * mailbox is proven (the same rule as the console's bootstrap, WID-H10), so
 * the owner can't be locked out by a missing table row. Fails closed.
 */
export async function isPlatformAdminAccount(user: Pick<User, "id" | "email" | "email_confirmed_at" | "confirmation_sent_at" | "identities" | "is_sso_user">): Promise<boolean> {
  const { data, error } = await supabaseServiceRole({ actor: false }).from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle();
  if (!error && data) return true;
  const list = parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS);
  if (list.size === 0) return false;
  return isListedPlatformAdmin(list, {
    email: user.email,
    emailConfirmedAt: user.email_confirmed_at,
    confirmationSentAt: user.confirmation_sent_at,
    isSsoUser: user.is_sso_user,
    providers: (user.identities ?? []).map((i) => i.provider),
  });
}

/**
 * Called right after a new session is made (password, Google, SSO or an
 * emailed link). While sign-in is "Coming soon", anyone but a platform
 * administrator or a pilot user is signed straight back out. Returns true
 * when refused.
 */
export async function refuseClosedSignIn(supabase: SupabaseClient, user: Parameters<typeof isPlatformAdminAccount>[0]): Promise<boolean> {
  if ((await getAccessGate()).signInOpen) return false;
  const [pilot, admin] = await Promise.all([isPilotUser(user.id), isPlatformAdminAccount(user)]);
  if (pilot || admin) return false;
  await supabase.auth.signOut({ scope: "local" });
  return true;
}

/**
 * Called at the callback, after any pilot invitation was redeemed. While
 * sign-up is "Coming soon", Google, Microsoft, LinkedIn and SSO can still
 * create an account at Supabase before WonderID sees it. An account made
 * in the last few minutes that belongs to no organization and is neither a
 * pilot user nor a platform administrator is that, and is removed again.
 * Returns true when refused. Anything unreadable keeps the account (and the
 * sign-in check still applies).
 */
export async function refuseClosedSignUp(supabase: SupabaseClient, user: Parameters<typeof isPlatformAdminAccount>[0] & { created_at?: string }): Promise<boolean> {
  if ((await getAccessGate()).signUpOpen || !isFreshAccount(user.created_at)) return false;
  const admin = supabaseServiceRole({ actor: false });
  const [pilot, platformAdmin, memberships] = await Promise.all([
    isPilotUser(user.id),
    isPlatformAdminAccount(user),
    admin.from("tenant_memberships").select("id", { count: "exact", head: true }).eq("user_id", user.id),
  ]);
  if (pilot || platformAdmin || memberships.error || (memberships.count ?? 0) > 0) return false;
  await supabase.auth.signOut({ scope: "local" });
  const { error } = await admin.auth.admin.deleteUser(user.id);
  if (error) console.error("sign-up closed: new account not removed", { code: error.code });
  return true;
}

/** Saves both switches, audited (platform audit log), and clears this instance's copy. */
export async function saveAccessGate(actorId: string, next: { signUpOpen: boolean; signInOpen: boolean }): Promise<void> {
  const before = await readRow().catch(() => null);
  const { error } = await supabaseServiceRole()
    .from("platform_access_settings")
    .upsert({ id: true, sign_up_open: next.signUpOpen, sign_in_open: next.signInOpen, updated_at: new Date().toISOString(), updated_by: actorId, ...(before ? {} : { created_by: actorId }) }, { onConflict: "id" });
  await writePlatformAudit({
    actorId,
    action: "platform_access.saved",
    result: error ? "failure" : "success",
    oldValue: { signUpOpen: before?.sign_up_open ?? true, signInOpen: before?.sign_in_open ?? true },
    newValue: next,
  });
  if (error) throw new Error(`access settings not saved: ${error.message}`);
  memo = null;
}
