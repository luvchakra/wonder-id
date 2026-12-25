// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => ({ get: () => "203.0.113.7" }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const requirePlatformAdmin = vi.fn();
vi.mock("@/lib/rbac/requirePlatformAdmin", () => ({ requirePlatformAdmin: () => requirePlatformAdmin() }));
const saveTurnstileKeys = vi.fn(async () => undefined);
const enableTurnstile = vi.fn(async () => true);
const disableTurnstile = vi.fn(async () => undefined);
const getTurnstileSettings = vi.fn(async () => ({ source: "none" }));
vi.mock("@/lib/security/turnstile", () => ({
  saveTurnstileKeys: (...a: unknown[]) => saveTurnstileKeys(...(a as [])),
  enableTurnstile: (...a: unknown[]) => enableTurnstile(...(a as [])),
  disableTurnstile: (...a: unknown[]) => disableTurnstile(...(a as [])),
  getTurnstileSettings: () => getTurnstileSettings(),
}));

const { saveTurnstileAction, enableTurnstileAction, disableTurnstileAction } = await import("./platformTurnstile");
const idle = { ok: null, message: null };
const form = (siteKey: string, secretKey: string) => {
  const f = new FormData();
  f.set("siteKey", siteKey);
  f.set("secretKey", secretKey);
  return f;
};

describe("Platform admin › Robot check actions", () => {
  beforeEach(() => {
    requirePlatformAdmin.mockReset().mockResolvedValue({ userId: "admin-1" });
    saveTurnstileKeys.mockClear();
    enableTurnstile.mockReset().mockResolvedValue(true);
    disableTurnstile.mockClear();
  });

  it("refuses anyone who is not a two-step platform administrator", async () => {
    requirePlatformAdmin.mockRejectedValue(new Error("FORBIDDEN"));
    await expect(saveTurnstileAction(idle, form("0x4AAAAAAAsite", "0x4AAAAAAAsecret"))).rejects.toThrow("FORBIDDEN");
    await expect(enableTurnstileAction("tok")).rejects.toThrow("FORBIDDEN");
    await expect(disableTurnstileAction()).rejects.toThrow("FORBIDDEN");
    expect(saveTurnstileKeys).not.toHaveBeenCalled();
    expect(enableTurnstile).not.toHaveBeenCalled();
    expect(disableTurnstile).not.toHaveBeenCalled();
  });

  it("saves valid keys for a platform administrator", async () => {
    const result = await saveTurnstileAction(idle, form("0x4AAAAAAAsite", "0x4AAAAAAAsecret"));
    expect(result.ok).toBe(true);
    expect(saveTurnstileKeys).toHaveBeenCalledWith("admin-1", "0x4AAAAAAAsite", "0x4AAAAAAAsecret");
  });

  it("needs a secret the first time, and rejects malformed keys", async () => {
    expect((await saveTurnstileAction(idle, form("0x4AAAAAAAsite", ""))).ok).toBe(false);
    expect((await saveTurnstileAction(idle, form("bad key!", "0x4AAAAAAAsecret"))).ok).toBe(false);
    expect(saveTurnstileKeys).not.toHaveBeenCalled();
  });

  it("says plainly when Cloudflare does not confirm the check", async () => {
    enableTurnstile.mockResolvedValue(false);
    const result = await enableTurnstileAction("tok");
    expect(result.ok).toBe(false);
    expect(enableTurnstile).toHaveBeenCalledWith("admin-1", "tok", "203.0.113.7");
  });
});
