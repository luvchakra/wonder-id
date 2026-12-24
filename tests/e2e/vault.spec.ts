import { test, expect, type Browser } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { authFile, TENANT_ONE } from "./support/testUsers";
import { getTenantIdBySlug } from "./support/seedFinanceBotAccess";

/**
 * ACCESS-P0-45 — the privileged credential vault (owner decisions, 2026-12-24).
 * - A vault manager (adminOne) adds a credential; the password is never on
 *   the page and is stored encrypted, never as typed.
 * - A member with Check out credentials (iamAdminOne, IAM Administrator)
 *   requests a checkout. They cannot approve it; someone else does.
 * - Only the requester sees the password, once; then it is due for rotation.
 * - Denied: a read-only member opens no vault page; another organization's
 *   administrator gets not found.
 */

const stamp = Date.now();
const name = `E2E vault ${stamp}`;
const password = `E2E-${stamp}-s3cret!`;
let tenantId = "";
let ref = "";

function db(): SupabaseClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });
}

async function as(browser: Browser, who: "iamAdminOne" | "readOnly" | "adminTwo") {
  const ctx = await browser.newContext({ storageState: authFile(who) });
  return { ctx, page: await ctx.newPage() };
}

test.describe.serial("vault", () => {
  test.use({ storageState: authFile("adminOne") });

  test.beforeAll(async () => {
    tenantId = await getTenantIdBySlug(TENANT_ONE.slug);
  });

  test.afterAll(async () => {
    await db().from("vault_credentials").delete().eq("tenant_id", tenantId).like("name", `E2E vault ${stamp}%`);
  });

  test("a vault manager adds a credential; the password is stored encrypted and never shown", async ({ page }) => {
    await page.goto("/access/vault");
    await page.getByRole("button", { name: "Actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Add credential…" }).click();
    const dialog = page.getByRole("dialog", { name: "Add a credential to the vault" });
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByLabel("Password").fill(password);
    await dialog.getByRole("button", { name: "Add to vault" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
    ref = page.url().split("/").pop()!;
    await expect(page.getByText(password)).toHaveCount(0);
    const { data } = await db().from("vault_credentials").select("id, current_version").eq("tenant_id", tenantId).eq("name", name).single();
    expect(data!.current_version).toBe(1);
    const { data: version } = await db().from("vault_credential_versions").select("ciphertext").eq("credential_id", data!.id).single();
    expect(version!.ciphertext).not.toContain(password);
  });

  test("the requester cannot approve their own checkout; someone else approves; only they see it, once", async ({ page, browser }) => {
    const iam = await as(browser, "iamAdminOne");
    await iam.page.goto(`/access/vault/${ref}`);
    await iam.page.getByLabel("Why do you need it?").fill("E2E: patch the finance database");
    await iam.page.getByRole("button", { name: "Request checkout" }).click();
    await expect(iam.page.getByText("Waiting for approval")).toBeVisible();
    // IAM Administrator has no Approve checkouts, and never approves their own.
    await expect(iam.page.getByRole("button", { name: "Approve" })).toHaveCount(0);

    await page.goto(`/access/vault/${ref}`);
    await page.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByText("Checked out")).toBeVisible();
    // The approver never sees it.
    await expect(page.getByRole("button", { name: "Show password" })).toHaveCount(0);

    await iam.page.reload();
    await iam.page.getByRole("button", { name: "Show password" }).click();
    await expect(iam.page.getByText(password)).toBeVisible();
    await iam.page.reload();
    await expect(iam.page.getByRole("button", { name: "Show password" })).toHaveCount(0);
    await expect(iam.page.getByText(password)).toHaveCount(0);
    await expect(iam.page.getByText("Due for rotation")).toBeVisible();
    await iam.page.getByRole("button", { name: "Check in" }).click();
    await expect(iam.page.getByText("Checked in")).toBeVisible();
    await iam.ctx.close();

    const { data: events } = await db().from("audit_logs").select("action, outcome, metadata").eq("tenant_id", tenantId).eq("action", "vault.credential_revealed").order("created_at", { ascending: false }).limit(1);
    expect(events![0].outcome).toBe("success");
    expect(JSON.stringify(events![0].metadata)).not.toContain(password);
  });

  test("denied: a read-only member and another organization see nothing", async ({ browser }) => {
    const ro = await as(browser, "readOnly");
    await ro.page.goto(`/access/vault/${ref}`);
    await expect(ro.page.getByRole("heading", { name })).toHaveCount(0);
    await ro.ctx.close();
    const two = await as(browser, "adminTwo");
    // Not found, never the other organization's credential. The status can be
    // 200 once the shell has streamed (Next renders the not-found page inline),
    // so the page's content is what is checked, as in the other specs.
    await two.page.goto(`/access/vault/${ref}`);
    await expect(two.page.getByText("This page could not be found.")).toBeVisible();
    await expect(two.page.getByRole("heading", { name })).toHaveCount(0);
    await two.ctx.close();
  });
});
