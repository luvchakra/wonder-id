import { describe, expect, it } from "vitest";
import {
  approvedUntil,
  cancelRefusal,
  checkInRefusal,
  decisionRefusal,
  effectiveStatus,
  isOpen,
  parseCredentialInput,
  parsePassword,
  parseReason,
  parseWindow,
  revealRefusal,
  rotationDue,
  VaultInputError,
  type CheckoutFacts,
} from "./vaultRules";

const NOW = new Date("2026-12-24T10:00:00Z");
const ASKER = "11111111-1111-1111-1111-111111111111";
const APPROVER = "22222222-2222-2222-2222-222222222222";
const pending: CheckoutFacts = { status: "pending", requestedBy: ASKER, approvedUntil: null, revealedAt: null };
const approved: CheckoutFacts = { status: "approved", requestedBy: ASKER, approvedUntil: "2026-12-24T11:00:00Z", revealedAt: null };

describe("ACCESS-P0-45 checkout approval (four-eyes)", () => {
  it("allows someone else with Approve checkouts", () => {
    expect(decisionRefusal(APPROVER, pending, true)).toBeNull();
  });
  it("denies a member without Approve checkouts", () => {
    expect(decisionRefusal(APPROVER, pending, false)?.code).toBe("FORBIDDEN");
  });
  it("denies the requester approving their own checkout, even with the permission", () => {
    expect(decisionRefusal(ASKER, pending, true)?.code).toBe("SELF_APPROVAL");
  });
  it("denies deciding twice", () => {
    expect(decisionRefusal(APPROVER, approved, true)?.code).toBe("NOT_PENDING");
  });
});

describe("ACCESS-P0-45 one-time reveal", () => {
  it("shows the password to the requester inside the approved window", () => {
    expect(revealRefusal(ASKER, approved, NOW)).toBeNull();
  });
  it("never to anyone else, approver included", () => {
    expect(revealRefusal(APPROVER, approved, NOW)?.code).toBe("NOT_REQUESTER");
  });
  it("never before approval, after rejection, or after the window", () => {
    expect(revealRefusal(ASKER, pending, NOW)?.code).toBe("NOT_APPROVED");
    expect(revealRefusal(ASKER, { ...pending, status: "rejected" }, NOW)?.code).toBe("NOT_APPROVED");
    expect(revealRefusal(ASKER, approved, new Date("2026-12-24T11:00:00Z"))?.code).toBe("EXPIRED");
  });
  it("only once", () => {
    expect(revealRefusal(ASKER, { ...approved, revealedAt: "2026-12-24T10:01:00Z" }, NOW)?.code).toBe("ALREADY_REVEALED");
  });
});

describe("ACCESS-P0-45 checkout lifecycle", () => {
  it("expires an approved checkout when its window ends, without a write", () => {
    expect(effectiveStatus(approved, NOW)).toBe("approved");
    expect(effectiveStatus(approved, new Date("2026-12-24T11:00:01Z"))).toBe("expired");
    expect(isOpen(approved, new Date("2026-12-24T11:00:01Z"))).toBe(false);
    expect(isOpen(pending, NOW)).toBe(true);
  });
  it("sets the window from the approval time", () => {
    expect(approvedUntil(NOW, 30)).toBe("2026-12-24T10:30:00.000Z");
  });
  it("lets the requester or a vault manager check in, and nobody else", () => {
    expect(checkInRefusal(ASKER, approved, false, NOW)).toBeNull();
    expect(checkInRefusal(APPROVER, approved, true, NOW)).toBeNull();
    expect(checkInRefusal(APPROVER, approved, false, NOW)?.code).toBe("FORBIDDEN");
    expect(checkInRefusal(ASKER, pending, false, NOW)?.code).toBe("NOT_CHECKED_OUT");
  });
  it("lets only the requester cancel a pending checkout", () => {
    expect(cancelRefusal(ASKER, pending)).toBeNull();
    expect(cancelRefusal(APPROVER, pending)?.code).toBe("FORBIDDEN");
    expect(cancelRefusal(ASKER, approved)?.code).toBe("NOT_PENDING");
  });
});

describe("ACCESS-P0-45 rotation due", () => {
  const base = { rotationDue: false, lastRotatedAt: "2026-12-01T00:00:00Z", rotationDays: 90, currentVersion: 1 };
  it("after a reveal, after the policy's days, or when never rotated", () => {
    expect(rotationDue(base, NOW)).toBe(false);
    expect(rotationDue({ ...base, rotationDue: true }, NOW)).toBe(true);
    expect(rotationDue({ ...base, rotationDays: 7 }, NOW)).toBe(true);
    expect(rotationDue({ ...base, lastRotatedAt: null }, NOW)).toBe(true);
    expect(rotationDue({ ...base, currentVersion: 0, lastRotatedAt: null }, NOW)).toBe(false);
  });
});

describe("ACCESS-P0-45 input", () => {
  it("keeps a password exactly as typed and bounds it", () => {
    expect(parsePassword("  p@ss ")).toBe("  p@ss ");
    expect(() => parsePassword("")).toThrow(VaultInputError);
    expect(() => parsePassword("x".repeat(1025))).toThrow(VaultInputError);
    expect(() => parsePassword(undefined)).toThrow(VaultInputError);
  });
  it("needs a name and keeps rotation and checkout within bounds", () => {
    expect(parseCredentialInput({ name: " DB root " })).toEqual({ name: "DB root", description: null, rotationDays: 90, checkoutMinutes: 60 });
    expect(() => parseCredentialInput({ name: "" })).toThrow(VaultInputError);
    expect(() => parseCredentialInput({ name: "a", rotationDays: "0" })).toThrow(VaultInputError);
    expect(() => parseCredentialInput({ name: "a", checkoutMinutes: "600" })).toThrow(VaultInputError);
  });
  it("needs a reason and never a window longer than the credential allows", () => {
    expect(() => parseReason("short")).toThrow(VaultInputError);
    expect(parseReason("Patch the database tonight")).toBe("Patch the database tonight");
    expect(parseWindow("", 60)).toBe(60);
    expect(parseWindow("30", 60)).toBe(30);
    expect(() => parseWindow("90", 60)).toThrow(VaultInputError);
    expect(() => parseWindow("2", 60)).toThrow(VaultInputError);
  });
});
