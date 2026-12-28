import "server-only";

import { supabaseServiceRole } from "@/lib/db/supabaseServer";

/**
 * The waitlist (owner, 28 Dec 2026): addresses left on the "Coming soon"
 * pages, to tell those people when WonderID opens. `waitlist_signups`
 * (0234): only the service role reads or writes it; only platform
 * administrators see the list (Platform admin › Sign-up and sign-in).
 */

/** Adds the address once; an address already on the list is left as it is. Throws when the store fails. */
export async function addToWaitlist(email: string): Promise<void> {
  const { error } = await supabaseServiceRole({ actor: false }).from("waitlist_signups").upsert({ email }, { onConflict: "email", ignoreDuplicates: true });
  if (error) throw new Error(`waitlist not saved: ${error.code ?? "unknown"}`);
}

export type WaitlistEntry = { email: string; createdAt: string };

/** For platform administrators only (the caller checks): the newest entries first, and how many there are. */
export async function listWaitlist(limit = 200): Promise<{ total: number; entries: WaitlistEntry[] }> {
  const { data, error, count } = await supabaseServiceRole()
    .from("waitlist_signups")
    .select("email, created_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`waitlist unreadable: ${error.message}`);
  return { total: count ?? 0, entries: ((data ?? []) as { email: string; created_at: string }[]).map((r) => ({ email: r.email, createdAt: r.created_at })) };
}

/** Removes one address (a person asked to be taken off). Platform administrators only (the caller checks). */
export async function removeFromWaitlist(email: string): Promise<void> {
  const { error } = await supabaseServiceRole().from("waitlist_signups").delete().eq("email", email);
  if (error) throw new Error(`waitlist entry not removed: ${error.message}`);
}
