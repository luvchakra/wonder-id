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
  it("sign-up: one email whose link goes straight to WonderID's callback with the token hash, as a button", () => {
    const [email, ...rest] = buildAuthEmails(payload("signup"), SUPABASE)!;
    expect(rest).toHaveLength(0);
    expect(email.to).toBe("a@example.com");
    expect(email.subject).toMatch(/^Confirm your WonderID email address · \d{1,2} \w{3}, \d\d:\d\d:\d\d UTC$/);
    const link = "https://id.wonderapps.biz/auth/callback?token_hash=pkce_abc&type=signup";
    expect(email.text).toContain(link);
    expect(email.action).toEqual({ label: "Confirm email address", url: link });
  });

  it("keeps the reset page in the callback link", () => {
    const [email] = buildAuthEmails(payload("recovery", { redirect_to: "https://acme.id.wonderapps.biz/auth/callback?next=/update-password" }), SUPABASE)!;
    expect(email.action?.url).toBe("https://acme.id.wonderapps.biz/auth/callback?next=%2Fupdate-password&token_hash=pkce_abc&type=recovery");
  });

  it("falls back to Supabase's verify link without a usable redirect address", () => {
    const [none] = buildAuthEmails(payload("signup", { redirect_to: undefined }), SUPABASE)!;
    expect(none.text).toContain("https://ref.supabase.co/auth/v1/verify?token=pkce_abc&type=signup");
    const [plain] = buildAuthEmails(payload("signup", { redirect_to: "http://evil.example/cb" }), SUPABASE)!;
    expect(plain.text).toContain("https://ref.supabase.co/auth/v1/verify?token=pkce_abc&type=signup&redirect_to=http%3A%2F%2Fevil.example%2Fcb");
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
    expect(emails[0].text).toContain("token_hash=hash_for_current");
    expect(emails[1].text).toContain("token_hash=hash_for_new");
    expect(emails[1].text).not.toContain("654321"); // no code: there is no page to type one into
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

describe("magic links", () => {
  it("keep Supabase's verify link, since the callback takes a magic-link token only as the hand-off", () => {
    const [email] = buildAuthEmails(payload("magiclink"), SUPABASE)!;
    expect(email.action?.url).toMatch(/^https:\/\/ref\.supabase\.co\/auth\/v1\/verify\?token=pkce_abc&type=magiclink/);
  });
});

describe("HUB-35: no two account emails share a subject", () => {
  it("names the product and stamps the time to the second", async () => {
    const { stampedSubject } = await import("./emailHook");
    expect(stampedSubject("Reset your WonderID password", new Date("2026-12-26T07:05:09Z"))).toBe("Reset your WonderID password · 26 Dec, 07:05:09 UTC");
    const a = buildAuthEmails(payload("recovery"), SUPABASE, new Date("2026-12-26T07:05:09Z"))![0].subject;
    const b = buildAuthEmails(payload("recovery"), SUPABASE, new Date("2026-12-26T07:05:10Z"))![0].subject;
    expect(a).not.toBe(b);
    for (const type of ["signup", "recovery", "invite", "magiclink", "email", "reauthentication", "password_changed_notification"]) {
      expect(buildAuthEmails(payload(type), SUPABASE)![0].subject).toMatch(/WonderID.* · .* UTC$/);
    }
  });
});
