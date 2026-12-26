import { defineConfig, devices } from "@playwright/test";

/**
 * Quick read-only checks of a site that is already running: the version about
 * to go live, then the live site (docs/releases.md). Nothing here signs in,
 * sends or saves, because the live site uses the live database. The full
 * suite is playwright.config.ts.
 *
 *   SMOKE_URL=https://id.wonderapps.biz npx playwright test -c playwright.smoke.config.ts
 *
 * New builds on Vercel are behind its sign-in. When
 * VERCEL_AUTOMATION_BYPASS_SECRET is set, it is sent as Vercel's bypass
 * header; the live address never needs it.
 */
if (!process.env.SMOKE_URL) throw new Error("SMOKE_URL is not set.");
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;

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
  use: { baseURL: process.env.SMOKE_URL, ...(bypass && { extraHTTPHeaders: { "x-vercel-protection-bypass": bypass } }) },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /pages\.spec\.ts/ },
  ],
});
