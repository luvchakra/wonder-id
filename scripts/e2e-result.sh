#!/usr/bin/env bash
# Reads what Vercel reported for the E2E test branches (.github/workflows/e2e.yml
# starts the runs, e2e-result.yml reports them).
#
#   e2e-result.sh idle      fails while a run started in the last 4 hours has no result
#   e2e-result.sh nightly   fails unless all four nightly parts started in the last
#                           26 hours and passed
#
# Needs GH_TOKEN and GITHUB_REPOSITORY. A failed GitHub call is a failure, never a pass.
set -euo pipefail

mode=${1:?idle or nightly}
repo=${GITHUB_REPOSITORY:?}
now=$(date +%s)

# <branch> → "<sha> <age in seconds> <state>"; state is none until Vercel reports.
# Nothing when the branch does not exist yet.
tip() {
  local ref sha date state
  ref=$(gh api "repos/$repo/git/matching-refs/heads/$1" --jq "[.[] | select(.ref == \"refs/heads/$1\")][0].object.sha // empty")
  [ -n "$ref" ] || return 0
  sha=$ref
  date=$(gh api "repos/$repo/commits/$sha" --jq '.commit.committer.date')
  state=$(gh api "repos/$repo/commits/$sha/statuses?per_page=100" --jq \
    '[.[] | select((.context | startswith("Vercel")) and ((.target_url // "") | contains("/luvchakras-projects/wonder-id/")))][0].state // "none"')
  echo "$sha $(( now - $(date -d "$date" +%s) )) $state"
}

bad=0
case "$mode" in
  idle)
    for branch in e2e/nightly e2e/nightly-1 e2e/nightly-2 e2e/nightly-3 e2e/nightly-4; do
      line=$(tip "$branch"); [ -n "$line" ] || continue
      read -r sha age state <<<"$line"
      case "$state" in none|pending) ;; *) continue ;; esac
      if [ "$age" -lt 14400 ]; then
        echo "::error::$branch (${sha:0:7}) started $(( age / 60 )) minutes ago and has no result yet. Start again when it has finished."
        bad=1
      fi
    done ;;
  nightly)
    for n in 1 2 3 4; do
      line=$(tip "e2e/nightly-$n")
      if [ -z "$line" ]; then echo "::error::Part $n: the branch e2e/nightly-$n does not exist."; bad=1; continue; fi
      read -r sha age state <<<"$line"
      if [ "$age" -gt 93600 ]; then echo "::error::Part $n: last started $(( age / 3600 )) hours ago, so the nightly did not start."; bad=1; continue; fi
      case "$state" in
        success) echo "Part $n (${sha:0:7}) passed." ;;
        none) echo "::error::Part $n (${sha:0:7}): Vercel never reported a build."; bad=1 ;;
        pending) echo "::error::Part $n (${sha:0:7}): no result after $(( age / 60 )) minutes."; bad=1 ;;
        *) echo "::error::Part $n (${sha:0:7}) failed on Vercel."; bad=1 ;;
      esac
    done ;;
  *) echo "Unknown mode: $mode" >&2; exit 2 ;;
esac
exit "$bad"
