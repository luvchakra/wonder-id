// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { serviceRole } = vi.hoisted(() => ({
  serviceRole: vi.fn(() => {
    throw new Error("the database must not be reached during the free period");
  }),
}));
vi.mock("@/lib/db/supabaseServer", () => ({ supabaseServer: vi.fn(), supabaseServiceRole: serviceRole }));

import { FREE_UNTIL_ENDS_AT, isFreePeriod } from "./freePeriod";
import { startCheckout } from "./service";

afterEach(() => {
  vi.useRealTimers();
  serviceRole.mockClear();
});

describe("free period (owner, 2026-12-25/26)", () => {
  it("runs to the end of 31 March 2027, India time", () => {
    expect(isFreePeriod(Date.parse("2026-12-26T00:00:00Z"))).toBe(true);
    expect(isFreePeriod(Date.parse("2027-03-31T23:59:59+05:30"))).toBe(true);
    expect(isFreePeriod(Date.parse("2027-04-01T00:00:00+05:30"))).toBe(false);
  });

  it("refuses any paid checkout before the database or a payment provider is touched", async () => {
    vi.useFakeTimers({ now: Date.parse("2027-01-15T10:00:00Z") });
    await expect(startCheckout("tenant-1", "user-1", "pro_month_usd", "https://acme.id.wonderapps.biz")).rejects.toMatchObject({ status: 409, code: "FREE_PERIOD" });
    expect(serviceRole).not.toHaveBeenCalled();
  });

  it("lets checkout proceed to its usual checks once the period has ended", async () => {
    vi.useFakeTimers({ now: FREE_UNTIL_ENDS_AT + 1000 });
    await expect(startCheckout("tenant-1", "user-1", "pro_month_usd", "https://acme.id.wonderapps.biz")).rejects.toThrow("the database must not be reached");
    expect(serviceRole).toHaveBeenCalledOnce();
  });
});
