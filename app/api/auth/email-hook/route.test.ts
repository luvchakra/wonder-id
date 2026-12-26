// @vitest-environment node
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendPlatformEmailMock = vi.fn();
vi.mock("@/modules/operations/service", () => ({ sendPlatformEmail: (...a: unknown[]) => sendPlatformEmailMock(...a) }));
vi.mock("@/lib/db/env", () => ({ getSupabaseUrl: () => "https://ref.supabase.co" }));

const { POST } = await import("./route");

const KEY = Buffer.from("route-test-signing-key").toString("base64");
const body = JSON.stringify({
  user: { email: "new@example.com" },
  email_data: { email_action_type: "signup", token: "123456", token_hash: "pkce_x", redirect_to: "https://id.wonderapps.biz/auth/callback" },
});

function request(raw: string, key = KEY) {
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", Buffer.from(key, "base64")).update(`msg_1.${ts}.${raw}`).digest("base64");
  return new NextRequest("https://id.wonderapps.biz/api/auth/email-hook", {
    method: "POST",
    body: raw,
    headers: { "webhook-id": "msg_1", "webhook-timestamp": String(ts), "webhook-signature": `v1,${sig}` },
  });
}

describe("POST /api/auth/email-hook", () => {
  beforeEach(() => {
    process.env.SEND_EMAIL_HOOK_SECRET = `v1,whsec_${KEY}`;
    sendPlatformEmailMock.mockReset().mockResolvedValue({ ok: true });
  });

  it("sends a signed sign-up email through WonderID's mail server and answers 200", async () => {
    const res = await POST(request(body));
    expect(res.status).toBe(200);
    expect(sendPlatformEmailMock).toHaveBeenCalledWith(expect.objectContaining({ to: "new@example.com", subject: expect.stringMatching(/^Confirm your WonderID email address · /) }));
  });

  it("refuses an unsigned or wrongly signed request and sends nothing", async () => {
    const res = await POST(request(body, Buffer.from("wrong").toString("base64")));
    expect(res.status).toBe(401);
    expect(sendPlatformEmailMock).not.toHaveBeenCalled();
  });

  it("refuses everything while the hook secret is not set", async () => {
    delete process.env.SEND_EMAIL_HOOK_SECRET;
    expect((await POST(request(body))).status).toBe(503);
    expect(sendPlatformEmailMock).not.toHaveBeenCalled();
  });

  it("answers an error when no mail server is set up, so sign-up says the email wasn't sent", async () => {
    sendPlatformEmailMock.mockResolvedValueOnce({ ok: false, reason: "not_configured" });
    const res = await POST(request(body));
    expect(res.status).toBe(503);
    expect((await res.json()).error.message).toMatch(/couldn't send the email/);
  });

  it("answers an error when the send fails", async () => {
    sendPlatformEmailMock.mockResolvedValueOnce({ ok: false, reason: "failed" });
    expect((await POST(request(body))).status).toBe(502);
  });

  it("refuses an email type it doesn't know", async () => {
    const raw = JSON.stringify({ user: { email: "a@example.com" }, email_data: { email_action_type: "brand_new_type" } });
    expect((await POST(request(raw))).status).toBe(400);
    expect(sendPlatformEmailMock).not.toHaveBeenCalled();
  });
});
