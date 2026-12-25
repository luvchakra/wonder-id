import type { ConnectorAdapter, ConnectorConfig, ImportedRecord } from "../connector";
import type { ConnectorWriteOperation } from "@/lib/shared/types/integrations";
import type {
  ConnectorCapabilities,
  NormalizedAccessGrant,
  NormalizedAccount,
  NormalizedApplication,
  NormalizedEntitlement,
  NormalizedIdentity,
} from "@/lib/shared/types/integrations";
import {
  OAUTH_TOKEN_KEYS,
  RESOURCE_KINDS,
  type ConnectorDefinition,
  type ConnectorIntegrationConfig,
  type DefinitionWriteOperation,
  type HttpRequestSpec,
  type LdapWriteSpec,
  type PowerShellSpec,
  type ResourceKind,
  type ResourceSpec,
  type WriteLookup,
  type WriteSuccess,
} from "./types";
import { fillTemplate, mapRecord, matchesFilters, readPath, type TemplateScope } from "./mapping";
import { validateDefinition, validateSettings } from "./validate";
import { expandDefinition } from "./restApi";
import { BUILTIN_DEFINITIONS } from "./definitions";
import { ConnectorRequestError, HttpSession, LIMITS, type FetchLike } from "./http";

/**
 * DefinitionConnector: the single ConnectorAdapter that runs any connector
 * definition, built-in or custom. It plugs into the existing pipeline
 * unchanged: syncJobs.ts calls importIdentities()/importAccounts()/… and
 * stores each `{externalId, raw, normalized}` in integration_objects, where
 * identity sources, account reconciliation and application discovery read
 * them. `normalized` is filled here from the definition's field mappings,
 * so these integrations need no integration_mappings rows.
 */

/**
 * INTEGRATION-P0-18. Whether one fetch read everything the source holds.
 * A driver sets `truncated` when it stopped at a page or record limit with
 * more to read, and `unread` when there was nothing to read at all (a file
 * connection with no new file). A sync marks objects missing at the source
 * only for kinds read completely, so a cut-short read never looks like a
 * removal.
 */
export type FetchReport = {
  truncated: boolean;
  unread: boolean;
  /** WID-H03: the system said it holds more records than the read returned (or its count could not be read). */
  short?: boolean;
};

/** A protocol driver: how records are fetched. Mapping is the engine's job. */
export interface ConnectorDriverSession {
  test(): Promise<void>;
  /** `kind` is the canonical kind the resource produces (the file driver reads that kind's uploads). */
  fetch(resource: ResourceSpec, scope: TemplateScope, maxRecords: number, kind: ResourceKind, report?: FetchReport): Promise<unknown[]>;
  /** INTEGRATION-P0-13: one write request (http driver). Throws on a failed response. */
  send?(request: HttpRequestSpec, scope: TemplateScope): Promise<unknown>;
  /** INTEGRATION-P0-22: one LDAP change (ldap driver). Throws on a failure the directory reports. */
  ldapWrite?(spec: LdapWriteSpec, scope: TemplateScope): Promise<void>;
  /** One PowerShell script run for a change (powershell driver): what it output. Throws on an error it reports. */
  runScript?(spec: PowerShellSpec, scope: TemplateScope): Promise<unknown[]>;
  /** INTEGRATION-P0-21 (authorization code, http driver): the provider's sign-in address. */
  authorizationUrl?(input: { state: string; codeChallenge: string; redirectUri: string }): string;
  /** INTEGRATION-P0-21: trades a sign-in code for tokens. */
  exchangeCode?(code: string, codeVerifier: string, redirectUri: string): Promise<void>;
  /** INTEGRATION-P0-21: tokens the session obtained, to store with the credentials. */
  rotatedSecrets?(): Record<string, string> | null;
  close?(): Promise<void>;
}

/**
 * The stored connection a run is for, when there is one (a sync; not a
 * preview). `tenantId` is the connection row's own tenant_id, never a
 * value from a request (§14).
 */
export type DriverContext = { tenantId: string; integrationId: string };

export type DriverFactory = (
  def: ConnectorDefinition,
  settings: Record<string, string | number | boolean>,
  secrets: Record<string, string>,
  context?: DriverContext,
) => Promise<ConnectorDriverSession>;

