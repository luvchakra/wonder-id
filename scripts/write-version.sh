#!/bin/bash
# Writes public/.well-known/version.json, the commit this build is made from
# (first 12 characters), for the release pipeline (docs/releases.md) to see
# when a new version is live. A static file, not a route: it receives nothing,
# needs no session and stays outside proxy.ts (its matcher skips .well-known/).
# Usage: scripts/write-version.sh [commit]   (default: VERCEL_GIT_COMMIT_SHA)
set -euo pipefail
sha="${1:-${VERCEL_GIT_COMMIT_SHA:-}}"
case "$sha" in
  *[!0-9a-f]*|"") version="local" ;;
  *) version="${sha:0:12}" ;;
esac
mkdir -p public/.well-known
printf '{ "version": "%s" }\n' "$version" > public/.well-known/version.json
