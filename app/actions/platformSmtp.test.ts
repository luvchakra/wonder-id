// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requirePlatformAdmin = vi.fn(async () => ({ userId: "admin-1" }));
const getSessionUser = vi.fn(async () => ({ email: "admin@wonderapps.example" }));
const getPlatformSmtpSettings = vi.fn(async () => ({ source: "none", hasPassword: false }));
const savePlatformSmtpSettings = vi.fn(async () => undefined);
const removePlatformSmtpSettings = vi.fn(async () => undefined);
const sendPlatformSmtpTest = vi.fn(async () => ({ ok: true }) as { ok: true } | { ok: false; error: string });
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/rbac/requirePlatformAdmin", () => ({ requirePlatformAdmin: () => requirePlatformAdmin() }));
vi.mock("@/lib/tenant/session", () => ({ getSessionUser: () => getSessionUser() }));
vi.mock("@/modules/operations/service", async () => {
  const rules = await import("@/modules/operations/smtpRules");
  return {
    checkSmtpSettings: rules.checkSmtpSettings,
    smtpTestRecipient: rules.smtpTestRecipient,
    getPlatformSmtpSettings: () => getPlatformSmtpSettings(),
    savePlatformSmtpSettings: (...a: unknown[]) => savePlatformSmtpSettings(...(a as [])),
    removePlatformSmtpSettings: (...a: unknown[]) => removePlatformSmtpSettings(...(a as [])),
    sendPlatformSmtpTest: (...a: unknown[]) => sendPlatformSmtpTest(...(a as [])),
  };
});

import { removePlatformSmtpAction, savePlatformSmtpAction, testPlatformSmtpAction } from "./platformSmtp";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const idle = { ok: false, message: null };
const GODADDY = { host: "smtpout.secureserver.net", security: "ssl", port: "465", username: "no-reply@wonderapps.example", password: "secret", fromEmail: "no-reply@wonderapps.example", fromName: "WonderID" };

beforeEach(() => {
  vi.clearAllMocks();
  requirePlatformAdmin.mockImplementation(async () => ({ userId: "admin-1" }));
});

describe("WonderID's mail server in the vendor console", () => {
  it("is refused to anyone who isn't a platform administrator, and nothing changes", async () => {
    requirePlatformAdmin.mockRejectedValue(new Error("FORBIDDEN"));
    await expect(savePlatformSmtpAction(idle, form(GODADDY))).rejects.toThrow("FORBIDDEN");
    await expect(testPlatformSmtpAction(idle, form({}))).rejects.toThrow("FORBIDDEN");
    await expect(removePlatformSmtpAction()).rejects.toThrow("FORBIDDEN");
    expect(savePlatformSmtpSettings).not.toHaveBeenCalled();
    expect(sendPlatformSmtpTest).not.toHaveBeenCalled();
    expect(removePlatformSmtpSettings).not.toHaveBeenCalled();
  });

  it("lets a platform administrator save GoDaddy's settings", async () => {
    const r = await savePlatformSmtpAction(idle, form(GODADDY));
    expect(r.ok).toBe(true);
    expect(savePlatformSmtpSettings).toHaveBeenCalledWith("admin-1", expect.objectContaining({ host: "smtpout.secureserver.net", port: 465, security: "ssl", password: "secret" }));
  });

  it("refuses an invalid form without saving", async () => {
    const r = await savePlatformSmtpAction(idle, form({ ...GODADDY, host: "not a host", fromEmail: "nope" }));
    expect(r.ok).toBe(false);
    expect(r.errors).toMatchObject({ host: expect.any(String), fromEmail: expect.any(String) });
    expect(savePlatformSmtpSettings).not.toHaveBeenCalled();
  });

  it("reports a failed test as failed, never as sent", async () => {
    sendPlatformSmtpTest.mockResolvedValueOnce({ ok: false, error: "535 authentication failed" });
    const r = await testPlatformSmtpAction(idle, form({ to: "" }));
    expect(r).toEqual({ ok: false, message: "The test failed: 535 authentication failed" });
    expect(sendPlatformSmtpTest).toHaveBeenCalledWith("admin-1", "admin@wonderapps.example");
  });

  it("sends the test to the address typed in, or refuses one that isn't an address", async () => {
    const r = await testPlatformSmtpAction(idle, form({ to: " kunal@example.com " }));
    expect(r).toEqual({ ok: true, message: "Test e-mail sent to kunal@example.com. Check that it arrived." });
    expect(sendPlatformSmtpTest).toHaveBeenCalledWith("admin-1", "kunal@example.com");

    sendPlatformSmtpTest.mockClear();
    const bad = await testPlatformSmtpAction(idle, form({ to: "not an address" }));
    expect(bad.ok).toBe(false);
    expect(sendPlatformSmtpTest).not.toHaveBeenCalled();
  });
});
