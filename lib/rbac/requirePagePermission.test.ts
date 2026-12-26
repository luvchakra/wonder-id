import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/shared/types/foundation";

vi.mock("server-only", () => ({}));
const requirePermissionMock = vi.fn();
vi.mock("./requirePermission", () => ({ requirePermission: (p: string) => requirePermissionMock(p) }));
const redirectMock = vi.fn((path: string) => {
  throw new Error(`REDIRECT ${path}`);
});
vi.mock("next/navigation", () => ({ redirect: (p: string) => redirectMock(p) }));

const { requirePagePermission } = await import("./requirePagePermission");

describe("requirePagePermission", () => {
  beforeEach(() => {
    requirePermissionMock.mockReset();
    redirectMock.mockClear();
  });

  it("an allowed member gets the tenant context", async () => {
    requirePermissionMock.mockResolvedValue({ tenantId: "t1", userId: "u1" });
    await expect(requirePagePermission("audit.read")).resolves.toEqual({ tenantId: "t1", userId: "u1" });
    expect(requirePermissionMock).toHaveBeenCalledWith("audit.read");
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("a member without the permission is sent to the not-allowed page, not a crash", async () => {
    requirePermissionMock.mockRejectedValue(new ApiError(403, "FORBIDDEN", "Missing permission: audit.read"));
    await expect(requirePagePermission("audit.read")).rejects.toThrow("REDIRECT /not-allowed");
  });

  it("other refusals and errors are thrown on unchanged", async () => {
    for (const err of [new ApiError(401, "UNAUTHENTICATED"), new ApiError(403, "MFA_REQUIRED"), new ApiError(403, "POLICY_DENIED"), new Error("db down")]) {
      requirePermissionMock.mockRejectedValueOnce(err);
      await expect(requirePagePermission("audit.read")).rejects.toBe(err);
    }
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
