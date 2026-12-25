import { describe, expect, it } from "vitest";
import { isFreshRecoverySession, RECOVERY_WINDOW_SECONDS } from "./passwordChange";

describe("isFreshRecoverySession (ID-25)", () => {
  const now = 1_800_000_000;
  it("accepts a recovery sign-in inside the window", () => {
    expect(isFreshRecoverySession([{ method: "recovery", timestamp: now - 60 }], now)).toBe(true);
  });
  it("refuses one older than the window", () => {
    expect(isFreshRecoverySession([{ method: "recovery", timestamp: now - RECOVERY_WINDOW_SECONDS - 1 }], now)).toBe(false);
  });
  it("refuses password, OTP and malformed claims", () => {
    expect(isFreshRecoverySession([{ method: "password", timestamp: now }], now)).toBe(false);
    expect(isFreshRecoverySession([{ method: "otp", timestamp: now }], now)).toBe(false);
    expect(isFreshRecoverySession([{ method: "recovery" }], now)).toBe(false);
    expect(isFreshRecoverySession(undefined, now)).toBe(false);
    expect(isFreshRecoverySession("recovery", now)).toBe(false);
  });
});
