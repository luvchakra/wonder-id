// @vitest-environment node
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

const mockRpc = vi.fn();
const mockSend = vi.fn();
let admins: { user_id: string }[] = [];
let users: { email: string | null }[] = [];

vi.mock("@/lib/db/supabaseServer", () => ({
  supabaseServiceRole: () => ({
    rpc: (...args: unknown[]) => mockRpc(...args),
    from: (table: string) => {
      if (table === "platform_admins") return { select: async () => ({ data: admins, error: null }) };
      if (table === "users") return { select: () => ({ in: async () => ({ data: users, error: null }) }) };
      throw new Error(`Unexpected table ${table}`);
    },
  }),
}));
let mailConfigured = true;
vi.mock("./email", () => ({ sendPlatformEmail: (...args: unknown[]) => mockSend(...args), platformEmailConfigured: async () => mailConfigured }));

import { claimInMemory, crashAlertEmail, crashFingerprint, jobFailureEmail, reportCrash, reportJobFailures, topFrame } from "./crashAlerts";

function crash(message: string, name = "TypeError"): Error {
  const err = new Error(message);
  err.name = name;
  err.stack = `${name}: ${message}\n    at loadRequest (/var/task/.next/server/chunks/412.js:1:2345)\n    at next (/var/task/node_modules/next/dist/server.js:9:9)`;
  return err;
}

describe("crash alerts by email", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "abcdef1234567");
    admins = [{ user_id: "u1" }];
    users = [{ email: "owner@example.com" }];
    mockRpc.mockReset().mockResolvedValue({ data: [{ alert: true, occurrences: 1 }], error: null });
    mockSend.mockReset().mockResolvedValue({ ok: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("emails the platform administrators about a production crash, through WonderID's mail sender", async () => {
    await reportCrash(crash("boom"), { routePath: "/access/requests/[id]", routeType: "render", method: "GET" });
    expect(mockRpc).toHaveBeenCalledWith("claim_crash_alert", expect.objectContaining({ p_error_name: "TypeError", p_route_path: "/access/requests/[id]", p_window_minutes: 1440 }));
    expect(mockSend).toHaveBeenCalledTimes(1);
    const message = mockSend.mock.calls[0][0];
    expect(message.to).toBe("owner@example.com");
    expect(message.subject).toBe("WonderID error: TypeError on /access/requests/[id]");
    expect(message.text).toContain("Thrown at: .next/server/chunks/412.js:1");
    expect(message.text).toContain("Deployment commit: abcdef1");
  });

  it("sends nothing for a crash already emailed in the last day", async () => {
    mockRpc.mockResolvedValue({ data: [{ alert: false, occurrences: 7 }], error: null });
    await reportCrash(crash("boom"), { routePath: "/x" });
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("never puts the error message, ids or emails in the email", () => {
    const err = crash("duplicate key (email)=(jane@acme.com) for tenant 3f1c2a9e-1111-4222-8333-444455556666");
    const { subject, text } = crashAlertEmail(err, { routePath: "/identities/[id]" }, 1);
    for (const part of [subject, text]) {
      expect(part).not.toContain("jane@acme.com");
      expect(part).not.toContain("3f1c2a9e");
      expect(part).not.toContain("duplicate key");
    }
  });

  it("only alerts in production", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    await reportCrash(crash("boom"));
    expect(mockRpc).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("ignores a deliberate 4xx error", async () => {
    const err = Object.assign(new Error("FORBIDDEN"), { status: 403 });
    await reportCrash(err);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("still alerts, once, when the crash record can't be reached", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: "relation does not exist" } });
    const err = crash("unique-fallback-case");
    await reportCrash(err, { routePath: "/a" });
    await reportCrash(err, { routePath: "/a" });
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it("never throws, even when sending fails", async () => {
    mockSend.mockRejectedValue(new Error("smtp down"));
    await expect(reportCrash(crash("boom"))).resolves.toBeUndefined();
  });

  it("sends nothing and logs when there is no platform administrator", async () => {
    admins = [];
    await reportCrash(crash("boom"));
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("treats the same bug on different records as one crash, and different bugs as different", () => {
    const a = crashFingerprint(crash("Request 41 not found for 3f1c2a9e-1111-4222-8333-444455556666"));
    const b = crashFingerprint(crash("Request 99 not found for 0a0b0c0d-1111-4222-8333-444455556666"));
    const c = crashFingerprint(crash("Cannot read properties of undefined"));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("in memory, alerts again only after the window", () => {
    const t0 = 1_000_000;
    expect(claimInMemory("fp-window", t0).alert).toBe(true);
    expect(claimInMemory("fp-window", t0 + 60_000).alert).toBe(false);
    expect(claimInMemory("fp-window", t0 + 25 * 60 * 60_000)).toEqual({ alert: true, occurrences: 3 });
  });

  it("reads only the file and line of the first stack frame", () => {
    expect(topFrame("Error: x\n    at fn (/var/task/.next/server/app/page.js:12:34)")).toBe(".next/server/app/page.js:12");
    expect(topFrame("Error: x")).toBeNull();
  });
});

describe("scheduled job failure alerts", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    admins = [{ user_id: "u1" }];
    users = [{ email: "owner@example.com" }];
    mockRpc.mockReset().mockResolvedValue({ data: [{ alert: true, occurrences: 1 }], error: null });
    mockSend.mockReset().mockResolvedValue({ ok: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("emails the platform administrators the job's name and failure counts", async () => {
    await reportJobFailures("connector-syncs", { "syncs that failed": 2, "syncs that could not start": 0 });
    expect(mockRpc).toHaveBeenCalledWith("claim_crash_alert", expect.objectContaining({ p_error_name: "JobFailure", p_route_path: "/api/cron/connector-syncs" }));
    const message = mockSend.mock.calls[0][0];
    expect(message.to).toBe("owner@example.com");
    expect(message.subject).toBe("WonderID job failed: connector-syncs");
    expect(message.text).toContain("syncs that failed: 2 failed");
    expect(message.text).not.toContain("could not start");
  });

  it("sends nothing when the job had no failures", async () => {
    await reportJobFailures("privacy", { "organizations not processed": 0 });
    expect(mockRpc).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("sends nothing for a job already reported in the last day", async () => {
    mockRpc.mockResolvedValue({ data: [{ alert: false, occurrences: 3 }], error: null });
    await reportJobFailures("privacy", { "organizations not processed": 1 });
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("uses one record per job, whatever the counts", async () => {
    await reportJobFailures("privacy", { a: 1 });
    await reportJobFailures("privacy", { a: 5, b: 2 });
    await reportJobFailures("identity-lifecycle", { a: 1 });
    const [first, second, third] = mockRpc.mock.calls.map((c) => (c[1] as { p_fingerprint: string }).p_fingerprint);
    expect(first).toBe(second);
    expect(first).not.toBe(third);
  });

  it("only alerts in production, and never throws", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    await reportJobFailures("privacy", { a: 1 });
    expect(mockRpc).not.toHaveBeenCalled();
    vi.stubEnv("VERCEL_ENV", "production");
    mockSend.mockRejectedValue(new Error("smtp down"));
    await expect(reportJobFailures("privacy", { a: 1 })).resolves.toBeUndefined();
  });

  it("names a crashed job as a failed job", () => {
    expect(crashAlertEmail(crash("boom"), { routePath: "/api/cron/privacy" }, 1).subject).toBe("WonderID job failed: privacy (TypeError)");
  });

  it("holds only counts", () => {
    const { text } = jobFailureEmail("privacy", { "organizations not processed": 1 }, 1);
    expect(text).toContain("organizations not processed: 1 failed");
  });
});

describe("crash alerts follow the WonderApps portal", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("PORTAL_EMAIL_KEY", "k".repeat(43));
    admins = [{ user_id: "u1" }];
    users = [{ email: "owner@example.com" }];
    mockRpc.mockReset().mockResolvedValue({ data: [{ alert: true, occurrences: 1 }], error: null });
    mockSend.mockReset().mockResolvedValue({ ok: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("emails the address set in the portal instead of the administrators'", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, to: ["portal@example.com"] }) })));
    await reportCrash(new Error("boom"), { routePath: "/x" });
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockSend.mock.calls[0][0].to).toBe("portal@example.com");
  });

  it("sends nothing when the owner switched the alert off", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, to: [] }) })));
    await reportJobFailures("privacy", { syncs: 1 });
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("falls back to the administrators when the portal is down", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    await reportCrash(new Error("boom"), { routePath: "/x" });
    expect(mockSend.mock.calls[0][0].to).toBe("owner@example.com");
  });
});

