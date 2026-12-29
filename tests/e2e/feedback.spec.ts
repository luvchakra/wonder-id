import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { authFile } from "./support/testUsers";

/**
 * Feedback / complaints (owner request, 29 Dec 2026): anyone sends one,
 * signed in or not; platform administrators read it in the console, and an
 * organization's administrator can't. Saves rows, so it runs only against a
 * throwaway database (E2E_DB_URL, scripts/e2e-local-db.sh).
 */
test.skip(!process.env.E2E_DB_URL, "Saves messages: throwaway database only");
test.describe.configure({ mode: "serial" });

const admin = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
const stamp = Date.now();
const text = `E2E complaint ${stamp}: the export button does nothing`;
const email = `e2e-feedback-${stamp}@e2e.wonderagent.test`;

test.afterAll(async () => {
  await admin().from("customer_feedback").delete().eq("email", email);
});

test("signed out, a person sends a complaint and is thanked", async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Feedback / complaints" }).click();
  await expect(page.getByRole("heading", { name: "Feedback / complaints" })).toBeVisible();
  await page.getByText("Complaint", { exact: true }).click();
  await page.getByLabel("Your message").fill(text);
  await page.getByLabel("Your email, so we can answer").fill(email);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("feedback-sent")).toContainText("Thank you");
  const { data } = await admin().from("customer_feedback").select("kind, message, email, user_id").eq("email", email).single();
  expect(data).toEqual({ kind: "complaint", message: text, email, user_id: null });
  await context.close();
});

test("a platform administrator reads it in the console", async ({ browser }) => {
  const context = await browser.newContext({ storageState: authFile("platformAdmin") });
  const page = await context.newPage();
  await page.goto("/platform-admin/feedback");
  const row = page.getByRole("row", { name: new RegExp(`E2E complaint ${stamp}`) });
  await expect(row).toContainText("Complaint");
  await row.getByRole("link").click();
  await expect(page.getByText(text)).toBeVisible();
  await expect(page.getByRole("link", { name: email })).toBeVisible();
  await context.close();
});

test("an organization's administrator can't open the console page", async ({ browser }) => {
  const context = await browser.newContext({ storageState: authFile("adminOne") });
  const page = await context.newPage();
  const res = await page.goto("/platform-admin/feedback");
  expect(res?.status()).toBe(404);
  await expect(page.getByText(text)).toHaveCount(0);
  await context.close();
});

test("signed in, the account's own address is used and no address is asked", async ({ browser }) => {
  const context = await browser.newContext({ storageState: authFile("adminOne") });
  const page = await context.newPage();
  await page.goto("/feedback?from=/help");
  await expect(page.getByLabel("Your email, so we can answer")).toHaveCount(0);
  await page.getByLabel("Your message").fill(`E2E feedback ${stamp}`);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("feedback-sent")).toBeVisible();
  const db = admin();
  const { data } = await db.from("customer_feedback").select("kind, email, page, user_id").eq("message", `E2E feedback ${stamp}`).single<{ kind: string; email: string; page: string; user_id: string | null }>();
  expect(data).toMatchObject({ kind: "feedback", email: "e2e-admin-1@e2e.wonderagent.test", page: "/help" });
  expect(data?.user_id).toBeTruthy();
  await db.from("customer_feedback").delete().eq("message", `E2E feedback ${stamp}`);
  await context.close();
});
