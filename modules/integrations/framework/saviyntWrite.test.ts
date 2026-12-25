import { describe, expect, it } from "vitest";
import { checkWriteSuccess, DefinitionConnector, httpDriver, pickLookupRecord, WriteCheckError, writeCapabilitiesOf, writeIsRepeatable } from "./engine";
import type { FetchLike } from "./http";
import { saviynt } from "./definitions/saviynt";
import { validateDefinition } from "./validate";
import type { ConnectorDefinition, WriteLookup } from "./types";

/** Saviynt write-back (remove an entitlement, suspend an account) against a fake Saviynt v5 API. */
type Call = { method: string; path: string; type?: string; body?: unknown };

function fakeSaviynt(opts: { removeAnswer?: unknown; entitlements?: unknown[]; accounts?: unknown[]; endpointStatus?: number } = {}) {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const u = new URL(url);
    const type = init.headers?.["Content-Type"];
    const raw = typeof init.body === "string" ? init.body : undefined;
    const body = raw === undefined ? undefined : type === "application/x-www-form-urlencoded" ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw);
    calls.push({ method: init.method ?? "GET", path: u.pathname, type, body });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    switch (u.pathname) {
      case "/ECM/api/v5/getEntitlements":
        return json({
          errorCode: "0",
          Entitlementdetails: opts.entitlements ?? [
            { entitlement_valuekey: "191373", endpoint: "SAP", entitlementType: "Role", entitlement_value: "SAP_FIN_ADMIN" },
            { entitlement_valuekey: "200001", endpoint: "Snowflake", entitlementType: "Role", entitlement_value: "CUSTOMERDB_READ" },
          ],
        });
      case "/ECM/api/v5/getEndpoints":
        if (opts.endpointStatus) return json({ error: "down" }, opts.endpointStatus);
        return json({ Endpoints: [{ endpointname: "SAP", securitysystem: "SAP-SS" }, { endpointname: "Snowflake", securitysystem: "SNOW-SS" }] });
      case "/ECM/api/v5/getAccounts":
        return json({ Accountdetails: opts.accounts ?? [{ name: "jdoe", endpoint: "Snowflake" }] });
      case "/ECM/api/v5/removeAccountToEntitlement":
        return json(opts.removeAnswer ?? { errorCode: "0", message: "SUCCESS" });
      case "/ECM/api/v5/updateAccount":
        return json({ errorCode: "0", message: "Account Updated Successfully" });
    }
    return json({ errorCode: "1", message: "unknown" }, 404);
  };
  return { fetchImpl, calls };
}

const config = { definition: { key: saviynt.key, version: saviynt.version, origin: "builtin" }, settings: { baseUrl: "https://acme.saviyntcloud.test" } };

async function connect(fake: ReturnType<typeof fakeSaviynt>) {
  const c = new DefinitionConnector({ http: httpDriver(fake.fetchImpl) });
  await c.authenticate(config, JSON.stringify({ token: "t0k" }));
  return c;
}

