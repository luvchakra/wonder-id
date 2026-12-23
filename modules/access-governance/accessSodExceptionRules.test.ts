import { describe, expect, it } from "vitest";
import { decisionRefusal, exceptionInForce, inForceKeys, isCovered, requestRefusal, validateSodExceptionInput, violationState, type SodExceptionRow } from "./accessSodExceptionRules";

const NOW = new Date("2026-12-23T10:00:00Z");
const ALICE = "u-alice"; // asks
const BOB = "u-bob"; // decides
const HOLDER = "u-holder"; // holds the combination
const ID = "identity-1";
const RULE = "rule-1";

const row = (over: Partial<SodExceptionRow>): SodExceptionRow => ({ id: "e1", identityId: ID, ruleId: RULE, status: "active", expiresAt: "2027-03-01T23:59:59.000Z", requestedBy: ALICE, ...over });

describe("ACCESS-P0-22 part 2: SoD exception input", () => {
  const ok = { reason: "Month-end close needs both", compensatingControl: "Controller reviews every payment monthly", expiresOn: "2027-03-01" };

  it("accepts a reason, a control and an end date within a year, ending at the end of that day", () => {
    const r = validateSodExceptionInput(ok, NOW);
    expect(r).toEqual({ ok: true, value: { reason: ok.reason, compensatingControl: ok.compensatingControl, expiresAt: "2027-03-01T23:59:59.000Z" } });
  });

  it("refuses a short reason or control, a past date, a date over a year away, or no date", () => {
    expect(validateSodExceptionInput({ ...ok, reason: "short" }, NOW).ok).toBe(false);
    expect(validateSodExceptionInput({ ...ok, compensatingControl: "  none  " }, NOW).ok).toBe(false);
    expect(validateSodExceptionInput({ ...ok, expiresOn: "2026-12-22" }, NOW).ok).toBe(false);
    expect(validateSodExceptionInput({ ...ok, expiresOn: "2027-12-24" }, NOW).ok).toBe(false);
    expect(validateSodExceptionInput({ ...ok, expiresOn: "" }, NOW).ok).toBe(false);
    expect(validateSodExceptionInput({ ...ok, expiresOn: "not-a-date" }, NOW).ok).toBe(false);
  });
});

describe("ACCESS-P0-22 part 2: who may ask and decide", () => {
  it("allows anyone but the holder to ask", () => {
    expect(requestRefusal(ALICE, HOLDER)).toBeNull();
    expect(requestRefusal(ALICE, null)).toBeNull(); // an HR-only record or a service account
  });

  it("refuses the holder asking for their own access", () => {
    expect(requestRefusal(HOLDER, HOLDER)?.code).toBe("SELF_DECISION");
  });

  it("allows a second person to decide a pending request", () => {
    expect(decisionRefusal(BOB, { status: "pending", requestedBy: ALICE }, HOLDER)).toBeNull();
  });

  it("refuses the requester (four-eyes), the holder, and a request already decided", () => {
    expect(decisionRefusal(ALICE, { status: "pending", requestedBy: ALICE }, HOLDER)?.code).toBe("SELF_APPROVAL");
    expect(decisionRefusal(HOLDER, { status: "pending", requestedBy: ALICE }, HOLDER)?.code).toBe("SELF_DECISION");
    expect(decisionRefusal(BOB, { status: "active", requestedBy: ALICE }, HOLDER)?.code).toBe("NOT_PENDING");
    expect(decisionRefusal(BOB, { status: "rejected", requestedBy: ALICE }, HOLDER)?.code).toBe("NOT_PENDING");
  });
});

describe("ACCESS-P0-22 part 2: violation states", () => {
  it("an approved, unexpired exception mitigates; expired, revoked, rejected or pending ones do not", () => {
    expect(exceptionInForce(row({}), NOW)).toBe(true);
    expect(exceptionInForce(row({ expiresAt: "2026-12-23T09:59:59.000Z" }), NOW)).toBe(false);
    expect(exceptionInForce(row({ status: "revoked" }), NOW)).toBe(false);
    expect(exceptionInForce(row({ status: "rejected" }), NOW)).toBe(false);
    expect(exceptionInForce(row({ status: "pending" }), NOW)).toBe(false);
  });

  it("covers only its own identity and rule", () => {
    const keys = inForceKeys([row({})], NOW);
    expect(isCovered(keys, ID, RULE)).toBe(true);
    expect(isCovered(keys, "identity-2", RULE)).toBe(false);
    expect(isCovered(keys, ID, "rule-2")).toBe(false);
  });

  it("reads open, waiting and mitigated, and an expired approval is open again", () => {
    expect(violationState([], ID, RULE, NOW)).toEqual({ kind: "open" });
    expect(violationState([row({ status: "pending" })], ID, RULE, NOW)).toEqual({ kind: "pending", exceptionId: "e1", requestedBy: ALICE });
    expect(violationState([row({})], ID, RULE, NOW)).toEqual({ kind: "mitigated", exceptionId: "e1", expiresAt: "2027-03-01T23:59:59.000Z" });
    expect(violationState([row({ expiresAt: "2026-12-01T00:00:00.000Z" })], ID, RULE, NOW)).toEqual({ kind: "open" });
  });
});
