import { createHash } from "node:crypto";
import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { E2E_PASSWORD } from "./support/testUsers";

/**
 * Owner request (26 Dec 2026): sign-up's emailed link, the password-reset
 * link and deleting your own account work end to end.
 * - The emailed links go to /auth/callback with a token hash, verified on
 *   the server, so they work in a browser that never asked (another device).
 * - Delete my account closes the organization only that person belongs to,
 *   signs them out, and the address can no longer sign in.
 * - Someone who shares an organization is told to be removed there first.
 * The throwaway accounts are deleted afterwards.
 */

const db = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });
const stamp = Date.now().toString(36);
const created: string[] = [];

test.afterAll(async () => {
  for (const id of created) await db().auth.admin.deleteUser(id).catch(() => undefined);
});

async function signIn(page: import("@playwright/test").Page, email: string, password: string) {
  await page.goto("/sign-in");
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test.describe.configure({ mode: "serial" });

test("a sign-up link opened in a fresh browser confirms the address and signs the person in", async ({ browser }) => {
  const email = `e2e-confirm-${stamp}@e2e.wonderagent.test`;
  // A generated sign-up link creates the account through Supabase's "before user created" hook (0231): leave the ticket the sign-up form would.
  await db().from("auth_signup_tickets").upsert({ email_hash: createHash("sha256").update(email).digest("hex"), expires_at: new Date(Date.now() + 600_000).toISOString() });
  const { data, error } = await db().auth.admin.generateLink({ type: "signup", email, password: E2E_PASSWORD });
  expect(error).toBeNull();
  created.push(data.user!.id);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`/auth/callback?token_hash=${data.properties!.hashed_token}&type=signup`);
  // Confirmed and signed in: the new account goes on to its first organization, not the sign-in page.
  await expect(page).not.toHaveURL(/\/sign-in/);
  const { data: user } = await db().auth.admin.getUserById(data.user!.id);
  expect(user.user?.email_confirmed_at).toBeTruthy();
  // The same link a second time says it has expired.
  const again = await browser.newContext();
  const second = await again.newPage();
  await second.goto(`/auth/callback?token_hash=${data.properties!.hashed_token}&type=signup`);
  await expect(second).toHaveURL(/reason=link_invalid/);
  await expect(second.getByText("That email link has expired or was already used.")).toBeVisible();
});

test("a reset link opened in a fresh browser sets a new password without the old one", async ({ browser }) => {
  const email = `e2e-reset-${stamp}@e2e.wonderagent.test`;
  const { data: u } = await db().auth.admin.createUser({ email, password: E2E_PASSWORD, email_confirm: true });
  created.push(u.user!.id);
  const { data } = await db().auth.admin.generateLink({ type: "recovery", email });
  const page = await (await browser.newContext()).newPage();
  await page.goto(`/auth/callback?next=/update-password&token_hash=${data.properties!.hashed_token}&type=recovery`);
  await expect(page).toHaveURL(/\/update-password/);
  await expect(page.getByLabel("Current password")).toHaveCount(0);
  const next = `${E2E_PASSWORD}-new`;
  await page.locator('input[name="password"]').fill(next);
  await page.locator('input[name="confirmPassword"]').fill(next);
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page).not.toHaveURL(/update-password/);
  const other = await (await browser.newContext()).newPage();
  await signIn(other, email, next);
  await expect(other).not.toHaveURL(/\/sign-in/);
});

test("delete my account closes my own organization and the address can no longer sign in", async ({ browser }) => {
  const email = `e2e-delete-${stamp}@e2e.wonderagent.test`;
  const { data: u } = await db().auth.admin.createUser({ email, password: E2E_PASSWORD, email_confirm: true });
  const userId = u.user!.id;
  created.push(userId);
  const page = await (await browser.newContext()).newPage();
  await signIn(page, email, E2E_PASSWORD);
  await expect(page).toHaveURL(/\/$/); // first organization created
  // The first organization is created on the way in (/onboarding/start); wait for it.
  let tenantId = "";
  await expect
    .poll(async () => {
      const { data } = await db().from("tenant_memberships").select("tenant_id").eq("user_id", userId);
      tenantId = (data?.[0]?.tenant_id as string) ?? "";
      return tenantId;
    })
    .not.toBe("");

  await expect(page.getByRole("button", { name: "Switch organization" })).toBeVisible();
  await page.goto("/my-privacy");
  await page.getByText("Delete my account").first().click();
  await page.getByRole("link", { name: "Delete my account" }).click();
  await expect(page.getByRole("heading", { name: "Delete your account" })).toBeVisible();
  await expect(page.getByText("will be closed too")).toBeVisible();
  const button = page.getByRole("button", { name: "Delete my account" });
  await page.locator('input[name="password"]').fill("not-my-password");
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  await button.click();
  await expect(page.getByText("Your password is not correct.")).toBeVisible();

  await page.locator('input[name="password"]').fill(E2E_PASSWORD);
  await button.click();
  // The local database has no mail server, so the page says truthfully that no confirmation went out.
  await expect(page).toHaveURL(/\/sign-in\?reason=account_deleted/);
  await expect(page.getByText(/Your account has been deleted and you have been signed out\./)).toBeVisible();

  const { data: tenant } = await db().from("tenants").select("status").eq("id", tenantId).single();
  expect(tenant!.status).toBe("deprovisioned");
  const { data: audit } = await db().from("audit_logs").select("action").eq("tenant_id", tenantId).eq("action", "auth.account_deleted");
  expect(audit).toHaveLength(1);

  // Signed out here, and the address no longer signs in anywhere.
  await page.goto("/my-privacy");
  await expect(page).toHaveURL(/\/sign-in/);
  const other = await (await browser.newContext()).newPage();
  await signIn(other, email, E2E_PASSWORD);
  await expect(other.getByText("Invalid login credentials")).toBeVisible();
  await expect(other).toHaveURL(/\/sign-in/);
});

test("someone who shares an organization is told to be removed there first", async ({ browser }) => {
  const email = `e2e-delete-shared-${stamp}@e2e.wonderagent.test`;
  const { data: u } = await db().auth.admin.createUser({ email, password: E2E_PASSWORD, email_confirm: true });
  const userId = u.user!.id;
  created.push(userId);
  const page = await (await browser.newContext()).newPage();
  await signIn(page, email, E2E_PASSWORD);
  await expect(page).toHaveURL(/\/$/);
  // The first organization is created on the way in (/onboarding/start); wait for it.
  let tenantId = "";
  await expect
    .poll(async () => {
      const { data } = await db().from("tenant_memberships").select("tenant_id").eq("user_id", userId);
      tenantId = (data?.[0]?.tenant_id as string) ?? "";
      return tenantId;
    })
    .not.toBe("");
  // A second member joins the organization.
  const { data: other } = await db().auth.admin.createUser({ email: `e2e-delete-peer-${stamp}@e2e.wonderagent.test`, password: E2E_PASSWORD, email_confirm: true });
  created.push(other.user!.id);
  await db().from("tenant_memberships").insert({ tenant_id: tenantId, user_id: other.user!.id, status: "active" });

  await page.goto("/delete-account");
  await expect(page.getByRole("heading", { name: "You can't delete your account yet" })).toBeVisible();
  await expect(page.getByText("Ask an administrator there to remove you first")).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete my account" })).toHaveCount(0);

  await db().from("tenants").update({ status: "deprovisioned" }).eq("id", tenantId);
});
