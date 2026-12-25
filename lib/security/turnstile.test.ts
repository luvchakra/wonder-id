// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { turnstileEnabled, verifyTurnstile } = await import("./turnstile");

describe("Turnstile (ID-27)", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
    process.env.TURNSTILE_SECRET_KEY = "secret";
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "site";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.TURNSTILE_SECRET_KEY;
    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  });

  it("is on only when both keys are set", () => {
    expect(turnstileEnabled()).toBe(true);
    delete process.env.TURNSTILE_SECRET_KEY;
    expect(turnstileEnabled()).toBe(false);
  });

  it("accepts a token Cloudflare confirms, sending the secret only to Cloudflare", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    await expect(verifyTurnstile("tok", "203.0.113.5")).resolves.toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    const body = init.body as URLSearchParams;
    expect(body.get("secret")).toBe("secret");
    expect(body.get("response")).toBe("tok");
    expect(body.get("remoteip")).toBe("203.0.113.5");
  });

  it("fails closed: no token, a refusal, an HTTP error or no answer", async () => {
    await expect(verifyTurnstile(undefined)).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ success: false }) });
    await expect(verifyTurnstile("tok")).resolves.toBe(false);
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({}) });
    await expect(verifyTurnstile("tok")).resolves.toBe(false);
    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    await expect(verifyTurnstile("tok")).resolves.toBe(false);
  });
});
