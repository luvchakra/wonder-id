import "server-only";

import { deleteMemberSource } from "./memberSource";
import { forgetFeedbackOfUser } from "@/lib/feedback/store";
import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import { writeAudit } from "@/lib/audit/writeAudit";
import { accountDeletionBlocker, type DeletionMembership, type DeletionBlocker } from "./accountDeletionRules";

export { accountDeletionBlocker, type DeletionBlocker } from "./accountDeletionRules";

/**
 * Self-service account deletion (owner request 2026-12-26, via WonderApps:
 * "check if the delete account is working properly"; rule chosen the same
 * day: an organization only this person belongs to closes with the
 * account).
 *
 * - Refused while the person shares an organization with anyone else (an
 *   administrator removes them there first: one tenant is one controller,
 *   §18.3), while an organization has environments, and for vendor
 *   (platform) administrators.
 * - Each organization only they belong to is closed (`deprovisioned`):
 *   nobody signs in, and its data follows the closed-organization timeline
 *   in the vendor console (ID-26). Nothing is deleted here.
 * - The sign-in account is soft-deleted in Supabase Auth (its email and
 *   sign-in methods removed, sessions ended) and the profile row
 *   pseudonymised, so the address can sign up again. The audit trail is
 *   never altered and the events written here carry no email (§18.3).
 *
 * Every read and write uses the service role for this one user id and the
 * tenant ids read from their own memberships, checked again before each
 * write (§14).
 */

export type AccountDeletionPlan = {
  blocker: DeletionBlocker | null;
  /** Organizations that close with the account. */
  closes: { tenantId: string; name: string }[];
};

async function loadMemberships(userId: string): Promise<{ memberships: DeletionMembership[]; platformAdmin: boolean }> {
  const db = supabaseServiceRole();
  const [mine, admin] = await Promise.all([
    db.from("tenant_memberships").select("tenant_id, status, tenants(name, status)").eq("user_id", userId).neq("status", "removed").limit(500),
    db.from("platform_admins").select("user_id", { count: "exact", head: true }).eq("user_id", userId),
  ]);
  if (mine.error) throw new Error(`memberships unreadable: ${mine.error.message}`);
  if (admin.error) throw new Error(`platform admin check failed: ${admin.error.message}`);
  const rows = (mine.data ?? []) as unknown as { tenant_id: string; tenants: { name: string; status: string } | { name: string; status: string }[] | null }[];
  const tenantIds = [...new Set(rows.map((r) => r.tenant_id))];
  if (!tenantIds.length) return { memberships: [], platformAdmin: (admin.count ?? 0) > 0 };

  const [others, envs] = await Promise.all([
    db.from("tenant_memberships").select("tenant_id").in("tenant_id", tenantIds).neq("user_id", userId).neq("status", "removed").limit(5000),
    db.from("platform_tenants").select("parent_tenant_id").in("parent_tenant_id", tenantIds).limit(500),
  ]);
  if (others.error) throw new Error(`co-members unreadable: ${others.error.message}`);
  if (envs.error) throw new Error(`environments unreadable: ${envs.error.message}`);
  const shared = new Set(((others.data ?? []) as { tenant_id: string }[]).map((r) => r.tenant_id));
  const withEnvs = new Set(((envs.data ?? []) as { parent_tenant_id: string }[]).map((r) => r.parent_tenant_id));
  const memberships = rows.map((r) => {
    const t = Array.isArray(r.tenants) ? r.tenants[0] : r.tenants;
    return { tenantId: r.tenant_id, name: t?.name ?? "An organization", tenantStatus: t?.status ?? "active", shared: shared.has(r.tenant_id), hasEnvironments: withEnvs.has(r.tenant_id) };
  });
  return { memberships, platformAdmin: (admin.count ?? 0) > 0 };
}

export async function getAccountDeletionPlan(userId: string): Promise<AccountDeletionPlan> {
  const { memberships, platformAdmin } = await loadMemberships(userId);
  return {
    blocker: accountDeletionBlocker(memberships, platformAdmin),
    closes: memberships.filter((m) => m.tenantStatus !== "deprovisioned").map((m) => ({ tenantId: m.tenantId, name: m.name })),
  };
}

export type AccountDeletionResult = { ok: true; closed: number } | { ok: false; blocker: DeletionBlocker } | { ok: false; error: string };

/** Deletes the account of `userId` (the caller's own, already re-authenticated). */
export async function deleteOwnAccount(userId: string): Promise<AccountDeletionResult> {
  const { memberships, platformAdmin } = await loadMemberships(userId);
  const blocker = accountDeletionBlocker(memberships, platformAdmin);
  if (blocker) return { ok: false, blocker };

  const db = supabaseServiceRole();
  const toClose = memberships.filter((m) => m.tenantStatus !== "deprovisioned").map((m) => m.tenantId);
  if (toClose.length) {
    // Only tenants read from this user's own memberships, and only while still nobody else's (checked again in the filter below).
    const { data: closed, error } = await db
      .from("tenants")
      .update({ status: "deprovisioned", updated_at: new Date().toISOString() })
      .in("id", toClose)
      .neq("status", "deprovisioned")
      .select("id");
    if (error) return { ok: false, error: "Your organization could not be closed, so nothing was deleted. Please try again." };
    const closedIds = new Set(((closed ?? []) as { id: string }[]).map((r) => r.id));
    await Promise.all(
      [...closedIds].map((tenantId) =>
        writeAudit({ tenantId, actorId: userId, actorType: "user", action: "tenant.closed_by_owner", objectType: "tenant", objectId: tenantId, outcome: "success", metadata: { reason: "account_deleted" } }),
      ),
    );
  }

  // Audit first, in every organization the person was in, while the actor still resolves. No email or name (§18.3).
  await Promise.all(
    memberships.map((m) =>
      writeAudit({ tenantId: m.tenantId, actorId: userId, actorType: "user", action: "auth.account_deleted", objectType: "user", objectId: userId, outcome: "success", metadata: { organization_closed: toClose.includes(m.tenantId) } }),
    ),
  );

  const erasedEmail = `deleted-${userId.slice(0, 8)}-${Date.now().toString(36)}@erased.invalid`;
  const { error: profileError } = await db.from("users").update({ email: erasedEmail, display_name: null }).eq("id", userId);
  if (profileError) console.error("deleteOwnAccount: profile not pseudonymised", { message: profileError.message });

  // ID-55: where they came from goes with the account (a soft delete keeps the auth row, so no cascade).
  await deleteMemberSource(userId);
  // Their Feedback / complaints messages lose the text and address; the daily job tells the WonderApps portal to forget its copy.
  await forgetFeedbackOfUser(userId).catch((err) => console.error("deleteOwnAccount: feedback not forgotten", { message: err instanceof Error ? err.message : "unknown" }));

  // Soft delete: Supabase removes the email, phone and sign-in methods, and ends every session.
  const { error: authError } = await db.auth.admin.deleteUser(userId, true);
  if (authError) {
    console.error("deleteOwnAccount: auth user not deleted", { message: authError.message });
    return { ok: false, error: "Your account could not be deleted just now. Please try again or contact support." };
  }
  return { ok: true, closed: toClose.length };
}
