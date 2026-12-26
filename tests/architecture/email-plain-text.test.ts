import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Owner request (2026-12-25): no WonderID email may make Gmail ask "Show
 * images". Owner decision 2026-12-26 (ID-33): emails carry the branding
 * logo. Both hold because the logo travels inside the message as an inline
 * attachment (`cid:`): an email may have an HTML part, but nothing in it is
 * loaded from the web (no remote pictures, tracking pixels, web fonts,
 * stylesheets or hidden preview text). These are every file that builds or
 * sends one; a remote resource added to any of them fails here.
 */
const EMAIL_FILES = [
  "modules/operations/email.ts",
  "modules/operations/emailBrand.ts",
  "modules/integrations/framework/drivers/smtp.ts",
  "lib/auth/emailHook.ts",
];

describe("WonderID emails load nothing from the web", () => {
  for (const file of EMAIL_FILES) {
    it(`${file} loads no remote resource`, () => {
      const src = readFileSync(file, "utf8");
      // An image only ever by cid:, never by address.
      expect(src).not.toMatch(/<img\b[^>]*\bsrc="(?!cid:)/i);
      expect(src).not.toMatch(/<link\b|@import|background(-image)?\s*:/i);
      expect(src).not.toMatch(/(?<![A-Za-z])url\(/); // CSS url(), not new URL()
      expect(src).toMatch(/\btext\b/);
    });
  }

  it("the HTML part's only image is the inline logo", async () => {
    const { brandedHtml } = await import("@/modules/operations/emailBrand");
    const { defaultBrand } = await import("@/modules/ui/brandResolve");
    const html = brandedHtml("Open https://id.example/x <b>now</b>", defaultBrand, { content: Buffer.from(""), contentType: "image/png", width: 300, height: 60 });
    const sources = [...html.matchAll(/\bsrc="([^"]*)"/g)].map((m) => m[1]);
    expect(sources).toEqual(["cid:brand-logo"]);
    expect(html).toContain("&lt;b&gt;now&lt;/b&gt;");
    expect(html).toContain('<a href="https://id.example/x"');
  });
});
