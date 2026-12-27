import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The public landing page must not read as holding certifications WonderID
 * does not hold (CLAUDE.md §10 #10), and its screenshots must show the
 * current address, not the retired agent.WonderApps.biz.
 */
const root = process.cwd();
const page = readFileSync(join(root, "app/welcome/page.tsx"), "utf8");
const shot = readFileSync(join(root, "modules/ui/ProductShot.tsx"), "utf8");

describe("landing page claims", () => {
  it("never shows the retired agent.WonderApps.biz address", () => {
    expect(`${page}\n${shot}`.toLowerCase()).not.toContain("agent.wonderapps.biz");
    expect(shot).toContain('label = "id.wonderapps.biz"');
  });

  it("hero chips describe capabilities, not bare certification names", () => {
    const block = page.match(/const COMPLIANCE_HIGHLIGHTS = \[([\s\S]*?)\] as const/);
    expect(block).not.toBeNull();
    const chips = [...block![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(chips.length).toBeGreaterThan(0);
    for (const chip of chips) {
      expect(chip).not.toMatch(/^(SOC ?[12]|ISO(\/IEC)? ?27001|PCI DSS( SAQ-A)?)$/i);
      // No vendor names on the public site's chips.
      expect(chip).not.toMatch(/stripe|razorpay|supabase|vercel/i);
    }
  });

  it("names no payment vendors on the public pages", () => {
    const pricing = readFileSync(join(root, "app/welcome/Pricing.tsx"), "utf8");
    expect(`${page}\n${pricing}`).not.toMatch(/stripe|razorpay/i);
  });

  it("claims only what production offers today and keeps copy plain", () => {
    // Off in production (Dec 2026): single sign-on, Microsoft and LinkedIn sign-in.
    expect(page).not.toMatch(/\b(SAML|OIDC|single sign-on|LinkedIn|Microsoft)\b/);
    // The vault stores privileged passwords since 2026-12-24, so "never stored" is no longer true.
    expect(page).not.toMatch(/never stored|not .{0,20}PAM vault/i);
    // No vendor or product names of connected systems.
    expect(page).not.toMatch(/saviynt|entra|okta|snowflake|\bSAP\b/i);
    // Internal jargon the public page should not lean on.
    expect(page).not.toMatch(/control plane|deterministic|AES-256|SHA-256|HSTS/);
  });

  it("says plainly the framework list is not a certification WonderID holds", () => {
    expect(page).toMatch(/not certifications or attestations\s+that <BrandName \/> holds/);
  });
});
