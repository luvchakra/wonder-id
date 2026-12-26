// @vitest-environment node
import { describe, expect, it } from "vitest";
import { handoffMatches, isHandoffNonce, newHandoffNonce, requestBase } from "./sessionHandoff";

describe("session hand-off nonce", () => {
  it("makes well-formed, distinct nonces", () => {
    const a = newHandoffNonce();
    const b = newHandoffNonce();
    expect(isHandoffNonce(a)).toBe(true);
    expect(a).not.toBe(b);
  });

  it("matches only the same nonce", () => {
    const n = newHandoffNonce();
    expect(handoffMatches(n, n)).toBe(true);
    expect(handoffMatches(n, newHandoffNonce())).toBe(false);
  });

  it("refuses a missing cookie or parameter (a link opened in another browser)", () => {
    const n = newHandoffNonce();
    expect(handoffMatches(undefined, n)).toBe(false);
    expect(handoffMatches(n, null)).toBe(false);
    expect(handoffMatches(null, null)).toBe(false);
  });

  it("refuses malformed values even when equal", () => {
    expect(handoffMatches("short", "short")).toBe(false);
    expect(handoffMatches("x".repeat(40) + "/", "x".repeat(40) + "/")).toBe(false);
  });
});

describe("requestBase", () => {
  const req = (headers: Record<string, string>) => ({ url: "http://localhost:3000/auth/callback", headers: new Headers(headers), nextUrl: { protocol: "http:" } });
  it("uses the address the browser asked for", () => {
    expect(requestBase(req({ host: "acme.id.wonderapps.biz", "x-forwarded-proto": "https" }))).toBe("https://acme.id.wonderapps.biz");
    expect(requestBase(req({ host: "acme.localhost:3100" }))).toBe("http://acme.localhost:3100");
  });
  it("ignores an unknown forwarded scheme", () => {
    expect(requestBase(req({ host: "a.localhost", "x-forwarded-proto": "javascript" }))).toBe("http://a.localhost");
  });
});
