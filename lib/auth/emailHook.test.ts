// @vitest-environment node
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildAuthEmails, verifyHookSignature, type EmailHookPayload } from "./emailHook";

const KEY = Buffer.from("a-test-signing-key-of-some-length").toString("base64");
const SECRET = `v1,whsec_${KEY}`;
const NOW = 1_800_000_000_000;

function sign(body: string, id = "msg_1", ts = Math.floor(NOW / 1000), key = KEY) {
  const sig = createHmac("sha256", Buffer.from(key, "base64")).update(`${id}.${ts}.${body}`).digest("base64");
  const h = new Map([["webhook-id", id], ["webhook-timestamp", String(ts)], ["webhook-signature", `v1,${sig}`]]);
  return { get: (k: string) => h.get(k) ?? null };
}

describe("verifyHookSignature", () => {
  const body = JSON.stringify({ user: { email: "a@example.com" } });

  it("accepts a correctly signed, fresh request", () => {
    expect(verifyHookSignature(body, sign(body), SECRET, NOW)).toBe(true);
  });

  it("refuses a body changed after signing", () => {
    expect(verifyHookSignature(body + " ", sign(body), SECRET, NOW)).toBe(false);
  });

  it("refuses a signature made with another key", () => {
    const other = Buffer.from("someone-elses-key").toString("base64");
    expect(verifyHookSignature(body, sign(body, "msg_1", Math.floor(NOW / 1000), other), SECRET, NOW)).toBe(false);
  });

  it("refuses a request older than five minutes (replay)", () => {
    expect(verifyHookSignature(body, sign(body, "msg_1", Math.floor(NOW / 1000) - 301), SECRET, NOW)).toBe(false);
  });

  it("refuses missing headers or an empty secret", () => {
    expect(verifyHookSignature(body, { get: () => null }, SECRET, NOW)).toBe(false);
    expect(verifyHookSignature(body, sign(body), "", NOW)).toBe(false);
  });

  it("accepts either of two secrets during rotation", () => {
    const old = Buffer.from("previous-key").toString("base64");
    expect(verifyHookSignature(body, sign(body), `v1,whsec_${old}|${SECRET}`, NOW)).toBe(true);
  });
});

const SUPABASE = "https://ref.supabase.co";
const payload = (type: string, extra: Partial<EmailHookPayload["email_data"]> = {}, user: EmailHookPayload["user"] = { email: "a@example.com" }): EmailHookPayload => ({
  user,
  email_data: { email_action_type: type, token: "123456", token_hash: "pkce_abc", redirect_to: "https://id.wonderapps.biz/auth/callback", ...extra },
});

describe("buildAuthEmails", () => {
  it("sign-up: one email to the user with Supabase's verify link back to the callback", () => {
    const [email, ...rest] = buildAuthEmails(payload("signup"), SUPABASE)!;
    expect(rest).toHaveLength(0);
    expect(email.to).toBe("a@example.com");
    expect(email.subject).toBe("Confirm your email address");
    expect(email.text).toContain(
      "https://ref.supabase.co/auth/v1/verify?token=pkce_abc&type=signup&redirect_to=https%3A%2F%2Fid.wonderapps.biz%2Fauth%2Fcallback",
    );
  });

  it("recovery: a reset link of type recovery", () => {
    const [email] = buildAuthEmails(payload("recovery"), SUPABASE)!;
    expect(email.subject).toMatch(/Reset your WonderID password/);
    expect(email.text).toContain("type=recovery");
  });

  it("email change with secure change on: two emails, with Supabase's reversed hash fields", () => {
    const emails = buildAuthEmails(
      payload("email_change", { token_hash: "hash_for_new", token_hash_new: "hash_for_current", token_new: "654321" }, { email: "old@example.com", new_email: "new@example.com" }),
      SUPABASE,
    )!;
    expect(emails.map((e) => e.to)).toEqual(["old@example.com", "new@example.com"]);
    expect(emails[0].text).toContain("token=hash_for_current");
    expect(emails[1].text).toContain("token=hash_for_new");
    expect(emails[1].text).toContain("654321");
  });

  it("email change with secure change off: one email to the new address", () => {
    const emails = buildAuthEmails(payload("email_change", { token_hash: "hash_for_new", token_hash_new: "" }, { email: "old@example.com", new_email: "new@example.com" }), SUPABASE)!;
    expect(emails.map((e) => e.to)).toEqual(["new@example.com"]);
  });

  it("a security notification is sent as a plain notice", () => {
    const [email] = buildAuthEmails(payload("password_changed_notification"), SUPABASE)!;
    expect(email.text).toMatch(/password .* was changed/);
  });

  it("an unknown type returns null so the route refuses it instead of claiming a send", () => {
    expect(buildAuthEmails(payload("something_new"), SUPABASE)).toBeNull();
  });
});

describe("auth emails are plain text (no Gmail 'Show images' prompt)", () => {
  it("no built email contains HTML", () => {
    for (const type of ["signup", "recovery", "invite", "magiclink", "email", "reauthentication", "password_changed_notification"]) {
      for (const email of buildAuthEmails(payload(type), SUPABASE)!) expect(email.text).not.toMatch(/<[a-z][^>]*>/i);
    }
  });
});
