import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Owner request (2026-12-25): no WonderID email may make Gmail ask "Show
 * images". WonderID's emails are plain text: no HTML body, so nothing is
 * loaded from the web (no pictures, tracking pixels, web fonts or hidden
 * preview text). These are every file that builds or sends one; an HTML
 * body or a remote resource added to any of them fails here.
 */
const EMAIL_FILES = [
  "modules/operations/email.ts",
  "modules/integrations/framework/drivers/smtp.ts",
  "lib/auth/emailHook.ts",
];

describe("WonderID emails stay plain text", () => {
  for (const file of EMAIL_FILES) {
    it(`${file} sends no HTML body or remote resource`, () => {
      const src = readFileSync(file, "utf8");
      expect(src).not.toMatch(/\bhtml\s*[:?]|<img\b|<link\b|@import|background(-image)?\s*:/i);
      expect(src).not.toMatch(/(?<![A-Za-z])url\(/); // CSS url(), not new URL()
      expect(src).toMatch(/\btext\b/);
    });
  }
});
