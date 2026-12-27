import { test, expect, type Browser, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { E2E_PASSWORD } from "./support/testUsers";

/**
 * ID-55 — where a new member came from (WonderApps member-source spec §7).
 * Needs MEMBER_SOURCE_SAVING=on (the local and nightly servers set it); a
 * deployment with saving off is skipped, since it holds nothing by design.
 * - Email sign-up after a tagged link keeps the tag, and confirming the
 *   address in another browser leaves it as it was.
 * - After a tagged link, the first sign-in of a new account (the same path
 *   a Google sign-up takes: back in the same tab, then onboarding) keeps the
 *   tag, not the sign-in page.
 * - A Google search page is `google`; typing the address is `direct`.
 * - An account older than a day, or one that already has a record, keeps
 *   what it had.
 * The throwaway accounts are deleted afterwards (their rows go with them).
 */

const db = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });
const stamp = Date.now().toString(36);
const created: string[] = [];
const TAGGED = "/welcome?utm_source=youtube&utm_medium=video&utm_campaign=ww-p1";

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  const privacy = await (await request.get("/privacy")).text();
  test.skip(!privacy.includes("we save what kind of place you came from"), "Saving where members come from is off on this deployment");
});

test.afterAll(async () => {
  for (const id of created) await db().auth.admin.deleteUser(id).catch(() => undefined);
});

async function sourceOf(userId: string) {
  const { data } = await db().from("member_sources").select("source, medium, campaign, landing").eq("user_id", userId).maybeSingle();
  return data;
}

async function newAccount(label: string) {
  const { data, error } = await db().auth.admin.createUser({ email: `e2e-src-${label}-${stamp}@e2e.wonderagent.test`, password: E2E_PASSWORD, email_confirm: true });
  expect(error).toBeNull();
  created.push(data.user!.id);
  return { id: data.user!.id, email: data.user!.email! };
}

/** Opens the first page of a visit and waits until the tab holds its source (after hydration). */
async function land(page: Page, path: string, referer?: string) {
  await page.goto(path, referer ? { referer } : undefined);
  await page.waitForFunction(() => window.sessionStorage.getItem("wonderid.member-source") !== null);
}

async function signIn(page: Page, email: string) {
  await page.goto("/sign-in");
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.locator("#password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 20_000 });
}

/** A visit that starts on `path` (with an optional referring page), then signs in as a brand-new account. */
async function visitThenSignIn(browser: Browser, path: string, email: string, referer?: string) {
  const page = await (await browser.newContext()).newPage();
  await land(page, path, referer);
  await signIn(page, email);
  return page;
}

test("a tagged link, then email sign-up confirmed in another browser: the tag is kept", async ({ browser }) => {
  const email = `e2e-src-signup-${stamp}@e2e.wonderagent.test`;
  const page = await (await browser.newContext()).newPage();
  await land(page, TAGGED);
  await page.goto("/sign-up");
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.locator("#password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign up", exact: true }).click();
  await expect(page.getByText(/check your email/i).or(page.getByText(/setting up/i)).first()).toBeVisible({ timeout: 20_000 });

  const { data: users } = await db().from("users").select("id").eq("email", email).maybeSingle();
  expect(users?.id).toBeTruthy();
  created.push(users!.id);
  await expect.poll(() => sourceOf(users!.id)).toEqual({ source: "youtube", medium: "video", campaign: "ww-p1", landing: "/welcome" });

  // Confirmed elsewhere (another browser, no tags): still the first record.
  await db().auth.admin.updateUserById(users!.id, { email_confirm: true });
  await visitThenSignIn(browser, "/welcome?utm_source=instagram", email);
  await expect.poll(() => sourceOf(users!.id)).toMatchObject({ source: "youtube" });
});

test("a tagged link, then the first sign-in of a new account: the tag, not the sign-in page", async ({ browser }) => {
  const a = await newAccount("social");
  await visitThenSignIn(browser, "/welcome?utm_source=ig&utm_medium=story&utm_campaign=a1", a.email, "https://accounts.google.com/");
  await expect.poll(() => sourceOf(a.id)).toEqual({ source: "instagram", medium: "story", campaign: "a1", landing: "/welcome" });
});

test("from a Google search page: google; typing the address: direct", async ({ browser }) => {
  const g = await newAccount("google");
  await visitThenSignIn(browser, "/welcome", g.email, "https://www.google.com/");
  await expect.poll(() => sourceOf(g.id)).toMatchObject({ source: "google", medium: "", campaign: "" });
  const d = await newAccount("direct");
  await visitThenSignIn(browser, "/", d.email);
  await expect.poll(() => sourceOf(d.id)).toMatchObject({ source: "direct" });
});

test("tags that break the rules are not saved", async ({ browser }) => {
  const a = await newAccount("badtags");
  await visitThenSignIn(browser, `/welcome?utm_source=youtube&utm_medium=Video&utm_campaign=${"a".repeat(100)}`, a.email);
  await expect.poll(() => sourceOf(a.id)).toEqual({ source: "youtube", medium: "", campaign: "", landing: "/welcome" });
});

test("an account older than a day gets no record from a later visit", async ({ browser }) => {
  const a = await newAccount("old");
  await db().from("users").update({ created_at: new Date(Date.now() - 2 * 86_400_000).toISOString() }).eq("id", a.id);
  const page = await visitThenSignIn(browser, TAGGED, a.email);
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1500);
  expect(await sourceOf(a.id)).toBeNull();
});

test("the data download includes the record, and deleting the account deletes it", async ({ browser }) => {
  const a = await newAccount("delete");
  const page = await visitThenSignIn(browser, TAGGED, a.email);
  await expect.poll(() => sourceOf(a.id)).toMatchObject({ source: "youtube" });
  // The first organization is created on the way in; the download is per organization.
  await expect.poll(async () => (await db().from("tenant_memberships").select("tenant_id").eq("user_id", a.id)).data?.length ?? 0).toBeGreaterThan(0);
  await expect(page.getByRole("button", { name: "Switch organization" })).toBeVisible();
  const download = await page.request.get("/api/v1/privacy/me/export");
  expect(download.status()).toBe(200);
  expect((await download.json()).joinedFrom).toEqual({ source: "youtube", medium: "video", campaign: "ww-p1", landing: "/welcome" });

  await page.goto("/delete-account");
  await page.locator('input[name="password"]').fill(E2E_PASSWORD);
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  await page.getByRole("button", { name: "Delete my account" }).click();
  // Gone with the account (the page then moves on to the sign-in page).
  await expect.poll(() => sourceOf(a.id)).toBeNull();
});
