// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(fn: T) => fn }));
const audit = vi.fn();
vi.mock("@/modules/platform-admin/auditLog", () => ({ writePlatformAudit: (...a: unknown[]) => audit(...a) }));
vi.mock("@/lib/security/encryptSecret", () => ({ encryptSecret: async (s: string) => `enc:${s}`, decryptSecret: async (s: string) => s.replace(/^enc:/, "") }));

let row: Record<string, unknown> | null = null;
let readError: { message: string } | null = null;
const upsert = vi.fn(async () => ({ error: null }));
const update = vi.fn();
update.mockImplementation(() => ({ eq: async () => ({ error: null }) }));
vi.mock("@/lib/db/supabaseServer", () => ({
  supabaseServiceRole: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: readError }) }) }),
      upsert: (...a: unknown[]) => upsert(...(a as [])),
      update: (v: unknown) => update(v),
    }),
  }),
}));

const { activeTurnstileKeys, verifyTurnstile, saveTurnstileKeys, enableTurnstile, getTurnstileSettings } = await import("./turnstile");

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  audit.mockReset();
  upsert.mockClear();
  update.mockClear();
  update.mockImplementation(() => ({ eq: async () => ({ error: null }) }));
  row = null;
  readError = null;
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.TURNSTILE_SECRET_KEY;
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
});

describe("which keys sign-up uses (ID-27)", () => {
  it("none when nothing is saved or set", async () => {
    await expect(activeTurnstileKeys()).resolves.toBeNull();
  });
  it("saved keys only once turned on", async () => {
    row = { site_key: "site123456", encrypted_secret: "enc:secret123456", enabled: false };
    await expect(activeTurnstileKeys()).resolves.toBeNull();
    row = { ...row, enabled: true };
    await expect(activeTurnstileKeys()).resolves.toEqual({ siteKey: "site123456", secret: "secret123456" });
  });
  it("a saved row wins over the environment; an unreadable store falls back to it", async () => {
    process.env.TURNSTILE_SECRET_KEY = "envsecret";
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "envsite";
    row = { site_key: "site123456", encrypted_secret: "enc:x", enabled: false };
    await expect(activeTurnstileKeys()).resolves.toBeNull();
    row = null;
    readError = { message: "down" };
    await expect(activeTurnstileKeys()).resolves.toEqual({ siteKey: "envsite", secret: "envsecret" });
  });
});

describe("verifyTurnstile", () => {
  it("accepts a token Cloudflare confirms, sending the secret only to Cloudflare", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    await expect(verifyTurnstile("secret", "tok", "203.0.113.5")).resolves.toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect((init.body as URLSearchParams).get("secret")).toBe("secret");
    expect((init.body as URLSearchParams).get("remoteip")).toBe("203.0.113.5");
  });
  it("fails closed: no token, a refusal, an HTTP error or no answer", async () => {
    await expect(verifyTurnstile("secret", undefined)).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ success: false }) });
    await expect(verifyTurnstile("secret", "tok")).resolves.toBe(false);
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({}) });
    await expect(verifyTurnstile("secret", "tok")).resolves.toBe(false);
    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    await expect(verifyTurnstile("secret", "tok")).resolves.toBe(false);
  });
});

describe("console settings", () => {
  it("saving stores the secret encrypted, leaves the check off and audits without the secret", async () => {
    await saveTurnstileKeys("admin-1", "site123456", "secret123456");
    const saved = (upsert.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(saved).toMatchObject({ site_key: "site123456", encrypted_secret: "enc:secret123456", enabled: false });
    expect(JSON.stringify(audit.mock.calls)).not.toContain("secret123456");
    expect(audit.mock.calls[0][0]).toMatchObject({ action: "platform_turnstile.saved", result: "success" });
  });
  it("turns on only when Cloudflare confirms a token with the saved secret", async () => {
    row = { site_key: "site123456", encrypted_secret: "enc:secret123456", enabled: false };
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ success: false }) });
    await expect(enableTurnstile("admin-1", "tok")).resolves.toBe(false);
    expect(update.mock.calls[0][0]).toMatchObject({ enabled: false, last_check_ok: false });
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ success: true }) });
    await expect(enableTurnstile("admin-1", "tok")).resolves.toBe(true);
    expect(update.mock.calls[1][0]).toMatchObject({ enabled: true, last_check_ok: true });
  });
  it("the console view never includes the secret", async () => {
    row = { site_key: "site123456", encrypted_secret: "enc:secret123456", enabled: true, last_check_at: null, last_check_ok: true, updated_at: null };
    const view = await getTurnstileSettings();
    expect(JSON.stringify(view)).not.toContain("secret123456");
    expect(view).toMatchObject({ source: "console", siteKey: "site123456", enabled: true });
  });
});
