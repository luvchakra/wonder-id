import {
  CANONICAL_FIELDS,
  CONNECTOR_CATEGORIES,
  CURSOR_FIELDS,
  JWT_ALGORITHMS,
  CONNECTOR_DRIVERS,
  DEFINITION_SCHEMA_VERSION,
  DEFINITION_WRITE_OPERATIONS,
  RESOURCE_KINDS,
  RUNTIME_EVENT_FIELDS,
  TRANSFORMS,
  type ConnectorDefinition,
  type DefinitionIssue,
  type ResourceKind,
} from "./types";
import { safePattern, templateVariables } from "./mapping";
import { MAX_SCRIPT_LENGTH, PARAMETER_NAME_RE, RESERVED_PARAMETERS, readOnlyScriptProblem } from "./powershellRules";
import { SQL_DIALECTS, querySettingOf, sqlDialectOf, sqlQueryIssues } from "./sqlDialects";

/**
 * Checks a connector definition before anything runs it. Built-in and
 * custom definitions go through the same rules, so a definition an
 * integrator writes is held to exactly what WonderID's own are.
 *
 * Security rules, not just shape:
 * - Secrets (`{secret.…}`) may appear only in the auth block, so a secret
 *   can never end up in a URL path, a query string, a log line or a record.
 * - Every request path is relative ("/api/…"): the organization's own base
 *   address decides the host, and the definition cannot point a credential
 *   at another server. A token URL must be relative or start from a url
 *   setting.
 * - LDAP needs ldaps:// and SQL needs TLS (sslmode), so credentials never
 *   cross the network in clear text.
 * - SQL is one read-only SELECT/WITH statement (and runs in a read-only
 *   transaction too).
 * - PowerShell runs over WinRM on https:// only; a read script may not use
 *   commands that change something (powershellRules.ts), and its
 *   parameters are data, never part of the script's text.
 */

const KEY_RE = /^[a-z][a-z0-9-]{1,62}$/;
const SETTING_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const MAX_BYTES = 256 * 1024;

const AUTH_BY_DRIVER: Record<string, string[]> = {
  http: ["none", "basic", "bearer", "header", "query", "body", "oauth2_client_credentials", "oauth2_authorization_code", "client_certificate"],
  ldap: ["ldap_simple"],
  sql: ["sql_password"],
  mcp: ["none", "bearer", "header"],
  file: ["none", "bearer", "basic", "header"],
  powershell: ["basic"],
  none: ["none"],
};

const MCP_METHODS = ["initialize", "tools/list", "resources/list", "prompts/list"];

/** The kinds a CSV can hold: rows of flat fields, not MCP declarations. */
const FILE_KINDS = ["identity", "account", "entitlement", "access_grant", "application", "policy", "member", "credential"];
const FILE_DELIMITERS = [",", ";", "\t", "|"];
const SETTING_REF_RE = /^\{settings\.([a-zA-Z][a-zA-Z0-9_]*)\}$/;

/**
 * A file resource's source: `url` is exactly one url setting (so the
 * organization's own address decides the host, as for every driver) and
 * `columns` exactly one string setting. A resource that has no address
 * must be able to receive files, or it could never read anything.
 */
function checkFileSource(ctx: Ctx, path: string, kind: ResourceKind, r: Record<string, unknown>, receivesFiles: boolean) {
  if (!FILE_KINDS.includes(kind)) issue(ctx, path, `a file connector reads ${FILE_KINDS.join(", ")}`);
  if (r.forEach !== undefined || r.unwind !== undefined) issue(ctx, path, "forEach and unwind are not available for the file driver (one CSV row is one record)");
  const f = r.file;
  if (f !== undefined && !isObj(f)) return issue(ctx, `${path}.file`, "must be an object");
  const file = (f ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(file)) if (!["url", "columns", "delimiter"].includes(k)) issue(ctx, `${path}.file.${k}`, "must be url, columns or delimiter");
  const ref = (key: "url" | "columns", type: string) => {
    const v = file[key];
    if (v === undefined) return;
    const m = typeof v === "string" ? SETTING_REF_RE.exec(v) : null;
    if (!m || ctx.settings.get(m[1]) !== type) issue(ctx, `${path}.file.${key}`, `must be one ${type} setting, as {settings.<key>}`);
  };
  ref("url", "url");
  ref("columns", "string");
  if (file.delimiter !== undefined && !FILE_DELIMITERS.includes(String(file.delimiter))) issue(ctx, `${path}.file.delimiter`, 'must be ",", ";", "\\t" or "|"');
  if (file.url === undefined && !receivesFiles) issue(ctx, `${path}.file.url`, "is required unless the connector receives files (receive.file)");
}

/** `bodyAuth`: the key travels in the body, so every request must have one (no GET). */
type Ctx = { issues: DefinitionIssue[]; settings: Map<string, string>; secrets: Set<string>; bodyAuth?: boolean; lookups?: Map<string, Set<string>> };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 500): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;

function issue(ctx: Ctx, path: string, message: string) {
  if (ctx.issues.length < 100) ctx.issues.push({ path, message });
}

/** Every `{…}` in a template must name something the scope will have. */
type Scope = "settings" | "record" | "parent" | "secret" | "auth" | "target" | "cursor" | "lookup";
/** What a write may name: the account and entitlement it changes, or, for a new account, who it is for. */
const TARGET_FIELDS = ["account", "entitlement", "email", "username", "displayName"] as const;

function checkTemplate(ctx: Ctx, path: string, template: string, allowed: Scope[]) {
  for (const name of templateVariables(template)) {
    const [scope, ...rest] = name.split(".");
    if (!allowed.includes(scope as never)) {
      issue(ctx, path, `"{${name}}" is not allowed here (use ${allowed.map((a) => `{${a}.…}`).join(", ")})`);
      continue;
    }
    if (scope === "settings" && !ctx.settings.has(rest[0])) issue(ctx, path, `"{${name}}" names no setting`);
    if (scope === "secret" && !ctx.secrets.has(rest[0])) issue(ctx, path, `"{${name}}" names no secret field`);
    if (scope === "cursor" && !(rest.length === 1 && (CURSOR_FIELDS as readonly string[]).includes(rest[0]))) issue(ctx, path, `"{${name}}" must be one of ${CURSOR_FIELDS.map((f) => `{cursor.${f}}`).join(", ")}`);
    if (scope === "lookup" && !(rest.length === 2 && ctx.lookups?.get(rest[0])?.has(rest[1]))) issue(ctx, path, `"{${name}}" names no field of an earlier lookup`);
    if (scope === "target" && !(rest.length === 1 && (TARGET_FIELDS as readonly string[]).includes(rest[0]))) issue(ctx, path, `"{${name}}" must be one of ${TARGET_FIELDS.map((f) => `{target.${f}}`).join(", ")}`);
  }
}

