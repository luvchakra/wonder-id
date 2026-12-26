// @vitest-environment node
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

const mockGetResendApiKey = vi.fn();
const mockGetResendFromEmail = vi.fn();
const mockGetPlatformSmtp = vi.fn();
vi.mock("./platformSmtp", () => ({ resolvePlatformSmtp: async () => mockGetPlatformSmtp() ?? null }));
vi.mock("@/lib/db/env", () => ({
  getResendApiKey: () => mockGetResendApiKey(),
  getResendFromEmail: () => mockGetResendFromEmail(),
}));

let memberships: { user_id: string }[] = [];
let users: { id: string; email: string }[] = [];
let preferences: { user_id: string; email_enabled: boolean }[] = [];

function makeFrom(table: string) {
  if (table === "tenant_memberships") {
    return {
      select: () => ({
        eq: () => ({
          eq: async () => ({ data: memberships, error: null }),
        }),
      }),
    };
  }
  if (table === "users") {
    return {
      select: () => ({
        in: async () => ({ data: users, error: null }),
      }),
    };
  }
  if (table === "notification_preferences") {
    return {
      select: () => ({
        eq: () => ({
          eq: () => ({
            in: async () => ({ data: preferences, error: null }),
          }),
        }),
      }),
    };
  }
  throw new Error(`Unexpected table ${table}`);
}

vi.mock("@/lib/db/supabaseServer", () => ({
  supabaseServiceRole: () => ({ from: (table: string) => makeFrom(table) }),
}));

const mockResolveTenantSmtp = vi.fn();
vi.mock("./smtpSettings", () => ({ resolveTenantSmtp: (tenantId: string) => mockResolveTenantSmtp(tenantId) }));
const mockSendSmtpMail = vi.fn();
vi.mock("@/modules/integrations/service", () => ({ sendSmtpMail: (...args: unknown[]) => mockSendSmtpMail(...args) }));

import { emailDeliveryConfigured, sendNotificationEmail, sendPlatformEmail, sendTenantEmail, tenantEmailSender } from "./email";

