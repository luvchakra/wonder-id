import { beforeEach, describe, expect, it, vi } from "vitest";

const ctxMock = vi.fn();
const recordMock = vi.fn();
vi.mock("@/lib/tenant/getTenantContext", () => ({ getTenantContext: () => ctxMock() }));
vi.mock("@/lib/auth/memberSource", () => ({ recordMemberSourceLater: (...a: unknown[]) => recordMock(...a) }));

const { POST } = await import("./route");
const post = (body: unknown) => POST(new Request("https://id.wonderapps.biz/api/v1/users/me/source", { method: "POST", body: JSON.stringify(body) }));

describe("POST /api/v1/users/me/source (ID-55)", () => {
  beforeEach(() => {
    ctxMock.mockReset();
    recordMock.mockReset();
  });

  it("records only for the signed-in caller's own account, whatever the body claims", async () => {
    ctxMock.mockResolvedValue({ userId: "me", tenantId: null });
    const res = await post({ source: "youtube", user_id: "someone-else" });
    expect(res.status).toBe(204);
    expect(recordMock).toHaveBeenCalledWith("me", { source: "youtube", user_id: "someone-else" });
  });

  it("signed out: nothing recorded, same answer", async () => {
    ctxMock.mockResolvedValue({ userId: "", tenantId: null });
    expect((await post({ source: "youtube" })).status).toBe(204);
    expect(recordMock).not.toHaveBeenCalled();
  });
});
