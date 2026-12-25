// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

let stored: Record<string, unknown> | null = null;
let readError: { message: string } | null = null;
const upserts: Record<string, unknown>[] = [];
const audits: Record<string, unknown>[] = [];
const getPlatformSmtp = vi.fn();

vi.mock("react", () => ({ cache: <T,>(fn: T) => fn }));
vi.mock("@/lib/db/env", () => ({ getPlatformSmtp: () => getPlatformSmtp() }));
vi.mock("@/lib/security/encryptSecret", () => ({
  encryptSecret: async (s: string) => `enc(${s})`,
  decryptSecret: async (s: string) => s.replace(/^enc\((.*)\)$/, "$1"),
}));
vi.mock("@/modules/integrations/service", () => ({ sendSmtpMail: vi.fn() }));
vi.mock("@/modules/platform-admin/service", () => ({ writePlatformAudit: async (e: Record<string, unknown>) => void audits.push(e) }));
vi.mock("@/lib/db/supabaseServer", () => ({
  supabaseServiceRole: () => ({
    from: (table: string) => {
      expect(table).toBe("platform_smtp_settings");
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: stored, error: readError }) }) }),
        upsert: async (row: Record<string, unknown>) => {
          upserts.push(row);
          return { error: null };
        },
      };
    },
  }),
}));

import { getPlatformSmtpSettings, resolvePlatformSmtp, savePlatformSmtpSettings } from "./platformSmtp";

const ROW = { host: "smtpout.secureserver.net", port: 465, security: "ssl", username: "no-reply@x.example", encrypted_password: "enc(pw)", from_email: "no-reply@x.example", from_name: "WonderID", last_test_at: null, last_test_ok: null, last_test_error: null, updated_at: "2026-12-24T00:00:00Z" };

beforeEach(() => {
  stored = null;
  readError = null;
  upserts.length = 0;
  audits.length = 0;
  getPlatformSmtp.mockReturnValue(null);
});

describe("WonderID's own mail server", () => {
  it("uses the console's settings, decrypting the password only on the server", async () => {
    stored = ROW;
    getPlatformSmtp.mockReturnValue({ host: "env.example", port: 587, security: "starttls", username: "u", password: "p", from: "e@x.example" });
    await expect(resolvePlatformSmtp()).resolves.toEqual({
      server: { host: "smtpout.secureserver.net", port: 465, security: "ssl", username: "no-reply@x.example", password: "pw" },
      from: '"WonderID" <no-reply@x.example>',
    });
  });

  it("falls back to the environment when nothing is saved or the store is unreadable, and to nothing otherwise", async () => {
    await expect(resolvePlatformSmtp()).resolves.toBeNull();
    getPlatformSmtp.mockReturnValue({ host: "env.example", port: 587, security: "starttls", username: "u", password: "p", from: "e@x.example" });
    readError = { message: "down" };
    await expect(resolvePlatformSmtp()).resolves.toEqual({ server: { host: "env.example", port: 587, security: "starttls", username: "u", password: "p" }, from: "e@x.example" });
  });

  it("stores the password encrypted, never shows it, and never audits it", async () => {
    await savePlatformSmtpSettings("admin-1", { enabled: true, host: "smtpout.secureserver.net", port: 465, security: "ssl", username: "no-reply@x.example", password: "pw", fromEmail: "no-reply@x.example", fromName: null });
    expect(upserts[0]).toMatchObject({ id: true, encrypted_password: "enc(pw)", created_by: "admin-1", updated_by: "admin-1" });
    expect(JSON.stringify(audits)).not.toContain('"pw"');
    expect(audits[0]).toMatchObject({ action: "platform_smtp.saved", result: "success" });

    stored = ROW;
    const view = await getPlatformSmtpSettings();
    expect(view).toMatchObject({ source: "console", hasPassword: true });
    expect(JSON.stringify(view)).not.toContain("enc(pw)");
  });

  it("keeps the stored password when the form leaves it blank", async () => {
    stored = ROW;
    await savePlatformSmtpSettings("admin-1", { enabled: true, host: "smtpout.secureserver.net", port: 465, security: "ssl", username: "no-reply@x.example", password: null, fromEmail: "no-reply@x.example", fromName: null });
    expect(upserts[0]).toMatchObject({ encrypted_password: "enc(pw)" });
    expect(upserts[0]).not.toHaveProperty("created_by");
  });
});
