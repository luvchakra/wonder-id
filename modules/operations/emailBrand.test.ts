import { describe, expect, it } from "vitest";
import { brandEmail, brandedFrom } from "./emailBrand";
import { defaultBrand, resolveBrand } from "@/modules/ui/brandResolve";

describe("brandEmail", () => {
  it("names the configured product in the subject and body, and its tagline", () => {
    const brand = resolveBrand({ productName: "Acme ID", tagline: "TRUST EVERY ACCESS" });
    const m = brandEmail({ to: "a@b.test", subject: "Your WonderID sign-in code", text: "Code 1.\n\nWonderID\nIDENTITIES • AGENTS • ACCESS • SECURITY\n" }, brand);
    expect(m).toEqual({ to: "a@b.test", subject: "Your Acme ID sign-in code", text: "Code 1.\n\nAcme ID\nTRUST EVERY ACCESS\n" });
  });

  it("changes nothing with the built-in brand", () => {
    const m = { to: "a@b.test", subject: "Your WonderID code", text: "WonderID" };
    expect(brandEmail(m, defaultBrand)).toEqual(m);
  });
});

describe("brandedFrom", () => {
  it("puts the sender name in front of the same address", () => {
    expect(brandedFrom("noreply@id.example", "Acme ID")).toBe('"Acme ID" <noreply@id.example>');
    expect(brandedFrom('"WonderID" <noreply@id.example>', "Acme ID")).toBe('"Acme ID" <noreply@id.example>');
  });

  it("keeps the header when no name is set, and drops header-breaking characters", () => {
    expect(brandedFrom("WonderID <noreply@id.example>", null)).toBe("WonderID <noreply@id.example>");
    expect(brandedFrom("noreply@id.example", 'Acme"\r\nBcc: x')).toBe('"AcmeBcc: x" <noreply@id.example>');
  });
});

describe("brandedHtml (ID-33)", () => {
  it("puts the logo first, sized from its shape, and escapes the text", async () => {
    const { brandedHtml } = await import("./emailBrand");
    const html = brandedHtml('Hi "you" & <them>\nline two', resolveBrand({ productName: "Acme ID" }), { content: Buffer.from(""), contentType: "image/png", width: 400, height: 100 });
    expect(html).toContain('alt="Acme ID" width="120" height="30"');
    expect(html).toContain("Hi &quot;you&quot; &amp; &lt;them&gt;<br>\nline two");
  });

  it("has no image without a logo", async () => {
    const { brandedHtml } = await import("./emailBrand");
    expect(brandedHtml("x", defaultBrand, null)).not.toContain("<img");
  });
});

describe("brandedHtml layout (26 Dec 2026 email check)", () => {
  it("shows the action link as a button, keeps the link underneath, and lets long links wrap", async () => {
    const { brandedHtml } = await import("./emailBrand");
    const url = "https://id.wonderapps.biz/auth/callback?token_hash=abc&type=signup";
    const html = brandedHtml(`Open this link:\n\n${url}\n\nWonderID`, defaultBrand, null, { label: "Confirm email address", url });
    expect(html).toContain(">Confirm email address</a>");
    expect(html).toContain(`href="https://id.wonderapps.biz/auth/callback?token_hash=abc&amp;type=signup"`);
    expect(html).toContain("If the button doesn't work");
    expect(html).toContain("word-break:break-all");
    expect(html).toContain("max-width:560px");
    expect(html).toContain('name="viewport"');
  });

  it("makes no button for a link that is not https, or without an action", async () => {
    const { brandedHtml } = await import("./emailBrand");
    expect(brandedHtml("javascript:alert(1)", defaultBrand, null, { label: "Go", url: "javascript:alert(1)" })).not.toContain(">Go</a>");
    expect(brandedHtml("See https://x.example/a", defaultBrand, null)).not.toContain("If the button");
  });
});

describe("built-in e-mail logo", () => {
  it("stays under 3 KB so Gmail shows no attachment paperclip", async () => {
    const { BUILT_IN_EMAIL_LOGO } = await import("./emailLogo.generated");
    expect(Buffer.from(BUILT_IN_EMAIL_LOGO.base64, "base64").length).toBeLessThan(3 * 1024);
  });
});
