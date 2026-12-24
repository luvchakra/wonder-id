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
vi.mock("./email", () => ({ sendPlatformEmail: (...args: unknown[]) => mockSend(...args) }));

import { claimInMemory, crashAlertEmail, crashFingerprint, reportCrash, topFrame } from "./crashAlerts";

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