describe("sendNotificationEmail — OPERATIONS-P0-02.1 (Resend)", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveTenantSmtp.mockResolvedValue(null);
    memberships = [];
    users = [];
    preferences = [];
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("is a silent no-op when Resend is not configured (no key/from email)", async () => {
    mockGetResendApiKey.mockReturnValue(null);
    mockGetResendFromEmail.mockReturnValue(null);
    const fetchMock = vi.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    await sendNotificationEmail({
      tenantId: "tenant-1",
      userId: "user-1",
      type: "critical_finding",
      title: "Critical finding",
      body: "Something happened",
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends to the targeted user when userId is set", async () => {
    mockGetResendApiKey.mockReturnValue("re_test_key");
    mockGetResendFromEmail.mockReturnValue("notifications@wonderagent.example");
    users = [{ id: "user-1", email: "user1@example.com" }];
    preferences = [];
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    global.fetch = fetchMock as unknown as typeof fetch;

    await sendNotificationEmail({
      tenantId: "tenant-1",
      userId: "user-1",
      type: "certification_overdue",
      title: "Overdue",
      body: "Body text",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers.Authorization).toBe("Bearer re_test_key");
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      from: "notifications@wonderagent.example",
      to: "user1@example.com",
      subject: "Overdue",
      text: "Body text\n\nSign in to WonderID to see it and act on it.\n\nWonderID",
    });
    // ID-33: the logo travels inside the e-mail, referenced by cid:, never fetched.
    expect(body.html).toContain('src="cid:brand-logo"');
    expect(body.html).toContain("Body text");
    expect(body.attachments).toEqual([expect.objectContaining({ content_id: "brand-logo", content_type: "image/png", filename: "logo.png" })]);
    expect(Buffer.from(body.attachments[0].content, "base64").subarray(1, 4).toString("ascii")).toBe("PNG");
  });

  it("broadcasts to every active tenant member when userId is unset", async () => {
    mockGetResendApiKey.mockReturnValue("re_test_key");
    mockGetResendFromEmail.mockReturnValue("notifications@wonderagent.example");
    memberships = [{ user_id: "user-1" }, { user_id: "user-2" }];
    users = [
      { id: "user-1", email: "user1@example.com" },
      { id: "user-2", email: "user2@example.com" },
    ];
    preferences = [];
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    global.fetch = fetchMock as unknown as typeof fetch;

    await sendNotificationEmail({
      tenantId: "tenant-1",
      type: "rogue_agent",
      title: "Rogue agent",
      body: "Body text",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const recipients = fetchMock.mock.calls.map((c) => JSON.parse(c[1].body).to).sort();
    expect(recipients).toEqual(["user1@example.com", "user2@example.com"]);
  });

  it("excludes a recipient whose preference row has email_enabled: false", async () => {
    mockGetResendApiKey.mockReturnValue("re_test_key");
    mockGetResendFromEmail.mockReturnValue("notifications@wonderagent.example");
    memberships = [{ user_id: "user-1" }, { user_id: "user-2" }];
    users = [
      { id: "user-1", email: "user1@example.com" },
      { id: "user-2", email: "user2@example.com" },
    ];
    preferences = [{ user_id: "user-2", email_enabled: false }];
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    global.fetch = fetchMock as unknown as typeof fetch;

    await sendNotificationEmail({
      tenantId: "tenant-1",
      type: "integration_failure",
      title: "Sync failed",
      body: "Body text",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).to).toBe("user1@example.com");
  });

  it("never throws when Resend returns a non-OK response", async () => {
    mockGetResendApiKey.mockReturnValue("re_test_key");
    mockGetResendFromEmail.mockReturnValue("notifications@wonderagent.example");
    users = [{ id: "user-1", email: "user1@example.com" }];
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 422, text: async () => "invalid from address" }) as unknown as typeof fetch;

    await expect(
      sendNotificationEmail({ tenantId: "tenant-1", userId: "user-1", type: "critical_finding", title: "x", body: "y" }),
    ).resolves.toBeUndefined();
  });

  it("never throws when fetch itself rejects", async () => {
    mockGetResendApiKey.mockReturnValue("re_test_key");
    mockGetResendFromEmail.mockReturnValue("notifications@wonderagent.example");
    users = [{ id: "user-1", email: "user1@example.com" }];
    global.fetch = vi.fn().mockRejectedValue(new Error("network down")) as unknown as typeof fetch;

    await expect(
      sendNotificationEmail({ tenantId: "tenant-1", userId: "user-1", type: "critical_finding", title: "x", body: "y" }),
    ).resolves.toBeUndefined();
  });

  it("sends through the organization's own mail server when one is set up, not Resend", async () => {
    mockGetResendApiKey.mockReturnValue("re_test_key");
    mockGetResendFromEmail.mockReturnValue("notifications@wonderagent.example");
    const server = { host: "smtp.example.com", port: 465, security: "ssl", username: "u", password: "p" };
    mockResolveTenantSmtp.mockResolvedValue({ server, from: '"Acme" <it@acme.example>' });
    mockSendSmtpMail.mockResolvedValue(undefined);
    users = [{ id: "user-1", email: "user1@example.com" }];
    const fetchMock = vi.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    await sendNotificationEmail({ tenantId: "tenant-1", userId: "user-1", type: "critical_finding", title: "T", body: "B" });

    expect(mockResolveTenantSmtp).toHaveBeenCalledWith("tenant-1");
    expect(mockSendSmtpMail).toHaveBeenCalledWith(
      server,
      expect.objectContaining({ from: '"Acme" <it@acme.example>', to: "user1@example.com", subject: "T", text: expect.stringMatching(/^B\n\nSign in to WonderID to see it/), html: expect.stringContaining("cid:brand-logo"), inline: [expect.objectContaining({ cid: "brand-logo", contentType: "image/png" })] }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sendTenantEmail reports a failed SMTP send as not sent, without throwing", async () => {
    mockResolveTenantSmtp.mockResolvedValue({ server: { host: "smtp.example.com", port: 587, security: "starttls", username: null, password: null }, from: "it@acme.example" });
    mockSendSmtpMail.mockRejectedValue(new Error("535 authentication failed"));

    await expect(sendTenantEmail("tenant-1", { to: "a@b.example", subject: "s", text: "t" })).resolves.toBe(false);
  });

  it("sendTenantEmail is not sent, without an error, when nothing is configured", async () => {
    mockGetResendApiKey.mockReturnValue(null);
    mockGetResendFromEmail.mockReturnValue(null);

    await expect(sendTenantEmail("tenant-1", { to: "a@b.example", subject: "s", text: "t" })).resolves.toBe(false);
    expect(mockSendSmtpMail).not.toHaveBeenCalled();
  });

  it("tenantEmailSender is null when nothing is configured, so a caller can skip preparing the message", async () => {
    mockGetResendApiKey.mockReturnValue(null);
    mockGetResendFromEmail.mockReturnValue(null);
    await expect(tenantEmailSender("tenant-1")).resolves.toBeNull();

    mockResolveTenantSmtp.mockResolvedValue({ server: { host: "smtp.example.com", port: 587, security: "starttls", username: null, password: null }, from: "it@acme.example" });
    mockSendSmtpMail.mockResolvedValue(undefined);
    const send = await tenantEmailSender("tenant-1");
    await expect(send!({ to: "a@b.example", subject: "s", text: "t" })).resolves.toBe(true);
  });

  it("emailDeliveryConfigured is false with neither a mail server nor the provider, true with either", async () => {
    mockResolveTenantSmtp.mockResolvedValue(null);
    mockGetResendApiKey.mockReturnValue(null);
    mockGetResendFromEmail.mockReturnValue(null);
    await expect(emailDeliveryConfigured("tenant-1")).resolves.toBe(false);

    mockGetResendApiKey.mockReturnValue("re_test");
    await expect(emailDeliveryConfigured("tenant-1")).resolves.toBe(false); // a key without a sender is not enough

    mockGetResendFromEmail.mockReturnValue("WonderID <no-reply@id.example>");
    await expect(emailDeliveryConfigured("tenant-1")).resolves.toBe(true);

    mockGetResendApiKey.mockReturnValue(null);
    mockResolveTenantSmtp.mockResolvedValue({ server: { host: "smtp.example.com", port: 587, security: "starttls", username: null, password: null }, from: "it@acme.example" });
    await expect(emailDeliveryConfigured("tenant-1")).resolves.toBe(true);
  });

  it("emailDeliveryConfigured is false, not an error, when the mail server setting can't be read", async () => {
    mockResolveTenantSmtp.mockRejectedValue(new Error("db down"));
    mockGetResendApiKey.mockReturnValue("re_test");
    mockGetResendFromEmail.mockReturnValue("x@y.example");
    await expect(emailDeliveryConfigured("tenant-1")).resolves.toBe(false);
  });

  it("uses WonderID's own mail server when the organization has none, ahead of the provider", async () => {
    mockResolveTenantSmtp.mockResolvedValue(null);
    mockGetResendApiKey.mockReturnValue("re_test");
    mockGetResendFromEmail.mockReturnValue("x@y.example");
    mockGetPlatformSmtp.mockReturnValue({ server: { host: "smtpout.secureserver.net", port: 465, security: "ssl", username: "no-reply@id.example", password: "pw" }, from: "WonderID <no-reply@id.example>" });
    mockSendSmtpMail.mockResolvedValue(undefined);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(sendTenantEmail("tenant-1", { to: "a@b.example", subject: "s", text: "t" })).resolves.toBe(true);
    expect(mockSendSmtpMail).toHaveBeenCalledWith(
      { host: "smtpout.secureserver.net", port: 465, security: "ssl", username: "no-reply@id.example", password: "pw" },
      expect.objectContaining({ from: "WonderID <no-reply@id.example>", to: "a@b.example", subject: "s", text: "t", html: expect.stringContaining("cid:brand-logo") }),
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    await expect(emailDeliveryConfigured("tenant-1")).resolves.toBe(true);
    fetchSpy.mockRestore();
    mockGetPlatformSmtp.mockReturnValue(null);
  });

  it("the organization's own mail server still wins over WonderID's", async () => {
    mockResolveTenantSmtp.mockResolvedValue({ server: { host: "smtp.acme.example", port: 587, security: "starttls", username: null, password: null }, from: "it@acme.example" });
    mockGetPlatformSmtp.mockReturnValue({ server: { host: "smtpout.secureserver.net", port: 465, security: "ssl", username: "u", password: "p" }, from: "f@id.example" });
    mockSendSmtpMail.mockResolvedValue(undefined);
    await sendTenantEmail("tenant-1", { to: "a@b.example", subject: "s", text: "t" });
    expect(mockSendSmtpMail).toHaveBeenCalledWith(expect.objectContaining({ host: "smtp.acme.example" }), expect.objectContaining({ from: "it@acme.example" }));
    mockGetPlatformSmtp.mockReturnValue(null);
  });

  it("sendPlatformEmail ignores the organization's server and reports not_configured or failed truthfully", async () => {
    mockResolveTenantSmtp.mockResolvedValue({ server: { host: "smtp.acme.example", port: 587, security: "starttls", username: null, password: null }, from: "it@acme.example" });
    mockGetResendApiKey.mockReturnValue(null);
    mockGetResendFromEmail.mockReturnValue(null);
    mockGetPlatformSmtp.mockReturnValue(null);
    await expect(sendPlatformEmail({ to: "a@b.example", subject: "s", text: "t" })).resolves.toEqual({ ok: false, reason: "not_configured" });
    expect(mockSendSmtpMail).not.toHaveBeenCalled();

    mockGetPlatformSmtp.mockReturnValue({ server: { host: "smtpout.secureserver.net", port: 465, security: "ssl", username: "u", password: "p" }, from: "f@id.example" });
    mockSendSmtpMail.mockResolvedValue(undefined);
    await expect(sendPlatformEmail({ to: "a@b.example", subject: "s", text: "t" })).resolves.toEqual({ ok: true });
    expect(mockSendSmtpMail).toHaveBeenCalledWith(expect.objectContaining({ host: "smtpout.secureserver.net" }), expect.objectContaining({ from: "f@id.example" }));

    mockSendSmtpMail.mockRejectedValue(new Error("535 auth failed"));
    await expect(sendPlatformEmail({ to: "a@b.example", subject: "s", text: "t" })).resolves.toEqual({ ok: false, reason: "failed" });
    mockGetPlatformSmtp.mockReturnValue(null);
  });
});
