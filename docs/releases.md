# Releases: from a pull request to the live site

WonderID uses the WonderApps release pipeline (the portal's guide is `docs/releases.md` in the
wonder-apps repository). Every merge to `main` gets a change request (`CHG-n`) in the WonderApps
portal with its tickets, test results and history.

Since 27 Dec 2026 (the owner's decision) automatic tests are optional per app, switched on the portal's CI/CD
page, and off by default. With them off, a version goes live as soon as Vercel has built it, and the
change request says "Tests are off". Pull request checks still run before every merge.

| Workflow | What it does |
|---|---|
| `security.yml` | Typecheck, lint, unit tests, audit and secret scan on the pull request; `report-start` and `report` send them to its change request |
| `release.yml` | Starts at each merge to `main`, beside Vercel's build, and opens the change request; then: when the tests may stop a release (`TESTS_HOLD`), runs them (`release-suite.yml`) and the read-only final check of the new build; the "Release gate" status; waits for `id.wonderapps.biz` to switch; starts `release-tests.yml` |
| `release-suite.yml` | All unit tests, and the browser suite in four parts on a fresh build with a throwaway database built from `supabase/migrations` (test data only) |
| `release-tests.yml` | Beside a live version, in its own queue per version: the live check (`tests/smoke/`) and, when switched on without holding, the suite. A failure is recorded on the change request |
| `release-approved.yml` | Lets a version through after the founder approves it in the portal |
| `release-start.yml` | On Vercel's ready, error or failed signal for the live project: starts the release when the merge didn't, or when the tests come first and need the built address |
| `release-pr-closed.yml` | Marks the change request of a pull request closed without merging |

- Never edit `scripts/release.mjs`: it is the WonderApps copy. WonderID's differences live in the workflows.
- Builds of any other Vercel project connected to this repository are ignored, and queue apart.
- A merge that changes nothing on the site (docs, tests, CI, maintenance scripts, `demo-org/`) is not built
  (`scripts/vercel-ignore-build.sh`, Vercel shows "Canceled by Ignored Build Step"), and `release.mjs` asks the
  same rule, so it gets no release and no live check. A migration, a build step (`vercel-build.sh`,
  `write-version.sh`), a rebuild of the same version and a deploy hook on an older commit always build.
- `release.mjs` watches the build on GitHub and asks the live address only once it is done. The live check
  opens each page once, on a phone, without pictures, video, fonts or prefetched pages.
- `release-approved.yml` is a backstop that runs hourly at :23. Until the portal holds WonderID's Vercel key,
  an approval given on the portal for a held release can wait up to about an hour (GitHub may start it later).
- Still held whatever the switches say: a failed build, a database change that can lose stored data, a
  version that was rolled back. "Founder check:" in a pull request is only a note now.
- "Stored data" does not detect an upsert that overwrites existing rows: say so in the pull request and
  check those by hand.
- Migrations reach the live database by hand only. A pull request with a migration that drops,
  truncates, deletes, renames, changes a type or sets `not null` has a red "Stored data" check
  (`security.yml`) until the owner says yes in the portal. Until it is green, don't merge it and don't run
  its SQL on the live database. Editing the file asks again.
- New Vercel builds are behind Vercel's sign-in. The final check gets in with this run's GitHub identity
  token (Vercel Trusted Sources: issuer `token.actions.githubusercontent.com`, audience
  `https://github.com/luvchakra`, repository `luvchakra/wonder-id`, ref `refs/heads/main`, production),
  sent only to the build's own address and never along a redirect (`tests/smoke/fixtures.ts`). No key is
  stored. If Vercel doesn't let it in, the same checks run on a copy of the commit built on GitHub, and
  the change request says so.
- `/.well-known/version.json` (written at build by `scripts/write-version.sh`) holds the first 12
  characters of the commit, so the pipeline can see the switch. It is a static file, not a route, so it
  stays outside the connector-boundary rule for session-less routes and outside `proxy.ts`.
- The Vercel deployment check "Release gate" (production only) is what holds a build back.
- One-click rollback is not set up (it needs a hosting key nobody has approved). Roll back in Vercel:
  Deployments, the previous version, Promote.

## What a pull request says

- `Fixes ID-12` closes ticket ID-12 once the change is live; `Refs ID-12` only comments on it.
- `Founder check:` followed by steps is shown to the owner as a note; it no longer holds the release.
- Ticket numbers only, never ticket text: the repository and its logs are public.

## Database changes

Add first, remove in a later release, so the version before still works with the database. Applying a
migration to the live database still needs the owner's OK first, and a risky one also a green "Stored data".
