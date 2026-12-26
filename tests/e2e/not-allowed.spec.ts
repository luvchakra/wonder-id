import { test, expect } from "@playwright/test";
import { authFile } from "./support/testUsers";

// A page the member's roles don't allow says so, instead of "Something went wrong"
// (lib/rbac/requirePagePermission.ts; found on the test site 26 Dec 2026).
test.describe("a page the member may not open (read-only member)", () => {
  test.use({ storageState: authFile("readOnly") });

  test("opening it shows the not-allowed page, not an error", async ({ page }) => {
    await page.goto("/identities/new");
    await expect(page).toHaveURL(/\/not-allowed$/);
    await expect(page.getByText("You don't have access to that page")).toBeVisible();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  });
});

test.describe("the same page for an administrator", () => {
  test.use({ storageState: authFile("adminOne") });

  test("opens normally", async ({ page }) => {
    await page.goto("/identities/new");
    await expect(page).toHaveURL(/\/identities\/new$/);
    await expect(page.getByText("You don't have access to that page")).toHaveCount(0);
  });
});