describe("Saviynt write-back", () => {
  it("declares remove access and suspend account, nothing more", () => {
    expect(validateDefinition(saviynt).issues).toEqual([]);
    expect(writeCapabilitiesOf(saviynt)).toMatchObject({ revokeAccess: true, disableAccount: true, grantAccess: false, createAccount: false, provision: false });
    expect(writeIsRepeatable(saviynt, "revoke_access")).toBe(false);
    expect(writeIsRepeatable(saviynt, "disable_account")).toBe(true);
  });

  it("removes an entitlement: looks up its endpoint, type and security system, then sends one form", async () => {
    const fake = fakeSaviynt();
    const c = await connect(fake);
    await c.write("revoke_access", { account: "jdoe", entitlement: "200001" }, "k1");
    expect(fake.calls.map((x) => x.path)).toEqual(["/ECM/api/v5/getEntitlements", "/ECM/api/v5/getEndpoints", "/ECM/api/v5/removeAccountToEntitlement"]);
    expect(fake.calls[0].body).toMatchObject({ accountname: "jdoe" });
    expect(fake.calls[1].body).toMatchObject({ endpointname: "Snowflake" });
    expect(fake.calls[2]).toMatchObject({
      method: "POST",
      type: "application/x-www-form-urlencoded",
      body: { securitysystem: "SNOW-SS", endpoint: "Snowflake", accountname: "jdoe", entitlementtype: "Role", entitlementvalue: "CUSTOMERDB_READ" },
    });
  });

  it("every change carries the idempotency key, a repeat the same one; a failed change is classified like any other", async () => {
    for (const [op, target, path] of [
      ["revoke_access", { account: "jdoe", entitlement: "200001" }, "/ECM/api/v5/removeAccountToEntitlement"],
      ["disable_account", { account: "jdoe" }, "/ECM/api/v5/updateAccount"],
    ] as const) {
      const keys: (string | undefined)[] = [];
      const fake = fakeSaviynt();
      const inner = fake.fetchImpl;
      const c = new DefinitionConnector({ http: httpDriver(async (url, init) => (new URL(url).pathname === path && keys.push(init.headers?.["Idempotency-Key"]), inner(url, init))) });
      await c.authenticate(config, JSON.stringify({ token: "t0k" }));
      await c.write(op, target, "attempt-0001");
      await c.write(op, target, "attempt-0001");
      expect(keys).toEqual(["attempt-0001", "attempt-0001"]);
      for (const status of [503, 429]) {
        const failing = new DefinitionConnector({ http: httpDriver(async (url, init) => (new URL(url).pathname === path ? new Response("{}", { status }) : inner(url, init))) });
        await failing.authenticate(config, JSON.stringify({ token: "t0k" }));
        const err = await failing.write(op, target, "attempt-0002").catch((e) => e);
        expect(err.status).toBe(status);
        expect(err).not.toBeInstanceOf(WriteCheckError);
      }
    }
  });

  it("fails as refused when Saviynt answers 200 with errorCode 1", async () => {
    const fake = fakeSaviynt({ removeAnswer: { errorCode: "1", message: "Account (jdoe) has NO Entitlement (CUSTOMERDB_READ)" } });
    const c = await connect(fake);
    const err = await c.write("revoke_access", { account: "jdoe", entitlement: "200001" }, "k1").catch((e) => e);
    expect(err).toBeInstanceOf(WriteCheckError);
    expect(err.beforeChange).toBe(false);
    expect(err.message).toContain("did not make the change: Account (jdoe) has NO Entitlement");
  });

  it("never sends the change when the entitlement is not found, or found twice", async () => {
    for (const entitlements of [[], [
      { entitlement_valuekey: "200001", endpoint: "A", entitlementType: "Role", entitlement_value: "X" },
      { entitlement_valuekey: "200001", endpoint: "B", entitlementType: "Role", entitlement_value: "X" },
    ]]) {
      const fake = fakeSaviynt({ entitlements });
      const c = await connect(fake);
      const err = await c.write("revoke_access", { account: "jdoe", entitlement: "200001" }, "k1").catch((e) => e);
      expect(err).toBeInstanceOf(WriteCheckError);
      expect(err.beforeChange).toBe(true);
      expect(fake.calls.some((x) => x.path.endsWith("removeAccountToEntitlement"))).toBe(false);
    }
  });

  it("a failed lookup is marked as before the change, with its status", async () => {
    const fake = fakeSaviynt({ endpointStatus: 503 });
    const c = await connect(fake);
    const err = await c.write("revoke_access", { account: "jdoe", entitlement: "200001" }, "k1").catch((e) => e);
    expect(err).toMatchObject({ beforeChange: true, status: 503 });
    expect(fake.calls.some((x) => x.path.endsWith("removeAccountToEntitlement"))).toBe(false);
  });

  it("suspends an account through updateAccount with its endpoint and security system", async () => {
    const fake = fakeSaviynt();
    const c = await connect(fake);
    await c.write("disable_account", { account: "jdoe" }, "k2");
    expect(fake.calls.at(-1)).toMatchObject({
      path: "/ECM/api/v5/updateAccount",
      type: "application/json",
      body: { securitysystem: "SNOW-SS", endpoint: "Snowflake", name: "jdoe", status: "Manually Suspended" },
    });
  });

  it("refuses to suspend an account name held in two endpoints", async () => {
    const fake = fakeSaviynt({ accounts: [{ name: "jdoe", endpoint: "SAP" }, { name: "jdoe", endpoint: "Snowflake" }] });
    const c = await connect(fake);
    await expect(c.write("disable_account", { account: "jdoe" }, "k2")).rejects.toThrow(/2 records matching the account/);
    expect(fake.calls.some((x) => x.path.endsWith("updateAccount"))).toBe(false);
  });
});

describe("write lookups and success checks", () => {
  const lookup: WriteLookup = { as: "thing", request: { path: "/x" }, match: [{ path: ["id", "key"], equals: "{target.account}" }], fields: { name: ["name", "displayName"] } };

  it("picks exactly one record and keeps its fields", () => {
    expect(pickLookupRecord(lookup, [{ id: "a", name: "A" }, { key: "b", displayName: "B" }], { target: { account: "b" } })).toEqual({ name: "B" });
    expect(() => pickLookupRecord(lookup, [{ id: "a" }], { target: { account: "a" } })).toThrow(/did not say the thing's name/);
  });

  it("accepts only the declared success values", () => {
    const s = { path: "errorCode", equals: ["0", 0] };
    expect(() => checkWriteSuccess(s, { errorCode: 0 })).not.toThrow();
    expect(() => checkWriteSuccess(s, { errorCode: "0" })).not.toThrow();
    expect(() => checkWriteSuccess(s, { errorCode: "1" })).toThrow(WriteCheckError);
    expect(() => checkWriteSuccess(s, null)).toThrow(WriteCheckError);
    expect(() => checkWriteSuccess(undefined, null)).not.toThrow();
  });

  it("validation: a lookup must match on the target, name earlier fields only, and only http changes take one", () => {
    const base = { ...saviynt, key: "test-lookup", write: undefined } as unknown as ConnectorDefinition;
    const write = (spec: unknown) => validateDefinition({ ...base, write: { disable_account: spec } }).issues.map((i) => i.message);
    const req = { method: "POST", path: "/u", body: { name: "{target.account}", s: "{lookup.thing.name}" } };
    expect(write({ lookup: [lookup], request: req })).toEqual([]);
    expect(write({ lookup: [{ ...lookup, match: [{ path: "id", equals: "fixed" }] }], request: req }).join(" ")).toMatch(/matches the same record for everyone/);
    expect(write({ lookup: [lookup], request: { ...req, body: { name: "{target.account}", s: "{lookup.thing.other}" } } }).join(" ")).toMatch(/names no field of an earlier lookup/);
    expect(write({ request: req }).join(" ")).toMatch(/not allowed here/);
    expect(write({ lookup: [lookup], request: { ...req, form: true, body: "text" } }).join(" ")).toMatch(/form needs an object body/);
  });
});
