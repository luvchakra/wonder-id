import { defineConfig, devices } from "@playwright/test";

/**
 * Quick read-only checks of a site that is already running: the version about
 * to go live, then the live site (docs/releases.md). Nothing here signs in,
 * sends or saves, because the live site uses the live database. The full
 * suite is playwright.config.ts.
 *
 *   SMOKE_URL=https://id.wonderapps.biz npx playwright test -c playwright.smoke.config.ts
 *
 * New builds on Vercel are behind its sign-in; tests/smoke/fixtures.ts gets
 * the checks in with GitHub's identity token (Trusted Sources), no stored key.
 */
if (!process.env.SMOKE_URL) throw new Error("SMOKE_URL is not set.");

export default defineConfig({
  testDir: "tests/smoke",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 1,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  globalTimeout: 5 * 60_000,
  outputDir: "test-results/smoke",
  reporter: [["list"], ["json", { outputFile: process.env.SMOKE_REPORT || "test-results/smoke.json" }]],
  use: { baseURL: process.env.SMOKE_URL },
  projects: [
    // Each page is opened once, on a phone; the services checks need no browser.
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testMatch: /services\.spec\.ts/ },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /pages\.spec\.ts/ },
  ],
});
