/**
 * ID-26: the deterministic rules for exporting and deleting a closed
 * organization's data (migration 0219). Pure, so they are unit-tested; the
 * database re-checks every one of them in purge_organization().
 */

export type PurgeBlocker = "LEGAL_HOLD" | "BILLING_INVOICES_KEPT" | "ENVIRONMENT_STILL_OPEN" | "TIMELINE_NOT_SET" | "AUDIT_RETENTION" | "RECENTLY_CLOSED";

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
  /** A test organization skips the one-year audit rule (owner decision, 2026-12-25; migration 0226). */
  testOrganization: boolean;
  /** Null until the deletion timeline is set. */
  deletableFrom: string | null;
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

/**
 * The vendor setting under Global Configuration (migration 0225; owner
 * decision 2026-12-25: the owner sets the timeline later). Unset timeline and
 * deleting off until then; the database enforces both too.
 */
export type PurgeSettings = { graceDays: number | null; enabled: boolean };

export const NO_PURGE: PurgeSettings = { graceDays: null, enabled: false };

/** Reads the form: a blank timeline is "not set"; deleting can be on only with a timeline. */
export function parsePurgeSettings(input: { graceDays: string; enabled: boolean }): { ok: true; value: PurgeSettings } | { ok: false; message: string } {
  const raw = input.graceDays.trim();
  if (!raw) return input.enabled ? { ok: false, message: "Set how many days to wait before turning deleting on." } : { ok: true, value: NO_PURGE };
  if (!/^\d+$/.test(raw)) return { ok: false, message: "Enter a whole number of days." };
  const days = Number(raw);
  if (days < 1 || days > 3650) return { ok: false, message: "Enter between 1 and 3,650 days." };
  return { ok: true, value: { graceDays: days, enabled: input.enabled } };
}

const BLOCKER_TEXT: Record<PurgeBlocker, string> = {
  LEGAL_HOLD: "A legal hold is in place.",
  BILLING_INVOICES_KEPT: "It has billing invoices, which are kept as financial records.",
  ENVIRONMENT_STILL_OPEN: "One of its environments is still open.",
  TIMELINE_NOT_SET: "The deletion timeline isn't set (Global Configuration).",
  AUDIT_RETENTION: "Its audit trail is still inside the retention period.",
  RECENTLY_CLOSED: "It was closed more recently than the deletion timeline.",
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
    testOrganization: r.test_organization === true,
    deletableFrom: (r.deletable_from as string | null) ?? null,
    blocker: (r.blocker as PurgeBlocker | null) ?? null,
  };
}
