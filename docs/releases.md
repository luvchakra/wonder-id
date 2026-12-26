# Releases: from a pull request to the live site

WonderID uses the WonderApps release pipeline (the portal's guide is `docs/releases.md` in the
wonder-apps repository). Every merge to `main` gets a change request (`CHG-n`) in the WonderApps
portal with its tickets, test results and history.

| Stage | What happens | Where |
|---|---|---|
| Checks | Typecheck, lint, unit tests, audit and secret scan on the pull request, reported to its change request | `security.yml` (`report-start`, `report`) |
| Tests | All unit tests on the commit; they hold the release. The full browser suite runs beside it in four parts, on a fresh build with a throwaway database built from `supabase/migrations` (test data only). It does not hold the release (Kunal's default, until the portal's switch "Browser tests can stop a release" exists); a failure turns the run red | `release.yml` (`unit`, `browser`) |
| Final check | The read-only checks in `tests/smoke/` against the version about to go live | `release.yml` |
| Go live | The commit status "Release gate" turns green; Vercel then moves `id.wonderapps.biz` to it | `release.yml` |
| Live check | The same checks against `https://id.wonderapps.biz`; then the tickets are closed | `release.yml`, `release-approved.yml` |

- Only production builds of the live Vercel project (`wonder-id`) start a release. The repository
  also feeds other Vercel projects; their builds are ignored.
- New Vercel builds are behind Vercel's sign-in. The final check gets in with this run's GitHub identity
  token (Vercel Trusted Sources: issuer `token.actions.githubusercontent.com`, audience
  `https://github.com/luvchakra`, repository `luvchakra/wonder-id`, ref `refs/heads/main`, production),
  sent only to the build's own address (`tests/smoke/fixtures.ts`). No key is stored. If Vercel doesn't
  let it in, the same checks run on a copy of the commit built on GitHub, and the change request says so.
- `/.well-known/version.json` (written at build by `scripts/write-version.sh`) holds the first 12
  characters of the commit, so the pipeline can see the switch. It is a static file, not a route, so
  it stays outside the connector-boundary rule for session-less routes and outside `proxy.ts`.
- The Vercel deployment check "Release gate" (production only) is what holds a build back. It is added
  only after the first change request has appeared; without it, builds go live as before and the
  pipeline only reports.
- One-click rollback is not set up (it needs a hosting key nobody has approved). Roll back in Vercel:
  Deployments, the previous version, Promote.

## What a pull request says

- `Fixes ID-12` closes ticket ID-12 once the change is live; `Refs ID-12` only comments on it.
- `Founder check:` followed by steps, one per line, holds the change for Kunal's answer after its tests.
- Ticket numbers only, never ticket text: the repository and its logs are public.

## Database changes

Add first, remove in a later release, so the version before still works with the database. A migration
that drops, truncates, deletes, renames, changes a type or sets `not null` holds the release for an
answer. Applying a migration to the live database still needs Kunal's OK first.
