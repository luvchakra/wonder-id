import { expect, test } from "@playwright/test";

/** Public pages a signed-out visitor opens. Nothing here signs in, sends or saves. */
test("the landing page opens", async ({ page }) => {
  const res = await page.goto("/");
  expect(res?.status()).toBe(200);
  await expect(page).toHaveTitle(/WonderID/);
});

test("the sign-in page opens", async ({ page }) => {
  const res = await page.goto("/sign-in");
  expect(res?.status()).toBe(200);
  await expect(page.locator('input[type="email"]').first()).toBeVisible();
});
