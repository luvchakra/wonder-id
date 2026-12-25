#!/usr/bin/env node
// Compare the schema the code builds with the live database (ID-12, 2026-12-25).
//
//   scripts/e2e-local-db.sh start /tmp/e2e.env        # empty database from supabase/migrations
//   node scripts/schema-drift.mjs "$E2E_DB_URL"      # compare it with live
//
// The live side is read through the Supabase Management API's read-only
// query endpoint, so nothing live can change. The token comes from
// SUPABASE_ACCESS_TOKEN, or from a proxy that adds it. Exit code 1 when an
// unexpected difference is found. Behind an HTTPS proxy, run node with
// NODE_USE_ENV_PROXY=1 so fetch uses it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_REF = process.env.SUPABASE_PROJECT_REF ?? "ekgyjwoenteadaaqakmd";
const localUrl = process.argv[2];
if (!localUrl) {
  console.error("usage: node scripts/schema-drift.mjs <local-database-url>");
  process.exit(2);
}
const sql = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "schema-drift.sql"), "utf8");

// Differences that are expected and recorded (see the Foundation audit log, 2026-12-25).
const EXPECTED = [
  // The WonderApps dashboard switch (0155): its role, policies and grants are made outside the migrations.
  (k, name) => k === "policy" && name.endsWith(".wonderapps_dashboard_read"),
  (k, name, code, live) => k === "grant" && live?.replace(",wonderapps_dashboard=r/postgres", "") === code,
  // Supabase's own copy of rls_auto_enable; supabase/e2e/bootstrap.sql stands in for it.
  (k, name) => k === "function" && name === "public.rls_auto_enable()",
];

const rows = (list) => new Map(list.map(([k, name, d]) => [`${k}\t${name}`, d]));
const local = rows(JSON.parse(execFileSync("psql", [localUrl, "-At", "-c", sql], { encoding: "utf8" })));

const headers = { "Content-Type": "application/json" };
if (process.env.SUPABASE_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`;
const res = await fetch(`https://api.supabase.com/v1/projects/${PROJECT_REF}/database/query/read-only`, {
  method: "POST",
  headers,
  body: JSON.stringify({ query: sql }),
  signal: AbortSignal.timeout(60_000),
});
if (!res.ok) {
  console.error(`Live read failed: HTTP ${res.status}`);
  process.exit(2);
}
const live = rows(Object.values((await res.json())[0])[0]);

let unexpected = 0;
const report = (title, keys, show) => {
  const found = keys.filter((key) => {
    const [k, name] = key.split("\t");
    return !EXPECTED.some((rule) => rule(k, name, local.get(key), live.get(key)));
  });
  unexpected += found.length;
  console.log(`\n${title}: ${found.length}`);
  for (const key of found) console.log(`  ${key.replace("\t", " ")}\n${show(key)}`);
};
const all = [...new Set([...local.keys(), ...live.keys()])].sort();
report("Only in the code", all.filter((key) => !live.has(key)), (key) => `    ${local.get(key)}`);
report("Only live", all.filter((key) => !local.has(key)), (key) => `    ${live.get(key)}`);
report(
  "Different",
  all.filter((key) => local.has(key) && live.has(key) && local.get(key) !== live.get(key)),
  (key) => `    code: ${local.get(key)}\n    live: ${live.get(key)}`,
);
console.log(`\n${local.size} objects in the code, ${live.size} live, ${unexpected} unexpected differences.`);
process.exit(unexpected ? 1 : 0);
