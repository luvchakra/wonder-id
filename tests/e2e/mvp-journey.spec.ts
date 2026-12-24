import { test, expect, request as playwrightRequest, type APIRequestContext } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { authFile, TEST_USERS, TENANT_ONE } from "./support/testUsers";
import { getTenantIdBySlug } from "./support/seedFinanceBotAccess";
import { replaceIntegrationObjects, seedIntegrationWithAccounts, type SeedAccount } from "./support/seedIntegrationAccounts";
import { accessFindings, entitlementIdByRef, grantsOf, ledgerFor } from "./support/readAccessGovernance";
import { openConnection, sendEvents, type ReceivingConnection } from "./support/connections";

/**
 * The MVP, end to end, on one realistic organization (owner request
 * 2026-12-23: "deep test cases with actual data ... the MVP working end to
 * end"). Meridian Supply Co. runs its accounts-payable team on an ERP,
 * Ledgerline, and an invoice-matching AI agent. Every step goes through the
 * app's own routes, in the order a customer would run them, and each test
 * names the MVP test scenario it covers (WonderID MVP doc, scenarios 1-12):
 *
 *  1 joiners from an HR export with a manager column (one invalid row);
 *  2 the ERP onboarded from its connector: accounts linked to people,
 *    an orphan, a dormant, a privileged and a service account; the first
 *    read is the baseline (legacy access, no findings);
 *    birthright: a new hire in Accounts Payable gets the starter package
 *    at once, after two administrators turned it on;
 *  3 a request through a two-level workflow (line manager, then the
 *    application owner); nobody decides out of turn or their own request;
 *  4 fulfilled by a person, verified only once the ERP shows it;
 *  5 a mover's birthright package goes to a dated review on the manager's task;
 *  6 a leaver from the HR file: one removal per access, due within a day,
 *    verified when the ERP no longer shows it;
 *  7 a manager access review: kept stays, revoked becomes a removal;
 *  8 a blocking SoD rule (Create vendor vs Approve payment) refuses the
 *    request, with the reason, and is audited;
 *  9 an SoD exception for someone already holding both: asked by one
 *    administrator, decided by another, mitigated, then revoked;
 * 10 access added directly in the ERP is rogue; removal is requested,
 *    approved, done and verified, and the finding resolves;
 * 11 the AI agent: registered, owned, contracted, taken live; the gateway
 *    allows what its contract approves and denies the rest; a call that
 *    skips the gateway is a critical finding and the agent is stopped;
 * 12 the audit trail records every step and its hash chain verifies;
 * and another organization sees none of it.
 *
 * All names carry this run's tag, so no other spec's data matches. The SoD
 * rule and the birthright package are switched off at the end.
 */

const stamp = Date.now();
const tag = String(stamp).slice(-6);
const MAIL_DOMAIN = "meridian-e2e.test";
const mail = (who: string) => `${who}.${tag}@${MAIL_DOMAIN}`;
const name = (n: string) => `${n} (E2E ${tag})`;
const DEPT = { ap: `Accounts Payable ${tag}`, treasury: `Treasury ${tag}`, procurement: `Procurement ${tag}` };
const APP_NAME = `Ledgerline ERP ${tag}`;
const PACKAGE_NAME = `AP Starter Kit ${tag}`;
const SOD_POLICY = `Meridian AP segregation ${tag}`;
const AGENT_NAME = `Meridian Invoice Assistant ${tag}`;

const HR_MAPPINGS = [
  { source: "employee_id", target: "externalId" },
  { source: "full_name", target: "displayName" },
  { source: "work_email", target: "email" },
  { source: "department", target: "department" },
  { source: "job_title", target: "title" },
  { source: "manager_id", target: "managerExternalId" },
  { source: "employment_status", target: "status" },
];
const HR_HEADER = "employee_id,full_name,work_email,department,job_title,manager_id,employment_status";
const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const hrCsv = (rows: string[][]) => [HR_HEADER, ...rows.map((r) => r.map(cell).join(","))].join("\n");

// The people, as the HR system exports them. MSC-1001 is the IAM administrator
// test user, who signs in and approves as the team's line manager; the row only
// links that person to this source (same name, no department or title).
const PEOPLE = {
  diego: ["MSC-2001", name("Diego Alvarez"), mail("diego.alvarez"), DEPT.ap, "AP Specialist", "MSC-1001", "active"],
  priya: ["MSC-2002", name("Priya Raman"), mail("priya.raman"), DEPT.ap, "AP Specialist", "MSC-1001", "active"],
  tomasz: ["MSC-2003", name("Tomasz Nowak"), mail("tomasz.nowak"), DEPT.treasury, "Treasury Analyst", "MSC-1001", "active"],
  aisha: ["MSC-2004", name("Aisha Bello"), mail("aisha.bello"), DEPT.ap, "AP Team Lead", "MSC-1001", "active"],
  marcus: ["MSC-2005", name("Marcus Lee"), mail("marcus.lee"), DEPT.procurement, "Buyer", "MSC-1001", "active"],
} as const;
const LENA = ["MSC-2006", name("Lena Fischer"), mail("lena.fischer"), DEPT.ap, "AP Clerk", "MSC-1001", "active"];

// Ledgerline as its connector reads it.
const recent = new Date(Date.now() - 2 * 86_400_000).toISOString();
const ACCOUNTS: SeedAccount[] = [
  { externalId: "uid=dalvarez", raw: { id: "dalvarez", username: "dalvarez", email: mail("diego.alvarez"), lastLogin: recent } },
  { externalId: "uid=dalvarez-adm", raw: { id: "dalvarez-adm", username: "dalvarez-adm", email: mail("diego.alvarez"), privileged: true, lastLogin: recent } },
  { externalId: "uid=praman", raw: { id: "praman", username: "praman", email: mail("priya.raman"), lastLogin: recent } },
  { externalId: "uid=tnowak", raw: { id: "tnowak", username: "tnowak", email: mail("tomasz.nowak"), lastLogin: recent } },
  { externalId: "uid=abello", raw: { id: "abello", username: "abello", email: mail("aisha.bello"), lastLogin: recent } },
  { externalId: "uid=mlee", raw: { id: "mlee", username: "mlee", email: mail("marcus.lee"), lastLogin: "2025-03-02T08:15:00Z" } },
  // Left the company in 2025; nobody removed the account.
  { externalId: "uid=jharper", raw: { id: "jharper", username: "jharper", email: mail("james.harper"), lastLogin: "2025-06-30T17:40:00Z" } },
  { externalId: "uid=svc-invoice-sync", raw: { id: "svc-invoice-sync", username: "svc-invoice-sync", accountType: "service", owner: mail("priya.raman") } },
];
const ENT = { vendor: "AP_CREATE_VENDOR", pay: "AP_APPROVE_PAYMENT", view: "GL_VIEW", post: "GL_POST_JOURNAL", admin: "ERP_SYSADMIN" } as const;
const ENTITLEMENTS: SeedAccount[] = [
  { externalId: ENT.vendor, raw: {}, normalized: { name: "AP - Create vendor" } },
  { externalId: ENT.pay, raw: {}, normalized: { name: "AP - Approve payment" } },
  { externalId: ENT.view, raw: {}, normalized: { name: "GL - View ledger" } },
  { externalId: ENT.post, raw: {}, normalized: { name: "GL - Post journal entry" } },
  { externalId: ENT.admin, raw: {}, normalized: { name: "ERP - System administrator" } },
];
const grant = (account: string, entitlement: string): SeedAccount => ({ externalId: `uid=${account}|${entitlement}`, raw: {}, normalized: { accountExternalId: `uid=${account}`, entitlementExternalId: entitlement } });
// Years of access granted outside any request. Diego already holds the toxic pair.
const LEGACY = [
  grant("dalvarez", ENT.vendor),
  grant("dalvarez", ENT.pay),
  grant("dalvarez", ENT.view),
  grant("dalvarez-adm", ENT.admin),
  grant("praman", ENT.vendor),
  grant("praman", ENT.view),
  grant("tnowak", ENT.pay),
  grant("tnowak", ENT.view),
  grant("abello", ENT.vendor),
  grant("abello", ENT.view),
  grant("mlee", ENT.view),
  grant("jharper", ENT.pay),
  grant("svc-invoice-sync", ENT.view),
];
/** What the ERP shows now; each step changes it the way the real system would. */
let sourceGrants: SeedAccount[] = [...LEGACY];

