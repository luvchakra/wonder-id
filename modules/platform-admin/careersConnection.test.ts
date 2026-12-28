import { beforeEach, describe, expect, it, vi } from "vitest";

// The careers key is read on public pages (the landing page, /careers). A read
// that names the signed-in actor touches the request's cookies, which makes
// those pages render afresh on every visit instead of from cache, costing
// server time on each one (2026-12-27 usage review). Reads name no actor.

vi.mock("server-only", () => ({}));
const serviceRole = vi.fn();
vi.mock("@/lib/db/supabaseServer", () => ({ supabaseServiceRole: (opts?: { actor?: boolean }) => serviceRole(opts) }));
vi.mock("@/lib/security/encryptSecret", () => ({ decryptSecret: vi.fn(async () => "wjcs_decrypted"), encryptSecret: vi.fn() }));
vi.mock("./auditLog", () => ({ writePlatformAudit: vi.fn() }));

function client(row: unknown) {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: row, error: null }) };
  return { from: () => query };
}

describe("careers connection reads", () => {
  beforeEach(() => serviceRole.mockReset());

  it("reads the stored key without naming an actor", async () => {
    serviceRole.mockReturnValue(client({ encrypted_key: "x", key_hint: "abcd", base_url: null, updated_at: "2026-12-27T00:00:00Z" }));
    const { resolveCareersCredentials } = await import("./careersConnection");
    await expect(resolveCareersCredentials()).resolves.toEqual({ key: "wjcs_decrypted", baseUrl: null });
    expect(serviceRole).toHaveBeenCalledWith({ actor: false });
  });

  it("shows the console view without naming an actor", async () => {
    serviceRole.mockReturnValue(client(null));
    const { getCareersConnection } = await import("./careersConnection");
    await getCareersConnection();
    expect(serviceRole).toHaveBeenCalledWith({ actor: false });
  });
});