export function httpDriver(fetchImpl: FetchLike): DriverFactory {
  return async (def, settings, secrets) => {
    const session = new HttpSession(def, settings, secrets, fetchImpl);
    return {
      async test() {
        if (!def.test?.request) throw new Error("This definition has no test request");
        await session.send(def.test?.request, { settings });
      },
      fetch(resource, scope, maxRecords, _kind, report) {
        if (!resource.request) throw new Error("This resource has no request");
        return session.fetchAll(resource.request, resource.records, resource.pagination, scope, maxRecords, resource.recordsKeyed, report, resource.total);
      },
      async send(request, scope) {
        return (await session.send(request, scope)).json;
      },
      authorizationUrl: (input) => session.authorizationUrl(input),
      exchangeCode: (code, verifier, redirectUri) => session.exchangeCode(code, verifier, redirectUri),
      rotatedSecrets: () => session.rotatedSecrets(),
    };
  };
}

export type DriverFactories = Partial<Record<ConnectorDefinition["driver"], DriverFactory>>;

type Row = { record: unknown; parent?: unknown; spec: ResourceSpec };

/** A resource may be one request or several whose records are combined (groups and roles). */
/** The kinds a definition reads, in import order (an MCP server before its tools). */
export function kindsOf(def: ConnectorDefinition): ResourceKind[] {
  return RESOURCE_KINDS.filter((k) => specsOf(def, k).length > 0);
}

export function specsOf(def: ConnectorDefinition, kind: ResourceKind): ResourceSpec[] {
  const r = def.resources[kind];
  return r === undefined ? [] : Array.isArray(r) ? r : [r];
}

export function capabilitiesOf(def: ConnectorDefinition): ConnectorCapabilities {
  const r = def.resources;
  return {
    // INTEGRATION-P0-22: users pushed over SCIM are identities of the connection too.
    importIdentities: Boolean(r.identity || def.receive?.scim),
    importAccounts: Boolean(r.account),
    importEntitlements: Boolean(r.entitlement),
    importAccess: Boolean(r.access_grant),
    importApplications: Boolean(r.application),
    importPolicies: Boolean(r.policy),
    // MCP declarations and received runtime events are both activity sources.
    importActivity: Boolean(r.mcp_server || r.mcp_tool || r.mcp_resource || def.receive?.runtimeEvents),
    importCredentials: Boolean(r.credential),
    provision: false,
    deprovision: false,
  };
}

/**
 * INTEGRATION-P0-13: the write capabilities a definition supports. A
 * connection declares them (and so may write) only once an administrator
 * turns writes on for it; capabilitiesOf() never includes them.
 */
export function writeCapabilitiesOf(def: ConnectorDefinition): ConnectorCapabilities {
  const w = def.write ?? {};
  return {
    revokeAccess: Boolean(w.revoke_access),
    disableAccount: Boolean(w.disable_account),
    grantAccess: Boolean(w.grant_access),
    createAccount: Boolean(w.create_account),
    deprovision: Boolean(w.revoke_access || w.disable_account),
    provision: Boolean(w.grant_access || w.create_account),
  };
}

/**
 * WID-H02: whether sending a definition's change twice cannot make it
 * twice (see WriteSpec). LDAP: always; http: only when declared.
 */
export function writeIsRepeatable(def: ConnectorDefinition, operation: DefinitionWriteOperation): boolean {
  const spec = def.write?.[operation];
  if (!spec) return false;
  return spec.ldap !== undefined || spec.repeatable === true;
}

/**
 * A lookup or a success check found the change should not, or did not,
 * happen. `beforeChange`: the change itself was never sent, so trying
 * again cannot make it twice.
 */