const started = new Date(stamp).toISOString();
let tenantId = "";
const id = {
  iam: "",
  iamUser: "",
  readOnly: "",
  adminUser: "",
  hr: "",
  integration: "",
  app: "",
  workflow: "",
  pkg: "",
  sodPolicy: "",
  sodRule: "",
  request: "",
  campaign: "",
  agent: "",
  people: {} as Record<keyof typeof PEOPLE | "lena", string>,
  ents: {} as Record<keyof typeof ENT, string>,
};
type Account = { id: string; externalAccountRef: string; identityId: string | null; agentId: string | null; correlation: string; accountType: string };
const accounts: Record<string, Account> = {};

function db(): SupabaseClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });
}

async function importHr(request: APIRequestContext, rows: readonly (readonly string[])[]) {
  const res = await request.post(`/api/v1/integrations/identity-sources/${id.hr}/runs`, { data: { kind: "upload", mode: "partial", dryRun: false, csvText: hrCsv(rows.map((r) => [...r])) } });
  expect(res.status(), await res.text()).toBe(202);
  const runId = (await res.json()).data.id as string;
  let run: Record<string, unknown> = {};
  // A small file takes about 30 s on the nightly machine (birthright.spec);
  // the seven-row export with a manager passed 90 s there (24 Dec nightly).
  await expect
    .poll(
      async () => {
        run = (await (await request.get(`/api/v1/integrations/identity-sources/runs/${runId}`)).json()).data;
        return run.status;
      },
      { timeout: 150_000, intervals: [1000, 2000] },
    )
    .toMatch(/succeeded|partial|failed/);
  return run;
}

async function identity(request: APIRequestContext, identityId: string) {
  const res = await request.get(`/api/v1/identities/${identityId}`);
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()).data as Record<string, unknown>;
}

async function personByEmail(email: string): Promise<string> {
  const { data, error } = await db().from("identities").select("id").eq("tenant_id", tenantId).eq("email", email);
  expect(error).toBeNull();
  expect(data, email).toHaveLength(1);
  return data![0].id as string;
}

async function loadAccounts(request: APIRequestContext) {
  const res = await request.get(`/api/v1/access/accounts?applicationId=${id.app}&view=all`);
  expect(res.status()).toBe(200);
  for (const a of (await res.json()).data as Account[]) accounts[a.externalAccountRef] = a;
}

async function accountView(request: APIRequestContext, view: string) {
  return ((await (await request.get(`/api/v1/access/accounts?applicationId=${id.app}&view=${view}`)).json()).data as Account[]).map((a) => a.externalAccountRef).sort();
}

/** The connector reads the ERP again (its grants as `sourceGrants`), then access is reconciled: preview, then apply. */
async function readErp(request: APIRequestContext) {
  await replaceIntegrationObjects(id.integration, tenantId, "access_grant", sourceGrants);
  const preview = await request.post(`/api/v1/access/applications/${id.app}/access-reconciliations`, { data: { dryRun: true } });
  expect(preview.status(), await preview.text()).toBe(201);
  const applied = await request.post(`/api/v1/access/applications/${id.app}/access-reconciliations`, { data: { previewRunId: (await preview.json()).data.id } });
  expect(applied.status(), await applied.text()).toBe(201);
  return (await applied.json()).data.counts as { entitlements: Record<string, number>; grants: Record<string, number> };
}

type Step = { stage: number; approverKind: string; approverIdentityId: string | null; status: string };
type RequestView = { request: { id: string; status: string; approvalStage: number | null }; fulfilment: string; steps: Step[]; tasks: { id: string; kind: string; status: string }[] };
const requestView = async (ctx: APIRequestContext, requestId: string) => {
  const res = await ctx.get(`/api/v1/access/requests/${requestId}`);
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()).data as RequestView;
};
const decide = (ctx: APIRequestContext, requestId: string, decision: "approved" | "rejected", comment?: string) =>
  ctx.post(`/api/v1/access/requests/${requestId}/decision`, { data: { decision, comment } });

/** Takes a request through whichever levels are waiting: the line manager (IAM administrator), then the application owner (read-only user). */
async function approveThrough(requestId: string, iam: APIRequestContext, owner: APIRequestContext) {
  for (let i = 0; i < 4; i++) {
    const view = await requestView(iam, requestId);
    if (view.request.status !== "pending") return view;
    const byManager = await decide(iam, requestId, "approved", "Line manager approves");
    if (byManager.status() !== 200) {
      const byOwner = await decide(owner, requestId, "approved", "Application owner approves");
      expect(byOwner.status(), await byOwner.text()).toBe(200);
    }
  }
  return requestView(iam, requestId);
}

async function auditActions(objectId: string): Promise<{ action: string; actor_id: string | null; outcome: string; correlation_id: string }[]> {
  const { data, error } = await db().from("audit_logs").select("action, actor_id, outcome, correlation_id").eq("tenant_id", tenantId).eq("object_id", objectId).gte("created_at", started);
  expect(error).toBeNull();
  return (data ?? []) as { action: string; actor_id: string | null; outcome: string; correlation_id: string }[];
}