/** Any `{secret.…}` outside the auth block is refused, wherever it hides. */
function findSecretRefs(value: unknown, path: string, out: string[]) {
  if (typeof value === "string") {
    if (/\{secret\./.test(value)) out.push(path);
  } else if (Array.isArray(value)) value.forEach((v, i) => findSecretRefs(v, `${path}[${i}]`, out));
  else if (isObj(value)) for (const [k, v] of Object.entries(value)) findSecretRefs(v, `${path}.${k}`, out);
}

function checkRelativePath(ctx: Ctx, path: string, value: unknown, allowed: Scope[]) {
  if (!str(value, 2000)) return issue(ctx, path, "is required");
  if (!value.startsWith("/") || value.startsWith("//") || /^[a-z]+:/i.test(value)) {
    return issue(ctx, path, "must be a path relative to the base address, starting with /");
  }
  checkTemplate(ctx, path, value, allowed);
}

function checkRequest(ctx: Ctx, path: string, req: unknown, allowed: Scope[], methods: string[] = ["GET", "POST"]) {
  if (!isObj(req)) return issue(ctx, path, "must be an object");
  if (req.method !== undefined && !methods.includes(String(req.method))) issue(ctx, `${path}.method`, `must be ${methods.join(", ")}`);
  if (ctx.bodyAuth && (req.method === undefined || req.method === "GET")) issue(ctx, `${path}.method`, "must not be GET: the API key travels in the body (auth type body)");
  checkRelativePath(ctx, `${path}.path`, req.path, allowed);
  if (req.form !== undefined && (typeof req.form !== "boolean" || (req.form && !isObj(req.body)))) issue(ctx, `${path}.form`, "must be true or false, and a form needs an object body");
  for (const key of ["query", "headers"] as const) {
    const v = req[key];
    if (v === undefined) continue;
    if (!isObj(v)) {
      issue(ctx, `${path}.${key}`, "must be an object of strings");
      continue;
    }
    for (const [k, val] of Object.entries(v)) {
      const values = key === "query" && Array.isArray(val) ? val : [val];
      if (values.length === 0 || values.length > 20) issue(ctx, `${path}.${key}.${k}`, "a list needs one to twenty values");
      for (const item of values) {
        if (typeof item !== "string") issue(ctx, `${path}.${key}.${k}`, key === "query" ? "must be a string or a list of strings" : "must be a string");
        else checkTemplate(ctx, `${path}.${key}.${k}`, item, allowed);
      }
      if (key === "headers" && /^(authorization|cookie|proxy-authorization|host)$/i.test(k)) issue(ctx, `${path}.headers.${k}`, "is set by the auth block, not here");
    }
  }
}

function checkPagination(ctx: Ctx, path: string, p: unknown) {
  if (p === undefined) return;
  if (!isObj(p)) return issue(ctx, path, "must be an object");
  const size = (v: unknown, required: boolean) => {
    if (v === undefined && !required) return;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 1000) issue(ctx, `${path}.size`, "must be a whole number from 1 to 1000");
  };
  switch (p.type) {
    case "none":
      return;
    case "page":
      if (!str(p.param, 50)) issue(ctx, `${path}.param`, "is required");
      size(p.size, true);
      return;
    case "offset":
      if (!str(p.param, 50)) issue(ctx, `${path}.param`, "is required");
      if (!str(p.sizeParam, 50)) issue(ctx, `${path}.sizeParam`, "is required");
      size(p.size, true);
      if (p.in !== undefined && p.in !== "query" && p.in !== "body") issue(ctx, `${path}.in`, "must be query or body");
      return;
    case "cursor":
      if (!str(p.param, 50)) issue(ctx, `${path}.param`, "is required");
      if (!str(p.from, 200)) issue(ctx, `${path}.from`, "is required (where the next cursor is in the response)");
      size(p.size, false);
      return;
    case "link_header":
      size(p.size, false);
      return;
    case "scim":
      size(p.size, true);
      return;
    default:
      issue(ctx, `${path}.type`, "must be none, page, offset, cursor, link_header or scim");
  }
}

function checkRecordsPath(ctx: Ctx, path: string, v: unknown) {
  if (v === undefined || typeof v === "string") return;
  if (!Array.isArray(v) || v.length === 0 || v.length > 5 || v.some((x) => typeof x !== "string")) issue(ctx, path, "must be a field path, or a list of up to five to try in order");
}

function checkMapping(ctx: Ctx, path: string, m: unknown, kind: ResourceKind | "runtime_event") {
  const allowed: ("settings" | "record" | "parent")[] = ["record", "parent", "settings"];
  if (typeof m === "string") {
    if (!m.trim()) issue(ctx, path, "must name a field");
    return;
  }
  if (!isObj(m)) return issue(ctx, path, "must be a field path or an object");
  const sources = ["path", "template", "value"].filter((k) => m[k] !== undefined);
  if (sources.length !== 1) issue(ctx, path, "needs exactly one of path, template or value");
  if (m.path !== undefined && !str(m.path, 300) && !(Array.isArray(m.path) && m.path.length > 0 && m.path.length <= 5 && m.path.every((x) => str(x, 300)))) {
    issue(ctx, `${path}.path`, "must be a field path, or a list of up to five to try in order");
  }
  if (m.template !== undefined) {
    if (typeof m.template !== "string") issue(ctx, `${path}.template`, "must be a string");
    else checkTemplate(ctx, `${path}.template`, m.template, allowed);
  }
  if (m.transform !== undefined) {
    if (!Array.isArray(m.transform)) issue(ctx, `${path}.transform`, "must be a list");
    else
      m.transform.forEach((t, i) => {
        if (typeof t === "string") {
          if (!(TRANSFORMS as readonly string[]).includes(t)) issue(ctx, `${path}.transform[${i}]`, `must be one of ${TRANSFORMS.join(", ")}, { map: {…} } or { prefix: \"…\" }`);
        } else if (isObj(t) && t.regex !== undefined) {
          const problem = typeof t.regex === "string" ? safePattern(t.regex) : "must be text";
          if (problem) issue(ctx, `${path}.transform[${i}].regex`, problem);
          if (t.group !== undefined && (!Number.isInteger(t.group) || (t.group as number) < 0 || (t.group as number) > 9)) issue(ctx, `${path}.transform[${i}].group`, "must be 0 to 9");
          if (Object.keys(t).some((k) => k !== "regex" && k !== "group")) issue(ctx, `${path}.transform[${i}]`, "{ regex } takes only regex and group");
        } else if (isObj(t) && t.replace !== undefined) {
          if (!str(t.replace, 200) || typeof t.with !== "string" || t.with.length > 200 || Object.keys(t).length !== 2) issue(ctx, `${path}.transform[${i}]`, "{ replace, with } takes two texts (replace not empty), at most 200 characters");
        } else if (isObj(t) && t.coalesce !== undefined) {
          if (!Array.isArray(t.coalesce) || t.coalesce.length === 0 || t.coalesce.length > 10 || !t.coalesce.every((p) => str(p, 200)) || Object.keys(t).length !== 1) {
            issue(ctx, `${path}.transform[${i}].coalesce`, "must list 1 to 10 field paths");
          }
        } else if (isObj(t) && t.dateAdd !== undefined) {
          if (!Number.isInteger(t.dateAdd) || Math.abs(t.dateAdd as number) > 36500) issue(ctx, `${path}.transform[${i}].dateAdd`, "must be a whole number (at most 36500)");
          if (t.unit !== undefined && !["days", "months", "years"].includes(String(t.unit))) issue(ctx, `${path}.transform[${i}].unit`, "must be days, months or years");
          if (Object.keys(t).some((k) => k !== "dateAdd" && k !== "unit")) issue(ctx, `${path}.transform[${i}]`, "{ dateAdd } takes only dateAdd and unit");
        } else if (isObj(t) && (t.prefix !== undefined || t.contains !== undefined)) {
          const v = t.prefix ?? t.contains;
          if (!str(v, 200) || Object.keys(t).length !== 1) issue(ctx, `${path}.transform[${i}]`, "{ prefix } and { contains } take one non-empty string");
        } else if (!isObj(t) || !isObj(t.map)) issue(ctx, `${path}.transform[${i}]`, "must be a transform name, { map: {…} } or { prefix: \"…\" }");
      });
  }
  void kind;
}