export class WriteCheckError extends Error {
  constructor(
    message: string,
    readonly beforeChange: boolean,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** The first non-empty value at these paths, as text ("" when none). */
function firstText(record: unknown, paths: string | string[]): string {
  for (const path of Array.isArray(paths) ? paths : [paths]) {
    const v = readPath(record, path);
    if (v !== undefined && v !== null && v !== "" && typeof v !== "object") return String(v);
  }
  return "";
}

/** The one record a lookup's answer holds that matches (see WriteLookup), and the fields it keeps. */
export function pickLookupRecord(lookup: WriteLookup, records: unknown[], scope: TemplateScope): Record<string, string> {
  const wanted = lookup.match.map((m) => ({ paths: m.path, value: fillTemplate(m.equals, scope) }));
  const found = records.filter((r) => wanted.every((w) => w.value !== "" && firstText(r, w.paths) === w.value));
  if (found.length !== 1) {
    throw new WriteCheckError(
      found.length ? `The system holds ${found.length} records matching the ${lookup.as}, so WonderID cannot tell which to change; nothing was changed` : `The system did not return the ${lookup.as} this change is for; nothing was changed`,
      true,
    );
  }
  const out: Record<string, string> = {};
  for (const [field, paths] of Object.entries(lookup.fields)) {
    const v = firstText(found[0], paths);
    if (!v) throw new WriteCheckError(`The system did not say the ${lookup.as}'s ${field}; nothing was changed`, true);
    out[field] = v;
  }
  return out;
}

/** Whether a change's answer says it was made (see WriteSuccess); throws when it says it was not. */
export function checkWriteSuccess(success: WriteSuccess | undefined, answer: unknown): void {
  if (!success) return;
  const got = readPath(answer, success.path);
  if (success.equals.some((e) => e === got || (got !== undefined && got !== null && String(e) === String(got)))) return;
  const said = success.message ? firstText(answer, success.message) : "";
  throw new WriteCheckError(`The system answered that it did not make the change${said ? `: ${said.slice(0, 200)}` : ""}`, false);
}

/** Records one write lookup may read (one page; a lookup is narrowed by its own filters). */
const LOOKUP_MAX_RECORDS = 1000;

/** Fills every string in a write body from the scope (settings and target). */
function fillBody(value: unknown, scope: TemplateScope): unknown {
  if (typeof value === "string") return fillTemplate(value, scope);
  if (Array.isArray(value)) return value.map((v) => fillBody(v, scope));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillBody(v, scope)]));
  return value;
}

/** The driver a stored connection uses, without validating it (its copy, or the built-in it names). */
export function connectionDriver(config: ConnectorConfig): string | null {
  const c = config as Partial<ConnectorIntegrationConfig>;
  if (c.manifest && typeof c.manifest === "object") return (c.manifest as { driver?: string }).driver ?? null;
  return BUILTIN_DEFINITIONS.find((d) => d.key === c.definition?.key && d.version === c.definition?.version)?.driver ?? null;
}

/** Reads and re-validates what an integration of type `connector` stores. */
export function parseConnectorConfig(config: ConnectorConfig): { def: ConnectorDefinition; settings: Record<string, string | number | boolean> } {
  const c = config as Partial<ConnectorIntegrationConfig>;
  // A connection made from a built-in may name it instead of carrying a copy:
  // exactly that key and version, from code, or nothing.
  const named = c.definition?.origin === "builtin" && !c.manifest ? BUILTIN_DEFINITIONS.find((d) => d.key === c.definition?.key && d.version === c.definition?.version) : undefined;
  const { definition, issues } = validateDefinition(c.manifest ?? named);
  if (!definition) throw new Error(`This integration's connector definition is invalid: ${issues[0]?.path} ${issues[0]?.message}`);
  const { settings, issues: settingIssues } = validateSettings(definition, c.settings);
  if (settingIssues.length) throw new Error(settingIssues[0].message);
  // Fix-list item 19: a Generic REST API connection runs the definition its settings describe.
  const expanded = expandDefinition(definition, settings, c.definition?.origin);
  if (!expanded.definition) throw new Error(expanded.issues[0]?.message ?? "This connection's settings do not describe a working connector");
  return { def: expanded.definition, settings };
}

export class DefinitionConnector implements ConnectorAdapter {
  capabilities: ConnectorCapabilities = {};
  private def!: ConnectorDefinition;
  private settings: Record<string, string | number | boolean> = {};
  private session: ConnectorDriverSession | null = null;
  private secrets: Record<string, string> = {};
  /** Raw records already fetched this run, so forEach children reuse their parents. */
  private rawCache = new Map<ResourceKind, Row[]>();
  private issues: { objectType: string; message: string }[] = [];
  /** INTEGRATION-P0-18: per kind, whether this run read everything (see FetchReport). */
  private reports = new Map<ResourceKind, FetchReport>();
  /** INTEGRATION-P0-21: set for an incremental run; resources with `changes` then read only what changed since. */
  private since: Date | null = null;
  private context: DriverContext | undefined;
  /** INTEGRATION-P0-21: tokens obtained this run (authorization code), kept past close(). */
  private obtained: Record<string, string> = {};

  constructor(private readonly drivers: DriverFactories) {}

