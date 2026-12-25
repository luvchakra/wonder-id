// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from "vitest";

/** Periodic campaigns repeat: the daily job launches each repeating template that is due. */

const mockLaunch = vi.fn();
const mockPreview = vi.fn();
vi.mock("./campaigns", () => ({ launchCampaign: (...a: unknown[]) => mockLaunch(...a), previewCampaign: (...a: unknown[]) => mockPreview(...a) }));
vi.mock("./templates", async () => {
  const rules = await import("./templateRules");
  return {
    revalidateTemplate: (r: Record<string, unknown>) =>
      rules.validateTemplate({
        name: r.name,
        scopeType: r.scope_type,
        scope: r.scope,
        reviewerKind: r.reviewer_kind,
        reviewerId: r.reviewer_id,
        cadence: r.cadence,
        dueInDays: r.due_in_days,
        campaignType: r.campaign_type,
        triggerEvents: r.trigger_events,
        repeatEveryMonths: r.repeat_every_months,
      }),
  };
});
const writeAudit = vi.fn();
vi.mock("@/lib/audit/writeAudit", () => ({ writeAudit: async (e: unknown) => writeAudit(e) }));

// A store of templates the mock reads and updates the way PostgREST would.
let store: Record<string, unknown>[] = [];
const listFilters: [string, ...unknown[]][] = [];
const updates: { set: Record<string, unknown>; where: [string, unknown][] }[] = [];
vi.mock("@/lib/db/supabaseServer", () => ({
  supabaseServiceRole: () => ({
    from: () => ({
      select: () => {
        const q = {
          not: (...a: unknown[]) => (listFilters.push(["not", ...a]), q),
          is: (...a: unknown[]) => (listFilters.push(["is", ...a]), q),
          lte: (...a: unknown[]) => (listFilters.push(["lte", ...a]), q),
          order: () => q,
          limit: async () => ({ data: store.map((r) => ({ ...r })), error: null }),
        };
        return q;
      },
      update: (set: Record<string, unknown>) => {
        const where: [string, unknown][] = [];
        const q = {
          eq: (k: string, v: unknown) => (where.push([k, v]), q),
          is: () => q,
          select: async () => {
            updates.push({ set, where });
            const hit = store.filter((r) => where.every(([k, v]) => r[k] === v));
            hit.forEach((r) => Object.assign(r, set));
            return { data: hit.map((r) => ({ id: r.id, tenant_id: r.tenant_id })), error: null };
          },
        };
        return q;
      },
    }),
  }),
}));

import { launchDuePeriodicCampaigns } from "./periodicCampaigns";

const template = {
  id: "tpl-1",
  tenant_id: "t-a",
  name: "Quarterly manager review",
  scope_type: "identity_access",
  scope: { includeRoles: true },
  reviewer_kind: "manager",
  reviewer_id: null,
  created_by: "u-admin",
  cadence: "periodic",
  due_in_days: 30,
  campaign_type: "user_manager",
  trigger_events: [],
  repeat_every_months: 3,
  next_launch_at: "2027-01-14T06:00:00.000Z",
};
const now = new Date("2027-01-14T06:00:30Z");

describe("periodic campaigns repeat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listFilters.length = 0;
    updates.length = 0;
    store = [{ ...template }];
    mockPreview.mockResolvedValue({ items: 4 });
    mockLaunch.mockResolvedValue({ id: "camp-1" });
  });

  it("launches a due template as the system, after moving its next launch on one period", async () => {
    expect(await launchDuePeriodicCampaigns(now)).toEqual({ due: 1, launched: 1, skipped: 0, failed: 0 });
    expect(listFilters).toEqual(expect.arrayContaining([["not", "repeat_every_months", "is", null], ["is", "archived_at", null], ["lte", "next_launch_at", now.toISOString()]]));
    // Claimed in its own tenant, only if still due as read.
    expect(updates[0].set).toEqual({ next_launch_at: "2027-04-14T06:00:00.000Z" });
    expect(updates[0].where).toEqual([["tenant_id", "t-a"], ["id", "tpl-1"], ["next_launch_at", "2027-01-14T06:00:00.000Z"]]);
    expect(mockLaunch).toHaveBeenCalledWith(
      "t-a",
      "u-admin",
      expect.objectContaining({ name: "Quarterly manager review — 2027-01-14", cadence: "periodic", reviewerKind: "manager", reviewerId: "u-admin", dueDate: "2027-02-13T06:00:30.000Z" }),
      { templateId: "tpl-1", system: true },
    );
    expect(writeAudit).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "t-a", actorType: "system", action: "compliance.template_repeated", objectId: "tpl-1", outcome: "success" }));
  });

  it("never starts the same repeat twice when another run claimed it first", async () => {
    const run = launchDuePeriodicCampaigns(now); // reads the template as due
    store[0].next_launch_at = "2027-04-14T06:00:00.000Z"; // the other run's claim lands before this run's
    expect(await run).toEqual({ due: 1, launched: 0, skipped: 1, failed: 0 });
    expect(mockLaunch).not.toHaveBeenCalled();
  });

  it("skips one with nothing to review, and audits a template that no longer validates, without launching", async () => {
    mockPreview.mockResolvedValueOnce({ items: 0 });
    expect(await launchDuePeriodicCampaigns(now)).toEqual({ due: 1, launched: 0, skipped: 1, failed: 0 });
    expect(mockLaunch).not.toHaveBeenCalled();

    store = [{ ...template, created_by: null }];
    expect(await launchDuePeriodicCampaigns(now)).toEqual({ due: 1, launched: 0, skipped: 0, failed: 1 });
    expect(writeAudit).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: "failure", tenantId: "t-a" }));
    // Still moved on, so a broken template does not retry every day.
    expect(store[0].next_launch_at).toBe("2027-04-14T06:00:00.000Z");
  });

  it("records a failed launch and carries on with the next template", async () => {
    store = [{ ...template }, { ...template, id: "tpl-2", tenant_id: "t-b", created_by: "u-b" }];
    mockLaunch.mockRejectedValueOnce(new Error("boom"));
    expect(await launchDuePeriodicCampaigns(now)).toEqual({ due: 2, launched: 1, skipped: 0, failed: 1 });
    expect(mockLaunch).toHaveBeenLastCalledWith("t-b", "u-b", expect.anything(), { templateId: "tpl-2", system: true });
    expect(writeAudit).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "t-a", outcome: "failure" }));
  });
});
