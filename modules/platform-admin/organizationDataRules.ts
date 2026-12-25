/**
 * ID-26: the deterministic rules for exporting and deleting a closed
 * organization's data (migration 0219). Pure, so they are unit-tested; the
 * database re-checks every one of them in purge_organization().
 */

export type PurgeBlocker = "LEGAL_HOLD" | "BILLING_INVOICES_KEPT" | "ENVIRONMENT_STILL_OPEN" | "AUDIT_RETENTION" | "RECENTLY_CLOSED";

export type PurgePlanRow = {
  tenantId: string;
  slug: string;
  name: string;
  closedSince: string;
  dataRows: number;
  auditRows: number;
  newestAuditAt: string | null;
  auditRetentionDays: number;
  legalHolds: number;
  invoices: number;
  openEnvironments: number;
  deletableFrom: string;
  blocker: PurgeBlocker | null;
};

export type PurgeRequest = {
  id: string;
  tenantId: string;
  status: "requested" | "completed" | "cancelled";
  requestedBy: string;
  requestedAt: string;
  reason: string;
};

/** Deletion stays off until the owner sets ORGANIZATION_PURGE_ENABLED=true (owner instruction, 2026-12-24). */
export function purgeEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.ORGANIZATION_PURGE_ENABLED === "true";
}

const BLOCKER_TEXT: Record<PurgeBlocker, string> = {
  LEGAL_HOLD: "A legal hold is in place.",
  BILLING_INVOICES_KEPT: "It has billing invoices, which are kept as financial records.",
  ENVIRONMENT_STILL_OPEN: "One of its environments is still open.",
  AUDIT_RETENTION: "Its audit trail is still inside the retention period.",
  RECENTLY_CLOSED: "It was closed less than 30 days ago.",
};

export function blockerText(blocker: PurgeBlocker | null): string | null {
  return blocker ? BLOCKER_TEXT[blocker] : null;
}

export type ApprovalProblem = "PURGE_DISABLED" | "NOT_OPEN" | "FOUR_EYES" | "NOT_DELETABLE";

/** Why `approverId` may not carry out `request` now, or null. Order: the switch first, so nothing is checked or deleted while it is off. */
export function approvalProblem(
  request: Pick<PurgeRequest, "status" | "requestedBy"> | null,
  approverId: string,
  plan: Pick<PurgePlanRow, "blocker"> | null,
  enabled: boolean,
): ApprovalProblem | null {
  if (!enabled) return "PURGE_DISABLED";
  if (!request || request.status !== "requested") return "NOT_OPEN";
  if (request.requestedBy === approverId) return "FOUR_EYES";
  if (!plan || plan.blocker) return "NOT_DELETABLE";
  return null;
}

/** Rows per export page; the database caps it at 1,000. */
export const EXPORT_PAGE_SIZE = 1000;

export function exportFileName(slug: string, at: Date): string {
  const safe = slug.replace(/[^a-z0-9-]/gi, "").slice(0, 60) || "organization";
  return `wonderid-${safe}-export-${at.toISOString().slice(0, 10)}.json`;
}

export function toPlanRow(r: Record<string, unknown>): PurgePlanRow {
  return {
    tenantId: String(r.tenant_id),
    slug: String(r.slug ?? ""),
    name: String(r.name ?? ""),
    closedSince: String(r.closed_since),
    dataRows: Number(r.data_rows ?? 0),
    auditRows: Number(r.audit_rows ?? 0),
    newestAuditAt: (r.newest_audit_at as string | null) ?? null,
    auditRetentionDays: Number(r.audit_retention_days ?? 365),
    legalHolds: Number(r.legal_holds ?? 0),
    invoices: Number(r.invoices ?? 0),
    openEnvironments: Number(r.open_environments ?? 0),
    deletableFrom: String(r.deletable_from),
    blocker: (r.blocker as PurgeBlocker | null) ?? null,
  };
}
