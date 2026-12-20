import "server-only";

import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import { writeAudit } from "@/lib/audit/writeAudit";
import { ApiError } from "@/lib/shared/types/foundation";

/**
 * FOUNDATION-P0-29 — verification of a tenant's tamper-evident audit trail
 * (migration 0104). `verify_audit_chain()` walks the per-tenant hash chain
 * in the database and reports the first break: a changed row, a removed
 * row or a reordered one. Service-role RPC, always with the caller's own
 * server-resolved tenant (§14); the caller has passed audit.read.
 *
 * Evidence for SOX ITGC CO-01, PCI DSS 10.3.2 and ISO 27001 A.8.15: the
 * verification itself is recorded in the audit trail it verified.
 */

export type AuditChainReport = {
  verifiedAt: string;
  checked: number;
  firstSeq: number | null;
  lastSeq: number | null;
  intact: boolean;
  brokenAtSeq: number | null;
  reason: string | null;
  purges: { upToSeq: number; purgedCount: number; purgedBefore: string; purgedAt: string }[];
};

type RangeRow = { checked: number; first_seq: number | null; last_seq: number | null; broken_at_seq: number | null; reason: string | null };

/**
 * Rows per database call. A warm range of 5,000 takes about 0.1 s, but rows
 * read from disk under the nightly's load took up to 7 s, and one passed the
 * Data API's 8-second statement limit (20 Dec nightly). Exported for tests.
 */
export const RANGE_ROWS = 2_500;

export async function verifyAuditChain(tenantId: string, actorId: string): Promise<AuditChainReport> {
  const supabase = supabaseServiceRole();
  const [{ data: purges }, { data: newest, error: newestError }] = await Promise.all([
    supabase.from("audit_log_purges").select("up_to_seq, purged_count, purged_before, purged_at").eq("tenant_id", tenantId).order("up_to_seq", { ascending: false }).limit(50),
    supabase.from("audit_logs").select("chain_seq").eq("tenant_id", tenantId).order("chain_seq", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (newestError) throw new ApiError(500, "VERIFY_FAILED", "The audit trail could not be verified; nothing is reported as intact.");
  const startSeq = purges?.length ? Number(purges[0].up_to_seq) : 0;
  const lastSeq = newest ? Number(newest.chain_seq) : startSeq;
  // Migrations 0212: the chain is checked in ranges, several at once; each
  // range starts from the stored hash of the row before it, which the range
  // before checks, so the whole trail is verified end to end.
  const row = await walkChain((afterSeq) => supabase.rpc("verify_audit_chain_range", { p_tenant: tenantId, p_after_seq: afterSeq, p_limit: RANGE_ROWS }), startSeq, lastSeq);
  const report: AuditChainReport = {
    verifiedAt: new Date().toISOString(),
    checked: Number(row.checked),
    firstSeq: row.first_seq === null ? null : Number(row.first_seq),
    lastSeq: row.last_seq === null ? null : Number(row.last_seq),
    intact: row.broken_at_seq === null,
    brokenAtSeq: row.broken_at_seq === null ? null : Number(row.broken_at_seq),
    reason: row.reason,
    purges: (purges ?? []).map((p) => ({ upToSeq: Number(p.up_to_seq), purgedCount: Number(p.purged_count), purgedBefore: p.purged_before, purgedAt: p.purged_at })),
  };
  await writeAudit({
    tenantId,
    actorId,
    actorType: "user",
    action: report.intact ? "audit.chain_verified" : "audit.chain_broken",
    objectType: "audit_trail",
    objectId: tenantId,
    outcome: report.intact ? "success" : "failure",
    metadata: { checked: report.checked, lastSeq: report.lastSeq, brokenAtSeq: report.brokenAtSeq, reason: report.reason },
  });
  return report;
}

type RangeCall = (afterSeq: number | null) => PromiseLike<{ data: unknown; error: unknown }>;

/**
 * Ranges checked at once. One after another took past 90 s (19 Dec nightly);
 * six at once competed for the same disk and one range timed out (20 Dec).
 */
const PARALLEL_RANGES = 3;

/**
 * Checks the chain from `startSeq` (the last purge, or 0) to `lastSeq` in
 * ranges of RANGE_ROWS, several at a time, and combines them in order into
 * one report row: the first break wins, and a range that ends short of the
 * next one is a gap. A failed call is tried once more (it only reads); a
 * second failure fails the whole verification. Exported for tests.
 */
export async function walkChain(call: RangeCall, startSeq: number, lastSeq: number): Promise<RangeRow> {
  const count = Math.max(1, Math.ceil((lastSeq - startSeq) / RANGE_ROWS));
  const afters = Array.from({ length: count }, (_, k) => (k === 0 ? null : startSeq + k * RANGE_ROWS));
  const parts: RangeRow[] = [];
  for (let i = 0; i < afters.length; i += PARALLEL_RANGES) {
    const batch = await Promise.all(
      afters.slice(i, i + PARALLEL_RANGES).map(async (after) => {
        let { data, error } = await call(after);
        if (error) ({ data, error } = await call(after));
        if (error) throw new ApiError(500, "VERIFY_FAILED", "The audit trail could not be verified; nothing is reported as intact.");
        const part = (Array.isArray(data) ? data[0] : data) as RangeRow | undefined;
        if (!part) throw new ApiError(500, "VERIFY_FAILED", "The audit trail verification returned no result.");
        return part;
      }),
    );
    parts.push(...batch);
  }
  const total: RangeRow = { checked: 0, first_seq: null, last_seq: null, broken_at_seq: null, reason: null };
  for (let k = 0; k < parts.length; k++) {
    const part = parts[k];
    const checked = Number(part.checked);
    total.checked += checked;
    total.first_seq ??= part.first_seq === null ? null : Number(part.first_seq);
    if (part.last_seq !== null) total.last_seq = Number(part.last_seq);
    if (part.broken_at_seq !== null) return { ...total, broken_at_seq: Number(part.broken_at_seq), reason: part.reason };
    const isLast = k === parts.length - 1;
    if (!isLast && checked < RANGE_ROWS) {
      const at = (total.last_seq ?? startSeq) + 1;
      return { ...total, broken_at_seq: at, reason: `sequence gap: expected ${at}` };
    }
  }
  return total;
}
