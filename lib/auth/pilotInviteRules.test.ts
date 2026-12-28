import { describe, expect, it } from "vitest";
import { isFreshAccount, isPilotTokenShape, pilotInviteStatus } from "./pilotInviteRules";
import { normalizeWaitlistEmail } from "./waitlistRules";

const now = Date.parse("2026-12-28T15:00:00Z");
const link = { max_uses: null, uses: 0, expires_at: null, disabled_at: null };

describe("pilotInviteStatus", () => {
  it("is on with no limit and no end", () => expect(pilotInviteStatus(link, now)).toBe("on"));
  it("is off once switched off", () => expect(pilotInviteStatus({ ...link, disabled_at: "2026-12-28T10:00:00Z" }, now)).toBe("off"));
  it("ends at its end time", () => {
    expect(pilotInviteStatus({ ...link, expires_at: "2026-12-28T14:59:59Z" }, now)).toBe("expired");
    expect(pilotInviteStatus({ ...link, expires_at: "2026-12-28T15:00:01Z" }, now)).toBe("on");
  });
  it("is used up at its limit", () => {
    expect(pilotInviteStatus({ ...link, max_uses: 2, uses: 2 }, now)).toBe("used_up");
    expect(pilotInviteStatus({ ...link, max_uses: 2, uses: 1 }, now)).toBe("on");
  });
});

describe("isPilotTokenShape", () => {
  it("accepts only 43 base64url characters", () => {
    expect(isPilotTokenShape("A".repeat(43))).toBe(true);
    expect(isPilotTokenShape("A".repeat(42))).toBe(false);
    expect(isPilotTokenShape("A".repeat(42) + "/")).toBe(false);
    expect(isPilotTokenShape(undefined)).toBe(false);
  });
});

describe("isFreshAccount", () => {
  it("is true only within ten minutes of creation", () => {
    expect(isFreshAccount("2026-12-28T14:55:00Z", now)).toBe(true);
    expect(isFreshAccount("2026-12-28T14:49:00Z", now)).toBe(false);
    expect(isFreshAccount(undefined, now)).toBe(false);
  });
});

describe("normalizeWaitlistEmail", () => {
  it("trims and lower-cases a plausible address", () => expect(normalizeWaitlistEmail("  Ada@Example.COM ")).toBe("ada@example.com"));
  it("refuses anything else", () => {
    for (const bad of ["", "ada", "ada@", "a b@example.com", 42, null, `${"a".repeat(250)}@x.io`]) expect(normalizeWaitlistEmail(bad)).toBeNull();
  });
});
