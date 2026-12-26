#!/bin/bash
# Vercel build command (vercel.json buildCommand).
#
# - Every deployment builds the app as before (`npm run build`), first writing
#   public/.well-known/version.json for the release pipeline (docs/releases.md).
# - The `e2e/nightly-1` to `e2e/nightly-4` branches (one quarter of the
#   suite each) and `e2e/nightly` (chosen specs) instead run Playwright inside the
#   build, where Vercel provides the project's environment variables,
#   Sensitive ones included (scripts/e2e-on-vercel.sh). A failing test fails
#   the build. Only .github/workflows/e2e.yml moves these branches.
set -euo pipefail

case "${VERCEL_GIT_COMMIT_REF:-}" in
  e2e/nightly|e2e/nightly-1|e2e/nightly-2|e2e/nightly-3|e2e/nightly-4) exec bash scripts/e2e-on-vercel.sh ;;
esac

bash scripts/write-version.sh
exec npm run build
