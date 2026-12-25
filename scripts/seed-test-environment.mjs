#!/usr/bin/env node
/**
 * Fills the test environment's own database with made-up people and one
 * demo organization (docs/testing/TEST-ENVIRONMENT.md).
 *
 *   node scripts/seed-test-environment.mjs
 *
 * Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from the
 * environment or .env.local, which must point at the test project. It refuses
 * to run against the live project. Creates, if missing:
 *   - Northwind Financial (`northwind-financial`), the one organization the
 *     demo seed is allowed to fill (§19.2);
 *   - four sign-ins on the reserved `.test` domain, which no mail server
 *     accepts, so nothing can reach a real person: an administrator, a
 *     read-only member, a requester, and a vendor (platform) administrator
 *     with no organization.
 * Then run `node scripts/seed-demo-data.mjs --tenant northwind-financial`
 * for the agents, access, findings and campaigns.
 *
 * The password comes from TEST_ENV_PASSWORD, or a new one is printed once.
 * Re-running is safe: nothing is created twice and passwords are reset to it.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const LIVE_PROJECT_REF = "ekgyjwoenteadaaqakmd";

try {
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
  }
} catch {
  // Fall back to the process environment.
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
  process.exit(1);
}
if (url.includes(LIVE_PROJECT_REF)) {
  console.error("This is the live database. The test environment seed only runs against the test project.");
  process.exit(1);
}

const db = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const generated = !process.env.TEST_ENV_PASSWORD;
const password = process.env.TEST_ENV_PASSWORD || `Test-${randomBytes(9).toString("base64url")}`;

const ORG = { name: "Northwind Financial", slug: "northwind-financial" };
const PEOPLE = [
  { email: "admin@northwind.test", role: "TENANT_SUPER_ADMIN" },
  { email: "reader@northwind.test", role: "READ_ONLY" },
  { email: "requester@northwind.test", role: "REQUESTER" },
  { email: "vendor@wonderid.test", platformAdmin: true },
];

function must({ data, error }, what) {
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

async function ensureUser(email) {
  for (let page = 1; ; page++) {
    const { users } = must(await db.auth.admin.listUsers({ page, perPage: 200 }), "list users");
    const found = users.find((u) => u.email === email);
    if (found) {
      must(await db.auth.admin.updateUserById(found.id, { password, email_confirm: true }), `reset ${email}`);
      return found.id;
    }
    if (users.length < 200) break;
  }
  const { user } = must(await db.auth.admin.createUser({ email, password, email_confirm: true }), `create ${email}`);
  return user.id;
}

let tenant = must(await db.from("tenants").select("id").eq("slug", ORG.slug).maybeSingle(), "find organization");
if (!tenant) tenant = must(await db.from("tenants").insert(ORG).select("id").single(), "create organization");
must(await db.from("platform_tenants").upsert({ tenant_id: tenant.id }, { onConflict: "tenant_id" }), "list organization in vendor console");

for (const person of PEOPLE) {
  const userId = await ensureUser(person.email);
  if (person.platformAdmin) {
    must(await db.from("platform_admins").upsert({ user_id: userId, granted_by: userId }, { onConflict: "user_id" }), "platform admin");
    continue;
  }
  must(
    await db.from("tenant_memberships").upsert({ tenant_id: tenant.id, user_id: userId, status: "active" }, { onConflict: "tenant_id,user_id" }),
    `membership ${person.email}`,
  );
  const role = must(await db.from("roles").select("id").is("tenant_id", null).eq("name", person.role).single(), `role ${person.role}`);
  must(
    await db.from("user_roles").upsert({ tenant_id: tenant.id, user_id: userId, role_id: role.id }, { onConflict: "tenant_id,user_id,role_id" }),
    `role for ${person.email}`,
  );
}

console.log(`Ready: ${ORG.name} (${ORG.slug}) with ${PEOPLE.map((p) => p.email).join(", ")}`);
if (generated) console.log(`Password for all four: ${password}`);
