import { test, expect, type Browser, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { authFile, E2E_PASSWORD, TEST_USERS } from "./support/testUsers";

/**
 * "Coming soon" for sign-up and sign-in, the waitlist and pilot invitations
 * (owner requests, 28 Dec 2026). The switches are global, so this runs only
 * against a throwaway database (E2E_DB_URL, scripts/e2e-local-db.sh) and one
 * test at a time (the nightly runs --workers=1), and switches everything
 * back on at the end, through the console so the server's copy is cleared.
 */
test.skip(!process.env.E2E_DB_URL, "Switches sign-in for everyone: throwaway database only");
test.describe.configure({ mode: "serial" });

const admin = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
const CONSOLE = "/platform-admin/sign-in-access";
const stamp = Date.now();
const pilotEmail = `e2e-pilot-${stamp}@e2e.wonderagent.test`;
const waitlistEmail = `e2e-waitlist-${stamp}@e2e.wonderagent.test`;

async function setSwitches(browser: Browser, open: { signUp: boolean; signIn: boolean }) {
  const context = await browser.newContext({ storageState: authFile("platformAdmin") });
  const page = await context.newPage();
  await page.goto(CONSOLE);
  await page.getByLabel("Sign-up is open").setChecked(open.signUp);
  await page.getByLabel("Sign-in is open").setChecked(open.signIn);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/^Saved\./)).toBeVisible();
  await context.close();
}

async function signInAsAdminMode(page: Page, email: string) {
  await page.goto("/sign-in?admin=1");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("textbox", { name: "Password" }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test.afterAll(async ({ browser }) => {
  await setSwitches(browser, { signUp: true, signIn: true });
  const db = admin();
  await db.from("waitlist_signups").delete().eq("email", waitlistEmail);
  const { data } = await db.from("users").select("id").eq("email", pilotEmail).maybeSingle<{ id: string }>();
  if (data) await db.auth.admin.deleteUser(data.id);
});

test("a platform administrator switches sign-up and sign-in to Coming soon", async ({ browser }) => {
  await setSwitches(browser, { signUp: false, signIn: false });
});

test("a visitor sees Coming soon, greyed out, and can join the waitlist", async ({ page }) => {
  await page.goto("/sign-up");
  await expect(page.getByRole("heading", { name: "Sign-up is coming soon" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign up", exact: true })).toBeDisabled();
  await page.getByLabel("Email for the waitlist").fill(waitlistEmail);
  await page.getByRole("button", { name: "Join the waitlist" }).click();
  await expect(page.getByTestId("waitlist-joined")).toHaveText(/You're on the list/);
  // The same answer for an address already on the list.
  await page.reload();
  await page.getByLabel("Email for the waitlist").fill(waitlistEmail.toUpperCase());
  await page.getByRole("button", { name: "Join the waitlist" }).click();
  await expect(page.getByTestId("waitlist-joined")).toHaveText(/You're on the list/);

  await page.goto("/sign-in");
  await expect(page.getByRole("heading", { name: "Sign-in is coming soon" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: /Sign in with Google/ })).toBeDisabled();

  await page.goto("/welcome");
  await expect(page.getByRole("button", { name: "Coming soon" }).first()).toBeDisabled();
});

test("an ordinary member is refused even through the administrator's way in", async ({ page }) => {
  await signInAsAdminMode(page, TEST_USERS.readOnly.email);
  await expect(page.getByText("Sign-in is coming soon. Only pilot users and platform administrators can sign in for now.")).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in/);
});

test("the platform administrator still signs in and uses the app", async ({ page }) => {
  await signInAsAdminMode(page, TEST_USERS.platformAdmin.email);
  await expect(page).toHaveURL(/\/onboarding/);
});

test("pilot invite links: one use, switched off, and a pilot user can sign up and sign in", async ({ browser }) => {
  const console = await browser.newContext({ storageState: authFile("platformAdmin") });
  const adminPage = await console.newPage();
  await adminPage.goto(CONSOLE);
  await expect(adminPage.getByRole("cell", { name: waitlistEmail, exact: true })).toBeVisible();
  await adminPage.getByLabel("Name").fill(`E2E pilot ${stamp}`);
  await adminPage.getByLabel("Uses").fill("1");
  await adminPage.getByRole("button", { name: "Make invite link" }).click();
  const link = (await adminPage.getByTestId("pilot-invite-link").textContent())!.trim();
  expect(link).toMatch(/\/sign-up\/pilot\/[A-Za-z0-9_-]{43}$/);

  // The invited person signs up normally.
  const pilot = await browser.newContext();
  const pilotPage = await pilot.newPage();
  await pilotPage.goto(new URL(link).pathname);
  await expect(pilotPage.getByTestId("sign-up-pilot")).toBeVisible();
  await pilotPage.getByLabel("Email").fill(pilotEmail);
  await pilotPage.getByRole("textbox", { name: "Password" }).fill(E2E_PASSWORD);
  await pilotPage.getByRole("button", { name: "Sign up", exact: true }).click();
  await expect(pilotPage.getByRole("heading", { name: /Check your email|Create a new organization/ })).toBeVisible();

  // The link had one use: a second person is told it's used up.
  const second = await browser.newContext();
  const secondPage = await second.newPage();
  await secondPage.goto(new URL(link).pathname);
  await expect(secondPage.getByText(/That invitation link has ended, been used up or been switched off/)).toBeVisible();
  await expect(secondPage.getByRole("button", { name: "Sign up", exact: true })).toBeDisabled();
  await second.close();

  // Once confirmed, the pilot user signs in while sign-in is Coming soon.
  const db = admin();
  const { data: user } = await db.from("users").select("id").eq("email", pilotEmail).maybeSingle<{ id: string }>();
  expect(user).not.toBeNull();
  await db.auth.admin.updateUserById(user!.id, { email_confirm: true });
  const fresh = await browser.newContext();
  const freshPage = await fresh.newPage();
  await signInAsAdminMode(freshPage, pilotEmail);
  // Into the app (their first organization, or the page to make one), not back to sign-in.
  await freshPage.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
  await fresh.close();
  await pilot.close();

  // The console marks them as a pilot user; a switched-off link stops working.
  await adminPage.reload();
  await expect(adminPage.getByRole("cell", { name: pilotEmail, exact: true })).toBeVisible();
  await adminPage.getByLabel("Name").fill(`E2E off ${stamp}`);
  await adminPage.getByRole("button", { name: "Make invite link" }).click();
  const offLink = (await adminPage.getByTestId("pilot-invite-link").textContent())!.trim();
  await adminPage.reload();
  await adminPage.getByRole("button", { name: `Switch off E2E off ${stamp}` }).click();
  await expect(adminPage.getByRole("row", { name: new RegExp(`E2E off ${stamp}`) }).getByText("Switched off")).toBeVisible();
  const third = await browser.newContext();
  const thirdPage = await third.newPage();
  await thirdPage.goto(new URL(offLink).pathname);
  await expect(thirdPage.getByText(/That invitation link has ended/)).toBeVisible();
  await third.close();
  await console.close();
});
