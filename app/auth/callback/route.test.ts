// @vitest-environment node
import { describe, expect, it } from "vitest";
import { isSafeRelativeNextPath, isSsoAuthenticated, signInFailureReason } from "./route";

describe("isSafeRelativeNextPath — open-redirect guard for ?next=", () => {
  it("accepts a bare relative path", () => {
    expect(isSafeRelativeNextPath("/update-password")).toBe(true);
  });

  it("accepts a relative path with a query string", () => {
    expect(isSafeRelativeNextPath("/agents?tab=active")).toBe(true);
  });

  it("rejects null/missing", () => {
    expect(isSafeRelativeNextPath(null)).toBe(false);
  });

  it("rejects the empty string", () => {
    expect(isSafeRelativeNextPath("")).toBe(false);
  });

  it("rejects a protocol-relative URL (the classic open-redirect vector)", () => {
    expect(isSafeRelativeNextPath("//evil.example.com")).toBe(false);
    expect(isSafeRelativeNextPath("//evil.example.com/update-password")).toBe(false);
  });

  it("rejects an absolute URL with a scheme", () => {
    expect(isSafeRelativeNextPath("https://evil.example.com")).toBe(false);
    expect(isSafeRelativeNextPath("javascript:alert(1)")).toBe(false);
  });

  it("rejects a path that doesn't start with /", () => {
    expect(isSafeRelativeNextPath("update-password")).toBe(false);
  });

  it("rejects backslash and control-character tricks that browsers read as another site (weekly audit, 28 Dec 2026)", () => {
    for (const bad of ["/\\evil.example", "/\\/evil.example", "\\\\evil.example", "/\t/evil.example", "/\n/evil.example", "/\r//evil.example", "/%5C%5Cevil.example\\x", "/\u0000/evil.example"]) {
      expect(isSafeRelativeNextPath(bad)).toBe(false);
    }
  });

  it("keeps normal in-app addresses working", () => {
    for (const ok of ["/", "/update-password", "/agents?tab=active&page=2", "/help#access-requests", "/access/requests/42", "/search?q=%2F%2Fevil"]) {
      expect(isSafeRelativeNextPath(ok)).toBe(true);
    }
  });
});

describe("signInFailureReason — what /sign-in is told after a failed OAuth/SSO round trip", () => {
  it("reports a cancelled consent screen as cancelled", () => {
    expect(signInFailureReason("access_denied", false)).toBe("oauth_cancelled");
  });

  it("reports any other provider error or a failed code exchange as failed", () => {
    expect(signInFailureReason("server_error", false)).toBe("oauth_failed");
    expect(signInFailureReason(null, true)).toBe("oauth_failed");
  });

  it("adds nothing for a plain visit with no error and no code", () => {
    expect(signInFailureReason(null, false)).toBeNull();
  });

  it("only ever returns fixed codes, never the provider's text", () => {
    expect(signInFailureReason("<script>alert(1)</script>", false)).toBe("oauth_failed");
  });
});

describe("isSsoAuthenticated — SSO JIT provisioning only follows an SSO sign-in", () => {
  const identity = (provider: string) => ({ provider }) as unknown as NonNullable<Parameters<typeof isSsoAuthenticated>[0]["identities"]>[number];

  it("accepts a user whose provider is an SSO connection", () => {
    expect(isSsoAuthenticated({ app_metadata: { provider: "sso:9f1c" }, identities: [identity("sso:9f1c")] })).toBe(true);
    expect(isSsoAuthenticated({ app_metadata: {}, identities: [identity("sso:9f1c")] })).toBe(true);
  });

  it("refuses Google, Microsoft, LinkedIn and email accounts, whatever their email domain", () => {
    for (const provider of ["google", "azure", "linkedin_oidc", "email"]) {
      expect(isSsoAuthenticated({ app_metadata: { provider }, identities: [identity(provider)] })).toBe(false);
    }
  });

  it("refuses a user with no identities", () => {
    expect(isSsoAuthenticated({ app_metadata: {}, identities: undefined })).toBe(false);
  });
});

describe("emailLinkType — which emailed links the callback verifies", () => {
  it("accepts Supabase's email link types only", async () => {
    const { emailLinkType } = await import("./route");
    for (const t of ["signup", "recovery", "invite", "email_change", "email"]) expect(emailLinkType(t)).toBe(t);
    expect(emailLinkType("magiclink")).toBeNull(); // only the hand-off, which checks its nonce
    expect(emailLinkType("sms")).toBeNull();
    expect(emailLinkType(null)).toBeNull();
    expect(emailLinkType("recovery<script>")).toBeNull();
  });
});
