// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const cookieSet = vi.fn();
vi.mock("next/headers", () => ({ cookies: async () => ({ set: cookieSet, get: () => undefined, delete: vi.fn() }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/tenant/hostTenant", () => ({ getHostTenant: async () => ({ target: { kind: "base" } }), urlForTenant: vi.fn() }));
vi.mock("@/lib/tenant/getTenantContext", () => ({ TENANT_COOKIE_NAME: "wa_tenant", getMyMemberships: vi.fn() }));
const getSessionUser = vi.fn();
vi.mock("@/lib/tenant/session", () => ({ getSessionUser: () => getSessionUser() }));
vi.mock("@/lib/tenant/organization", () => ({ renameOrganization: vi.fn() }));
vi.mock("@/lib/rbac/requirePermission", () => ({ requirePermission: vi.fn() }));
const writeAudit = vi.fn();
vi.mock("@/lib/audit/writeAudit", () => ({ writeAudit: (...a: unknown[]) => writeAudit(...a) }));
const rpc = vi.fn();
vi.mock("@/lib/db/supabaseServer", () => ({ supabaseServer: async () => ({ rpc: (...a: unknown[]) => rpc(...a) }) }));

const { setUpOrganizationAction } = await import("./tenant");

function form(): FormData {
  const f = new FormData();
  f.set("name", "Acme Corp");
  f.set("prefix", "acme-id27");
  f.set("environment", "production");
  return f;
}

describe("setUpOrganizationAction (ID-27)", () => {
  beforeEach(() => {
    rpc.mockReset();
    writeAudit.mockReset();
    cookieSet.mockReset();
    getSessionUser.mockReset().mockResolvedValue({ id: "u1", email: "u1@x.test", aal: "aal1" });
  });

  it("refuses without a signed-in account, before any database call", async () => {
    getSessionUser.mockResolvedValue(null);
    const result = await setUpOrganizationAction({ ok: false, error: null }, form());
    expect(result).toEqual({ ok: false, error: "Sign in to create an organization." });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("says plainly when the database's daily limit refuses the creation", async () => {
    rpc.mockImplementation(async (fn: string) => (fn === "tenant_slug_available" ? { data: true } : { data: null, error: { code: "P0429", message: "Too many" } }));
    const result = await setUpOrganizationAction({ ok: false, error: null }, form());
    expect(result).toEqual({ ok: false, error: "You have created too many organizations today. Try again tomorrow." });
    expect(cookieSet).not.toHaveBeenCalled();
  });

  it("leaves the tenant.created audit event to the database, so there is exactly one", async () => {
    rpc.mockImplementation(async (fn: string) => (fn === "tenant_slug_available" ? { data: true } : { data: "t-1", error: null }));
    const result = await setUpOrganizationAction({ ok: false, error: null }, form());
    expect(result.ok).toBe(true);
    expect(writeAudit).not.toHaveBeenCalled();
    expect(cookieSet).toHaveBeenCalledWith("wa_tenant", "t-1", expect.anything());
  });
});
