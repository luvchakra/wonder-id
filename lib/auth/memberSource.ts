import "server-only";

import { after } from "next/server";
import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import { parseMemberSource, type MemberSource } from "./memberSourceRules";

/**
 * ID-55 — saves, once, where a new member came from (member_sources, 0229).
 *
 * Off until MEMBER_SOURCE_SAVING=on, which goes with the sentence on the
 * privacy page (owner's yes needed first; spec §6). Off, nothing is held in
 * the browser and nothing is written.
 *
 * Never throws and never blocks sign-up: any failure leaves the member
 * `unknown`. Writes only for an account made in the last 24 hours, only if
 * it has no record yet. Someone an organization added (an invitation, or a
 * company sign-in provisioned by SSO) is always `share`.
 */

export const memberSourceSavingOn = () => process.env.MEMBER_SOURCE_SAVING === "on";

const WINDOW_MS = 24 * 60 * 60 * 1000;

export async function recordMemberSource(userId: string, raw: unknown, opts: { addedByOrganization?: boolean } = {}): Promise<"saved" | "skipped"> {
  if (!memberSourceSavingOn() || !userId) return "skipped";
  try {
    const db = supabaseServiceRole();
    const [account, memberships] = await Promise.all([
      db.from("users").select("created_at").eq("id", userId).maybeSingle<{ created_at: string }>(),
      db.from("tenant_memberships").select("invited_at, auth_method, account_type").eq("user_id", userId).limit(20),
    ]);
    if (account.error || memberships.error || !account.data) return "skipped";
    if (Date.now() - new Date(account.data.created_at).getTime() > WINDOW_MS) return "skipped";
    const rows = (memberships.data ?? []) as { invited_at: string | null; auth_method: string | null; account_type: string | null }[];
    if (rows.some((m) => m.account_type === "automation")) return "skipped";

    const sent = parseMemberSource(raw);
    const added = opts.addedByOrganization || rows.some((m) => m.invited_at !== null || m.auth_method === "sso");
    let value: MemberSource | null = sent;
    if (added) value = { source: "share", medium: "", campaign: "", landing: sent?.landing ?? "" };
    if (!value) return "skipped";

    const { error } = await db.from("member_sources").upsert({ user_id: userId, ...value }, { onConflict: "user_id", ignoreDuplicates: true });
    if (error) {
      console.error("recordMemberSource: not saved", { message: error.message });
      return "skipped";
    }
    return "saved";
  } catch (err) {
    console.error("recordMemberSource: not saved", { message: err instanceof Error ? err.message : "unknown" });
    return "skipped";
  }
}

/** After the response, so saving never slows a sign-up (§15). */
export function recordMemberSourceLater(userId: string, raw: unknown, opts: { addedByOrganization?: boolean } = {}): void {
  if (!memberSourceSavingOn()) return;
  try {
    after(() => recordMemberSource(userId, raw, opts));
  } catch {
    void recordMemberSource(userId, raw, opts);
  }
}

/** The person's own record, for their data download. */
export async function readMemberSource(userId: string): Promise<MemberSource | null> {
  const { data } = await supabaseServiceRole().from("member_sources").select("source, medium, campaign, landing").eq("user_id", userId).maybeSingle();
  return (data as MemberSource | null) ?? null;
}

/** Deleted with the account (self-service deletion, privacy erasure). */
export async function deleteMemberSource(userId: string): Promise<boolean> {
  const { error } = await supabaseServiceRole().from("member_sources").delete().eq("user_id", userId);
  if (error) console.error("deleteMemberSource: not deleted", { message: error.message });
  return !error;
}
