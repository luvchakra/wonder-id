import { describe, expect, it } from "vitest";
import { NO_PURGE, approvalProblem, blockerText, exportFileName, parsePurgeSettings, toPlanRow } from "./organizationDataRules";

const open = { status: "requested" as const, requestedBy: "admin-a" };
const clear = { blocker: null };

describe("ID-26 organization deletion rules", () => {
  it("starts with no timeline and deleting off", () => {
    expect(NO_PURGE).toEqual({ graceDays: null, enabled: false });
  });

  it("reads the timeline setting: blank is not set, deleting needs a timeline", () => {
    expect(parsePurgeSettings({ graceDays: "", enabled: false })).toEqual({ ok: true, value: { graceDays: null, enabled: false } });
    expect(parsePurgeSettings({ graceDays: " ", enabled: true }).ok).toBe(false);
    expect(parsePurgeSettings({ graceDays: "90", enabled: true })).toEqual({ ok: true, value: { graceDays: 90, enabled: true } });
    expect(parsePurgeSettings({ graceDays: "30", enabled: false })).toEqual({ ok: true, value: { graceDays: 30, enabled: false } });
    for (const bad of ["0", "3651", "-5", "1.5", "ten"]) expect(parsePurgeSettings({ graceDays: bad, enabled: false }).ok).toBe(false);
  });

  it("refuses everything while switched off, even a valid second approver", () => {
    expect(approvalProblem(open, "admin-b", clear, false)).toBe("PURGE_DISABLED");
  });

  it("allows a second platform administrator when nothing blocks it", () => {
    expect(approvalProblem(open, "admin-b", clear, true)).toBeNull();
  });

  it("denies the administrator who asked (four-eyes)", () => {
    expect(approvalProblem(open, "admin-a", clear, true)).toBe("FOUR_EYES");
  });

  it("denies without an open request", () => {
    expect(approvalProblem(null, "admin-b", clear, true)).toBe("NOT_OPEN");
    expect(approvalProblem({ ...open, status: "cancelled" }, "admin-b", clear, true)).toBe("NOT_OPEN");
  });

  it("denies when the plan blocks it or is missing", () => {
    expect(approvalProblem(open, "admin-b", { blocker: "AUDIT_RETENTION" }, true)).toBe("NOT_DELETABLE");
    expect(approvalProblem(open, "admin-b", { blocker: "LEGAL_HOLD" }, true)).toBe("NOT_DELETABLE");
    expect(approvalProblem(open, "admin-b", null, true)).toBe("NOT_DELETABLE");
  });

  it("explains each blocker in plain words", () => {
    expect(blockerText(null)).toBeNull();
    expect(blockerText("AUDIT_RETENTION")).toMatch(/retention/);
    expect(blockerText("TIMELINE_NOT_SET")).toMatch(/Global Configuration/);
  });

  it("names the export file safely", () => {
    expect(exportFileName("acme-dev", new Date("2026-12-24T10:00:00Z"))).toBe("wonderid-acme-dev-export-2026-12-24.json");
    expect(exportFileName('a"b/../c', new Date("2026-12-24T10:00:00Z"))).toBe("wonderid-abc-export-2026-12-24.json");
  });

  it("maps a plan row from the database", () => {
    const row = toPlanRow({ tenant_id: "t", slug: "s", name: "n", closed_since: "2026-10-10", data_rows: "12", audit_rows: 3, newest_audit_at: null, audit_retention_days: 365, legal_holds: 0, invoices: 0, open_environments: 0, test_organization: true, deletable_from: "2026-11-09", blocker: null });
    expect(row).toMatchObject({ tenantId: "t", dataRows: 12, auditRows: 3, blocker: null, deletableFrom: "2026-11-09", testOrganization: true });
    expect(toPlanRow({ tenant_id: "t", closed_since: "2026-10-10", deletable_from: null, blocker: "TIMELINE_NOT_SET" }).deletableFrom).toBeNull();
  });
});