/** INTEGRATION-P0-21: a resource's incremental request. */
function checkChanges(ctx: Ctx, path: string, r: Record<string, unknown>) {
  const c = r.changes;
  if (!isObj(c) || !isObj(c.request)) return issue(ctx, path, "must be { request, records?, pagination? }");
  if (r.forEach !== undefined || r.unwind !== undefined) issue(ctx, path, "is only for a resource without forEach or unwind");
  checkRequest(ctx, `${path}.request`, c.request, ["settings", "cursor"]);
  if (c.records !== undefined) checkRecordsPath(ctx, `${path}.records`, c.records);
  if (c.pagination !== undefined) checkPagination(ctx, `${path}.pagination`, c.pagination);
  const req = c.request;
  const strings: [string, string][] = [];
  eachString(req.body, `${path}.request.body`, strings);
  for (const [where, text] of strings) checkTemplate(ctx, where, text, ["settings", "cursor"]);
  const used = [String(req.path ?? ""), ...Object.values(isObj(req.query) ? req.query : {}).flat().map(String), ...strings.map(([, t]) => t)].flatMap((t) => templateVariables(t));
  if (!used.some((v) => v.startsWith("cursor."))) issue(ctx, `${path}.request`, "must use {cursor.since}, {cursor.sinceEpoch} or {cursor.sinceEpochMs}");
  if (Object.keys(c).some((k) => !["request", "records", "pagination"].includes(k))) issue(ctx, path, "takes only request, records and pagination");
}

function checkResource(ctx: Ctx, def: Record<string, unknown>, kind: ResourceKind, r: unknown, kinds: Set<string>, path: string) {
  if (!isObj(r)) return issue(ctx, path, "must be an object");
  const driver = def.driver;
  const parentAllowed: ("settings" | "record" | "parent")[] = r.forEach ? ["settings", "parent"] : ["settings"];
  if (r.forEach && r.unwind) issue(ctx, `${path}.unwind`, "cannot be combined with forEach");
  if (driver === "http") {
    checkRequest(ctx, `${path}.request`, r.request, parentAllowed);
    checkRecordsPath(ctx, `${path}.records`, r.records);
    if (r.recordsKeyed !== undefined && typeof r.recordsKeyed !== "boolean") issue(ctx, `${path}.recordsKeyed`, "must be true or false");
    if (r.total !== undefined && (typeof r.total !== "string" || !/^(header:[A-Za-z0-9-]{1,64}|[A-Za-z0-9_$.-]{1,200})$/.test(r.total))) issue(ctx, `${path}.total`, "must be a dot path in the response or header:<Name>");
    checkPagination(ctx, `${path}.pagination`, r.pagination);
    if (r.changes !== undefined) checkChanges(ctx, `${path}.changes`, r);
  } else if (driver === "file") {
    checkFileSource(ctx, path, kind, r, isObj(def.receive) && def.receive.file !== undefined);
  } else if (driver === "ldap") {
    const s = r.search;
    if (!isObj(s)) issue(ctx, `${path}.search`, "is required for the ldap driver");
    else {
      if (!str(s.base, 500)) issue(ctx, `${path}.search.base`, "is required");
      else checkTemplate(ctx, `${path}.search.base`, s.base, parentAllowed);
      if (!str(s.filter, 2000)) issue(ctx, `${path}.search.filter`, "is required");
      else checkTemplate(ctx, `${path}.search.filter`, s.filter, parentAllowed);
      if (s.scope !== undefined && !["base", "one", "sub"].includes(String(s.scope))) issue(ctx, `${path}.search.scope`, "must be base, one or sub");
    }
  } else if (driver === "sql") {
    checkSql(ctx, `${path}.query`, r.query, true);
  } else if (driver === "powershell") {
    checkPowerShell(ctx, `${path}.powershell`, r.powershell, parentAllowed, true);
    checkRecordsPath(ctx, `${path}.records`, r.records);
  } else if (driver === "mcp") {
    if (!isObj(r.rpc) || !MCP_METHODS.includes(String(r.rpc.method))) issue(ctx, `${path}.rpc.method`, `must be one of ${MCP_METHODS.join(", ")}`);
    checkRecordsPath(ctx, `${path}.records`, r.records);
    if (r.forEach !== undefined) issue(ctx, `${path}.forEach`, "is not available for the mcp driver");
  }
  if (r.forEach !== undefined) {
    if (!(RESOURCE_KINDS as readonly string[]).includes(String(r.forEach)) || r.forEach === kind) issue(ctx, `${path}.forEach`, "must name another resource");
    else if (!kinds.has(String(r.forEach))) issue(ctx, `${path}.forEach`, `there is no ${String(r.forEach)} resource`);
    else {
      const parentValue = (def.resources as Record<string, unknown>)[String(r.forEach)];
      const parents = (Array.isArray(parentValue) ? parentValue : [parentValue]) as Record<string, unknown>[];
      if (parents.some((p) => p?.forEach)) issue(ctx, `${path}.forEach`, "cannot follow a resource that itself uses forEach");
      if (r.forEachRequest !== undefined && !(Number.isInteger(r.forEachRequest) && Number(r.forEachRequest) >= 0 && Number(r.forEachRequest) < parents.length)) {
        issue(ctx, `${path}.forEachRequest`, `must be the index of one of the ${String(r.forEach)} requests (0–${parents.length - 1})`);
      }
    }
  } else if (r.forEachRequest !== undefined) issue(ctx, `${path}.forEachRequest`, "needs forEach");
  if (r.unwind !== undefined && !str(r.unwind, 200)) issue(ctx, `${path}.unwind`, "must name a list field");
  if (r.where !== undefined) {
    if (!Array.isArray(r.where)) issue(ctx, `${path}.where`, "must be a list");
    else
      r.where.forEach((w, i) => {
        if (!isObj(w) || !str(w.path, 200)) return issue(ctx, `${path}.where[${i}]`, "needs a path");
        for (const k of ["prefix", "notPrefix"]) if (w[k] !== undefined && !str(w[k], 200)) issue(ctx, `${path}.where[${i}].${k}`, "must be a non-empty string");
        for (const k of ["in", "notIn"]) if (w[k] !== undefined && !Array.isArray(w[k])) issue(ctx, `${path}.where[${i}].${k}`, "must be a list");
      });
  }
  if (r.optional !== undefined && typeof r.optional !== "boolean") issue(ctx, `${path}.optional`, "must be true or false");
  if (r.maxRecords !== undefined && (typeof r.maxRecords !== "number" || r.maxRecords < 1 || r.maxRecords > 200_000)) {
    issue(ctx, `${path}.maxRecords`, "must be from 1 to 200000");
  }
  if (!isObj(r.fields)) return issue(ctx, `${path}.fields`, "is required");
  const canon = CANONICAL_FIELDS[kind];
  const known = new Set([...canon.required, ...canon.optional]);
  for (const [target, mapping] of Object.entries(r.fields)) {
    if (!known.has(target)) issue(ctx, `${path}.fields.${target}`, `is not a ${kind} field (${[...known].join(", ")})`);
    checkMapping(ctx, `${path}.fields.${target}`, mapping, kind);
  }
  for (const req of canon.required) if (!(req in r.fields)) issue(ctx, `${path}.fields.${req}`, "is required");
}

function checkSql(ctx: Ctx, path: string, q: unknown, fromSetting = false) {
  // The custom-query connector: the statement is a string setting, checked when the connection is saved.
  const setting = fromSetting && typeof q === "string" ? querySettingOf(q) : null;
  if (setting) {
    if (ctx.settings.get(setting) !== "string") issue(ctx, path, `"{settings.${setting}}" names no text setting`);
    return;
  }
  for (const message of sqlQueryIssues(q)) issue(ctx, path, message);
  if (typeof q === "string") checkTemplate(ctx, path, q, []);
}

/**
 * A PowerShell script and its parameters. Parameter values are texts
 * (templates of `allowed`), numbers, true or false, or lists of texts.
 * `readOnly` (reads and the test) refuses commands that change something.
 */