test.describe.serial("MVP journey: Meridian Supply Co. on WonderID", () => {
  test.describe.configure({ timeout: 240_000 });
  test.use({ storageState: authFile("adminOne") });
  let iam: APIRequestContext;
  let ro: APIRequestContext;
  let requester: APIRequestContext;
  const contexts: { close: () => Promise<void> }[] = [];

  test.beforeAll(async ({ browser }) => {
    for (const [key, set] of [
      ["iamAdminOne", (c: APIRequestContext) => (iam = c)],
      ["readOnly", (c: APIRequestContext) => (ro = c)],
      ["requester", (c: APIRequestContext) => (requester = c)],
    ] as const) {
      const ctx = await browser.newContext({ storageState: authFile(key) });
      contexts.push(ctx);
      set(ctx.request);
    }
    tenantId = await getTenantIdBySlug(TENANT_ONE.slug);
    const user = async (email: string) => (await db().from("users").select("id").eq("email", email).single()).data!.id as string;
    id.iamUser = await user(TEST_USERS.iamAdminOne.email);
    id.adminUser = await user(TEST_USERS.adminOne.email);
    const personOf = async (userId: string) => (await db().from("identities").select("id").eq("tenant_id", tenantId).eq("user_id", userId).eq("identity_type", "HUMAN").limit(1).single()).data!.id as string;
    id.iam = await personOf(id.iamUser);
    id.readOnly = await personOf(await user(TEST_USERS.readOnly.email));
  });

  test.afterAll(async () => {
    const admin = db();
    // Never leave a rule or a birthright package on in the shared organization.
    if (id.sodPolicy) await admin.from("policies").update({ status: "disabled" }).eq("tenant_id", tenantId).eq("id", id.sodPolicy);
    if (id.pkg) await admin.from("access_packages").update({ birthright_status: "off", birthright_approved_by: null, birthright_approved_at: null }).eq("tenant_id", tenantId).eq("id", id.pkg);
    for (const c of contexts) await c.close();
  });

  test("1 joiners: the HR export creates the team with their manager, reports the invalid row, and starts each one as a joiner", async ({ request }) => {
    const src = await request.post("/api/v1/integrations/identity-sources", {
      data: { template: "csv", name: `Meridian Workday export ${tag}`, attributeMappings: HR_MAPPINGS, authoritative: true, priority: 10, authoritativeFields: ["department", "title", "managerIdentityId", "status"] },
    });
    expect(src.status(), await src.text()).toBe(201);
    id.hr = (await src.json()).data.id as string;

    const iamEmail = TEST_USERS.iamAdminOne.email;
    const iamName = ((await identity(request, id.iam)).displayName as string) ?? iamEmail;
    const run = await importHr(request, [
      ["MSC-1001", iamName, iamEmail, "", "", "", "active"],
      ...Object.values(PEOPLE),
      ["MSC-2099", name("Bad Row"), "not-an-email", DEPT.ap, "Temp", "MSC-1001", "active"],
    ]);
    expect(run).toMatchObject({ status: "partial", createdCount: 5, recordsInvalid: 1, pendingCount: 0, leaverCount: 0 });

    for (const key of Object.keys(PEOPLE) as (keyof typeof PEOPLE)[]) id.people[key] = await personByEmail(PEOPLE[key][2]);
    expect(await identity(request, id.people.diego)).toMatchObject({ identityType: "HUMAN", displayName: name("Diego Alvarez"), department: DEPT.ap, title: "AP Specialist", managerIdentityId: id.iam, lifecycleState: "ACTIVE" });
    expect(await identity(request, id.people.tomasz)).toMatchObject({ department: DEPT.treasury, title: "Treasury Analyst", managerIdentityId: id.iam });
    // Nobody with the invalid address was created.
    const { data: bad } = await db().from("identities").select("id").eq("tenant_id", tenantId).eq("display_name", name("Bad Row"));
    expect(bad ?? []).toHaveLength(0);
    // Each new person is a joiner with a baseline-access task for their manager.
    const { data: events } = await db().from("identity_lifecycle_events").select("event_type").eq("tenant_id", tenantId).eq("identity_id", id.people.priya);
    expect((events ?? []).map((e) => e.event_type)).toContain("joiner");
    // Read-only members cannot import.
    expect((await ro.post(`/api/v1/integrations/identity-sources/${id.hr}/runs`, { data: { kind: "upload", mode: "partial", csvText: hrCsv([]) } })).status()).toBe(403);
  });

  test("2 onboard Ledgerline: approved by a second administrator, accounts linked to people, orphan, dormant, privileged and service accounts found", async ({ request }) => {
    id.integration = await seedIntegrationWithAccounts(TENANT_ONE.slug, `Ledgerline connector ${tag}`, ACCOUNTS);
    await replaceIntegrationObjects(id.integration, tenantId, "entitlement", ENTITLEMENTS);
    await replaceIntegrationObjects(id.integration, tenantId, "access_grant", sourceGrants);

    const app = await request.post("/api/v1/access/applications", {
      data: { name: APP_NAME, appType: "saas", businessOwnerIdentityId: id.readOnly, technicalOwnerIdentityId: id.readOnly, riskLevel: "high", dataClassification: "confidential" },
    });
    expect(app.status(), await app.text()).toBe(201);
    id.app = (await app.json()).data.id as string;
    const onb = (data: Record<string, unknown>, ctx: APIRequestContext = request) => ctx.post(`/api/v1/access/applications/${id.app}/onboarding`, { data });
    expect((await onb({ action: "start" })).status()).toBe(200);
    const configured = await onb({
      action: "configure",
      config: {
        integrationId: id.integration,
        accountIdentifierField: "id",
        correlationAccountField: "email",
        correlationIdentityField: "email",
        entitlementSource: "connector",
        requestPolicy: "manager_approval",
        certificationPolicy: "quarterly",
        provenanceEnabled: true,
      },
    });
    expect(configured.status(), await configured.text()).toBe(200);
    expect((await (await onb({ action: "validate" })).json()).data.validation.blockingFailures).toEqual([]);
    expect((await (await onb({ action: "simulate" })).json()).data.status).toBe("WAITING_FOR_APPROVAL");
    // Four-eyes: the administrator who set it up cannot approve it; a read-only member cannot either.
    expect((await onb({ action: "approve" }, ro)).status()).toBe(403);
    expect((await onb({ action: "approve" }, iam)).status()).toBe(200);
    expect((await onb({ action: "promote" })).status()).toBe(200);

    const rec = await request.post(`/api/v1/access/applications/${id.app}/reconciliations`);
    expect(rec.status(), await rec.text()).toBe(201);
    expect((await rec.json()).data).toMatchObject({ status: "succeeded", sourceAccounts: ACCOUNTS.length, created: ACCOUNTS.length, orphan: 1, ambiguous: 0 });
    await loadAccounts(request);
    expect(accounts.dalvarez).toMatchObject({ identityId: id.people.diego, correlation: "correlated", accountType: "standard" });
    expect(accounts["dalvarez-adm"]).toMatchObject({ identityId: id.people.diego, accountType: "privileged" });
    expect(accounts.abello).toMatchObject({ identityId: id.people.aisha, correlation: "correlated" });
    expect(accounts.jharper).toMatchObject({ identityId: null, correlation: "orphan" });
    expect(accounts["svc-invoice-sync"]).toMatchObject({ accountType: "service", correlation: "correlated" });
    expect(await identity(request, accounts["svc-invoice-sync"].identityId!)).toMatchObject({ identityType: "SERVICE_ACCOUNT", ownerIdentityId: id.people.priya });
    expect(await accountView(request, "orphan")).toEqual(["jharper"]);
    expect(await accountView(request, "privileged")).toEqual(["dalvarez-adm"]);
    expect(await accountView(request, "dormant")).toContain("mlee");
    expect(await accountView(request, "dormant")).not.toContain("dalvarez");

    // The first read of access is the baseline: legacy, with no rogue findings.
    const counts = await readErp(request);
    expect(counts.entitlements).toMatchObject({ added: ENTITLEMENTS.length });
    expect(counts.grants).toMatchObject({ added: LEGACY.length, unresolved: 0 });
    for (const key of Object.keys(ENT) as (keyof typeof ENT)[]) id.ents[key] = (await entitlementIdByRef(tenantId, id.app, ENT[key]))!;
    for (const ref of ["dalvarez", "praman", "tnowak", "mlee"]) {
      expect((await ledgerFor(tenantId, accounts[ref].id)).find((e) => e.entitlementId === id.ents.view)?.status, ref).toBe("LEGACY_EXCEPTION");
      expect(await accessFindings(tenantId, accounts[ref].id)).toEqual([]);
    }
    // A second read with nothing changed changes nothing.
    expect((await readErp(request)).grants).toMatchObject({ added: 0, removed: 0, unchanged: LEGACY.length });
  });

  test("2 birthright: two administrators turn on the AP starter kit; a new hire in Accounts Payable gets it at once, without a request", async ({ request }) => {
    const pkg = await request.post("/api/v1/access/packages", { data: { name: PACKAGE_NAME, description: "What every AP clerk needs on day one", eligibleIdentityTypes: ["HUMAN"], eligibleDepartments: [DEPT.ap] } });
    expect(pkg.status(), await pkg.text()).toBe(201);
    id.pkg = (await pkg.json()).data.id as string;
    expect((await request.post(`/api/v1/access/packages/${id.pkg}/resources`, { data: { applicationId: id.app, entitlementId: id.ents.view } })).status()).toBe(201);
    expect((await request.patch(`/api/v1/access/packages/${id.pkg}`, { data: { ownerIdentityId: id.iam, status: "active" } })).status()).toBe(200);
    const birthright = (ctx: APIRequestContext, action: string) => ctx.post(`/api/v1/access/packages/${id.pkg}/birthright`, { data: { action } });
    expect((await birthright(request, "request")).status()).toBe(200);
    const self = await birthright(request, "approve");
    expect(self.status()).toBe(403);
    expect((await self.json()).error.code).toBe("FOUR_EYES");
    expect((await (await birthright(iam, "approve")).json()).data.birthrightStatus).toBe("on");

    const run = await importHr(request, [LENA]);
    expect(run).toMatchObject({ createdCount: 1 });
    id.people.lena = await personByEmail(LENA[2]);
    await expect
      .poll(async () => (await db().from("access_package_assignments").select("identity_id, source, request_id").eq("tenant_id", tenantId).eq("package_id", id.pkg)).data ?? [], { timeout: 30_000 })
      .toEqual([expect.objectContaining({ identity_id: id.people.lena, source: "birthright", request_id: null })]);
    // People hired before it was on are not swept in, and nobody outside AP gets it.
    const { data: items } = await db().from("access_package_assignment_items").select("id, entitlement_id").eq("tenant_id", tenantId).in("assignment_id", ((await db().from("access_package_assignments").select("id").eq("tenant_id", tenantId).eq("package_id", id.pkg)).data ?? []).map((a) => a.id as string));
    expect((items ?? []).map((i) => i.entitlement_id)).toEqual([id.ents.view]);
    const { data: grants } = await db().from("access_grants").select("entitlement_id, fulfilment_status").eq("tenant_id", tenantId).in("access_package_assignment_item_id", (items ?? []).map((i) => i.id as string));
    expect(grants ?? []).toEqual([expect.objectContaining({ entitlement_id: id.ents.view, fulfilment_status: "pending_fulfilment" })]);
  });

  test("3 request: Priya asks to post journals; her line manager, then the application owner, approve; nobody out of turn or for their own request", async ({ request }) => {
    const wf = await request.post("/api/v1/access/approval-workflows", {
      data: {
        name: `Meridian manager then owner ${tag}`,
        description: "Line manager first, then the application owner.",
        levels: [
          { name: "Line manager", approvers: [{ kind: "manager" }] },
          { name: "Application owner", approvers: [{ kind: "application_owner" }] },
        ],
      },
    });
    expect(wf.status(), await wf.text()).toBe(201);
    id.workflow = (await wf.json()).data.id as string;
    const policy = await request.post("/api/v1/access/request-policies", {
      data: { applicationId: id.app, name: `Ledgerline requests ${tag}`, autoApprove: false, allowForOthers: "managers", approvalWorkflowId: id.workflow },
    });
    expect(policy.status(), await policy.text()).toBe(200);

    // Read-only members cannot ask for someone else.
    expect((await ro.post("/api/v1/access/requests", { data: { subjectIdentityId: id.people.priya, applicationId: id.app, entitlementId: id.ents.post, justification: "x" } })).status()).toBeGreaterThanOrEqual(400);
    const res = await request.post("/api/v1/access/requests", {
      data: { subjectIdentityId: id.people.priya, applicationId: id.app, entitlementId: id.ents.post, justification: "Covering month-end journal entries while the GL accountant is on leave" },
    });
    expect(res.status(), await res.text()).toBe(201);
    id.request = (await res.json()).data.id as string;
    let view = await requestView(request, id.request);
    expect(view.request).toMatchObject({ status: "pending", approvalStage: 1 });
    const live = view.steps.filter((s) => s.status !== "invalidated");
    expect(live.map((s) => [s.stage, s.approverKind, s.status])).toEqual([
      [1, "manager", "pending"],
      [2, "application_owner", "waiting"],
    ]);
    expect(live[0].approverIdentityId).toBe(id.iam);

    expect((await (await decide(request, id.request, "approved")).json()).error.code).toBe("SELF_APPROVAL");
    expect((await (await decide(ro, id.request, "approved")).json()).error.code).toBe("NOT_AN_APPROVER");
    expect((await (await decide(iam, id.request, "approved", "Yes, she covers month-end")).json()).data).toMatchObject({ status: "pending", approvalStage: 2 });
    expect((await decide(iam, id.request, "approved")).status()).not.toBe(200);
    expect((await (await decide(ro, id.request, "approved", "Owner agrees")).json()).data.status).toBe("approved");

    view = await requestView(request, id.request);
    expect(view.steps.filter((s) => s.status !== "invalidated").map((s) => s.status)).toEqual(["approved", "approved"]);
    expect(view.fulfilment).toBe("pending_fulfilment");
    expect(view.tasks).toEqual([expect.objectContaining({ kind: "grant", status: "open" })]);
  });

  test("4 fulfil and verify: the task is done by a person, and the request is verified only once Ledgerline shows the access", async ({ request }) => {
    const [task] = (await requestView(request, id.request)).tasks;
    // The task belongs to Ledgerline's owner (the read-only test user); a member who cannot read access cannot touch it.
    expect((await requester.post(`/api/v1/access/fulfilment-tasks/${task.id}`, { data: { action: "complete" } })).status()).toBe(403);
    expect((await ro.post(`/api/v1/access/fulfilment-tasks/${task.id}`, { data: { action: "complete", note: "Added in Ledgerline, change CHG-4471" } })).status()).toBe(200);
    expect((await requestView(request, id.request)).fulfilment).toBe("fulfilled_unverified");

    // A read before the ERP shows it verifies nothing.
    expect((await readErp(request)).grants).toMatchObject({ verified: 0 });
    expect((await requestView(request, id.request)).fulfilment).toBe("fulfilled_unverified");

    sourceGrants = [...sourceGrants, grant("praman", ENT.post)];
    expect((await readErp(request)).grants).toMatchObject({ added: 0, verified: 1 });
    expect((await requestView(request, id.request)).fulfilment).toBe("verified");
    expect((await ledgerFor(tenantId, accounts.praman.id)).find((e) => e.entitlementId === id.ents.post)?.status).toBe("VALID");
    expect(await accessFindings(tenantId, accounts.praman.id)).toEqual([]);
  });

  test("5 mover: Lena moves to Treasury; her starter kit goes to a 14-day review on her manager's task", async ({ request }) => {
    const assignment = async () =>
      (await db().from("access_package_assignments").select("id, status, review_due_at").eq("tenant_id", tenantId).eq("package_id", id.pkg).eq("identity_id", id.people.lena).limit(1).single()).data!;
    await importHr(request, [[LENA[0], LENA[1], LENA[2], DEPT.treasury, "Treasury Clerk", "MSC-1001", "active"]]);
    expect(await identity(request, id.people.lena)).toMatchObject({ department: DEPT.treasury, title: "Treasury Clerk" });
    await expect.poll(async () => (await assignment()).review_due_at, { timeout: 30_000 }).not.toBeNull();
    expect(Math.round((new Date((await assignment()).review_due_at as string).getTime() - Date.now()) / 86_400_000)).toBe(14);
    expect((await assignment()).status).not.toBe("revoked");
    const { data: tasks } = await db().from("identity_lifecycle_tasks").select("assignee_identity_id, detail").eq("tenant_id", tenantId).eq("identity_id", id.people.lena).eq("task_type", "review_access").order("created_at", { ascending: false }).limit(1);
    expect(tasks?.[0]?.assignee_identity_id).toBe(id.iam);
    expect((tasks?.[0]?.detail as { birthrightReview?: { packageName: string }[] })?.birthrightReview?.map((r) => r.packageName)).toEqual([PACKAGE_NAME]);
    const { data: events } = await db().from("identity_lifecycle_events").select("event_type").eq("tenant_id", tenantId).eq("identity_id", id.people.lena);
    expect((events ?? []).map((e) => e.event_type)).toEqual(expect.arrayContaining(["joiner", "mover"]));
  });

  test("6 leaver: Aisha is terminated in the HR export; each access becomes a removal due within a day, verified when Ledgerline drops it", async ({ request }) => {
    const aisha = PEOPLE.aisha;
    const run = await importHr(request, [[aisha[0], aisha[1], aisha[2], aisha[3], aisha[4], aisha[5], "terminated"]]);
    expect(run).toMatchObject({ updatedCount: 1 });
    expect(await identity(request, id.people.aisha)).toMatchObject({ lifecycleState: "TERMINATED" });

    const held = (await grantsOf(tenantId, accounts.abello.id)).filter((g) => !g.revokedAt);
    expect(held.map((g) => g.entitlementId).sort()).toEqual([id.ents.vendor, id.ents.view].sort());
    const { data: grantRows } = await db().from("access_grants").select("id").eq("tenant_id", tenantId).eq("account_id", accounts.abello.id).is("revoked_at", null);
    const grantIds = (grantRows ?? []).map((g) => g.id as string);
    const { data: tasks } = await db().from("access_fulfilment_tasks").select("id, kind, status, reason, due_at, created_at, removal_grant_id").eq("tenant_id", tenantId).in("removal_grant_id", grantIds);
    expect(tasks ?? []).toHaveLength(2);
    for (const t of tasks!) {
      expect(t).toMatchObject({ kind: "remove", status: "open", reason: "leaver" });
      expect(Date.parse(t.due_at as string) - Date.parse(t.created_at as string)).toBeLessThanOrEqual(86_400_000 + 5_000);
    }
    const { data: opened } = await db().from("audit_logs").select("id").eq("tenant_id", tenantId).eq("object_id", id.people.aisha).eq("action", "access.leaver_removals_opened").eq("outcome", "success");
    expect(opened ?? []).toHaveLength(1);

    // IT disables her in Ledgerline and closes the tasks; the next read confirms both removals.
    for (const t of tasks!) expect((await request.post(`/api/v1/access/fulfilment-tasks/${t.id}`, { data: { action: "complete", note: "Removed on her last day" } })).status()).toBe(200);
    sourceGrants = sourceGrants.filter((g) => !g.externalId.startsWith("uid=abello|"));
    expect((await readErp(request)).grants).toMatchObject({ revoked: 2 });
    expect((await grantsOf(tenantId, accounts.abello.id)).every((g) => g.revokedAt)).toBe(true);
    // Both access entries are revoked (the account itself is still listed by Ledgerline).
    const ledger = await ledgerFor(tenantId, accounts.abello.id);
    for (const ent of [id.ents.vendor, id.ents.view]) expect(ledger.find((e) => e.entitlementId === ent)?.status, ent).toBe("REVOKED");
    // The termination SLA report lists it.
    const report = await request.get("/api/v1/reports/leaver_removal_sla");
    expect(report.status(), await report.text()).toBe(200);
    const rows = ((await report.json()).data.rows as { fields: Record<string, unknown> }[]).filter((r) => r.fields.application === APP_NAME);
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });

  test("8 SoD block: Create vendor must not be held with Approve payment; the request is refused with the reason, audited, and unrelated access still goes through", async ({ request }) => {
    const policy = await request.post("/api/v1/policies", { data: { name: SOD_POLICY, policyCategory: "identity", action: "block", severity: "high" } });
    expect(policy.status(), await policy.text()).toBe(201);
    id.sodPolicy = (await policy.json()).data.id as string;
    const rule = await request.post(`/api/v1/policies/${id.sodPolicy}/rules`, { data: { ruleType: "rbac", condition: { conflictingAccess: { left: [id.ents.vendor], right: [id.ents.pay] } } } });
    expect(rule.status(), await rule.text()).toBe(201);
    id.sodRule = (await rule.json()).data.id as string;

    // Priya creates vendors; she may not also approve payments.
    const refused = await request.post("/api/v1/access/requests", { data: { subjectIdentityId: id.people.priya, applicationId: id.app, entitlementId: id.ents.pay, justification: "Backup approver for the payment run" } });
    expect(refused.status()).toBe(409);
    const body = await refused.json();
    expect(body.error.code).toBe("SOD_CONFLICT");
    expect(body.error.message).toContain(SOD_POLICY);
    expect(body.error.message).toContain("AP - Create vendor");
    expect(body.error.message).toContain("AP - Approve payment");
    // The other way round, too: Tomasz approves payments and may not create vendors.
    const reverse = await request.post("/api/v1/access/requests", { data: { subjectIdentityId: id.people.tomasz, applicationId: id.app, entitlementId: id.ents.vendor, justification: "Onboarding a new bank as a vendor" } });
    expect((await reverse.json()).error?.code).toBe("SOD_CONFLICT");
    const { data: audit } = await db().from("audit_logs").select("outcome, metadata").eq("tenant_id", tenantId).eq("action", "access.sod_access_conflict").eq("metadata->>identityId", id.people.priya).gte("created_at", started);
    expect((audit ?? []).some((a) => a.outcome === "failure")).toBe(true);
    // Nothing was created for the refused request.
    const { data: none } = await db().from("access_requests").select("id").eq("tenant_id", tenantId).eq("subject_identity_id", id.people.priya).eq("entitlement_id", id.ents.pay);
    expect(none ?? []).toHaveLength(0);
    // Unrelated access is unaffected: it goes to the workflow as usual.
    const ok = await request.post("/api/v1/access/requests", { data: { subjectIdentityId: id.people.marcus, applicationId: id.app, entitlementId: id.ents.post, justification: "Posting accruals for purchase orders" } });
    expect(ok.status(), await ok.text()).toBe(201);
    expect((await ok.json()).data.status).toBe("pending");
  });

  test("9 SoD exception: Diego already holds both; one administrator asks to accept it with a control, another approves, then revokes", async ({ page, browser }) => {
    const rowOf = (p: typeof page) => p.getByTestId("held-access-conflicts").getByRole("row").filter({ hasText: name("Diego Alvarez") });
    await page.goto("/sod/conflicts");
    const row = rowOf(page);
    await expect(row).toContainText("Violation");
    // Priya (one side only) and Tomasz (the other side only) are not listed.
    await expect(page.getByTestId("held-access-conflicts")).not.toContainText(name("Priya Raman"));
    await expect(page.getByTestId("held-access-conflicts")).not.toContainText(name("Tomasz Nowak"));
    await row.getByText("Accept with a control…").click();
    await row.getByLabel("Why it is needed").fill("Only two people in AP until the new hire starts in February");
    await row.getByLabel("Compensating control").fill("The finance director reviews every vendor Diego creates and every payment he approves, weekly");
    await row.getByRole("button", { name: "Ask for approval" }).click();
    await expect(row).toContainText("Exception waiting");
    await page.reload();
    await expect(rowOf(page)).toContainText("Exception waiting");
    await expect(rowOf(page).getByText("Decide…")).toHaveCount(0);

    const ctx = await browser.newContext({ storageState: authFile("iamAdminOne") });
    const p2 = await ctx.newPage();
    await p2.goto("/sod/conflicts");
    await rowOf(p2).getByText("Decide…").click();
    await expect(rowOf(p2)).toContainText("The finance director reviews every vendor Diego creates");
    await rowOf(p2).getByRole("button", { name: "Approve" }).click();
    await expect(rowOf(p2)).toContainText("Mitigated until");
    await p2.reload();
    await expect(rowOf(p2)).toContainText("Mitigated until");

    const { data: exc } = await db().from("policy_exceptions").select("id, status, requested_by, decided_by, scope_type, scope_id, expires_at").eq("tenant_id", tenantId).eq("identity_id", id.people.diego).eq("scope_type", "access_combination");
    expect(exc).toHaveLength(1);
    expect(exc![0]).toMatchObject({ status: "active", requested_by: id.adminUser, decided_by: id.iamUser, scope_id: id.sodRule });
    expect(new Date(exc![0].expires_at as string).getTime()).toBeGreaterThan(Date.now());

    await rowOf(p2).getByRole("button", { name: "Revoke" }).click();
    await expect(rowOf(p2)).toContainText("Violation");
    await p2.reload();
    await expect(rowOf(p2)).toContainText("Violation");
    await ctx.close();
    const actions = (await auditActions(exc![0].id as string)).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["access.sod_exception_requested", "access.sod_exception_decided", "access.sod_exception_revoked"]));
  });

  test("10 rogue access: someone adds Marcus as ERP administrator directly in Ledgerline; it is flagged, removed through a request, verified, and the finding resolves", async ({ request }) => {
    sourceGrants = [...sourceGrants, grant("mlee", ENT.admin)];
    expect((await readErp(request)).grants).toMatchObject({ added: 1 });
    const findingOf = async () =>
      (await db().from("risk_findings").select("id, status, resolution_type, remediation_request_id, severity").eq("tenant_id", tenantId).eq("category", "rogue_access").eq("account_id", accounts.mlee.id).eq("entitlement_id", id.ents.admin).order("created_at", { ascending: false }).limit(1)).data?.[0];
    await expect.poll(async () => (await findingOf())?.status, { timeout: 60_000 }).toBe("open");
    expect((await ledgerFor(tenantId, accounts.mlee.id)).find((e) => e.entitlementId === id.ents.admin)?.status).toBe("ROGUE");
    // Marcus's long-standing ledger access is not rogue.
    expect((await accessFindings(tenantId, accounts.mlee.id)).filter((f) => f.entitlementId === id.ents.view)).toEqual([]);

    const finding = (await findingOf())!;
    expect((await requester.post(`/api/v1/findings/${finding.id}/request-removal`)).status()).toBeGreaterThanOrEqual(400);
    const asked = await request.post(`/api/v1/findings/${finding.id}/request-removal`);
    expect(asked.status(), await asked.text()).toBeLessThan(300);
    await expect.poll(async () => (await findingOf())?.status).toBe("remediation_in_progress");
    const removalId = (await findingOf())!.remediation_request_id as string;
    expect(removalId).toBeTruthy();
    const removal = await approveThrough(removalId, iam, ro);
    expect(removal.request.status).toBe("approved");
    expect(removal.tasks.map((t) => t.kind)).toEqual(["remove"]);
    expect((await request.post(`/api/v1/access/fulfilment-tasks/${removal.tasks[0].id}`, { data: { action: "complete", note: "Admin role removed in Ledgerline" } })).status()).toBe(200);

    sourceGrants = sourceGrants.filter((g) => g.externalId !== `uid=mlee|${ENT.admin}`);
    expect((await readErp(request)).grants).toMatchObject({ revoked: 1 });
    await expect.poll(async () => (await findingOf())?.status, { timeout: 60_000 }).toBe("resolved");
    expect((await findingOf())?.resolution_type).toBe("verified_fixed");
    expect((await requestView(request, removalId)).fulfilment).toBe("verified");
  });

  test("7 access review: a manager campaign over Ledgerline; the manager keeps Diego's access, revokes Marcus's unused ledger access, and the revoke becomes an approved removal", async ({ request }) => {
    const launched = await request.post("/api/v1/compliance/campaigns", {
      data: { name: `Ledgerline Q4 manager review ${tag}`, scopeType: "identity_access", scope: { applicationId: id.app }, cadence: "one_time", reviewerKind: "manager", reviewerId: id.adminUser },
    });
    expect(launched.status(), await launched.text()).toBe(200);
    id.campaign = (await launched.json()).data.id as string;
    type Item = { id: string; identityId: string | null; accountId: string | null; reviewerId: string; snapshot: { accessGrant: { entitlementName: string } } };
    let items: Item[] = [];
    await expect
      .poll(async () => {
        items = (await (await request.get(`/api/v1/compliance/campaigns/${id.campaign}/items`)).json()).data as Item[];
        // Diego's four grants (three on his account, one on his admin account) and Marcus's ledger access.
        return items.filter((i) => i.identityId === id.people.diego).length >= 4 && items.some((i) => i.accountId === accounts.mlee.id);
      }, { timeout: 60_000 })
      .toBe(true);
    // Each person's access goes to their line manager; the orphan and the leaver's revoked access are not reviewed.
    const forDiego = items.filter((i) => i.identityId === id.people.diego);
    expect(forDiego.length).toBeGreaterThanOrEqual(3);
    expect(forDiego.every((i) => i.reviewerId === id.iamUser)).toBe(true);
    expect(items.map((i) => i.accountId)).not.toContain(accounts.jharper.id);
    expect(items.map((i) => i.accountId)).not.toContain(accounts.abello.id);

    const review = (ctx: APIRequestContext, itemId: string, decision: string, justification: string) => ctx.post(`/api/v1/compliance/items/${itemId}/decisions`, { data: { decision, justification } });
    const diegoView = forDiego.find((i) => i.accountId === accounts.dalvarez.id && i.snapshot.accessGrant.entitlementName === "GL - View ledger")!;
    const marcusView = items.find((i) => i.accountId === accounts.mlee.id && i.snapshot.accessGrant.entitlementName === "GL - View ledger")!;
    expect(diegoView && marcusView).toBeTruthy();
    expect((await review(ro, diegoView.id, "approve", "Looks right")).status()).toBe(403);
    expect((await review(iam, diegoView.id, "approve", "Needs the ledger for reconciliations")).status()).toBe(200);
    const revoked = await review(iam, marcusView.id, "revoke", "Has not signed in since March 2025");
    expect(revoked.status(), await revoked.text()).toBe(200);
    const removalId = (await revoked.json()).data.remediationId as string;
    const removal = await requestView(request, removalId);
    expect(removal.request.status).toBe("approved");
    expect(removal.tasks.map((t) => t.kind)).toEqual(["remove"]);

    // Evidence: the closed-loop report shows the revoke against the campaign until Ledgerline confirms it.
    const closure = await request.get("/api/v1/reports/revocation_closure");
    expect(closure.status(), await closure.text()).toBe(200);
    const row = ((await closure.json()).data.rows as { id: string; fields: Record<string, unknown> }[]).find((r) => r.id === marcusView.id);
    expect(row?.fields).toMatchObject({ outcome: "pending", campaign: `Ledgerline Q4 manager review ${tag}` });
    const { data: recorded } = await db().from("audit_logs").select("id").eq("tenant_id", tenantId).eq("action", "compliance.decision_recorded").eq("actor_id", id.iamUser).gte("created_at", started);
    expect((recorded ?? []).length).toBeGreaterThanOrEqual(2);
  });

  test("11 AI agent: owned, contracted and taken live; the gateway allows what the contract approves and denies the rest; a call around the gateway stops it", async ({ request, baseURL }) => {
    const created = await request.post("/api/v1/agents", { data: { agentName: AGENT_NAME, agentType: "automation", purpose: "Match supplier invoices to purchase orders in Ledgerline", environment: "production" } });
    expect(created.status(), await created.text()).toBe(201);
    id.agent = (await created.json()).data.id as string;
    const lifecycle = (toState: string, ctx: APIRequestContext = request) => ctx.post(`/api/v1/agents/${id.agent}/lifecycle`, { data: { toState, reason: `MVP journey ${tag}` } });

    // Registration needs a business and a technical owner.
    expect((await lifecycle("REGISTERED")).status()).toBe(412);
    expect((await request.post(`/api/v1/agents/${id.agent}/owners`, { data: { ownerType: "business_owner", userId: id.adminUser } })).status()).toBe(201);
    expect((await request.post(`/api/v1/agents/${id.agent}/owners`, { data: { ownerType: "technical_owner", userId: id.iamUser } })).status()).toBe(201);
    expect((await lifecycle("REGISTERED")).status()).toBe(200);
    // Approval needs a contract (its SHOULD).
    expect((await lifecycle("APPROVED")).status()).toBe(412);
    const contract = await request.post(`/api/v1/agents/${id.agent}/contracts`, {
      data: {
        purpose: "Match supplier invoices to purchase orders",
        ownerSummary: "Accounts Payable",
        approvedApplications: [APP_NAME],
        approvedData: ["financial"],
        approvedActions: ["READ", "MATCH"],
        prohibitedActions: ["DELETE", "APPROVE_PAYMENT"],
        autonomyLevel: 3,
        allowedEnvironments: ["production"],
      },
    });
    expect(contract.status(), await contract.text()).toBe(201);
    expect((await lifecycle("APPROVED", ro)).status()).toBe(403);
    for (const state of ["APPROVED", "PROVISIONED", "ACTIVE"]) {
      const res = await lifecycle(state);
      expect(res.status(), `${state}: ${await res.text()}`).toBe(200);
      expect((await res.json()).data.lifecycleState).toBe(state);
    }

    const conn: ReceivingConnection = await openConnection(request, "runtime-gateway", `Meridian agent runtime ${tag}`);
    const key = await request.post(`/api/v1/agents/${id.agent}/api-keys`, { data: { name: "invoice assistant runtime" } });
    expect(key.status()).toBe(201);
    const secret = (await key.json()).data.secret as string;
    const anon = await playwrightRequest.newContext({ baseURL });
    try {
      const ask = async (body: Record<string, unknown>) => {
        const res = await anon.post(conn.authorize, { headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, data: { requestId: `${tag}-${Math.random().toString(36).slice(2)}`, ...body } });
        expect(res.status(), await res.text()).toBe(200);
        return (await res.json()).data as { decision: string; effectiveDecision: string; code: string; steps: { step: string; code: string; outcome: string }[] };
      };
      const codes = (d: { steps: { code: string }[] }) => d.steps.map((s) => s.code);
      // SHOULD: reading is approved.
      const read = await ask({ action: "READ" });
      expect(read.decision).toBe("ALLOW");
      expect(codes(read)).toEqual(expect.arrayContaining(["AGENT_OPERATING", "APPROVED"]));
      // Prohibited and unapproved actions, and an application outside the contract, are denied.
      expect(codes(await ask({ action: "DELETE" }))).toContain("ACTION_PROHIBITED");
      expect(codes(await ask({ action: "EXPORT" }))).toContain("ACTION_NOT_APPROVED");
      const crm = await ask({ action: "READ", application: "Salesforce" });
      expect(crm.decision).toBe("DENY");
      expect(codes(crm)).toContain("APPLICATION_NOT_APPROVED");

      // Emergency stop: the agent may act only through the gateway; a direct call is critical and stops it.
      expect((await ro.put(`/api/v1/agents/${id.agent}/gateway-only`, { data: { enabled: true } })).status()).toBe(403);
      expect((await request.put(`/api/v1/agents/${id.agent}/gateway-only`, { data: { enabled: true } })).status()).toBe(200);
      const sent = await sendEvents(anon, conn, { eventTime: new Date().toISOString(), action: "EXPORT", success: true, tool: `vendor_bank_export_${tag}`, eventType: "TOOL_EXECUTED", agentIdentityRef: id.agent });
      expect(sent.status(), await sent.text()).toBe(202);
      const evaluated = await request.post(`/api/v1/risk/agents/${id.agent}/evaluate`);
      expect(evaluated.status(), await evaluated.text()).toBe(200);
      const bypass = ((await evaluated.json()).data as { category: string; severity: string }[]).find((f) => f.category === "gateway_bypass");
      expect(bypass?.severity).toBe("critical");
      const after = await ask({ action: "READ" });
      expect(after.effectiveDecision).toBe("DENY");
      expect(codes(after)).toContain("AGENT_SUSPENDED");
    } finally {
      await anon.dispose();
    }
    const actions = (await auditActions(id.agent)).map((a) => a.action);
    expect(actions.filter((a) => a === "agent.lifecycle_transitioned").length).toBeGreaterThanOrEqual(4);
  });

  test("12 audit: every step is recorded with actor, outcome and correlation, and the organization's hash chain verifies", async ({ request }) => {
    test.setTimeout(240_000);
    const req = await auditActions(id.request);
    expect(req.map((a) => a.action)).toEqual(expect.arrayContaining(["access.request_submitted", "access.approval_step_approved", "access.request_approved"]));
    const approvals = req.filter((a) => a.action === "access.approval_step_approved");
    expect(approvals.map((a) => a.actor_id).sort()).toEqual([id.iamUser, (await db().from("users").select("id").eq("email", TEST_USERS.readOnly.email).single()).data!.id].sort());
    for (const a of req) {
      expect(a.outcome).toMatch(/^(success|failure)$/);
      expect(a.correlation_id).toBeTruthy();
    }
    expect((await auditActions(id.pkg)).map((a) => a.action)).toEqual(expect.arrayContaining(["access.package_birthright_requested", "access.package_birthright_approved"]));
    expect((await auditActions(id.hr)).map((a) => a.action)).toEqual(expect.arrayContaining(["identity_source.created"]));
    const verified = await request.get("/api/v1/audit/integrity");
    expect(verified.status(), await verified.text()).toBe(200);
    const report = (await verified.json()).data as { intact: boolean; brokenAtSeq: number | null; checked: number };
    expect(report).toMatchObject({ intact: true, brokenAtSeq: null });
    expect(report.checked).toBeGreaterThan(0);
  });

  test("the pages show it: an old identity link opens the person's number page, and the request shows as verified", async ({ page }) => {
    await page.goto(`/identities/${id.people.priya}`);
    await expect(page).toHaveURL(/\/identities\/\d+$/);
    await expect(page.getByRole("heading", { level: 1, name: name("Priya Raman") })).toBeVisible();
    await expect(page.getByText(DEPT.ap).first()).toBeVisible();
    await expect(page.getByText(/Created by|Created on/).first()).toBeVisible();
    await page.goto(`/access/requests/${id.request}`);
    await expect(page).toHaveURL(/\/access\/requests\/\d+$/);
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Access Requests");
    await expect(page.getByText("GL - Post journal entry").first()).toBeVisible();
  });

  test("another organization sees none of it", async ({ browser }) => {
    const two = await browser.newContext({ storageState: authFile("adminTwo") });
    const r = two.request;
    expect((await r.get(`/api/v1/identities/${id.people.diego}`)).status()).toBe(404);
    expect((await r.get(`/api/v1/access/requests/${id.request}`)).status()).toBe(404);
    const accountsSeen = await r.get(`/api/v1/access/accounts?applicationId=${id.app}&view=all`);
    expect(accountsSeen.status() === 200 ? (await accountsSeen.json()).data : []).toEqual([]);
    const itemsSeen = await r.get(`/api/v1/compliance/campaigns/${id.campaign}/items`);
    expect(itemsSeen.status() === 200 ? (await itemsSeen.json()).data : []).toEqual([]);
    expect((await r.get(`/api/v1/agents/${id.agent}`)).status()).toBe(404);
    // Their own SoD rule does not touch this organization's people, and they cannot decide this organization's requests.
    expect((await r.post(`/api/v1/access/requests/${id.request}/decision`, { data: { decision: "approved" } })).status()).toBe(404);
    const p = await two.newPage();
    await p.goto("/sod/conflicts");
    await expect(p.getByRole("heading", { name: "SoD Conflicts" })).toBeVisible();
    await expect(p.getByText(name("Diego Alvarez"))).toHaveCount(0);
    await two.close();
  });
});
