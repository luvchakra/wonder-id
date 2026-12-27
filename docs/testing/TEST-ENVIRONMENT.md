# Test environment

A lasting test copy of WonderID with its own database and made-up data only.
Set up on 25 Dec 2026. Nothing here touches the live site or the live database.

| | Test | Live |
|---|---|---|
| Site | https://wonder-id-test.vercel.app | https://id.wonderapps.biz |
| Vercel project | `wonder-id-test` (`prj_fq9fBq4aY43aang8cjaEtu91VkEg`) | `wonder-id` |
| Supabase project | `wonder-id-test` (`eloycfzdpidsscpaihlf`, ap-southeast-1, Free plan) | `wonder-id` (`ekgyjwoenteadaaqakmd`) |

## What is in it

- The schema is built from `supabase/migrations` (all of them, in order),
  after `supabase/e2e/bootstrap.sql`, and recorded in the project's
  migration history.
- One organization, Northwind Financial (`northwind-financial`), filled by
  `scripts/seed-demo-data.mjs`: six agents, identities, accounts, grants,
  runtime activity, findings, an investigation and a campaign.
- Four sign-ins on the reserved `.test` domain (no mail server accepts it):
  `admin@northwind.test` (administrator), `reader@northwind.test`
  (read-only), `requester@northwind.test` (requester) and
  `vendor@wonderid.test` (vendor console; it asks to set up an authenticator
  app first). The shared password is kept with the owner, not in this
  repository.

## What it does not do

- **No live data.** Nothing is copied from production, ever.
- **Nothing reaches real people.** Sign-up is off in the test project's Auth
  settings, so nobody can register a real address. No e-mail provider
  (Resend, SMTP), AI keys, billing keys, Turnstile or sign-in providers are
  set, so those features show "Needs setup". Supabase's own mailer still
  sends password-reset and invite e-mails, so invite only `.test` addresses.
- **No integrations.** No connector has credentials; add only made-up ones.
- **Not wired to Git.** The project is not connected to the repository, so
  pushes and merges never deploy it and cost no build slots. How changes
  reach live is unchanged.

## Updating it

Deploy the current checkout (one deployment from the daily budget, §19.9):

```bash
mkdir -p .vercel && echo '{"projectId":"prj_fq9fBq4aY43aang8cjaEtu91VkEg","orgId":"team_PwlUHuFn41xbcHeTQHmD2j5l"}' > .vercel/project.json
npx vercel deploy --prod --yes --token <token>   # in the cloud container any token text works; the proxy adds the real one
```

Apply a new migration to the test database through the Management API
(`POST /v1/projects/eloycfzdpidsscpaihlf/database/migrations` with
`{"query", "name"}`), before it goes to live.

Re-seed (safe to repeat; resets the four passwords to `TEST_ENV_PASSWORD`,
or prints a new one):

```bash
# .env.local or the environment: the TEST project's URL and service-role key
node scripts/seed-test-environment.mjs          # refuses the live project
node scripts/seed-demo-data.mjs --tenant northwind-financial
```

Settings live in the `wonder-id-test` Vercel project (Production
environment): the test Supabase URL and keys, its own encryption key and
cron secret, `APP_BASE_URL` and `PLATFORM_ADMIN_EMAILS=vendor@wonderid.test`.
`BASE_APP_HOST` and `ORG_ADDRESS_REQUIRED` are unset, so the product opens on
the `vercel.app` address.

## Limits

- Supabase Free plan: two active projects per account, and this is the
  second. A free project pauses after a week without activity; restore it
  from the Supabase dashboard (free).
- The test-first release flow (changes go to test, the owner tries them,
  then live) is not switched on yet.
- Scheduled jobs are off on the test site (27 Dec 2026, to save the
  account's free server time): the Vercel project's cron jobs are disabled,
  so expiry sweeps, reminders and connector syncs do not run there by
  themselves. Run one by hand when a test needs it
  (`curl -H "Authorization: Bearer <test cron secret>" https://wonder-id-test.vercel.app/api/cron/<job>`),
  or turn them back on in the project's Settings › Cron Jobs.
- A full crawl or sweep of the test site costs real server time: the sweep
  of 26 Dec 2026 used about 0.1 of the account's 4 free CPU hours (30-day
  window, shared with every app on the account) in one day. Run
  `scripts/hosting-usage.mjs` from WonderApps first and keep sweeps to the
  pages under test.
