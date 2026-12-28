#!/bin/bash
# A throwaway Supabase for the end-to-end suite (2026-12-24).
#
# Why: the suite used to run against the one production Supabase project,
# in the E2E organizations. Their audit events (about 12 MB a week, 96% of
# audit_logs) can't be purged for a year (§18.3.6), and the Free plan caps the
# database at 500 MB. This starts a local Supabase stack in Docker (the
# Supabase CLI), builds the schema from this repository's migrations, and
# prints the variables the app and the suite need. Nothing is kept: the
# containers and their volumes go with the machine (or `stop`).
#
# Usage:
#   scripts/e2e-local-db.sh start [env-file]   start, migrate, write the variables
#   scripts/e2e-local-db.sh stop               stop and delete everything
#
# The variables (Supabase URL and keys, a fresh encryption key and cron
# secret) are written as KEY=value lines to env-file (default: stdout).
# They are local, throwaway values; no production secret is used or needed.
set -euo pipefail

CLI="npx -y supabase@3.8.0"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${E2E_DB_WORKDIR:-${RUNNER_TEMP:-/tmp}/wonderid-e2e-db}"
APP_URL="${E2E_APP_URL:-http://localhost:3100}"
log() { echo "[e2e-db] $*" >&2; }

if [ "${1:-}" = "stop" ]; then
  [ -d "$WORK" ] && (cd "$WORK" && $CLI stop --no-backup >/dev/null 2>&1 || true)
  rm -rf "$WORK"
  exit 0
fi
[ "${1:-}" = "start" ] || { echo "usage: $0 start [env-file] | stop" >&2; exit 2; }
OUT="${2:-/dev/stdout}"

rm -rf "$WORK" && mkdir -p "$WORK"
cd "$WORK"
$CLI init --yes >/dev/null 2>&1
CONFIG=$(ls "$WORK"/supabase/config.json* "$WORK"/supabase/config.toml 2>/dev/null | head -1 || true)
# Match production's auth settings where the suite depends on them: TOTP MFA
# on, sign-up emails confirmed by link (they land in the local mail catcher),
# and the app's own address as the redirect target.
APP_URL="$APP_URL" node - "$CONFIG" <<'EOF'
const fs = require("fs");
const file = process.argv[2];
let s = fs.readFileSync(file, "utf8");
const app = process.env.APP_URL;
const set = (re, value, what) => {
  if (!re.test(s)) throw new Error(`config: ${what} not found in ${file}`);
  s = s.replace(re, value);
};
if (file.endsWith(".toml")) throw new Error("expected the CLI's config.jsonc; update this script for config.toml");
set(/"site_url": "[^"]*"/, `"site_url": "${app}"`, "site_url");
set(/"additional_redirect_urls": \[[^\]]*\]/, `"additional_redirect_urls": ["${app}/**", "http://*.localhost:3100/**"]`, "additional_redirect_urls");
// Email and SMS both: Supabase Auth hides an already-registered address on
// sign-up only when neither auto-confirms (production: both off).
set(/"enable_confirmations": false/g, `"enable_confirmations": true`, "auth enable_confirmations");
set(/("totp": \{\s*"enroll_enabled": )false(,\s*"verify_enabled": )false/, "$1true$2true", "auth.mfa.totp");
fs.writeFileSync(file, s);
EOF

# The stack listens on fixed host ports 54321-54329, which sit inside
# Linux's default range for outgoing connections (32768-60999). On 28 Dec
# an outgoing connection held 54324 while the images downloaded, and the mail
# catcher could not start ("address already in use"). On GitHub's machines,
# move the outgoing range above the stack's ports first.
if [ -n "${GITHUB_ACTIONS:-}" ] && command -v sudo >/dev/null; then
  sudo sysctl -q -w net.ipv4.ip_local_port_range="55000 65000"
fi

log "Starting a local Supabase (Docker)"
# Only what the app uses: Postgres, Auth, the REST API and its gateway, and
# the mail catcher for confirmation links.
$CLI start -x studio,imgproxy,edge-runtime,logflare,vector,supavisor,realtime,storage-api,postgres-meta >/dev/null
STATUS=$($CLI status -o json 2>/dev/null)
val() { printf '%s' "$STATUS" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s.slice(s.indexOf("{")));process.stdout.write(j[process.argv[1]]||"")})' "$1"; }
DB_URL=$(val DB_URL)
[ -n "$DB_URL" ] || { log "could not read the local stack's status"; exit 1; }

log "Building the schema from supabase/migrations"
psql "$DB_URL" -q -v ON_ERROR_STOP=1 -f "$ROOT/supabase/e2e/bootstrap.sql" >/dev/null
n=0
for f in "$ROOT"/supabase/migrations/*.sql; do
  if ! psql "$DB_URL" -q -v ON_ERROR_STOP=1 --single-transaction -f "$f" >/dev/null 2>"$WORK/migration.err"; then
    log "Migration failed: $(basename "$f")"
    grep -m3 ERROR "$WORK/migration.err" >&2 || cat "$WORK/migration.err" >&2
    exit 1
  fi
  n=$((n + 1))
done
# PostgREST caches the schema; reload it now that the tables exist.
psql "$DB_URL" -q -c "notify pgrst, 'reload schema'" >/dev/null
log "Applied $n migrations"

{
  echo "NEXT_PUBLIC_SUPABASE_URL=$(val API_URL)"
  echo "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$(val PUBLISHABLE_KEY)"
  echo "SUPABASE_SERVICE_ROLE_KEY=$(val SERVICE_ROLE_KEY)"
  echo "SECRET_ENCRYPTION_KEY=$(openssl rand -base64 32)"
  echo "CRON_SECRET=$(openssl rand -hex 24)"
  echo "E2E_DB_URL=$DB_URL"
  echo "E2E_MAIL_URL=$(val INBUCKET_URL)$(val MAILPIT_URL)"
} >>"$OUT"
