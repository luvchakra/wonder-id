import { describe, expect, it } from "vitest";
import { addMonthsUtc, launchFromTemplateInput, nextLaunchAfter, validateTemplate } from "./templateRules";

const ok = { name: "Quarterly admin review", scopeType: "role_assignments", scope: { privilegedOnly: true }, reviewerKind: "manager", cadence: "periodic", dueInDays: 14 };

describe("campaign templates (COMPLIANCE-P0-14)", () => {
  it("keeps only known fields", () => {
    const v = validateTemplate({ ...ok, scope: { privilegedOnly: true, sneaky: "drop table", applicationId: "" } });
    expect(v).toEqual({ name: "Quarterly admin review", scope_type: "role_assignments", scope: { privilegedOnly: true }, reviewer_kind: "manager", reviewer_id: null, cadence: "periodic", due_in_days: 14, campaign_type: "custom", trigger_events: [], repeat_every_months: null });
  });
  it("refuses what a launch would refuse", () => {
    expect(validateTemplate({ ...ok, name: "x" })).toHaveProperty("error");
    expect(validateTemplate({ ...ok, scopeType: "everything" })).toHaveProperty("error");
    expect(validateTemplate({ ...ok, reviewerKind: "application_owner" })).toHaveProperty("error");
    expect(validateTemplate({ ...ok, scopeType: "agent", reviewerKind: "manager" })).toHaveProperty("error");
    expect(validateTemplate({ ...ok, dueInDays: 0 })).toHaveProperty("error");
    expect(validateTemplate({ ...ok, dueInDays: 1.5 })).toHaveProperty("error");
    expect(validateTemplate({ ...ok, reviewerId: "not-an-id" })).toHaveProperty("error");
    expect(validateTemplate({ ...ok, scope: { applicationId: "x' or 1=1" } })).toHaveProperty("error");
  });
  it("COMPLIANCE-P0-15: keeps the campaign type; triggers only on an event-based, event-driven template", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const event = { name: "Mover review", scopeType: "identity_access", scope: { includeRoles: true }, reviewerKind: "manager", cadence: "event_driven", campaignType: "event_based", triggerEvents: ["mover", "leaver"] };
    expect(validateTemplate(event)).toMatchObject({ campaign_type: "event_based", trigger_events: ["mover"], scope: { includeRoles: true } });
    expect(validateTemplate({ ...event, triggerEvents: [] })).toHaveProperty("error");
    expect(validateTemplate({ ...event, cadence: "periodic" })).toHaveProperty("error");
    expect(validateTemplate({ ...ok, triggerEvents: ["mover"] })).toHaveProperty("error");
    expect(validateTemplate({ ...ok, campaignType: "anything" })).toHaveProperty("error");
    expect(validateTemplate({ name: "Owner review", scopeType: "identity_access", reviewerKind: "entitlement_owner", scope: { entitlementId: id }, campaignType: "entitlement_owner" })).toMatchObject({ reviewer_kind: "entitlement_owner", scope: { entitlementId: id } });
    expect(validateTemplate({ name: "Role review", scopeType: "role_membership", scope: {}, campaignType: "role_based" })).toHaveProperty("error");
    expect(validateTemplate({ name: "Role review", scopeType: "role_membership", scope: { packageId: id }, reviewerKind: "manager", campaignType: "role_based" })).toHaveProperty("error");
    expect(validateTemplate({ name: "Micro", scopeType: "identity_access", scope: { identityId: "nope" }, campaignType: "micro" })).toHaveProperty("error");
  });
  it("a launch from a template is dated and due after its days; the launcher reviews when no reviewer is named", () => {
    const v = validateTemplate(ok);
    if ("error" in v) throw new Error(v.error);
    const input = launchFromTemplateInput(v, "u-me", new Date("2026-10-14T10:00:00Z"));
    expect(input).toMatchObject({ name: "Quarterly admin review — 2026-10-14", reviewerId: "u-me", reviewerKind: "manager", dueDate: "2026-10-28T10:00:00.000Z" });
  });
});

describe("periodic templates repeat", () => {
  it("takes a repeat of 1, 3, 6 or 12 months on a periodic template only", () => {
    const v = validateTemplate({ ...ok, repeatEveryMonths: "3" });
    expect(v).toHaveProperty("repeat_every_months", 3);
    expect(validateTemplate({ ...ok, repeatEveryMonths: "" })).toHaveProperty("repeat_every_months", null);
    expect(validateTemplate(ok)).toHaveProperty("repeat_every_months", null);
    expect(validateTemplate({ ...ok, repeatEveryMonths: 2 })).toHaveProperty("error");
    expect(validateTemplate({ ...ok, repeatEveryMonths: "weekly" })).toHaveProperty("error");
    expect(validateTemplate({ ...ok, cadence: "one_time", repeatEveryMonths: 3 })).toHaveProperty("error");
    expect(
      validateTemplate({ ...ok, scopeType: "identity_access", cadence: "event_driven", campaignType: "event_based", triggerEvents: ["mover"], repeatEveryMonths: 3 }),
    ).toHaveProperty("error");
  });

  it("adds calendar months in UTC, ending on a month's last day when the day is missing", () => {
    expect(addMonthsUtc(new Date("2026-10-14T06:00:00Z"), 3).toISOString()).toBe("2027-01-14T06:00:00.000Z");
    expect(addMonthsUtc(new Date("2027-01-31T06:00:00Z"), 1).toISOString()).toBe("2027-02-28T06:00:00.000Z");
    expect(addMonthsUtc(new Date("2026-12-24T06:00:00Z"), 12).toISOString()).toBe("2027-12-24T06:00:00.000Z");
  });

  it("schedules the next launch from when it was due, skipping missed periods instead of bursting", () => {
    const due = new Date("2027-01-14T06:00:00Z");
    expect(nextLaunchAfter(due, 3, new Date("2027-01-15T06:00:00Z")).toISOString()).toBe("2027-04-14T06:00:00.000Z");
    expect(nextLaunchAfter(due, 1, new Date("2027-05-20T00:00:00Z")).toISOString()).toBe("2027-06-14T06:00:00.000Z");
  });
});
