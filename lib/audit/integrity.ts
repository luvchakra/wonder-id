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
 * Rows per database call. About 9,000 rows a second when idle; 20,000 still
 * hit the Data API's 8-second statement limit under load (18 Dec nightly),
 * so a range takes about half a second.
 */
const RANGE_ROWS = 5_000;

export async function verifyAuditChain(tenantId: string, actorId: string): Promise<AuditChainReport> {
  const supabase = supabaseServiceRole();
  const purgesRead = supabase.from("audit_log_purges").select("up_to_seq, purged_count, purged_before, purged_at").eq("tenant_id", tenantId).order("up_to_seq", { ascending: false }).limit(50);
  // Migration 0212: the chain is walked in ranges, each continuing from the
  // last row the previous one checked, so a long trail verifies end to end.
  const row = await walkChain((afterSeq) => supabase.rpc("verify_audit_chain_range", { p_tenant: tenantId, p_after_seq: afterSeq, p_limit: RANGE_ROWS }));
  const { data: purges } = await purgesRead;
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

/** Combines range results into one report row; any failed call fails the whole verification. Exported for tests. */
export async function walkChain(call: RangeCall): Promise<RangeRow> {
  const total: RangeRow = { checked: 0, first_seq: null, last_seq: null, broken_at_seq: null, reason: null };
  let after: number | null = null;
  for (;;) {
    const { data, error } = await call(after);
    if (error) throw new ApiError(500, "VERIFY_FAILED", "The audit trail could not be verified; nothing is reported as intact.");
    const part = (Array.isArray(data) ? data[0] : data) as RangeRow | undefined;
    if (!part) throw new ApiError(500, "VERIFY_FAILED", "The audit trail verification returned no result.");
    const checked = Number(part.checked);
    total.checked += checked;
    total.first_seq ??= part.first_seq === null ? null : Number(part.first_seq);
    if (part.last_seq !== null) total.last_seq = Number(part.last_seq);
    if (part.broken_at_seq !== null) return { ...total, broken_at_seq: Number(part.broken_at_seq), reason: part.reason };
    if (checked < RANGE_ROWS || total.last_seq === null) return total;
    after = total.last_seq;
  }
}