  /** `context` names the stored connection a sync runs for (absent for a preview). */
  async authenticate(config: ConnectorConfig, secret: string | null, context?: DriverContext): Promise<void> {
    const { def, settings } = parseConnectorConfig(config);
    this.context = context;
    this.def = def;
    this.settings = settings;
    this.capabilities = capabilitiesOf(def);
    this.secrets = {};
    if (def.auth.type !== "none") {
      const fields = def.auth.fields;
      let parsed: unknown = null;
      try {
        parsed = secret ? JSON.parse(secret) : null;
      } catch {
        // A credential saved before this connector existed is one plain string;
        // it still fits a connector that has exactly one secret field (a token).
        parsed = secret && fields.length === 1 ? { [fields[0].key]: secret } : null;
      }
      if (!parsed || typeof parsed !== "object") {
        if (!fields.every((f) => f.optional)) throw new Error("This connection has no credentials yet");
        parsed = {};
      }
      this.secrets = Object.fromEntries(Object.entries(parsed as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
    }
    this.session = null;
    this.obtained = {};
    this.since = null;
    this.rawCache.clear();
    this.issues = [];
    this.reports.clear();
  }

  private async open(): Promise<ConnectorDriverSession> {
    if (this.session) return this.session;
    const factory = this.drivers[this.def.driver];
    if (!factory) throw new Error(`The ${this.def.driver} driver is not available`);
    this.session = await factory(this.def, this.settings, this.secrets, this.context);
    return this.session;
  }

  async testConnection(): Promise<{ ok: boolean; message?: string }> {
    // A receive-only connector calls nothing; its senders prove it works.
    if (this.def.driver === "none") return { ok: true, message: "Receives only" };
    try {
      await (await this.open()).test();
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Unknown error" };
    }
  }

  healthCheck() {
    return this.testConnection();
  }

  /** INTEGRATION-P0-21: whether any resource can read only what changed. */
  supportsIncremental(): boolean {
    return this.def.driver === "http" && Object.values(this.def.resources ?? {}).some((r) => (Array.isArray(r) ? r : [r]).some((s) => s?.changes));
  }

  /** Makes this run incremental: resources with `changes` read what changed since `since`; the rest read in full. */
  readChangesSince(since: Date): void {
    this.since = since;
    this.rawCache.clear();
  }

  /** The kinds this connection's definition reads, in import order. */
  kinds(): ResourceKind[] {
    return kindsOf(this.def);
  }

  /** Whether this run read every record of a kind; a kind not fetched reads as complete. */
  readReport(kind: ResourceKind): FetchReport {
    return { ...(this.reports.get(kind) ?? { truncated: false, unread: false }) };
  }

  private note(kind: ResourceKind, report: Partial<FetchReport>) {
    const r = this.reports.get(kind) ?? { truncated: false, unread: false };
    this.reports.set(kind, { truncated: r.truncated || Boolean(report.truncated), unread: r.unread || Boolean(report.unread), ...(r.short || report.short ? { short: true } : {}) });
  }

  /** Records that could not be mapped this run, for the sync job's error list. */
  drainIssues(): { objectType: string; message: string }[] {
    const out = this.issues;
    this.issues = [];
    return out;
  }

  private async rawRecords(kind: ResourceKind): Promise<Row[]> {
    const cached = this.rawCache.get(kind);
    if (cached) return cached;
    const all: Row[] = [];
    for (const spec of specsOf(this.def, kind)) all.push(...(await this.fetchSpec(spec, kind)));
    this.rawCache.set(kind, all);
    return all;
  }

  /**
   * One driver fetch; for an `optional` request a 404 is no records rather
   * than a failure. A fetch that returns `max` records may have stopped
   * short, so it counts as truncated.
   */
  private async fetchOptional(session: ConnectorDriverSession, spec: ResourceSpec, scope: TemplateScope, max: number, kind: ResourceKind): Promise<unknown[]> {
    const report: FetchReport = { truncated: false, unread: false };
    try {
      const records = await session.fetch(spec, scope, max, kind, report);
      this.note(kind, { truncated: report.truncated || records.length >= max, unread: report.unread, short: report.short });
      return records;
    } catch (err) {
      if (spec.optional && err instanceof ConnectorRequestError && err.status === 404) return [];
      throw err;
    }
  }

  private async fetchSpec(spec: ResourceSpec, kind: ResourceKind): Promise<Row[]> {
    const session = await this.open();
    const max = spec.maxRecords ?? LIMITS.defaultMaxRecords;
    const rows: Row[] = [];
    if (spec.forEach) {
      const only = spec.forEachRequest === undefined ? null : specsOf(this.def, spec.forEach)[spec.forEachRequest];
      const parents = await this.rawRecords(spec.forEach);
      // Children of an incompletely read parent kind are incomplete too.
      this.note(kind, this.readReport(spec.forEach));
      for (const { record: parent, spec: from } of parents) {
        if (only && from !== only) continue;
        if (rows.length >= max) {
          this.note(kind, { truncated: true });
          break;
        }
        const children = await this.fetchOptional(session, spec, { settings: this.settings, parent }, max - rows.length, kind);
        for (const record of children) rows.push({ record, parent, spec });
      }
    } else if (spec.unwind) {
      for (const parent of await this.fetchOptional(session, spec, { settings: this.settings }, max, kind)) {
        const items = readPath(parent, spec.unwind);
        for (const item of Array.isArray(items) ? items : items === undefined || items === null ? [] : [items]) {
          if (rows.length >= max) {
            this.note(kind, { truncated: true });
            break;
          }
          rows.push({ record: item && typeof item === "object" ? item : { value: item }, parent, spec });
        }
      }
    } else if (this.since && spec.changes) {
      // Only what changed: the resource's own mapping and filters, the changes request.
      const changed: ResourceSpec = {
        ...spec,
        request: spec.changes.request,
        records: spec.changes.records ?? spec.records,
        pagination: spec.changes.pagination ?? spec.pagination,
        optional: false,
      };
      const cursor = { since: this.since.toISOString(), sinceEpoch: String(Math.floor(this.since.getTime() / 1000)), sinceEpochMs: String(this.since.getTime()) };
      for (const record of await this.fetchOptional(session, changed, { settings: this.settings, cursor }, max, kind)) rows.push({ record, spec });
    } else {
      for (const record of await this.fetchOptional(session, spec, { settings: this.settings }, max, kind)) rows.push({ record, spec });
    }
    return rows.filter((r) => matchesFilters(r.record, spec.where, r.parent));
  }

  /** Fetches and maps one resource; exported shape is what syncJobs stores. */
  async importKind(kind: ResourceKind): Promise<ImportedRecord<Record<string, unknown>>[]> {
    if (specsOf(this.def, kind).length === 0) return [];
    const rows = await this.rawRecords(kind);
    const application = fillTemplate(this.def.application ?? this.def.name, { settings: this.settings }, { allowMissing: true }) || this.def.name;
    const byId = new Map<string, ImportedRecord<Record<string, unknown>>>();
    let invalid = 0;
    for (const { record, parent, spec } of rows) {
      const mapped = mapRecord(kind, spec.fields, { record, parent, settings: this.settings }, { application });
      if ("invalid" in mapped) {
        // A CSV record carries its spreadsheet row, so the message can point at it.
        const row = (record as { _row?: unknown } | null)?._row;
        if (++invalid <= 20) this.issues.push({ objectType: kind, message: typeof row === "number" ? `${mapped.invalid} (row ${row})` : mapped.invalid });
        continue;
      }
      const raw = (record && typeof record === "object" ? record : { value: record }) as Record<string, unknown>;
      byId.set(mapped.externalId, { externalId: mapped.externalId, raw: parent ? { ...raw, _parent: parent } : raw, normalized: mapped.normalized });
    }
    if (invalid > 20) this.issues.push({ objectType: kind, message: `${invalid - 20} more ${kind} records could not be mapped` });
    return [...byId.values()];
  }

  importIdentities() {
    return this.importKind("identity") as unknown as Promise<ImportedRecord<NormalizedIdentity>[]>;
  }
  importAccounts() {
    return this.importKind("account") as unknown as Promise<ImportedRecord<NormalizedAccount>[]>;
  }
  importEntitlements() {
    return this.importKind("entitlement") as unknown as Promise<ImportedRecord<NormalizedEntitlement>[]>;
  }
  importAccess() {
    return this.importKind("access_grant") as unknown as Promise<ImportedRecord<NormalizedAccessGrant>[]>;
  }
  importApplications() {
    return this.importKind("application") as unknown as Promise<ImportedRecord<NormalizedApplication>[]>;
  }

  /**
   * INTEGRATION-P0-13: one declared write. connectorWrites.ts calls it only
   * after the connection declares the operation's capability and the
   * idempotency record exists; the key goes to the system as
   * `Idempotency-Key`, which systems that support it honour.
   */
  async write(operation: ConnectorWriteOperation, target: Record<string, string>, idempotencyKey: string): Promise<{ externalId?: string }> {
    const spec = this.def.write?.[operation as DefinitionWriteOperation];
    if (!spec) throw new Error(`This connector cannot ${operation.replace("_", " ")}`);
    const session = await this.open();
    const scope: TemplateScope = { settings: this.settings, target };
    if (spec.ldap) {
      // INTEGRATION-P0-22: LDAP has no idempotency key; the driver treats "already there" answers as done.
      if (!session.ldapWrite) throw new Error(`The ${this.def.driver} driver cannot make LDAP changes`);
      await session.ldapWrite(spec.ldap, scope);
      return {};
    }
    if (spec.powershell) {
      if (!session.runScript) throw new Error(`The ${this.def.driver} driver cannot run PowerShell`);
      await session.runScript(spec.powershell, scope);
      return {};
    }
    if (!session.send || !spec.request) throw new Error(`The ${this.def.driver} driver cannot write`);
    // Values the change needs that WonderID does not keep, read first; any doubt stops it unsent.
    const found: Record<string, Record<string, string>> = {};
    scope.lookup = found;
    for (const lookup of spec.lookup ?? []) {
      let records: unknown[];
      try {
        const request = { ...lookup.request, ...(lookup.request.body !== undefined ? { body: fillBody(lookup.request.body, scope) } : {}) };
        records = await session.fetch({ request, records: lookup.records, fields: {} }, scope, LOOKUP_MAX_RECORDS, "account");
      } catch (err) {
        const status = err instanceof ConnectorRequestError ? err.status : undefined;
        throw new WriteCheckError(`Looking up the ${lookup.as} failed, so nothing was changed: ${err instanceof Error ? err.message : "unknown error"}`, true, status);
      }
      found[lookup.as] = pickLookupRecord(lookup, records, scope);
    }
    const request: HttpRequestSpec = {
      ...spec.request,
      headers: { ...(spec.request.headers ?? {}), "Idempotency-Key": idempotencyKey },
      ...(spec.request.body !== undefined ? { body: fillBody(spec.request.body, scope) } : {}),
    };
    checkWriteSuccess(spec.success, await session.send(request, scope));
    return {};
  }

  /** INTEGRATION-P0-21: an authorization-code connection no administrator has connected yet. */
  awaitsAuthorization(): boolean {
    return this.def.auth.type === "oauth2_authorization_code" && !this.secrets[OAUTH_TOKEN_KEYS.refresh];
  }

  /** INTEGRATION-P0-21: the provider's sign-in address (authorization code with PKCE). */
  async authorizationUrl(input: { state: string; codeChallenge: string; redirectUri: string }): Promise<string> {
    if (this.def.auth.type !== "oauth2_authorization_code") throw new Error("This connection does not sign in with the provider");
    const session = await this.open();
    if (!session.authorizationUrl) throw new Error(`The ${this.def.driver} driver cannot sign in with the provider`);
    return session.authorizationUrl(input);
  }

  /** INTEGRATION-P0-21: trades the callback's code for tokens; updatedCredential() then holds them. */
  async exchangeAuthorizationCode(code: string, codeVerifier: string, redirectUri: string): Promise<void> {
    if (this.def.auth.type !== "oauth2_authorization_code") throw new Error("This connection does not sign in with the provider");
    const session = await this.open();
    if (!session.exchangeCode) throw new Error(`The ${this.def.driver} driver cannot sign in with the provider`);
    await session.exchangeCode(code, codeVerifier, redirectUri);
    this.collectObtained();
  }

  private collectObtained() {
    const rotated = this.session?.rotatedSecrets?.();
    if (rotated) this.obtained = { ...this.obtained, ...rotated };
  }

  /**
   * INTEGRATION-P0-21: the tokens this run obtained (a refreshed access
   * token, a rotated refresh token), or null when there are none. The
   * caller stores them encrypted with the connection's credentials.
   */
  obtainedTokens(): Record<string, string> | null {
    this.collectObtained();
    return Object.keys(this.obtained).length ? { ...this.obtained } : null;
  }

  async close() {
    this.collectObtained();
    await this.session?.close?.();
    this.session = null;
  }
}