describe("alerts without a mail server", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("PORTAL_EMAIL_KEY", "k".repeat(43));
    admins = [{ user_id: "u1" }];
    users = [{ email: "owner@example.com" }];
    mockRpc.mockReset().mockResolvedValue({ data: [{ alert: true, occurrences: 1 }], error: null });
    mockSend.mockReset().mockResolvedValue({ ok: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    mailConfigured = true;
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("neither asks the portal nor sends when no mail server is set up", async () => {
    mailConfigured = false;
    const portal = vi.fn();
    vi.stubGlobal("fetch", portal);
    await reportCrash(new Error("boom"), { routePath: "/x" });
    await reportJobFailures("privacy", { syncs: 1 });
    expect(portal).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("asks the portal once per alert when a mail server is set up", async () => {
    const portal = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, to: ["portal@example.com"] }) }));
    vi.stubGlobal("fetch", portal);
    await reportJobFailures("privacy", { syncs: 1 });
    expect(portal).toHaveBeenCalledTimes(1);
    expect(mockSend).toHaveBeenCalledTimes(1);
  });
});

describe("test alert", () => {
  beforeEach(() => {
    vi.stubEnv("PORTAL_EMAIL_KEY", "k".repeat(43));
    admins = [{ user_id: "u1" }];
    users = [{ email: "owner@example.com" }];
    mockRpc.mockReset();
    mockSend.mockReset().mockResolvedValue({ ok: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    mailConfigured = true;
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("goes to the portal's recipients, is marked as a test, and is not recorded as a crash", async () => {
    const portal = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, to: ["portal@example.com"] }) }));
    vi.stubGlobal("fetch", portal);
    const { sendTestAlert } = await import("./crashAlerts");
    expect(await sendTestAlert()).toEqual({ ok: true, to: ["portal@example.com"] });
    expect(JSON.parse((portal.mock.calls[0] as unknown as [string, { body: string }])[1].body)).toEqual({ send: "job-failure" });
    const message = mockSend.mock.calls[0][0];
    expect(message.to).toBe("portal@example.com");
    expect(message.subject).toBe("[Test] WonderID job failed: test");
    expect(message.text).toContain("This is a test");
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("says why when nothing can be sent", async () => {
    const { sendTestAlert } = await import("./crashAlerts");
    mailConfigured = false;
    expect(await sendTestAlert()).toEqual({ ok: false, reason: "not_configured" });
    mailConfigured = true;
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, to: [] }) })));
    expect(await sendTestAlert()).toEqual({ ok: false, reason: "no_recipient" });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, to: ["a@example.com"] }) })));
    mockSend.mockResolvedValue({ ok: false, reason: "failed" });
    expect(await sendTestAlert()).toEqual({ ok: false, reason: "failed" });
  });
});