function checkPowerShell(ctx: Ctx, path: string, ps: unknown, allowed: Scope[], readOnly: boolean): string[] {
  if (!isObj(ps)) {
    issue(ctx, path, "is required for the powershell driver: { script, parameters?, depth? }");
    return [];
  }
  for (const k of Object.keys(ps)) if (!["script", "parameters", "depth"].includes(k)) issue(ctx, `${path}.${k}`, "must be script, parameters or depth");
  if (!str(ps.script, MAX_SCRIPT_LENGTH)) issue(ctx, `${path}.script`, `is required (at most ${MAX_SCRIPT_LENGTH} characters)`);
  else {
    // Values arrive as parameters; a template in the script itself would paste a value into code.
    if (templateVariables(ps.script).length) issue(ctx, `${path}.script`, "may not use templates: pass values as parameters");
    const problem = readOnly ? readOnlyScriptProblem(ps.script) : null;
    if (problem) issue(ctx, `${path}.script`, problem);
  }
  if (ps.depth !== undefined && !(Number.isInteger(ps.depth) && (ps.depth as number) >= 1 && (ps.depth as number) <= 10)) issue(ctx, `${path}.depth`, "must be a whole number from 1 to 10");
  const used: string[] = [];
  if (ps.parameters !== undefined) {
    if (!isObj(ps.parameters)) issue(ctx, `${path}.parameters`, "must be an object of parameter names and values");
    else {
      const entries = Object.entries(ps.parameters);
      if (entries.length > 30) issue(ctx, `${path}.parameters`, "may have at most 30 parameters");
      for (const [name, value] of entries) {
        const p = `${path}.parameters.${name}`;
        if (!PARAMETER_NAME_RE.test(name) || RESERVED_PARAMETERS.has(name.toLowerCase())) issue(ctx, p, "must be a parameter name (letters, digits or _), not Params, Args or Input");
        const texts = typeof value === "string" ? [value] : Array.isArray(value) ? value : null;
        if (texts) {
          if (Array.isArray(value) && value.length > 100) issue(ctx, p, "a list may have at most 100 values");
          for (const t of texts) {
            if (typeof t !== "string" || t.length > 2000) issue(ctx, p, "a list must hold texts (at most 2000 characters each)");
            else {
              checkTemplate(ctx, p, t, allowed);
              used.push(...templateVariables(t));
            }
          }
        } else if (typeof value !== "boolean" && !(typeof value === "number" && Number.isFinite(value))) issue(ctx, p, "must be text, a number, true or false, or a list of texts");
      }
    }
  }
  return used;
}

const HEADER_RE = /^[a-zA-Z][a-zA-Z0-9-]{1,60}$/;

function checkReceive(ctx: Ctx, rec: unknown, driver: unknown) {
  if (rec === undefined) return;
  if (!isObj(rec)) return issue(ctx, "receive", "must be an object");
  const known = new Set(["runtimeEvents", "webhook", "gateway", "file", "scim"]);
  for (const k of Object.keys(rec)) if (!known.has(k)) issue(ctx, `receive.${k}`, "must be runtimeEvents, webhook, gateway, file or scim");
  const checkAuth = (path: string, c: Record<string, unknown>) => {
    if (c.auth !== "bearer" && c.auth !== "hmac_sha256") issue(ctx, `${path}.auth`, "must be bearer or hmac_sha256");
    if (c.signatureHeader !== undefined && !(typeof c.signatureHeader === "string" && HEADER_RE.test(c.signatureHeader))) issue(ctx, `${path}.signatureHeader`, "must be a header name");
  };
  const ev = rec.runtimeEvents;
  if (ev !== undefined) {
    if (!isObj(ev)) issue(ctx, "receive.runtimeEvents", "must be an object");
    else {
      checkAuth("receive.runtimeEvents", ev);
      if (!["mcp", "rest", "webhook"].includes(String(ev.source))) issue(ctx, "receive.runtimeEvents.source", "must be mcp, rest or webhook");
      if (ev.records !== undefined && typeof ev.records !== "string") issue(ctx, "receive.runtimeEvents.records", "must be a field path");
      if (!isObj(ev.fields)) issue(ctx, "receive.runtimeEvents.fields", "is required");
      else {
        const all = new Set<string>([...RUNTIME_EVENT_FIELDS.required, ...RUNTIME_EVENT_FIELDS.optional]);
        for (const [target, mapping] of Object.entries(ev.fields)) {
          if (!all.has(target)) issue(ctx, `receive.runtimeEvents.fields.${target}`, `is not a runtime event field (${[...all].join(", ")})`);
          checkMapping(ctx, `receive.runtimeEvents.fields.${target}`, mapping, "runtime_event");
        }
        for (const req of RUNTIME_EVENT_FIELDS.required) if (!(req in ev.fields)) issue(ctx, `receive.runtimeEvents.fields.${req}`, "is required");
      }
    }
  }
  const wh = rec.webhook;
  if (wh !== undefined) {
    if (!isObj(wh)) issue(ctx, "receive.webhook", "must be an object");
    else {
      checkAuth("receive.webhook", wh);
      if (wh.externalId !== undefined && !str(wh.externalId, 200)) issue(ctx, "receive.webhook.externalId", "must be a field path");
    }
  }
  const gw = rec.gateway;
  if (gw !== undefined && (!isObj(gw) || typeof gw.authorize !== "boolean" || typeof gw.toolsFilter !== "boolean")) {
    issue(ctx, "receive.gateway", "must be { authorize: true|false, toolsFilter: true|false }");
  }
  const file = rec.file;
  if (file !== undefined) {
    if (!isObj(file)) issue(ctx, "receive.file", "must be an object");
    else checkAuth("receive.file", file);
    // Received files are read by the file driver's resources, so only a file connector receives them.
    if (driver !== "file") issue(ctx, "receive.file", "only a file connector (driver file) receives files");
  }
  // INTEGRATION-P0-22: SCIM users map to identity fields; the id is always the one WonderID assigns.
  const scim = rec.scim;
  if (scim !== undefined) {
    if (!isObj(scim) || !isObj(scim.fields)) issue(ctx, "receive.scim", "must be { fields: { <identity field>: <mapping> } }");
    else {
      const allowed = new Set<string>(CANONICAL_FIELDS.identity.optional);
      for (const [target, mapping] of Object.entries(scim.fields)) {
        if (!allowed.has(target)) issue(ctx, `receive.scim.fields.${target}`, `is not an identity field (${[...allowed].join(", ")})`);
        checkMapping(ctx, `receive.scim.fields.${target}`, mapping, "identity");
      }
    }
  }
}

