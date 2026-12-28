// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));
const upsertMock = vi.fn();
let unreachable = false;
vi.mock("@/lib/db/supabaseServer", () => ({
  supabaseServiceRole: () => {
    if (unreachable) throw new Error("network");
    return { from: (table: string) => ({ upsert: (row: unknown) => upsertMock(table, row) }) };
  },
}));

const { SIGNUP_TICKET_MINUTES, isSignupHookFailure, issueSignupTicket, signupEmailHash } = await import("./signupTicket");

describe("signupEmailHash", () => {
  it("is the SHA-256 hex of the trimmed, lower-cased address (the hook computes the same)", () => {
    // echo -n "ada@example.com" | sha256sum
    expect(signupEmailHash("  Ada@Example.COM ")).toBe("b5fc85e55755f9e0d030a10ab4429b6b2944855f9a0d60077fe832becbc41d72");
  });
});

describe("issueSignupTicket", () => {
  beforeEach(() => upsertMock.mockReset());

  it("stores only the hash, valid for ten minutes", async () => {
    upsertMock.mockResolvedValue({ error: null });
    const now = Date.UTC(2026, 11, 28, 9, 0, 0);
    expect(await issueSignupTicket("ada@example.com", now)).toBe(true);
    expect(upsertMock).toHaveBeenCalledWith("auth_signup_tickets", {
      email_hash: signupEmailHash("ada@example.com"),
      expires_at: new Date(now + SIGNUP_TICKET_MINUTES * 60_000).toISOString(),
    });
    expect(JSON.stringify(upsertMock.mock.calls[0])).not.toContain("ada@");
  });

  it("never throws: a missing table or a failed write only logs", async () => {
    upsertMock.mockResolvedValue({ error: { code: "42P01" } });
    expect(await issueSignupTicket("ada@example.com")).toBe(false);
    unreachable = true;
    expect(await issueSignupTicket("ada@example.com")).toBe(false);
    unreachable = false;
  });
});

describe("isSignupHookFailure", () => {
  it("tells a failing hook from its refusal", () => {
    expect(isSignupHookFailure({ message: "Error running hook: before-user-created", status: 500 })).toBe(true);
    expect(isSignupHookFailure({ message: "Create your account on the WonderID sign-up page.", status: 403 })).toBe(false);
    expect(isSignupHookFailure({ message: "Signups not allowed for this instance", status: 422 })).toBe(false);
  });
});
