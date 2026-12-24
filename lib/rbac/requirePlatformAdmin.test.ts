// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const sessionUser = vi.fn();
vi.mock("@/lib/tenant/session", () => ({ getSessionUser: () => sessionUser() }));
const adminRow = vi.fn();
vi.mock("@/lib/db/supabaseServer", () => ({
  supabaseServiceRole: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => adminRow() }) }) }) }),
}));
vi.mock("@/modules/platform-admin/auditLog", () => ({ writePlatformAudit: vi.fn() }));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(fn: T) => fn }));

const { requirePlatformAdmin, requirePlatformAdminOrBootstrap, platformMfaNeeded } = await import("./requirePlatformAdmin");

describe("vendor console two-step sign-in (ID-24)", () => {
  beforeEach(() => {
    sessionUser.mockReset();
    adminRow.mockReset().mockResolvedValue({ data: { user_id: "p1" }, error: null });
    delete process.env.PLATFORM_ADMIN_EMAILS;
  });

  it("only an aal2 session passes", () => {
    expect(platformMfaNeeded("aal2")).toBe(false);
    expect(platformMfaNeeded("aal1")).toBe(true);
    expect(platformMfaNeeded(null)).toBe(true);
  });

  it("allows a platform administrator with a two-step session", async () => {
    sessionUser.mockResolvedValue({ id: "p1", email: "p@x.test", aal: "aal2" });
    await expect(requirePlatformAdmin()).resolves.toEqual({ userId: "p1" });
    await expect(requirePlatformAdminOrBootstrap()).resolves.toEqual({ userId: "p1", bootstrap: false });
  });

  it("refuses a platform administrator whose session is password only", async () => {
    sessionUser.mockResolvedValue({ id: "p1", email: "p@x.test", aal: "aal1" });
    await expect(requirePlatformAdmin()).rejects.toMatchObject({ status: 403, code: "MFA_REQUIRED" });
    await expect(requirePlatformAdminOrBootstrap()).rejects.toMatchObject({ status: 403, code: "MFA_REQUIRED" });
  });

  it("still refuses a customer user, even with a two-step session", async () => {
    sessionUser.mockResolvedValue({ id: "c1", email: "c@x.test", aal: "aal2" });
    adminRow.mockResolvedValue({ data: null, error: null });
    await expect(requirePlatformAdmin()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    await expect(requirePlatformAdminOrBootstrap()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
  });

  it("refuses with no session", async () => {
    sessionUser.mockResolvedValue(null);
    await expect(requirePlatformAdmin()).rejects.toMatchObject({ status: 401 });
  });
});