export function validateDefinition(input: unknown): { definition: ConnectorDefinition | null; issues: DefinitionIssue[] } {
  const ctx: Ctx = { issues: [], settings: new Map(), secrets: new Set() };
  if (!isObj(input)) return { definition: null, issues: [{ path: "", message: "must be a JSON object" }] };
  if (JSON.stringify(input).length > MAX_BYTES) return { definition: null, issues: [{ path: "", message: "is larger than 256 KB" }] };
  const d = input;
  ctx.bodyAuth = isObj(d.auth) && d.auth.type === "body";

  if (d.schemaVersion !== DEFINITION_SCHEMA_VERSION) issue(ctx, "schemaVersion", `must be ${DEFINITION_SCHEMA_VERSION}`);
  if (typeof d.key !== "string" || !KEY_RE.test(d.key)) issue(ctx, "key", "must be lowercase letters, digits and dashes, 2–63 characters, starting with a letter");
  if (typeof d.version !== "string" || !SEMVER_RE.test(d.version)) issue(ctx, "version", "must look like 1.0.0");
  if (!str(d.name, 80)) issue(ctx, "name", "is required (at most 80 characters)");
  if (!str(d.description, 600)) issue(ctx, "description", "is required (at most 600 characters)");
  if (d.vendor !== undefined && !str(d.vendor, 80)) issue(ctx, "vendor", "must be text (at most 80 characters)");
  if (!(CONNECTOR_CATEGORIES as readonly string[]).includes(String(d.category))) issue(ctx, "category", `must be one of ${CONNECTOR_CATEGORIES.join(", ")}`);
  if (!(CONNECTOR_DRIVERS as readonly string[]).includes(String(d.driver))) issue(ctx, "driver", `must be one of ${CONNECTOR_DRIVERS.join(", ")}`);
  if (d.rateLimitPerSecond !== undefined && (typeof d.rateLimitPerSecond !== "number" || d.rateLimitPerSecond < 1 || d.rateLimitPerSecond > 50)) {
    issue(ctx, "rateLimitPerSecond", "must be from 1 to 50");
  }
  if (d.documentationUrl !== undefined && (typeof d.documentationUrl !== "string" || !/^https:\/\//.test(d.documentationUrl))) issue(ctx, "documentationUrl", "must be an https:// address");

  // Settings
  if (!Array.isArray(d.settings)) issue(ctx, "settings", "must be a list");
  else
    d.settings.forEach((s, i) => {
      const p = `settings[${i}]`;
      if (!isObj(s)) return issue(ctx, p, "must be an object");
      if (typeof s.key !== "string" || !SETTING_RE.test(s.key)) return issue(ctx, `${p}.key`, "must be letters, digits or _ (starting with a letter)");
      if (ctx.settings.has(s.key)) issue(ctx, `${p}.key`, `"${s.key}" is listed twice`);
      if (!str(s.label, 80)) issue(ctx, `${p}.label`, "is required");
      if (!["url", "string", "number", "boolean", "select"].includes(String(s.type))) issue(ctx, `${p}.type`, "must be url, string, number, boolean or select");
      if (s.type === "select" && (!Array.isArray(s.options) || s.options.length === 0)) issue(ctx, `${p}.options`, "a select needs options");
      if (s.multiline !== undefined && (typeof s.multiline !== "boolean" || s.type !== "string")) issue(ctx, `${p}.multiline`, "must be true or false, on a string setting");
      if (s.placeholder !== undefined && !str(s.placeholder, 500)) issue(ctx, `${p}.placeholder`, "must be text (at most 500 characters)");
      ctx.settings.set(s.key, String(s.type));
    });
  const urlSettings = [...ctx.settings].filter(([, t]) => t === "url").map(([k]) => k);
  if ((d.driver === "http" || d.driver === "mcp") && urlSettings.length === 0) issue(ctx, "settings", `an ${String(d.driver)} connector needs a url setting (the base address)`);
  if ((d.driver === "ldap" || d.driver === "sql") && urlSettings.length === 0) issue(ctx, "settings", "needs a url setting (ldaps://host:636, or a database address such as postgres://host:5432/db)");
  if (d.driver === "powershell" && urlSettings.length === 0) issue(ctx, "settings", "a powershell connector needs a url setting (the WinRM address, https://host:5986/wsman)");
  if (d.sqlDialects !== undefined) {
    if (d.driver !== "sql") issue(ctx, "sqlDialects", "is only for a sql connector");
    else if (!Array.isArray(d.sqlDialects) || d.sqlDialects.length === 0 || d.sqlDialects.some((x) => !(String(x) in SQL_DIALECTS))) {
      issue(ctx, "sqlDialects", `must list databases from ${Object.keys(SQL_DIALECTS).join(", ")}`);
    }
  }

  // Auth
  const auth = d.auth;
  if (!isObj(auth)) issue(ctx, "auth", "is required");
  else {
    const allowedAuth = AUTH_BY_DRIVER[String(d.driver)] ?? [];
    if (!allowedAuth.includes(String(auth.type))) issue(ctx, "auth.type", `must be one of ${allowedAuth.join(", ") || "(choose a driver first)"}`);
    if (auth.type !== "none") {
      if (!Array.isArray(auth.fields) || auth.fields.length === 0) issue(ctx, "auth.fields", "lists the secret values the organization enters");
      else
        auth.fields.forEach((f, i) => {
          if (!isObj(f) || typeof f.key !== "string" || !SETTING_RE.test(f.key)) issue(ctx, `auth.fields[${i}].key`, "must be letters, digits or _");
          else if (ctx.secrets.has(f.key)) issue(ctx, `auth.fields[${i}].key`, "is listed twice");
          else ctx.secrets.add(f.key);
          if (!isObj(f) || !str(f.label, 80)) issue(ctx, `auth.fields[${i}].label`, "is required");
          if (isObj(f) && f.optional !== undefined && typeof f.optional !== "boolean") issue(ctx, `auth.fields[${i}].optional`, "must be true or false");
        });
    }
    const templated: Record<string, string[]> = {
      basic: ["username", "password"],
      bearer: ["token"],
      header: ["name", "value"],
      query: ["name", "value"],
      body: ["name", "value"],
      oauth2_client_credentials: ["clientId"],
      oauth2_authorization_code: ["clientId", "clientSecret"],
      client_certificate: ["certificate", "privateKey"],
      ldap_simple: ["bindDn", "password"],
      sql_password: ["username", "password"],
    };
    for (const k of templated[String(auth.type)] ?? []) {
      if (!str(auth[k], 1000)) issue(ctx, `auth.${k}`, "is required");
      else checkTemplate(ctx, `auth.${k}`, auth[k] as string, ["secret", "settings"]);
    }
    if (auth.type === "sql_password") {
      // An Oracle wallet (ewallet.pem) holds a private key: it comes only from secret fields.
      for (const k of ["wallet", "walletPassword"] as const) {
        if (auth[k] === undefined) continue;
        if (!str(auth[k], 1000) || !/^\{secret\.[a-zA-Z0-9_]+\}$/.test(auth[k] as string)) issue(ctx, `auth.${k}`, "must be one secret field ({secret.…})");
        else checkTemplate(ctx, `auth.${k}`, auth[k] as string, ["secret"]);
      }
    }
    if (auth.type === "header" && typeof auth.name === "string" && /^(host|cookie)$/i.test(auth.name)) issue(ctx, "auth.name", "cannot be Host or Cookie");
    if (auth.type === "client_certificate") {
      for (const k of ["certificate", "privateKey"] as const) {
        if (typeof auth[k] === "string" && !/\{secret\./.test(auth[k] as string)) issue(ctx, `auth.${k}`, "must come from a secret field ({secret.…})");
      }
    }
    if (auth.type === "oauth2_client_credentials") {
      // INTEGRATION-P0-21: a secret, or a private key that signs assertions.
      const signed = auth.clientAuth === "private_key_jwt" || auth.grant === "jwt_bearer";
      if (auth.grant !== undefined && auth.grant !== "client_credentials" && auth.grant !== "jwt_bearer") issue(ctx, "auth.grant", "must be client_credentials or jwt_bearer");
      if (auth.grant === "jwt_bearer" && auth.clientAuth !== undefined && auth.clientAuth !== "body") issue(ctx, "auth.clientAuth", "is not used with the jwt_bearer grant");
      const own = signed ? ["privateKey"] : ["clientSecret"];
      for (const k of own) {
        if (!str(auth[k], 1000)) issue(ctx, `auth.${k}`, signed ? "is required: the private key that signs the assertion" : "is required");
        else checkTemplate(ctx, `auth.${k}`, auth[k] as string, ["secret", "settings"]);
      }
      if (signed && auth.privateKey !== undefined && typeof auth.privateKey === "string" && !/\{secret\./.test(auth.privateKey)) issue(ctx, "auth.privateKey", "must come from a secret field ({secret.…})");
      if (auth.algorithm !== undefined && !(JWT_ALGORITHMS as readonly string[]).includes(String(auth.algorithm))) issue(ctx, "auth.algorithm", `must be ${JWT_ALGORITHMS.join(" or ")}`);
      for (const k of ["keyId", "subject"] as const) {
        if (auth[k] === undefined) continue;
        if (!str(auth[k], 300)) issue(ctx, `auth.${k}`, "must be text");
        else checkTemplate(ctx, `auth.${k}`, auth[k] as string, ["settings", "secret"]);
      }
      if (!signed && (auth.privateKey !== undefined || auth.algorithm !== undefined || auth.keyId !== undefined || auth.subject !== undefined)) {
        issue(ctx, "auth", "privateKey, algorithm, keyId and subject need clientAuth private_key_jwt or the jwt_bearer grant");
      }
      checkAuthAddress(ctx, "auth.tokenUrl", auth.tokenUrl);
      if (auth.scope !== undefined && typeof auth.scope !== "string") issue(ctx, "auth.scope", "must be text");
      if (auth.clientAuth !== undefined && !["body", "basic", "private_key_jwt"].includes(String(auth.clientAuth))) issue(ctx, "auth.clientAuth", "must be body, basic or private_key_jwt");
    }
    if (auth.type === "oauth2_authorization_code") {
      // INTEGRATION-P0-21: an administrator signs in once on the system's own page.
      checkAuthAddress(ctx, "auth.authorizeUrl", auth.authorizeUrl);
      checkAuthAddress(ctx, "auth.tokenUrl", auth.tokenUrl);
      if (typeof auth.clientSecret === "string" && !/\{secret\./.test(auth.clientSecret)) issue(ctx, "auth.clientSecret", "must come from a secret field ({secret.…})");
      if (auth.scope !== undefined && (typeof auth.scope !== "string" || auth.scope.length > 1000)) issue(ctx, "auth.scope", "must be text");
      if (auth.authorizeParams !== undefined) {
        if (!isObj(auth.authorizeParams)) issue(ctx, "auth.authorizeParams", "must be an object of text values");
        else
          for (const [k, v] of Object.entries(auth.authorizeParams)) {
            if (!/^[a-zA-Z0-9_.-]{1,60}$/.test(k) || typeof v !== "string" || v.length > 200) issue(ctx, `auth.authorizeParams.${k}`, "must be a short name with a text value");
            else if (RESERVED_AUTHORIZE_PARAMS.has(k)) issue(ctx, `auth.authorizeParams.${k}`, "is set by WonderID");
            else if (/\{secret\./.test(v)) issue(ctx, `auth.authorizeParams.${k}`, "cannot hold a secret: the sign-in address is seen by the browser");
          }
      }
    }
  }

  // No secret outside auth.
  const leaks: string[] = [];
  for (const [k, v] of Object.entries(d)) if (k !== "auth") findSecretRefs(v, k, leaks);
  for (const p of leaks) issue(ctx, p, "secrets may only be used in the auth block");

  // Test
  if (d.driver === "none") {
    if (d.test !== undefined) issue(ctx, "test", "a receive-only connector has nothing to test");
  } else if (d.driver === "file") {
    // Testing a file connection reads each address it names; there is no separate call.
    if (d.test !== undefined) issue(ctx, "test", "a file connector is tested by reading its files' addresses; leave test out");
  } else if (!isObj(d.test)) issue(ctx, "test", "is required (a cheap call that proves the connection works)");
  else if (d.driver === "mcp") {
    if (!isObj(d.test.rpc) || !MCP_METHODS.includes(String(d.test.rpc.method))) issue(ctx, "test.rpc.method", `must be one of ${MCP_METHODS.join(", ")}`);
  } else if (d.driver === "http") checkRequest(ctx, "test.request", d.test.request, ["settings"]);
  else if (d.driver === "ldap") {
    if (!isObj(d.test.search) || !str(d.test.search.base, 500) || !str(d.test.search.filter, 500)) issue(ctx, "test.search", "needs a base and filter");
  } else if (d.driver === "sql") checkSql(ctx, "test.query", d.test.query);
  else if (d.driver === "powershell" && d.test.powershell !== undefined) checkPowerShell(ctx, "test.powershell", d.test.powershell, ["settings"], true);

  if (d.application !== undefined) {
    if (!str(d.application, 200)) issue(ctx, "application", "must be text");
    else checkTemplate(ctx, "application", d.application, ["settings"]);
  }

  // Receiving side
  checkReceive(ctx, d.receive, d.driver);

  // Resources
  const receives = isObj(d.receive) && Object.keys(d.receive).length > 0;
  if (!isObj(d.resources)) issue(ctx, "resources", "must be an object");
  else if (d.driver === "none") {
    if (Object.keys(d.resources).length) issue(ctx, "resources", "a receive-only connector (driver none) reads nothing");
    if (!receives) issue(ctx, "receive", "a connector with driver none must receive something");
  } else if (Object.keys(d.resources).length === 0) issue(ctx, "resources", `needs at least one of ${RESOURCE_KINDS.join(", ")}`);
  else {
    const kinds = new Set(Object.keys(d.resources));
    for (const k of kinds) {
      if (!(RESOURCE_KINDS as readonly string[]).includes(k)) issue(ctx, `resources.${k}`, `must be one of ${RESOURCE_KINDS.join(", ")}`);
      else {
        const value = (d.resources as Record<string, unknown>)[k];
        const list = Array.isArray(value) ? value : [value];
        if (list.length === 0 || list.length > 10) issue(ctx, `resources.${k}`, "needs one to ten requests");
        if (d.driver === "file" && Array.isArray(value)) issue(ctx, `resources.${k}`, "a file connector reads one file per kind");
        list.forEach((spec, i) => checkResource(ctx, d, k as ResourceKind, spec, kinds, Array.isArray(value) ? `resources.${k}[${i}]` : `resources.${k}`));
      }
    }
  }

  // Writes (INTEGRATION-P0-11 / P0-13)
  if (d.write !== undefined) checkWrite(ctx, d.write, d.driver);

    return { definition: ctx.issues.length ? null : (d as unknown as ConnectorDefinition), issues: ctx.issues };
}

/** Every string in a value, with its path (a write body's templates). */
function eachString(value: unknown, path: string, out: [string, string][]) {
  if (typeof value === "string") out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => eachString(v, `${path}[${i}]`, out));
  else if (isObj(value)) for (const [k, v] of Object.entries(value)) eachString(v, `${path}.${k}`, out);
}

const LDAP_ATTRIBUTE_RE = /^[a-zA-Z][a-zA-Z0-9-]{0,63}$/;

/** INTEGRATION-P0-22: an LDAP change, `{ ldap: { dn, modify | add } }`. */
function checkLdapWrite(ctx: Ctx, p: string, op: string, ldap: unknown) {
  if (!isObj(ldap)) return issue(ctx, p, "must be { ldap: { dn, modify } } or, to create an account, { ldap: { dn, add } }");
  const allowed: Scope[] = ["settings", "target"];
  const strings: [string, string][] = [];
  if (!str(ldap.dn, 500)) issue(ctx, `${p}.ldap.dn`, "is required");
  else strings.push([`${p}.ldap.dn`, ldap.dn]);
  const hasModify = ldap.modify !== undefined;
  const hasAdd = ldap.add !== undefined;
  if (hasModify === hasAdd) issue(ctx, `${p}.ldap`, "needs exactly one of modify or add");
  if (hasAdd && op !== "create_account") issue(ctx, `${p}.ldap.add`, "only create_account adds an entry");
  if (op === "create_account" && !hasAdd) issue(ctx, `${p}.ldap`, "create_account adds an entry: use add");
  if (hasModify) {
    if (!Array.isArray(ldap.modify) || ldap.modify.length === 0 || ldap.modify.length > 10) issue(ctx, `${p}.ldap.modify`, "must list 1 to 10 changes");
    else
      ldap.modify.forEach((c, i) => {
        const q = `${p}.ldap.modify[${i}]`;
        if (!isObj(c)) return issue(ctx, q, "must be { operation, attribute, values }");
        if (!["add", "delete", "replace"].includes(String(c.operation))) issue(ctx, `${q}.operation`, "must be add, delete or replace");
        if (typeof c.attribute !== "string" || !LDAP_ATTRIBUTE_RE.test(c.attribute)) issue(ctx, `${q}.attribute`, "must be an attribute name");
        if (!Array.isArray(c.values) || c.values.length > 20 || c.values.some((v) => !str(v, 500))) issue(ctx, `${q}.values`, "must be up to 20 text values");
        else c.values.forEach((v, j) => strings.push([`${q}.values[${j}]`, v as string]));
      });
  }
  if (hasAdd) {
    if (!isObj(ldap.add) || !Object.keys(ldap.add).some((k) => k.toLowerCase() === "objectclass")) issue(ctx, `${p}.ldap.add`, "must give the entry's objectClass");
    else
      for (const [k, v] of Object.entries(ldap.add)) {
        if (!LDAP_ATTRIBUTE_RE.test(k)) issue(ctx, `${p}.ldap.add.${k}`, "must be an attribute name");
        if (!Array.isArray(v) || v.length === 0 || v.length > 20 || v.some((x) => !str(x, 500))) issue(ctx, `${p}.ldap.add.${k}`, "must be 1 to 20 text values");
        else v.forEach((x, j) => strings.push([`${p}.ldap.add.${k}[${j}]`, x as string]));
      }
  }
  for (const [where, text] of strings) checkTemplate(ctx, where, text, allowed);
  const used = new Set(strings.flatMap(([, t]) => templateVariables(t)));
  if (op === "create_account") {
    if (!used.has("target.email") && !used.has("target.username")) issue(ctx, `${p}.ldap`, "must use {target.email} or {target.username}");
    return;
  }
  if (!used.has("target.account")) issue(ctx, `${p}.ldap`, "must use {target.account}");
  if ((op === "revoke_access" || op === "grant_access") && !used.has("target.entitlement")) issue(ctx, `${p}.ldap`, "must use {target.entitlement}");
}

const LOOKUP_NAME_RE = /^[a-z][a-zA-Z0-9]{0,30}$/;
const pathList = (v: unknown) => (typeof v === "string" ? str(v, 200) : Array.isArray(v) && v.length > 0 && v.length <= 5 && v.every((x) => str(x, 200)));

/** Reads a change makes first (see WriteLookup): at most three, each naming its values for the next. */
function checkWriteLookups(ctx: Ctx, p: string, lookups: unknown) {
  if (lookups === undefined) return;
  if (!Array.isArray(lookups) || lookups.length === 0 || lookups.length > 3) return issue(ctx, p, "must list 1 to 3 lookups");
  lookups.forEach((l, i) => {
    const q = `${p}[${i}]`;
    if (!isObj(l)) return issue(ctx, q, "must be { as, request, match, fields }");
    const allowed: Scope[] = ctx.lookups!.size ? ["settings", "target", "lookup"] : ["settings", "target"];
    if (typeof l.as !== "string" || !LOOKUP_NAME_RE.test(l.as) || ctx.lookups!.has(l.as)) issue(ctx, `${q}.as`, "must be a new short name (letters and digits)");
    checkRequest(ctx, `${q}.request`, l.request, allowed);
    if (isObj(l.request)) {
      if (l.request.form) issue(ctx, `${q}.request.form`, "a lookup reads; only a change may send a form");
      const strings: [string, string][] = [];
      eachString(l.request.body, `${q}.request.body`, strings);
      for (const [where, text] of strings) checkTemplate(ctx, where, text, allowed);
    }
    const recordPaths = Array.isArray(l.records) ? l.records : [l.records];
    if (l.records !== undefined && !(recordPaths.length > 0 && recordPaths.length <= 5 && recordPaths.every((r) => r === "" || str(r, 200)))) issue(ctx, `${q}.records`, "must be a path or a list of up to 5 paths");
    if (!Array.isArray(l.match) || l.match.length === 0 || l.match.length > 5) issue(ctx, `${q}.match`, "must list 1 to 5 matches, so the change finds exactly its record");
    else
      l.match.forEach((m, j) => {
        if (!isObj(m) || !pathList(m.path) || !str(m.equals, 500)) return issue(ctx, `${q}.match[${j}]`, "must be { path, equals }");
        if (templateVariables(m.equals).length === 0) issue(ctx, `${q}.match[${j}].equals`, "must use the target or an earlier lookup, or it matches the same record for everyone");
        checkTemplate(ctx, `${q}.match[${j}].equals`, m.equals, allowed);
      });
    const fields = new Set<string>();
    if (!isObj(l.fields) || Object.keys(l.fields).length === 0 || Object.keys(l.fields).length > 10) issue(ctx, `${q}.fields`, "must name 1 to 10 fields");
    else
      for (const [k, v] of Object.entries(l.fields)) {
        if (!LOOKUP_NAME_RE.test(k) || !pathList(v)) issue(ctx, `${q}.fields.${k}`, "must be a path or a list of up to 5 paths");
        else fields.add(k);
      }
    if (typeof l.as === "string" && !ctx.lookups!.has(l.as)) ctx.lookups!.set(l.as, fields);
  });
}

/** How a change's 200 answer says it was made (see WriteSuccess). */
function checkWriteSuccess(ctx: Ctx, p: string, success: unknown) {
  if (success === undefined) return;
  if (!isObj(success) || !str(success.path, 200)) return issue(ctx, p, "must be { path, equals }");
  if (!Array.isArray(success.equals) || success.equals.length === 0 || success.equals.length > 5 || success.equals.some((e) => !["string", "number", "boolean"].includes(typeof e))) issue(ctx, `${p}.equals`, "must list 1 to 5 values");
  if (success.message !== undefined && !pathList(success.message)) issue(ctx, `${p}.message`, "must be a path or a list of up to 5 paths");
}

function checkWrite(ctx: Ctx, write: unknown, driver: unknown) {
  if (!isObj(write)) return issue(ctx, "write", "must be an object");
  if (driver !== "http" && driver !== "ldap" && driver !== "powershell") return issue(ctx, "write", "only an http, ldap or powershell connector can write");
  for (const [op, spec] of Object.entries(write)) {
    const p = `write.${op}`;
    if (!(DEFINITION_WRITE_OPERATIONS as readonly string[]).includes(op)) {
      issue(ctx, p, `must be one of ${DEFINITION_WRITE_OPERATIONS.join(", ")}`);
      continue;
    }
    if (driver !== "http" && isObj(spec) && (spec.lookup !== undefined || spec.success !== undefined)) issue(ctx, p, "lookup and success are for http changes");
    if (driver === "ldap") {
      if (!isObj(spec) || spec.request !== undefined) issue(ctx, p, "an ldap connector writes with { ldap }, not { request }");
      else if (spec.repeatable !== undefined) issue(ctx, `${p}.repeatable`, "LDAP changes are always repeatable; leave it out");
      else checkLdapWrite(ctx, p, op, spec.ldap);
      continue;
    }
    if (driver === "powershell") {
      if (!isObj(spec) || spec.request !== undefined || spec.ldap !== undefined) {
        issue(ctx, p, "a powershell connector writes with { powershell }");
        continue;
      }
      if (spec.repeatable !== undefined && typeof spec.repeatable !== "boolean") issue(ctx, `${p}.repeatable`, "must be true or false");
      const used = new Set(checkPowerShell(ctx, `${p}.powershell`, spec.powershell, ["settings", "target"], false));
      // A change must name what it changes, or it would do the same thing for everyone.
      if (op === "create_account") {
        if (!used.has("target.email") && !used.has("target.username")) issue(ctx, `${p}.powershell.parameters`, "must pass {target.email} or {target.username}");
        continue;
      }
      if (!used.has("target.account")) issue(ctx, `${p}.powershell.parameters`, "must pass {target.account}");
      if ((op === "revoke_access" || op === "grant_access") && !used.has("target.entitlement")) issue(ctx, `${p}.powershell.parameters`, "must pass {target.entitlement}");
      continue;
    }
    if (!isObj(spec) || spec.ldap !== undefined || !isObj(spec.request)) {
      issue(ctx, p, "must be { request }");
      continue;
    }
    if (spec.repeatable !== undefined && typeof spec.repeatable !== "boolean") issue(ctx, `${p}.repeatable`, "must be true or false");
    ctx.lookups = new Map();
    checkWriteLookups(ctx, `${p}.lookup`, spec.lookup);
    checkWriteSuccess(ctx, `${p}.success`, spec.success);
    const allowed: Scope[] = ctx.lookups.size ? ["settings", "target", "lookup"] : ["settings", "target"];
    checkRequest(ctx, `${p}.request`, spec.request, allowed, ["POST", "PUT", "PATCH", "DELETE"]);
    if (spec.request.method === undefined) issue(ctx, `${p}.request.method`, "is required (POST, PUT, PATCH or DELETE)");
    const strings: [string, string][] = [];
    eachString(spec.request.body, `${p}.request.body`, strings);
    for (const [where, text] of strings) checkTemplate(ctx, where, text, allowed);
    // A write must name what it changes, or it would hit the same address for everyone.
    // A lookup that matches on the target names it too: the change then uses that one record's values.
    const matched = Array.isArray(spec.lookup) ? spec.lookup.flatMap((l) => (isObj(l) && Array.isArray(l.match) ? l.match.map((m) => (isObj(m) ? String(m.equals ?? "") : "")) : [])) : [];
    const used = new Set([String(spec.request.path ?? ""), ...strings.map(([, t]) => t), ...matched].flatMap((t) => templateVariables(t)));
    if (op === "create_account") {
      // A new account has no id yet: it is named after the person or agent it is for.
      if (!used.has("target.email") && !used.has("target.username")) issue(ctx, `${p}.request`, "must use {target.email} or {target.username} in its path or body");
      continue;
    }
    if (!used.has("target.account")) issue(ctx, `${p}.request`, "must use {target.account} in its path or body");
    if ((op === "revoke_access" || op === "grant_access") && !used.has("target.entitlement")) issue(ctx, `${p}.request`, "must use {target.entitlement} in its path or body");
  }
}

/** The setting values an organization entered, checked against the definition. */
export function validateSettings(def: ConnectorDefinition, input: unknown): { settings: Record<string, string | number | boolean>; issues: DefinitionIssue[] } {
  const issues: DefinitionIssue[] = [];
  const values = isObj(input) ? input : {};
  const settings: Record<string, string | number | boolean> = {};
  for (const s of def.settings) {
    let v = values[s.key];
    if ((v === undefined || v === "") && s.default !== undefined) v = s.default;
    if (v === undefined || v === "" || v === null) {
      if (s.required) issues.push({ path: `settings.${s.key}`, message: `${s.label} is required` });
      continue;
    }
    if (s.type === "number") {
      const n = Number(v);
      if (!Number.isFinite(n)) issues.push({ path: `settings.${s.key}`, message: `${s.label} must be a number` });
      else settings[s.key] = n;
    } else if (s.type === "boolean") settings[s.key] = v === true || v === "true" || v === "on";
    else {
      const text = String(v).trim();
      if (text.length > 20_000) issues.push({ path: `settings.${s.key}`, message: `${s.label} is too long` });
      if (s.type === "select" && !s.options?.includes(text)) issues.push({ path: `settings.${s.key}`, message: `${s.label} must be one of ${s.options?.join(", ")}` });
      if (s.type === "url") {
        const scheme = def.driver === "ldap" ? "ldaps:" : "https:";
        let u: URL | null = null;
        try {
          u = new URL(text);
        } catch {
          /* reported below */
        }
        const devHttp = (def.driver === "http" || def.driver === "mcp" || def.driver === "file" || def.driver === "powershell") && u?.protocol === "http:";
        if (def.driver === "sql") {
          // The scheme picks the database; a definition written for some databases accepts only theirs.
          const dialects = def.sqlDialects ?? (Object.keys(SQL_DIALECTS) as (keyof typeof SQL_DIALECTS)[]);
          const dialect = sqlDialectOf(u);
          if (!u || !dialect || !dialects.includes(dialect)) {
            const examples = dialects.map((x) => `${SQL_DIALECTS[x].schemes[0]}//`).join(", ");
            issues.push({ path: `settings.${s.key}`, message: `${s.label} must be a ${examples} address` });
          } else if (u.username || u.password) issues.push({ path: `settings.${s.key}`, message: `${s.label} must not contain a user name or password` });
        } else if (!u || (u.protocol !== scheme && !(devHttp && process.env.OUTBOUND_ALLOW_PRIVATE_NETWORKS === "true"))) {
          issues.push({ path: `settings.${s.key}`, message: `${s.label} must be a ${scheme}// address` });
        } else if (u.username || u.password) issues.push({ path: `settings.${s.key}`, message: `${s.label} must not contain a user name or password` });
      }
      settings[s.key] = s.type === "url" ? text.replace(/\/+$/, "") : text;
    }
  }
  // The custom-query connector: each statement the organization entered is held to the definition rules.
  if (def.driver === "sql") {
    for (const spec of Object.values(def.resources).flat()) {
      const key = querySettingOf(spec?.query);
      const value = key ? settings[key] : undefined;
      if (key && value !== undefined) for (const message of sqlQueryIssues(value)) issues.push({ path: `settings.${key}`, message: `${def.settings.find((s) => s.key === key)?.label ?? key} ${message}` });
    }
  }
  return { settings, issues };
}

/** The secret values an organization entered, as the JSON stored (encrypted) in integration_credentials. */
/** Parameters of the sign-in address that WonderID sets itself (INTEGRATION-P0-21). */
const RESERVED_AUTHORIZE_PARAMS = new Set(["response_type", "client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method", "scope", "client_secret"]);

/** A token or sign-in address: a path on the base address, or a url setting followed by a path. */
function checkAuthAddress(ctx: Ctx, path: string, t: unknown) {
  if (!str(t, 1000)) return issue(ctx, path, "is required");
  const fromSetting = /^\{settings\.([a-zA-Z0-9_]+)\}/.exec(t);
  if (!t.startsWith("/") && !(fromSetting && ctx.settings.get(fromSetting[1]) === "url")) {
    issue(ctx, path, "must be a path (/…) or start with a url setting ({settings.<url>}/…)");
  }
  checkTemplate(ctx, path, t, ["settings"]);
}

export function validateSecrets(def: ConnectorDefinition, input: unknown): { secret: string | null; issues: DefinitionIssue[] } {
  if (def.auth.type === "none") return { secret: null, issues: [] };
  const values = isObj(input) ? input : {};
  const issues: DefinitionIssue[] = [];
  const out: Record<string, string> = {};
  for (const f of def.auth.fields) {
    const v = values[f.key];
    if (f.optional && (v === undefined || v === null || (typeof v === "string" && !v.trim()))) continue;
    if (typeof v !== "string" || !v.trim()) issues.push({ path: `secret.${f.key}`, message: `${f.label} is required` });
    else if (v.length > 8000) issues.push({ path: `secret.${f.key}`, message: `${f.label} is too long` });
    else out[f.key] = v.trim();
  }
  if (!issues.length && Object.keys(out).length === 0) return { secret: null, issues };
  return { secret: issues.length ? null : JSON.stringify(out), issues };
}
