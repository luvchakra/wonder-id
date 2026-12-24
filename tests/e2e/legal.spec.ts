import { test, expect } from "@playwright/test";

/** Terms of Service and Privacy Policy (owner request, 2026-12-24): public, linked from the landing page and sign-up. */
test.describe("terms and privacy (signed out)", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("the landing footer opens Terms, which links to Privacy", async ({ page }) => {
    await page.goto("/");
    await page.locator("footer").getByRole("link", { name: "Terms" }).click();
    await expect(page).toHaveURL(/\/terms$/);
    await expect(page.getByRole("heading", { level: 1, name: "Terms of Service" })).toBeVisible();
    await page.getByRole("main").getByRole("link", { name: "Privacy Policy" }).click();
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page.getByRole("heading", { level: 1, name: "Privacy Policy" })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Cookies/ })).toBeVisible();
  });

  test("sign-up says what the person agrees to, with both links", async ({ page }) => {
    await page.goto("/sign-up");
    await expect(page.getByText(/By signing up, you agree to the/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Terms of Service" })).toHaveAttribute("href", "/terms");
    await expect(page.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
  });
});
