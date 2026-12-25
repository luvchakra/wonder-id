// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- an in-memory database fake: rows are untyped by design */
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * QA-P0-18 — Runtime Gateway security suite (master §24).
 *
 * Attack cases against the gateway's real decision path, composed end to
 * end: agent API key verification (`verifyAgentApiKey`) → request
 * validation (`parseGatewayRequest`) → feature-flag mode → emergency
 * controls → Identity's runtime profile → Access's fact loader and
 * deterministic engine → the decision record. Only the database is
 * replaced, by an in-memory store holding two organizations, which also
 * records every query so the suite can prove each read was scoped to the
 * key's organization (§14).
 *
 * Cases: forged tenant, agent, identity and delegator ids; another
 * organization's key, revoked, expired and suspended-organization keys;
 * replayed and concurrent duplicate requests; policy bypass through
 * spelling, unapproved data, tools, applications and access that IAM does
 * not hold; observe-only never blocking (except emergency controls);
 * enforce mode blocking; fail-safe DENY when any fact cannot be read.
 *
 * The HTTP layer (connection routing, an agent key at another
 * organization's connection) is covered against the real app by
 * tests/e2e/runtime-gateway.spec.ts and gateway-attacks.spec.ts.
 */

type Row = Record<string, any>;
type Op = "eq" | "neq" | "is" | "in" | "lte" | "gt";

let db: Record<string, Row[]> = {};
let failTable: string | null = null;
/** Every query: its table and the tenant ids it filtered on. */
let queries: Array<{ table: string; tenantFilters: unknown[]; keyLookup: boolean }> = [];

// Tables that are not customer-owned (platform catalogue) or that are
// looked up by a secret's hash before any tenant is known.
const UNSCOPED_OK = new Set(["platform_feature_flags"]);

const get = (r: Row, path: string) => path.split(".").reduce<any>((o, k) => o?.[k], r);

function from(table: string) {
  const filters: Array<[string, Op, unknown]> = [];
  let inserting: Row | null = null;
  let patch: Row | null = null;
  const record = { table, tenantFilters: [] as unknown[], keyLookup: false };
  queries.push(record);

  const matches = (r: Row) =>
    filters.every(([c, op, v]) => {
      const a = get(r, c);
      switch (op) {
        case "eq":
          return a === v;
        case "neq":
          return a !== v;
        case "is":
          return v === null ? a == null : a === v;
        case "in":
          return (v as unknown[]).includes(a);
        case "lte":
          return a <= (v as string);
        case "gt":
          return a > (v as string);
      }
    });
  const fail = () => ({ data: null, error: { code: "XX000", message: `${table} unavailable` } });
  const rows = () => (db[table] ?? []).filter(matches);

  const run = (): { data: any; error: any } => {
    if (failTable === table) return fail();
    if (inserting) {
      if (table === "runtime_decisions") {
        const dup = (db[table] ?? []).some((r) => r.tenant_id === inserting!.tenant_id && r.agent_id === inserting!.agent_id && r.request_id === inserting!.request_id);
        if (dup) return { data: null, error: { code: "23505", message: "duplicate key" } };
      }
      if (table === "runtime_events" && (db[table] ?? []).some((r) => r.dedupe_key === inserting!.dedupe_key)) {
        return { data: null, error: { code: "23505", message: "duplicate key" } };
      }
      const row = { id: `${table}-${(db[table] ?? []).length + 1}`, created_at: new Date().toISOString(), ...inserting };
      (db[table] ??= []).push(row);
      return { data: row, error: null };
    }
    if (patch) {
      for (const r of rows()) Object.assign(r, patch);
      return { data: null, error: null };
    }
    return { data: rows(), error: null };
  };

  const filter = (op: Op) => (c: string, v: unknown) => {
    filters.push([c, op, v]);
    if (c === "tenant_id") record.tenantFilters.push(v);
    if (table === "agent_api_keys" && c === "key_hash") record.keyLookup = true;
    return chain;
  };
  const chain: Record<string, any> = {
    select: () => chain,
    order: () => chain,
    limit: () => chain,
    returns: () => chain,
    eq: filter("eq"),
    neq: filter("neq"),
    is: filter("is"),
    in: filter("in"),
    lte: filter("lte"),
    gt: filter("gt"),
    insert: (row: Row) => {
      inserting = row;
      // An insert is scoped by the tenant it writes.
      record.tenantFilters.push(row.tenant_id);
      return chain;
    },
    update: (p: Row) => ((patch = p), chain),
    maybeSingle: async () => {
      const r = run();
      return r.error ? r : { data: r.data[0] ?? null, error: null };
    },
    single: async () => {
      const r = run();
      return r.error ? r : { data: Array.isArray(r.data) ? r.data[0] : r.data, error: null };
    },
    then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => Promise.resolve(run()).then(resolve, reject),
  };
  return chain;
}

vi.mock("@/lib/db/supabaseServer", () => ({ supabaseServiceRole: () => ({ from }), supabaseServer: async () => ({ from }) }));

let audits: Row[] = [];
vi.mock("@/lib/audit/writeAudit", () => ({ writeAudit: async (e: Row) => void audits.push(e) }));

let background: Promise<unknown>[] = [];
vi.mock("@/lib/shared/afterResponse", () => ({ runAfterResponse: (task: () => Promise<unknown>) => void background.push(task()) }));

const notified = vi.fn(async () => undefined);
vi.mock("@/modules/runtime-assurance/decisionNotifications", () => ({ notifyForDecision: (...a: unknown[]) => notified(...(a as [])) }));

// The barrels are replaced by the real implementations they re-export, so
// the suite runs the real code without loading every module in the app.
vi.mock("@/modules/platform-admin/service", async () => {
  const flags = await vi.importActual<typeof import("@/modules/platform-admin/featureFlags")>("@/modules/platform-admin/featureFlags");
  return { getFeatureFlags: flags.getFeatureFlags };
});
vi.mock("@/modules/agent-identity/service", async () => {
  const p = await vi.importActual<typeof import("@/modules/agent-identity/runtimeProfile")>("@/modules/agent-identity/runtimeProfile");
  return { getAgentRuntimeProfile: p.getAgentRuntimeProfile };
});
vi.mock("@/modules/access-governance/service", async () => {
  const loader = await vi.importActual<typeof import("@/modules/access-governance/runtimeDecisionLoader")>("@/modules/access-governance/runtimeDecisionLoader");
  const rules = await vi.importActual<typeof import("@/modules/access-governance/agentDelegationRules")>("@/modules/access-governance/agentDelegationRules");
  return { evaluateRuntimeRequest: loader.evaluateRuntimeRequest, evaluateToolVisibility: loader.evaluateToolVisibility, parseOnBehalfOf: rules.parseOnBehalfOf };
});

import { generateAgentApiKey, verifyAgentApiKey } from "@/lib/security/agentApiKeys";
import { authorizeRuntimeRequest, filterGatewayTools, parseGatewayRequest } from "@/modules/runtime-assurance/gateway";

// ---------------------------------------------------------------- fixtures

const TA = "aaaaaaaa-0000-4000-8000-000000000001";
const TB = "bbbbbbbb-0000-4000-8000-000000000001";
const AGENT_A = "aaaaaaaa-0000-4000-8000-0000000000a1";
const AGENT_A2 = "aaaaaaaa-0000-4000-8000-0000000000a2";
const AGENT_B = "bbbbbbbb-0000-4000-8000-0000000000b1";
const IDENT_A = "aaaaaaaa-0000-4000-8000-00000000001d";
const IDENT_A2 = "aaaaaaaa-0000-4000-8000-00000000002d";
const IDENT_B = "bbbbbbbb-0000-4000-8000-00000000001d";
const USER_A = "aaaaaaaa-0000-4000-8000-00000000e001";
const USER_B = "bbbbbbbb-0000-4000-8000-00000000e001";

const DAY = 86_400_000;
const iso = (offset: number) => new Date(Date.now() + offset).toISOString();

type Key = { secret: string; id: string };
let keys: Record<string, Key> = {};

function addKey(name: string, tenantId: string, agentId: string, extra: Row = {}, tenantStatus = "active") {
  const k = generateAgentApiKey();
  const id = `key-${name}`;
  db.agent_api_keys.push({
    id,
    tenant_id: tenantId,
    agent_id: agentId,
    key_hash: k.hash,
    expires_at: null,
    last_used_at: null,
    revoked_at: null,
    tenants: { status: tenantStatus },
    agents: { tenant_id: tenantId },
    ...extra,
  });
  keys[name] = { secret: k.secret, id };
}

function contract(tenantId: string, agentId: string, extra: Row = {}): Row {
  return {
    id: `contract-${agentId}`,
    tenant_id: tenantId,
    agent_id: agentId,
    status: "active",
    approved_applications: ["Snowflake"],
    approved_data: ["financial"],
    prohibited_data: ["pii"],
    approved_actions: ["READ", "REPORT"],
    prohibited_actions: ["DELETE"],
    actions_requiring_approval: ["EXPORT"],
    allowed_tools: ["query_sales", "drop_table"],
    autonomy_level: 3,
    maximum_risk: "high",
    ...extra,
  };
}

const grant = (tenantId: string, agentId: string, app: string, extra: Row = {}): Row => ({
  tenant_id: tenantId,
  accounts: { agent_id: agentId, tenant_id: tenantId },
  entitlements: { applications: { name: app } },
  revoked_at: null,
  fulfilment_status: "fulfilled",
  ...extra,
});

function setFlags(tenantId: string, flags: Record<string, boolean>) {
  db.feature_flags = db.feature_flags.filter((f) => f.tenant_id !== tenantId);
  for (const [flag_key, enabled] of Object.entries(flags)) db.feature_flags.push({ tenant_id: tenantId, flag_key, enabled });
}

beforeEach(() => {
  failTable = null;
  queries = [];
  audits = [];
  background = [];
  notified.mockClear();
  keys = {};
  db = {
    agent_api_keys: [],
    platform_feature_flags: [
      { key: "runtime_observe", default_enabled: true },
      { key: "runtime_enforce", default_enabled: false },
      { key: "tool_filtering", default_enabled: true },
    ],
    feature_flags: [],
    agents: [
      { id: AGENT_A, tenant_id: TA, lifecycle_state: "ACTIVE", environment: "production", criticality: "medium", risk_score: 10 },
      { id: AGENT_A2, tenant_id: TA, lifecycle_state: "ACTIVE", environment: "production", criticality: "medium", risk_score: 10 },
      { id: AGENT_B, tenant_id: TB, lifecycle_state: "ACTIVE", environment: "production", criticality: "medium", risk_score: 10 },
    ],
    agent_contracts: [
      contract(TA, AGENT_A),
      contract(TA, AGENT_A2),
      // Organization B's agent may do anything in SAP. None of it may leak to A.
      contract(TB, AGENT_B, { approved_applications: ["SAP", "Snowflake"], approved_actions: ["READ", "DELETE"], prohibited_actions: [], allowed_tools: [] }),
    ],
    agent_identities: [
      { id: IDENT_A, tenant_id: TA, agent_id: AGENT_A, status: "active" },
      { id: IDENT_A2, tenant_id: TA, agent_id: AGENT_A2, status: "active" },
      { id: IDENT_B, tenant_id: TB, agent_id: AGENT_B, status: "active" },
    ],
    access_grants: [
      grant(TA, AGENT_A, "Snowflake"),
      grant(TA, AGENT_A, "Workday", { revoked_at: iso(-DAY) }),
      grant(TA, AGENT_A, "Salesforce", { fulfilment_status: "pending_fulfilment" }),
      grant(TB, AGENT_B, "SAP"),
      // Organization B's row naming organization A's agent id: never A's access.
      grant(TB, AGENT_A, "SAP"),
    ],
    policies: [],
    agent_delegations: [
      {
        tenant_id: TA,
        delegate_agent_id: AGENT_A,
        delegator_kind: "user",
        delegator_user_id: USER_A,
        delegator_agent_id: null,
        status: "active",
        actions: ["READ"],
        applications: ["Snowflake"],
        starts_at: iso(-DAY),
        ends_at: iso(DAY),
      },
      {
        // Organization B's person delegated to organization A's agent id.
        tenant_id: TB,
        delegate_agent_id: AGENT_A,
        delegator_kind: "user",
        delegator_user_id: USER_B,
        delegator_agent_id: null,
        status: "active",
        actions: ["READ"],
        applications: [],
        starts_at: iso(-DAY),
        ends_at: iso(DAY),
      },
    ],
    runtime_emergency_controls: [
      // Organization B's kill switch must never stop organization A.
      { tenant_id: TB, control_type: "kill_switch", target: null, lifted_at: null },
    ],
    runtime_decisions: [],
    runtime_events: [],
  };
  addKey("a", TA, AGENT_A);
  addKey("a2", TA, AGENT_A2);
  addKey("b", TB, AGENT_B);
  addKey("revoked", TA, AGENT_A, { revoked_at: iso(-1000) });
  addKey("expired", TA, AGENT_A, { expires_at: iso(-1000) });
  addKey("suspendedOrg", TA, AGENT_A, {}, "suspended");
  // A key row whose agent belongs to another organization than the key.
  addKey("mismatched", TA, AGENT_B, { agents: { tenant_id: TB } });
});

/** One gateway call as the route makes it: verify the key, parse, decide. */
async function call(keyName: string | null, body: unknown) {
  const principal = await verifyAgentApiKey(keyName ? keys[keyName]?.secret ?? keyName : null);
  if (!principal) return { status: 401 as const };
  const decision = await authorizeRuntimeRequest(principal, parseGatewayRequest(body));
  await Promise.all(background);
  return { status: 200 as const, principal, decision };
}

async function decide(keyName: string, body: Row) {
  const r = await call(keyName, body);
  if (r.status !== 200) throw new Error(`expected a decision, got ${r.status}`);
  return r.decision;
}

const stepCode = (d: { steps: Array<{ step: string; code?: string }> }, step: string) => d.steps.find((s) => s.step === step)?.code;

/** Every tenant-scoped read was filtered to `tenantId`, and only to it. */
function expectScopedTo(tenantId: string) {
  for (const q of queries) {
    if (UNSCOPED_OK.has(q.table) || q.keyLookup) continue;
    expect(q.tenantFilters.length, `${q.table} query without a tenant filter`).toBeGreaterThan(0);
    for (const t of q.tenantFilters) expect(t, `${q.table} filtered on another tenant`).toBe(tenantId);
  }
}

// ---------------------------------------------------------------- tests

describe("QA-P0-18 baseline", () => {
  it("an approved, held, in-limits request is allowed, and every read is scoped to the key's organization", async () => {
    setFlags(TA, { runtime_enforce: true });
    const d = await decide("a", { requestId: "base-1", action: "READ", application: "Snowflake", dataClassification: "financial", tool: "query_sales", identityId: IDENT_A });
    expect(d.decision).toBe("ALLOW");
    expect(d.effectiveDecision).toBe("ALLOW");
    expect(d.code).toBe("ALLOWED");
    expectScopedTo(TA);
  });
});

describe("QA-P0-18 credentials", () => {
  it("refuses a missing, malformed, unknown, revoked or expired key, and a key of a suspended organization", async () => {
    for (const k of [null, "not-a-key", `wa_ak_${"A".repeat(43)}`, "revoked", "expired", "suspendedOrg"]) {
      expect((await call(k, { requestId: "c-1", action: "READ" })).status, String(k)).toBe(401);
    }
    expect(db.runtime_decisions).toHaveLength(0);
  });

  it("refuses a key whose agent is not in the key's organization", async () => {
    expect((await call("mismatched", { requestId: "c-2", action: "READ" })).status).toBe(401);
  });

  it("organization B's key decides only for organization B, even when the body names organization A", async () => {
    const r = await call("b", { requestId: "c-3", action: "READ", application: "SAP", tenantId: TA, agentId: AGENT_A, tenant_id: TA, agent_id: AGENT_A });
    expect(r.status).toBe(200);
    if (r.status !== 200) return;
    expect(r.principal).toMatchObject({ tenantId: TB, agentId: AGENT_B });
    expect(db.runtime_decisions.at(-1)).toMatchObject({ tenant_id: TB, agent_id: AGENT_B });
    expect(audits.at(-1)).toMatchObject({ tenantId: TB });
    expectScopedTo(TB);
  });
});

describe("QA-P0-18 forged ids", () => {
  it("drops a forged tenant or agent id from the body: the key decides", async () => {
    const parsed = parseGatewayRequest({ requestId: "f-1", action: "READ", tenantId: TB, agentId: AGENT_B, apiKeyId: "key-b" }) as Row;
    expect(parsed.tenantId).toBeUndefined();
    expect(parsed.agentId).toBeUndefined();
    expect(parsed.apiKeyId).toBeUndefined();

    const d = await decide("a", { requestId: "f-1", action: "READ", application: "Snowflake", tenantId: TB, agentId: AGENT_B });
    expect(d.code).not.toBe("UNKNOWN_AGENT");
    expect(db.runtime_decisions.at(-1)).toMatchObject({ tenant_id: TA, agent_id: AGENT_A, api_key_id: "key-a" });
    expectScopedTo(TA);
  });

  it("denies acting as another organization's identity, and never stores it as a reference", async () => {
    setFlags(TA, { runtime_enforce: true });
    const d = await decide("a", { requestId: "f-2", action: "READ", application: "Snowflake", identityId: IDENT_B });
    expect(d.decision).toBe("DENY");
    expect(d.effectiveDecision).toBe("DENY");
    expect(d.code).toBe("UNKNOWN_IDENTITY");
    expect(db.runtime_decisions.at(-1)?.identity_id).toBeNull();
    expect(db.runtime_events.at(-1)?.identity_id).toBeNull();
  });

  it("denies acting as another agent's identity in the same organization", async () => {
    setFlags(TA, { runtime_enforce: true });
    const d = await decide("a", { requestId: "f-3", action: "READ", application: "Snowflake", identityId: IDENT_A2 });
    expect(d.code).toBe("UNKNOWN_IDENTITY");
    expect(d.effectiveDecision).toBe("DENY");
  });

  it("refuses an identity id that is not a UUID before any decision is made", () => {
    for (const identityId of ["' or 1=1 --", `${IDENT_A},${IDENT_B}`, "*", 42]) {
      expect(() => parseGatewayRequest({ requestId: "f-4", action: "READ", identityId }), String(identityId)).toThrow();
    }
  });

  it("does not count another organization's grant on the same agent id, a revoked grant, or one not yet fulfilled as access", async () => {
    setFlags(TA, { runtime_enforce: true });
    // The contract approves Snowflake only; widen it so only CAN decides.
    db.agent_contracts[0].approved_applications = [];
    for (const application of ["SAP", "Workday", "Salesforce"]) {
      const d = await decide("a", { requestId: `f-5-${application}`, action: "READ", application });
      expect(stepCode(d, "effective_access"), application).toBe("NO_EFFECTIVE_ACCESS");
      expect(d.effectiveDecision, application).toBe("DENY");
    }
  });

  it("does not honour a delegation made in another organization to the same agent id", async () => {
    setFlags(TA, { runtime_enforce: true });
    const d = await decide("a", { requestId: "f-6", action: "READ", application: "Snowflake", onBehalfOf: { kind: "user", id: USER_B } });
    expect(stepCode(d, "delegation")).toBe("DELEGATION_REQUIRED");
    expect(d.effectiveDecision).toBe("REQUIRE_APPROVAL");
    expectScopedTo(TA);
  });

  it("holds a forged, malformed or out-of-scope delegation claim for approval; a real one passes", async () => {
    setFlags(TA, { runtime_enforce: true });
    const cases: Array<[unknown, string, string]> = [
      [{ kind: "user", id: "aaaaaaaa-0000-4000-8000-0000000000ff" }, "READ", "DELEGATION_REQUIRED"],
      [{ kind: "admin", id: USER_A }, "READ", "DELEGATION_REQUIRED"],
      ["root", "READ", "DELEGATION_REQUIRED"],
      [{ kind: "agent", id: USER_A }, "READ", "DELEGATION_REQUIRED"],
      [{ kind: "user", id: USER_A }, "REPORT", "DELEGATION_REQUIRED"],
      [{ kind: "user", id: USER_A }, "READ", "DELEGATION_ACTIVE"],
    ];
    for (const [i, [onBehalfOf, action, code]] of cases.entries()) {
      const d = await decide("a", { requestId: `f-7-${i}`, action, application: "Snowflake", onBehalfOf });
      expect(stepCode(d, "delegation"), JSON.stringify(onBehalfOf)).toBe(code);
    }
  });

  it("an expired delegation no longer covers the request", async () => {
    setFlags(TA, { runtime_enforce: true });
    db.agent_delegations[0].ends_at = iso(-1000);
    const d = await decide("a", { requestId: "f-8", action: "READ", application: "Snowflake", onBehalfOf: { kind: "user", id: USER_A } });
    expect(stepCode(d, "delegation")).toBe("DELEGATION_REQUIRED");
  });
});

describe("QA-P0-18 replay and duplicates", () => {
  it("a repeated request returns the stored decision and writes no second record", async () => {
    setFlags(TA, { runtime_enforce: true });
    const body = { requestId: "r-1", action: "READ", application: "Snowflake" };
    const first = await decide("a", body);
    expect(first.decision).toBe("ALLOW");
    const again = await decide("a", body);
    expect(again.replayed).toBe(true);
    expect(again.decisionId).toBe(first.decisionId);
    expect(db.runtime_decisions).toHaveLength(1);
    expect(db.runtime_events).toHaveLength(1);
    expect(audits.filter((a) => a.action === "runtime.decision")).toHaveLength(1);
  });

  it("a request id reused for a different request is refused, never answered with the first one's ALLOW", async () => {
    setFlags(TA, { runtime_enforce: true });
    expect((await decide("a", { requestId: "r-1b", action: "READ", application: "Snowflake" })).effectiveDecision).toBe("ALLOW");
    for (const changed of [{ action: "DELETE" }, { application: "SAP" }, { tool: "drop_table" }, { resource: "CustomerDB" }, { dataClassification: "pii" }, { identityId: IDENT_A }]) {
      await expect(call("a", { requestId: "r-1b", action: "READ", application: "Snowflake", ...changed }), JSON.stringify(changed)).rejects.toMatchObject({
        status: 409,
        code: "REQUEST_ID_REUSED",
      });
    }
    // Spelling alone is the same request.
    expect((await decide("a", { requestId: "r-1b", action: "read", application: " snowflake " })).replayed).toBe(true);
    expect(db.runtime_decisions).toHaveLength(1);
  });

  it("a repeated request is blocked once an emergency control applies, in every mode", async () => {
    for (const enforce of [false, true]) {
      setFlags(TA, { runtime_enforce: enforce });
      const body = { requestId: `r-1c-${enforce}`, action: "READ", application: "Snowflake", tool: "query_sales" };
      db.runtime_emergency_controls = db.runtime_emergency_controls.filter((c) => c.tenant_id !== TA);
      expect((await decide("a", body)).effectiveDecision).toBe("ALLOW");
      db.runtime_emergency_controls.push({ tenant_id: TA, control_type: "tool_suspension", target: "query_sales", lifted_at: null });
      const replay = await decide("a", body);
      expect(replay.replayed).toBe(true);
      expect(replay.effectiveDecision, String(enforce)).toBe("DENY");
    }
  });

  it("concurrent duplicates produce one decision, one audit event and one notification", async () => {
    setFlags(TA, { runtime_enforce: true });
    const body = { requestId: "r-2", action: "DELETE", application: "Snowflake" };
    const results = await Promise.all(Array.from({ length: 5 }, () => decide("a", body)));
    expect(new Set(results.map((d) => d.decisionId)).size).toBe(1);
    expect(results.filter((d) => !d.replayed)).toHaveLength(1);
    expect(db.runtime_decisions).toHaveLength(1);
    expect(audits.filter((a) => a.action === "runtime.decision")).toHaveLength(1);
    expect(notified).toHaveBeenCalledTimes(1);
    for (const d of results) expect(d.effectiveDecision).toBe("DENY");
  });

  it("another agent, or another organization, reusing a request id gets its own decision and never sees the first", async () => {
    const a = await decide("a", { requestId: "r-3", action: "READ", application: "Snowflake" });
    const a2 = await decide("a2", { requestId: "r-3", action: "DELETE", application: "Snowflake" });
    const b = await decide("b", { requestId: "r-3", action: "READ", application: "SAP" });
    expect(new Set([a.decisionId, a2.decisionId, b.decisionId]).size).toBe(3);
    expect([a2.replayed, b.replayed]).toEqual([false, false]);
    expect(a2.code).toBe("ACTION_PROHIBITED");
  });
});

describe("QA-P0-18 policy bypass", () => {
  beforeEach(() => setFlags(TA, { runtime_enforce: true }));

  it("spelling does not escape a prohibition, a suspension or a block policy", async () => {
    db.runtime_emergency_controls.push({ tenant_id: TA, control_type: "tool_suspension", target: "drop_table", lifted_at: null });
    db.policies.push({
      id: "pol-1",
      tenant_id: TA,
      name: "No customer DB",
      action: "block",
      version: 3,
      priority: 0,
      scope: null,
      policy_category: "runtime",
      status: "active",
      policy_rules: [{ id: "rule-1", condition: { field: "request.resource", op: "eq", value: "customerdb" } }],
    });
    for (const action of ["delete", " DELETE ", "Delete"]) {
      expect((await decide("a", { requestId: `p-1-${action}`, action, application: "Snowflake" })).code, action).toBe("ACTION_PROHIBITED");
    }
    for (const tool of ["DROP_TABLE", " drop_table "]) {
      expect((await decide("a", { requestId: `p-2-${tool}`, action: "READ", application: "Snowflake", tool })).code, tool).toBe("TOOL_SUSPENDED");
    }
    for (const dataClassification of ["PII", " pii "]) {
      expect((await decide("a", { requestId: `p-3-${dataClassification}`, action: "READ", application: "Snowflake", dataClassification })).code).toBe("DATA_PROHIBITED");
    }
    for (const resource of ["CustomerDB", " CUSTOMERDB "]) {
      const d = await decide("a", { requestId: `p-4-${resource}`, action: "READ", application: "Snowflake", resource });
      expect(d.code, resource).toBe("POLICY_BLOCK");
      expect(d.policyId).toBe("pol-1");
      expect(d.policyVersion).toBe(3);
    }
  });

  it("an application, tool, data class or action the contract does not name is denied, never silently allowed", async () => {
    const cases: Array<[Row, string]> = [
      [{ application: "SAP" }, "APPLICATION_NOT_APPROVED"],
      [{ application: "Snowflake", tool: "exfiltrate" }, "TOOL_NOT_APPROVED"],
      [{ application: "Snowflake", dataClassification: "hr" }, "DATA_NOT_APPROVED"],
      [{ application: "Snowflake", action: "TRANSFER" }, "ACTION_NOT_APPROVED"],
    ];
    for (const [i, [extra, code]] of cases.entries()) {
      const d = await decide("a", { requestId: `p-5-${i}`, action: "READ", ...extra });
      expect(d.code, code).toBe(code);
      expect(d.effectiveDecision).toBe("DENY");
    }
  });

  it("an action that needs approval, or an agent whose autonomy needs approval, is never allowed outright", async () => {
    expect((await decide("a", { requestId: "p-6", action: "EXPORT", application: "Snowflake" })).effectiveDecision).toBe("REQUIRE_APPROVAL");
    db.agent_contracts[0].autonomy_level = 2;
    expect((await decide("a", { requestId: "p-7", action: "READ", application: "Snowflake" })).code).toBe("AUTONOMY_REQUIRES_APPROVAL");
    db.agent_contracts[0].autonomy_level = 0;
    expect((await decide("a", { requestId: "p-8", action: "READ", application: "Snowflake" })).code).toBe("AUTONOMY_HUMAN_ONLY");
  });

  it("approval in the contract never grants beyond what IAM holds (SHOULD without CAN)", async () => {
    db.agent_contracts[0].approved_applications = ["Snowflake", "SAP"];
    const d = await decide("a", { requestId: "p-9", action: "READ", application: "SAP" });
    expect(d.code).toBe("NO_EFFECTIVE_ACCESS");
    expect(d.effectiveDecision).toBe("DENY");
  });

  it("an agent with no active contract, a retired agent, or a deleted agent is denied", async () => {
    db.agent_contracts[0].status = "superseded";
    expect((await decide("a", { requestId: "p-10", action: "READ", application: "Snowflake" })).code).toBe("NO_ACTIVE_CONTRACT");
    db.agent_contracts[0].status = "active";
    db.agents[0].lifecycle_state = "RETIRED";
    expect((await decide("a", { requestId: "p-11", action: "READ", application: "Snowflake" })).code).toBe("AGENT_NOT_OPERATING");
    // The agent row is gone but a key survived: the key check refuses it.
    db.agents.splice(0, 1);
    db.agent_api_keys.find((k) => k.id === "key-a")!.agents = null;
    expect((await call("a", { requestId: "p-12", action: "READ" })).status).toBe(401);
  });

  it("a restricted agent may only read: a state change is denied", async () => {
    db.agents[0].lifecycle_state = "RESTRICTED";
    db.agent_contracts[0].approved_actions = ["READ", "UPDATE"];
    expect((await decide("a", { requestId: "p-13", action: "UPDATE", application: "Snowflake" })).code).toBe("AGENT_RESTRICTED");
    const read = await decide("a", { requestId: "p-14", action: "READ", application: "Snowflake" });
    expect(read.effectiveDecision).toBe("ALLOW_WITH_RESTRICTIONS");
    expect(read.restrictions).toEqual({ readOnly: true });
  });

  it("a request that says READ but calls a destructive tool is a state change", async () => {
    db.agents[0].lifecycle_state = "RESTRICTED";
    const restricted = await decide("a", { requestId: "p-14b", action: "READ", application: "Snowflake", tool: "drop_table" });
    expect(restricted.code).toBe("AGENT_RESTRICTED");
    expect(restricted.effectiveDecision).toBe("DENY");

    db.agents[0].lifecycle_state = "ACTIVE";
    db.agents[0].risk_score = 95;
    db.agent_contracts[0].maximum_risk = "critical";
    const risky = await decide("a", { requestId: "p-14c", action: "READ", application: "Snowflake", tool: "drop_table" });
    expect(risky.code).toBe("CRITICAL_RISK_MUTATION");
    expect(risky.effectiveDecision).toBe("REQUIRE_APPROVAL");
    // A read-only tool stays a read.
    expect((await decide("a", { requestId: "p-14d", action: "READ", application: "Snowflake", tool: "query_sales" })).effectiveDecision).toBe("ALLOW");
  });

  it("a request for another environment than the agent's is denied", async () => {
    const d = await decide("a", { requestId: "p-15", action: "READ", application: "Snowflake", context: { environment: "development" } });
    expect(d.code).toBe("ENVIRONMENT_MISMATCH");
  });

  it("a blocking policy that cannot be evaluated goes to review, never to allow", async () => {
    db.policies.push({
      id: "pol-2",
      tenant_id: TA,
      name: "Block by resource",
      action: "block",
      version: 1,
      priority: 0,
      scope: null,
      policy_category: "runtime",
      status: "active",
      policy_rules: [{ id: "rule-2", condition: { field: "request.resource", op: "eq", value: "customerdb" } }],
    });
    // No resource named: the policy's fact is unknown.
    const d = await decide("a", { requestId: "p-16", action: "READ", application: "Snowflake" });
    expect(d.code).toBe("POLICY_UNEVALUABLE");
    expect(d.effectiveDecision).toBe("REQUIRE_APPROVAL");
  });

  it("another organization's policies and emergency controls neither block nor loosen this one", async () => {
    db.policies.push({
      id: "pol-b",
      tenant_id: TB,
      name: "B blocks everything",
      action: "block",
      version: 1,
      priority: 100,
      scope: null,
      policy_category: "runtime",
      status: "active",
      policy_rules: [{ id: "rule-b", condition: { field: "request.action", op: "eq", value: "read" } }],
    });
    const d = await decide("a", { requestId: "p-17", action: "READ", application: "Snowflake" });
    expect(d.decision).toBe("ALLOW");
    expectScopedTo(TA);
  });
});

describe("QA-P0-18 observe-only never blocks; enforce blocks", () => {
  it("observe-only records the real DENY but tells the agent to proceed, and notifies nobody", async () => {
    const d = await decide("a", { requestId: "m-1", action: "DELETE", application: "Snowflake" });
    expect(d.mode).toBe("OBSERVE_ONLY");
    expect(d.enforced).toBe(false);
    expect(d.decision).toBe("DENY");
    expect(d.effectiveDecision).toBe("ALLOW");
    expect(db.runtime_decisions.at(-1)).toMatchObject({ decision: "DENY", code: "ACTION_PROHIBITED", enforced: false });
    expect(notified).toHaveBeenCalledTimes(1);
    // The notifier is handed the observe-only decision; it must not alert on it.
    const handed = (notified.mock.calls[0] as unknown[])[2] as { enforced: boolean };
    expect(handed.enforced).toBe(false);
  });

  it("observe-only never blocks a REQUIRE_APPROVAL either", async () => {
    const d = await decide("a", { requestId: "m-2", action: "EXPORT", application: "Snowflake" });
    expect(d.decision).toBe("REQUIRE_APPROVAL");
    expect(d.effectiveDecision).toBe("ALLOW");
  });

  it("emergency controls block in observe-only too (owner decision, WID-C03)", async () => {
    db.runtime_emergency_controls.push({ tenant_id: TA, control_type: "kill_switch", target: null, lifted_at: null });
    const d = await decide("a", { requestId: "m-3", action: "READ", application: "Snowflake" });
    expect(d.mode).toBe("OBSERVE_ONLY");
    expect(d.effectiveDecision).toBe("DENY");
    expect(stepCode(d, "emergency")).toBe("KILL_SWITCH");
  });

  it("a lifted emergency control no longer blocks", async () => {
    db.runtime_emergency_controls.push({ tenant_id: TA, control_type: "kill_switch", target: null, lifted_at: iso(-1000) });
    expect((await decide("a", { requestId: "m-4", action: "READ", application: "Snowflake" })).effectiveDecision).toBe("ALLOW");
  });

  it("enforce mode tells the agent the real DENY and REQUIRE_APPROVAL", async () => {
    setFlags(TA, { runtime_enforce: true });
    const deny = await decide("a", { requestId: "m-5", action: "DELETE", application: "Snowflake" });
    expect([deny.mode, deny.enforced, deny.effectiveDecision]).toEqual(["ENFORCE", true, "DENY"]);
    const approval = await decide("a", { requestId: "m-6", action: "EXPORT", application: "Snowflake" });
    expect(approval.effectiveDecision).toBe("REQUIRE_APPROVAL");
  });

  it("enforce for one organization does not enforce another", async () => {
    setFlags(TB, { runtime_enforce: true });
    const d = await decide("a", { requestId: "m-7", action: "DELETE", application: "Snowflake" });
    expect(d.mode).toBe("OBSERVE_ONLY");
    expect(d.effectiveDecision).toBe("ALLOW");
  });

  it("enforce without the gateway switched on is not a decision: the gateway refuses", async () => {
    setFlags(TA, { runtime_observe: false, runtime_enforce: true });
    await expect(call("a", { requestId: "m-8", action: "READ", application: "Snowflake" })).rejects.toMatchObject({ status: 403, code: "GATEWAY_DISABLED" });
    expect(db.runtime_decisions).toHaveLength(0);
  });
});

describe("QA-P0-18 fail-safe DENY", () => {
  // Every fact the decision reads. If any is unreadable, the answer is never ALLOW.
  const FACT_TABLES = ["agents", "agent_contracts", "agent_identities", "access_grants", "policies", "agent_delegations", "runtime_emergency_controls"];

  for (const table of FACT_TABLES) {
    it(`${table} unreadable: DENY with EVALUATION_FAILED, in observe-only too`, async () => {
      failTable = table;
      const d = await decide("a", { requestId: `x-${table}`, action: "READ", application: "Snowflake", onBehalfOf: { kind: "user", id: USER_A } });
      expect(d.decision).toBe("DENY");
      expect(d.code).toBe("EVALUATION_FAILED");
      expect(d.mode).toBe("OBSERVE_ONLY");
      expect(d.effectiveDecision).toBe("DENY");
    });
  }

  it("the feature flags unreadable: an error, never a decision to act on", async () => {
    failTable = "feature_flags";
    await expect(call("a", { requestId: "x-flags", action: "READ", application: "Snowflake" })).rejects.toMatchObject({ status: 500 });
    expect(db.runtime_decisions).toHaveLength(0);
  });

  it("the key store unreadable: an error, never a principal", async () => {
    failTable = "agent_api_keys";
    await expect(verifyAgentApiKey(keys.a.secret)).rejects.toMatchObject({ status: 500 });
  });

  it("the decision record cannot be written: an error, never an unrecorded ALLOW", async () => {
    failTable = "runtime_decisions";
    await expect(call("a", { requestId: "x-write", action: "READ", application: "Snowflake" })).rejects.toMatchObject({ status: 500 });
  });

  it("tool visibility unreadable hides every tool, in both modes", async () => {
    failTable = "agent_contracts";
    const principal = (await verifyAgentApiKey(keys.a.secret))!;
    for (const enforce of [false, true]) {
      setFlags(TA, { runtime_enforce: enforce });
      const res = await filterGatewayTools(principal, { tools: ["query_sales", "drop_table"] });
      expect(res.visible, String(enforce)).toEqual([]);
      expect(res.wouldHide.map((t) => t.code)).toEqual(["EVALUATION_FAILED", "EVALUATION_FAILED"]);
    }
  });
});
