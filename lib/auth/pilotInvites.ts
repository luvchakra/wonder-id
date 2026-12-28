import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import { writePlatformAudit } from "@/modules/platform-admin/auditLog";
import { isPilotTokenShape, pilotInviteStatus, type PilotInviteStatus } from "./pilotInviteRules";

/**
 * Pilot invitations (owner, 28 Dec 2026: "give admin option to create invite
 * links for pilot users, which should allow them to sign-up normally as
 * pilot users"). A platform administrator makes a link at Platform admin ›
 * Sign-up and sign-in; whoever opens it may sign up while sign-up is
 * "Coming soon" and becomes a pilot user, who may also sign in while
 * sign-in is "Coming soon". `pilot_invite_links` and `pilot_users` (0234):
 * service role only. Only the token's SHA-256 is stored; the link is shown
 * once, when it is made.
 */

export function pilotTokenHash(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** The link's id and label when it can still be used; null otherwise, or for anything that isn't a token. */
export async function findUsablePilotInvite(token: unknown): Promise<{ id: string; label: string } | null> {
  if (!isPilotTokenShape(token)) return null;
  const { data, error } = await supabaseServiceRole({ actor: false })
    .from("pilot_invite_links")
    .select("id, label, max_uses, uses, expires_at, disabled_at")
    .eq("token_hash", pilotTokenHash(token))
    .maybeSingle<{ id: string; label: string; max_uses: number | null; uses: number; expires_at: string | null; disabled_at: string | null }>();
  if (error || !data) return null;
  return pilotInviteStatus(data) === "on" ? { id: data.id, label: data.label } : null;
}

/** Uses one place on the link and marks the account a pilot user. False when the link can't be used (or the store failed). */
export async function redeemPilotInvite(token: unknown, userId: string): Promise<boolean> {
  if (!isPilotTokenShape(token)) return false;
  const { data, error } = await supabaseServiceRole({ actor: false }).rpc("redeem_pilot_invite", { p_token_hash: pilotTokenHash(token), p_user_id: userId });
  if (error) {
    console.error("pilot invitation not redeemed", { code: error.code });
    return false;
  }
  return data === true;
}

/** Fails closed: an unreadable store means not a pilot user. */
export async function isPilotUser(userId: string): Promise<boolean> {
  const { data, error } = await supabaseServiceRole({ actor: false }).from("pilot_users").select("user_id").eq("user_id", userId).maybeSingle();
  return !error && data !== null;
}

export type PilotInvite = { id: string; label: string; maxUses: number | null; uses: number; expiresAt: string | null; status: PilotInviteStatus; createdAt: string };
export type PilotUser = { userId: string; email: string | null; inviteLabel: string | null; createdAt: string };

/** Makes a link; returns its token, which is never stored or shown again. Platform administrators only (the caller checks). */
export async function createPilotInvite(actorId: string, input: { label: string; maxUses: number | null; expiresAt: string | null }): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const { data, error } = await supabaseServiceRole()
    .from("pilot_invite_links")
    .insert({ token_hash: pilotTokenHash(token), label: input.label, max_uses: input.maxUses, expires_at: input.expiresAt, created_by: actorId, updated_by: actorId })
    .select("id")
    .single<{ id: string }>();
  await writePlatformAudit({ actorId, action: "platform_pilot_invite.created", result: error ? "failure" : "success", newValue: { id: data?.id, label: input.label, maxUses: input.maxUses, expiresAt: input.expiresAt } });
  if (error) throw new Error(`pilot invitation not made: ${error.message}`);
  return token;
}

/** Switches a link off for good. Platform administrators only (the caller checks). */
export async function disablePilotInvite(actorId: string, id: string): Promise<void> {
  const { error } = await supabaseServiceRole().from("pilot_invite_links").update({ disabled_at: new Date().toISOString(), updated_at: new Date().toISOString(), updated_by: actorId }).eq("id", id).is("disabled_at", null);
  await writePlatformAudit({ actorId, action: "platform_pilot_invite.disabled", result: error ? "failure" : "success", newValue: { id } });
  if (error) throw new Error(`pilot invitation not switched off: ${error.message}`);
}

/** The newest links and pilot users, for the console. Platform administrators only (the caller checks). */
export async function listPilotAccess(limit = 100): Promise<{ invites: PilotInvite[]; users: PilotUser[] }> {
  const supabase = supabaseServiceRole();
  const [links, pilots] = await Promise.all([
    supabase.from("pilot_invite_links").select("id, label, max_uses, uses, expires_at, disabled_at, created_at").order("created_at", { ascending: false }).limit(limit),
    supabase.from("pilot_users").select("user_id, invite_id, created_at").order("created_at", { ascending: false }).limit(limit),
  ]);
  if (links.error) throw new Error(`pilot invitations unreadable: ${links.error.message}`);
  if (pilots.error) throw new Error(`pilot users unreadable: ${pilots.error.message}`);
  const linkRows = (links.data ?? []) as { id: string; label: string; max_uses: number | null; uses: number; expires_at: string | null; disabled_at: string | null; created_at: string }[];
  const pilotRows = (pilots.data ?? []) as { user_id: string; invite_id: string | null; created_at: string }[];
  const userIds = pilotRows.map((p) => p.user_id);
  const emails = new Map<string, string>();
  if (userIds.length) {
    const { data } = await supabase.from("users").select("id, email").in("id", userIds);
    for (const u of (data ?? []) as { id: string; email: string }[]) emails.set(u.id, u.email);
  }
  const labels = new Map(linkRows.map((l) => [l.id, l.label]));
  return {
    invites: linkRows.map((l) => ({ id: l.id, label: l.label, maxUses: l.max_uses, uses: l.uses, expiresAt: l.expires_at, status: pilotInviteStatus(l), createdAt: l.created_at })),
    users: pilotRows.map((p) => ({ userId: p.user_id, email: emails.get(p.user_id) ?? null, inviteLabel: p.invite_id ? (labels.get(p.invite_id) ?? null) : null, createdAt: p.created_at })),
  };
}
