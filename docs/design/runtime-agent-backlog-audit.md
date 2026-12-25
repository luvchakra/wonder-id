# Runtime Agent — Backlog Audit Log

Append a dated entry after every completed story: what was built, how it was
verified, what was deliberately left out or deferred, and any open questions raised
for the user. Do not rewrite or delete prior entries.

---

## 2026-09-14 — RUNTIME-P0-01 through P0-02 (full P0 backlog in one pass)

**Agent:** Runtime Agent · **Branch:** `claude/wonderagent-setup-lasmly` (same
environment-pinned-branch deviation every prior module recorded).

**Built:**

- **RUNTIME-P0-01.1** — `runtime_events`, `runtime_tools`, `runtime_resources`
  (migration `0032`), plus `runtime.read`/`runtime.ingest` permission-catalog
  rows (migration `0032`, same growth pattern Access Agent used for
  `access.*`). `runtime_events` is treated as evidentiary data — same
  lockdown as `access_grants`/`policy_evaluations`/`integration_objects`: a
  client-facing SELECT policy (for the timeline screen) but **no**
  client-facing INSERT/UPDATE policy at all. Allowing a client to insert its
  own event would let a tenant forge the DID evidence the product's central
  SHOULD/CAN/DID claim depends on — verified live (see below).
  **Flagged, not silently assumed**: the backlog's sketch of `runtime_tools`
  has no unique constraint, but "upsert on first sight, bump last_seen_at"
  needs one to be atomic — added `unique (tenant_id, agent_id, name)`,
  analogous to the constraint the backlog does specify on
  `runtime_resources`. A follow-up migration `0033` added three FK-covering
  indexes `get_advisors` flagged after `0032`, same pattern as Access
  Agent's `0031_access_indexes.sql`.
- **RUNTIME-P0-01.2 (higher bar)** — `ingestRuntimeEvent()`
  (`modules/runtime-assurance/events.ts`), writing via
  `supabaseServiceRole()`. `computeDedupeKey()` hashes
  `(source, tool, application, resource, action, eventTime, agentId)` with
  SHA-256 (not a delimited string) so an embedded delimiter in any field can
  never collide two distinct events. A duplicate submission hits the
  `unique (tenant_id, dedupe_key)` constraint (Postgres error `23505`),
  which is caught and resolved to the already-stored row — both calls
  return success, exactly one row exists. Tool/resource "first seen"
  upserts only happen on a genuinely new insert, never on a deduped
  resubmission, so a retry is a true no-op with zero side effects.
- **RUNTIME-P0-01.3** — `listRuntimeEvents()` /
  `GET /api/v1/runtime/events`, keyset-paginated (not offset) by
  `(event_time desc, id desc)` per `CLAUDE.md` §15, tenant-scoped both by
  RLS and an explicit `tenant_id` filter (defense-in-depth per §14).
- **RUNTIME-P0-02.1 (higher bar)** — `getDid()`
  (`modules/runtime-assurance/did.ts`): aggregates `runtime_events` in a
  window into distinct `{application, resource, action,
  data_classification}` tuples with first/last-seen and a count, each
  carrying a `sampleEventId` for evidence. **Flagged, not silently
  assumed**: the backlog's default window is "since last certification, or
  90 days if none" — Compliance Agent (the source of "last certification")
  doesn't exist yet in the run order, so every call currently falls through
  to the 90-day default, the same "module doesn't exist yet" situation
  Access Agent flagged for its own unresolved policy-condition facts.
- **RUNTIME-P0-02.2 (higher bar)** — `compareShouldCanDid()`
  (`modules/runtime-assurance/compare.ts`): SHOULD from Identity's
  `getAgentContract()` (cross-product of `approved_applications` ×
  `approved_data`), CAN from Access's `getEffectiveAccess()`, DID from
  `getDid()`. Produces `excessive_access`/`insufficient_access`/
  `unused_capability`/`unexpected_capability`/`behavioral_violation`/
  `healthy` outcomes, each carrying the specific grant/event id that
  produced it. **Key design decision, flagged rather than silently
  guessed**: SHOULD's `approved_data` is free-text business language (e.g.
  "financial reporting") while CAN/DID's `data_classification` is a shorter
  code (e.g. "financial", "pii" — see the Access Agent's own FinanceBot
  fixture). The backlog's own worked example only reproduces if these are
  treated as compatible via case-insensitive substring containment, not
  exact equality — a real vocabulary mismatch the backlog doesn't resolve.
  Documented in `compare.ts`'s top comment, covered by three unit tests
  (`compare.test.ts`: the exact PRD scenario, a fully-healthy case, and a
  reproducibility check), and exercised live below. A future
  Compliance/Risk-owned data-classification taxonomy could replace this
  with exact lookup; until one exists, this is the documented behavior —
  not a placeholder for the user to fix, but a decision made and recorded
  per the "reasoned architecture decision, documented" pattern this build
  has used throughout (e.g. Access Agent's SoD/RETIRED-terminality calls).
  DO NOT IMPLEMENT items (severity, finding creation, notification) were
  not touched — Risk Agent's job.
- **Authentication decision for the direct ingestion endpoint, flagged
  rather than silently decided**: the backlog explicitly allows Runtime
  Agent to build its own MCP/REST ingestion endpoint rather than waiting on
  Integration Agent. `POST /api/v1/runtime/events` is gated by the standard
  `requirePermission('runtime.ingest')` tenant-scoped RBAC path — the same
  authenticated-session model every other write endpoint in this codebase
  uses — rather than a new shared-secret/bearer-token mechanism like
  Integration Agent's MCP/webhook endpoints. Integration Agent owns
  integration credential/shared-secret infrastructure per the ownership
  map; inventing a second one here would duplicate that ownership
  (non-negotiable #6/#14, and #18's "do not invent another module's
  architecture"). A dedicated machine-to-machine ingestion token, if a real
  MCP proxy deployment needs one, is Foundation's or Integration's to
  design — recorded here, not decided unilaterally.

**Verification run:**
- `npm run lint`, `npm run typecheck`, `npm run build` — all clean.
- `npm run test` — 40/40 passing across 9 files (new: `events.test.ts` for
  `computeDedupeKey()`'s determinism and non-collision across a shifted
  delimiter boundary; `compare.test.ts` for the exact PRD/backlog worked
  scenario, a fully-healthy case, and reproducibility — dependencies
  mocked so the pure comparison logic is tested in isolation from the
  database).
- Live smoke test against a locally started production server: unauthenticated
  hits to `/runtime/agents/:id`, `GET /api/v1/runtime/events`, and
  `POST /api/v1/runtime/events` all correctly return a 307-to-`/sign-in` or
  401 rather than a raw 500 (checked proactively, consistent with the
  pattern every module has verified since Integration Agent's bug).
- **The module's critical acceptance test, executed live against the dev
  Supabase project** (Supabase MCP `execute_sql`, same network-egress
  reason as every prior module): built the exact FinanceBot scenario (an
  active Agent Contract approving `{SAP, Snowflake} x {financial
  reporting}`, effective access including both `Financial_Reporting_READ`
  and the unapproved `CustomerDB_READ`), ingested the PRD's exact
  Snowflake/CustomerDB/PII/read event, and proved: (1) idempotency —
  resubmitting the identical `(tenant_id, dedupe_key)` pair was rejected by
  the unique constraint (`unique_violation`), leaving exactly one row; (2)
  DID reproduced exactly `{application: Snowflake, resource: CustomerDB,
  action: read, data_classification: PII}` from stored data alone; (3) the
  excessive-access evidence chain (grant → entitlement → application)
  resolves correctly; (4) tenant isolation — Tenant A only ever saw its own
  `CustomerDB` event; (5) forgery rejection — a same-tenant client INSERT
  into `runtime_events` was rejected by RLS (no client insert policy
  exists at all). Fixture data intentionally left in place (same as every
  prior module's script, cleanup commented out); script committed at
  `tests/runtime/idempotent-ingestion-and-central-scenario.sql`.
  `get_advisors` (security and performance) clean beyond the same
  previously-reviewed exceptions every prior module already accepted.

**Not started this session:** nothing in the P0 backlog was skipped.

**Dependencies consumed:** Foundation's `requirePermission()`,
`writeAudit()`, `supabaseServer()`/`supabaseServiceRole()`; Identity's
`getAgentContract()`; Access's `getEffectiveAccess()` — all used exactly as
published, no modification to any Foundation, Identity, or Access file.

**Published this session, for Risk/Compliance/Experience to consume once
dispatched:** `modules/runtime-assurance/service.ts` (barrel) and
`lib/shared/types/runtime.ts`. Most relevant to Risk Agent (the next module
in run order): `compareShouldCanDid()`'s `outcomes` array is the
reproducible evidence bundle Risk Agent turns into findings with an
assigned severity — Runtime Agent deliberately never assigns severity or
creates a finding itself, per its own DO-NOT-IMPLEMENT list.

---

## 2026-09-14 — RUNTIME-P0-11 (Ingestion Hardening), RUNTIME-P0-12 (SHOULD Normalization), RUNTIME-P0-13 (blocked), RUNTIME-P0-14 (Data Quality)

**Agent:** Runtime Agent · **Branch:** `claude/wonderagent-setup-lasmly`.
Auto-chained after Access Agent's own P0 completion, per the user's
"operate like before, focus on P0 only, continue automatically"
instruction. Three of this module's four new requirements-refresh stories
were built; the fourth is a genuine cross-module dependency gap, recorded
below rather than guessed at.

### RUNTIME-P0-11 — Ingestion Hardening: Replay Protection & Event Quarantine

New table `runtime_event_quarantine` (migration `0043`), evidentiary RLS
treatment (client SELECT only, service-role writes via the new
`modules/runtime-assurance/quarantine.ts`) — stores only safe fields
(source/action/submitted event time/attempted dedupe key), never the full
raw payload, so a malicious/misbehaving submitter can't use quarantine
itself as a place to stash sensitive data for later exfiltration via a
read. Replay protection, distinct from RUNTIME-P0-01.2's idempotency: a new
`isWithinReplayWindow()` (unit-tested, 6 cases) bounds a submitted
`eventTime` to within 5 minutes future / 30 days past of the server clock —
`ingestRuntimeEvent()` now checks this before inserting, throwing
`REPLAY_WINDOW_VIOLATION`. `POST /api/v1/runtime/events` quarantines both
shape-invalid submissions and replay-window violations before returning
400/422 (previously: a bare 400, nothing persisted). New route:
`GET /api/v1/runtime/quarantine`.

**Scoping note, not silently assumed:** ingestion is already gated by an
authenticated session (`requirePermission('runtime.ingest')`, documented in
the route's own prior comment as a deliberate choice not to invent a
second machine-to-machine credential mechanism when Integration Agent owns
that infrastructure). Real HTTP replay of a captured request therefore
already requires the victim's session, further narrowed by this session's
own new idle/absolute session-expiry enforcement (Foundation
FOUNDATION-P0-09). The eventTime-window check adds a second, independent
layer on top of that rather than replacing it.

### RUNTIME-P0-12 — SHOULD Normalization Model (unknown-safe)

`ShouldEntry` now carries `actions`/`tools` (populated from the contract's
`approvedActions`; `tools` seeded empty — no tool-approval concept exists
on `agent_contracts` yet, so it's schema-ready, not silently invented) and
`ShouldCanDidComparison` gained `shouldUnknown: boolean` — true when there
is no active contract or its `purpose` is unset/blank. `healthy` can now
only be reported when `shouldUnknown` is false — an ambiguous SHOULD must
never be silently read as "compliant." 4 new unit tests (2 new + fixed 1
existing "healthy" fixture that had no `purpose` field, which would now
correctly count as `shouldUnknown` — a real gap in the old fixture, not a
false failure).

### RUNTIME-P0-13 — Point-in-Time CAN Resolution & Historical Accuracy — DEFERRED, blocked

Per the backlog's own dependency note: this story requires Access Agent to
publish a point-in-time effective-access contract ("what was CAN as of
timestamp T"), which does not exist. Verified directly against Access
Agent's 2026-09-14 session (which ran immediately before this one and
published `getAccessGraph()`/`compareAccessToContract()`) — neither is
point-in-time; `getEffectiveAccess()` remains current-state-only. Per
CLAUDE.md non-negotiable #18, Runtime Agent does not invent this contract
inside Access Agent's owned tables/module. **Recorded as an explicit open
question for the user / a future Access Agent run**: Access Agent would
need either (a) a `valid_from`/`valid_to` history on `access_grants`
populated at revoke-time (an additive schema change to an Access-owned
table), or (b) a way to reconstruct point-in-time state from
`audit_logs`/`policy_evaluations` history — Runtime Agent has not decided
between these for Access Agent, since that is an Access Agent architecture
decision, not Runtime Agent's to make. Tracker marked `Deferred`, not
skipped silently.

### RUNTIME-P0-14 — Runtime Data Quality Tracking

New `modules/runtime-assurance/dataQuality.ts` —
`getDataQualityMetrics(tenantId, agentId?, windowMs?)`, a real aggregate
query (not a new stored table — "queryable" is satisfied by the query
itself; documented as a deliberate scoping choice, not an oversight) over
`runtime_events` counting `missingIdentityCount` (`identity_id is null`)
and `unknownResourceCount` (`application is null or resource is null`).
**Live-verified** (Supabase MCP) against the real FinanceBot fixture's
actual `runtime_events` row: raw SQL with the identical filter logic
returned `{total: 1, missing_identity: 1, unknown_resource: 0}`, matching
what the function's PostgREST-built filters compute. New route:
`GET /api/v1/runtime/data-quality`.

Also closes part of the new doc's "unknown must not silently become
compliant" requirement inside the comparison engine itself: a DID tuple
with no resolvable `application` (RUNTIME-P0-14's "unknown resource" case,
observed at compare-time rather than only at the aggregate-metrics level)
now produces a new `unscored_unknown` outcome instead of being scored as
`unexpected_capability`/`behavioral_violation` — previously, an
unattributable event was miscounted as a real behavioral violation, which
is exactly the "unknown treated as non-compliant" failure mode the new doc
warns against (the mirror-image bug of "unknown treated as compliant").
Unit-tested (1 new case) in `compare.test.ts`.

**Verification run**: `npm run typecheck`/`lint`/`build` clean (new routes:
`/api/v1/runtime/quarantine`, `/api/v1/runtime/data-quality`), `npx vitest
run` — 115/115 passing (16 new: 6 `isWithinReplayWindow` + 4
`compareShouldCanDid` shouldUnknown/unscored_unknown cases + fixed 1
existing fixture, net +9 in compare.test.ts, +6 in events.test.ts).
`get_advisors(security)` re-checked after migration `0043` — identical
accepted-exception set, `runtime_event_quarantine` correctly not flagged
(has a select policy). Live-verified via Supabase MCP against the
FinanceBot fixture tenants: `runtime_event_quarantine` enforces tenant
isolation on reads and rejects direct client inserts.

## 2026-09-14 — RUNTIME-P0-13: Point-in-Time CAN Resolution & Historical Accuracy

**Agent:** Runtime Agent · **Branch:** `claude/wonderagent-setup-lasmly`.
Picked up as part of a full sweep of every module's Partial/Deferred
items, starting from the first agent in run order. This story was
`Deferred`, blocked on a dependency note asking Access Agent to publish a
point-in-time effective-access contract — resolved (see Access Agent's
own audit log): `getEffectiveAccessAsOf(tenantId, agentId, asOf)` now
exists, backed by `access_grants`' existing `granted_at`/`revoked_at`
soft-delete columns (no schema change needed — the historical data was
always there).

`compareShouldCanDid(tenantId, agentId, asOf?)` gained an optional third
parameter. Omitted, behavior is byte-identical to before (calls
`getEffectiveAccess()`, same as every existing caller/test). Passed, it
calls `getEffectiveAccessAsOf()` instead, resolving CAN as of that
timestamp rather than today — so re-scoring a 90-day-old event no longer
silently loses a genuine historical `excessive_access` finding just
because the entitlement has since been revoked, per the story's own
acceptance criterion.

**Deliberately not done in this pass:** wiring `asOf` into any existing
caller (`modules/risk/rules.ts`'s finding generation, the `/api/v1/
runtime/agents/:id/compare` route, or either customer-facing page). The
acceptance criterion is that the *capability* exists ("compareShouldCanDid
(or a new time-scoped variant) can resolve CAN as of a given timestamp"),
which it now does; deciding *when* Risk Agent's own finding-generation
flow should re-evaluate against a specific historical timestamp (e.g.
each finding's originating event time) is that module's own judgment
call, not something to retrofit unilaterally into Risk's files per
non-negotiable #18. Left as an available capability for Risk Agent (or a
future dispatch of it) to adopt.

**Verified:** two new unit tests in `compare.test.ts` — omitting `asOf`
calls `getEffectiveAccess()` and never `getEffectiveAccessAsOf()`;
passing `asOf` calls `getEffectiveAccessAsOf()` with the exact tenant/
agent/timestamp and never `getEffectiveAccess()`, and a grant only
present in the point-in-time result (simulating one already revoked
today) still produces the `excessive_access` outcome. Full pipeline:
`npm run typecheck`, `npm run lint`, `npx vitest run` (141/141, up from
139 — the 2 new tests, every prior test unchanged and still green),
`npm run build` with `.next` deleted first, `grep -rl
SUPABASE_SERVICE_ROLE_KEY .next/static` (no match) — all green.

RUNTIME-P0-13 moves from `Deferred` to `Partial` (not `Done`) — the core
comparison capability is real and tested, but nothing in this codebase
calls it with a real `asOf` value yet (no consumer wiring, per above), so
the story's full acceptance criterion ("re-running an evaluation... does
not retroactively erase evidence") isn't yet demonstrated end-to-end
against a real finding.

---

## 2026-09-14 — Documentation-only re-check against re-uploaded expanded requirements doc

**Agent:** Runtime Agent (documentation/planning pass only — no application
code, migrations, or tests touched). Triggered by the user re-uploading
`707001e1-05_RUNTIME_ASSURANCE.md`, described as a newer/expanded version of
the doc already reconciled in the "Requirements Refresh — 2026-09-14"
section of `docs/plan/05-RUNTIME-AGENT-BACKLOG.md`.

**Method:** read the full re-uploaded document; read the full current
backlog (Progress Tracker, all epics, the existing Requirements Refresh
section, and the P1/P2 prose); skimmed this audit log's prior entries; and
spot-checked `modules/runtime-assurance/*.ts` and
`supabase/migrations/0032_runtime_events.sql`,
`0033_runtime_indexes.sql`, `0043_runtime_ingestion_hardening.sql` to make
sure nothing the doc describes was already built without being reflected in
the backlog.

**Finding: no genuinely new requirements, stories, or acceptance criteria.**
The re-uploaded document's numbered "Expanded Requirements" section
(`RUNTIME-P0-01` through `RUNTIME-P0-10`, `RUNTIME-P1-01` through
`RUNTIME-P1-04`, `RUNTIME-P2-01` through `RUNTIME-P2-03`) and its PRD/
execution-plan sections are, substantively, the same content already
reconciled in the prior refresh pass — including detail-level items like the
`latency` canonical field and the "environments"/"delayed events"/
"unsupported actions" vocabulary, which the existing refresh section already
quotes and accounts for (as a flagged, not-spun-out schema gap for
`latency`, and as explicit scope of already-tracked `RUNTIME-P0-12` and
`RUNTIME-P0-14` respectively). Every numbered item in the doc traces to an
existing Progress Tracker row (`RUNTIME-P0-01.1/.2/.3`, `RUNTIME-P0-02.1/.2`,
`RUNTIME-P0-11` through `RUNTIME-P0-14`) or to an already-named story in the
backlog's `## P1`/`## P2` prose (`RUNTIME-P1-03`, `RUNTIME-P1-04`,
`RUNTIME-P2-01`, `RUNTIME-P2-02`, `RUNTIME-P2-03`, plus the AWS/Azure and
behavioral-baseline P1 items covered generically there). No item was found
that exists in the doc but nowhere in the backlog.

**No changes made to the Progress Tracker.** No row was added (nothing
qualified as genuinely new) and no existing row's status was changed —
`RUNTIME-P0-13`'s `Partial` status from the immediately prior entry above
was left exactly as is, per this task's explicit instruction not to reopen
or re-flag it.

**What was added:** a new dated section, "## Requirements Refresh —
2026-09-14 (round 2, expanded doc)," in
`docs/plan/05-RUNTIME-AGENT-BACKLOG.md` (placed directly above `## P1`),
recording this re-check and its per-item mapping so a future pass against
yet another re-upload of this doc has a clear record of what was already
checked and found to be identical.

**Not fabricated:** this entry deliberately reports zero new gaps rather
than inventing scope to appear thorough — the re-uploaded file's content,
line for line in its substantive sections, matches what the earlier,
smaller-labeled version already supplied.

---

## 2026-09-16 — RUNTIME-P0-13 unblocked: Risk adopted the real asOf caller

**Agent:** Risk Agent (small, paired change — the story is tracked under
Risk's own backlog as the caller-adoption half of `RUNTIME-P0-13`; full
account in Risk's audit log).

`compareShouldCanDid(tenantId, agentId, asOf?)` — built and unit-tested
2026-09-14, waiting on a real caller since — is now called by Risk's new
`getFindingAsOfDetection()` with a finding's own `created_at` as the
`asOf` timestamp. No change to this module's own files. Progress Tracker
row moves from `Partial` to `Done`.

---

## 2026-09-16 — Egress caveat in this log is obsolete; isolation re-proven with a real client

This log's tenant-isolation entry records that the proof was run through the
Supabase MCP with a server-side simulated JWT "because this sandbox's network
egress cannot reach Supabase directly." That restriction has lifted for HTTPS.
The deferred half has now been done once, centrally, rather than re-run
per module: `tests/live-client-tenant-isolation.mjs` drives two genuinely
authenticated Supabase JS client sessions over HTTPS across **all 44
tenant-scoped tables** — this module's included — in both directions, plus
cross-tenant read/update/delete/insert attempts and an unauthenticated anon
sweep. Every check passed, and the live result agrees with this module's
earlier simulated proof.

No code in this module changed. See
`docs/design/foundation-agent-backlog-audit.md` and
`docs/design/qa-agent-backlog-audit.md` (both dated 2026-09-16) for the full
account, including what remains blocked (raw Postgres; a complete Playwright
E2E run, which needs credentials this environment does not have).

---

## 2026-09-25 — Ingestion identity check, and `countRuntimeEvents()`

**Fix (codebase-map D2).**

- **Bug.** `ingestRuntimeEvent()` writes through the service role. It
  verified the agent belonged to the tenant, but stored a caller-supplied
  `identityId` unchecked. That breaks the §14 rule that a service-role
  write must prove every referenced row is the tenant's.
- **Fix.** The identity must now belong to the same tenant **and** the same
  agent, otherwise `404 IDENTITY_NOT_FOUND` and nothing is written.
- **Verified.** New `events.identity.test.ts` (4 cases): another tenant's
  identity is rejected with no write; another agent's identity in the same
  tenant is rejected; the agent's own identity is accepted; no identity is
  accepted. Module suite 28/28, full suite 352/352.

**New contract.** `countRuntimeEvents(tenantId, { from?, to?, success? })`
is exported from `service.ts`. It is a head-only exact-count query in
[`from`, `to`) and returns no rows. It was added for the dashboard's
"Failed actions" headline and its change against the previous period
(Experience audit log, same date). It is additive: no existing export
changed.

**Still open.**

- D6: MCP events land in `integration_objects` and never in
  `runtime_events`.
- D7: SHOULD tools are always empty.
- There is no event-type enum (P0-18).

---

## 2026-09-25 — RUNTIME-P0-15: the Runtime Gateway (observe-only)

This is master stories P0-26, P0-27 and P0-33, built to the user's
2026-09-25 decisions:

- it lives in this app, at `/api/gateway/v1`
- agents authenticate with per-agent API keys (FOUNDATION-P0-17)
- Access owns the decision (ACCESS-P0-11) and Runtime owns the endpoint
  and its records
- the default mode is OBSERVE_ONLY

**`POST /api/gateway/v1/authorize`** (`app/api/gateway/v1/authorize/route.ts`)

1. **Authenticate first.** The route requires
   `Authorization: Bearer <agent API key>` and calls
   `verifyAgentApiKey()`. A missing, malformed, unknown or revoked key
   gets 401, and so does a signed-in user's session, which is not an agent
   credential. An unreachable key store gets 503 `AUTH_UNAVAILABLE`, never
   permission. Nothing about an unauthenticated request is stored.
2. **Validate.** The body is capped at 16 KB and must be valid JSON.
   `parseGatewayRequest()` requires `requestId` and `action`, bounds every
   string at 200 characters, requires `identityId` to be a UUID, and
   **keeps only the known fields**, so a smuggled `tenantId` or `agentId`
   is dropped. The key decides both (#2).
3. **Decide** (`modules/runtime-assurance/gateway.ts
   authorizeRuntimeRequest()`). Three things run in parallel: the
   idempotency lookup on (tenant, agent, requestId), the mode, and
   Access's `evaluateRuntimeRequest()`. A request id already decided
   returns the stored answer (`replayed: true`) with no new record or audit
   event. A concurrent duplicate that loses the insert race on the unique
   constraint (23505) returns the winner's decision (§17.6).
4. **Record.** An immutable `runtime_decisions` row: request, decision,
   code, reason, all evaluated steps, policy id and version, restrictions,
   risk score, mode and `enforced`. Written synchronously; it is the
   durable evidence.
5. **Answer** in the master §12 contract, plus `mode`, `enforced`,
   `effectiveDecision`, `steps` and `replayed`. **OBSERVE_ONLY**:
   `decision` is what enforcement would do, `effectiveDecision` is
   `ALLOW`, and nothing is blocked. Every tenant stays OBSERVE_ONLY until
   the per-tenant ENFORCE switch ships behind its flag (PLATFORM-P0-12).
   `getGatewayMode()` is a deliberate constant, not a stub that allows,
   since the real decision is recorded every time.
6. **Audit** `runtime.decision` (#11): actor type integration, the key id,
   request id, decision, code and mode, never the key. It is written after
   the response through `next/server` `after()`
   (`lib/shared/afterResponse.ts`).

**Independent of dashboard handling** (master §25): `proxy.ts` returns
immediately for `/api/gateway/*`. There is no session refresh and no
GoTrue round trip, and no cookie is read or written. No model is on the
path (#9).

**Migration `0062_runtime_gateway_decisions.sql`**, applied live:

- `runtime_decisions` has `tenant_id` and RLS. Its one policy is
  **select-only** for tenant members; there are no client insert, update
  or delete policies.
- Unique on (tenant_id, agent_id, request_id).
- Indexes on (tenant, time) and (tenant, agent, time), and on every FK
  (agent, api_key, identity, policy). The advisor shows no unindexed FK.

**UI.** `/runtime` has an "Authorization decisions" card listing the last
10 decisions: time, agent, action, target, decision badge with an
"observed" note, and reason. It uses `listRuntimeDecisions()` (RLS plus an
explicit tenant filter) and column priorities, per the responsive pass.

**Performance, measured locally** against the ap-southeast-1 database
(about 270 ms per round trip from this sandbox), 12 calls:

- The first build took about 7 sequential round trips: p50 1,953 ms.
- It now takes three:
  1. key verification, as **one** query with the tenant status and agent
     embedded through their FKs
  2. the idempotency lookup, agent profile, effective applications
     (**one** query, `accounts!inner`) and runtime policies with rules
     embedded (**one** query), all in parallel
  3. the decision insert
- The `last_used_at` stamp and the audit row moved after the response.
- Result: **p50 859 ms, max 930 ms.** In production (Vercel sin1, next to
  the database) each round trip is a few ms.
- Checked in SQL after the run: 12 decisions, 12 audit rows, 0 secrets in
  audit metadata, `last_used_at` stamped.

**Verified**

- `gateway.test.ts`, 7 cases: unknown fields dropped; validation;
  OBSERVE_ONLY records DENY and answers ALLOW; audited once with no key
  material; idempotent replay; a lost insert race returns the winner with
  no second audit; the same request id from another agent is a separate
  request.
- Live SQL `tests/runtime/gateway-decisions-isolation.sql`, 6/6: a member
  sees 1 own-tenant and 0 other-tenant decisions; update and delete touch
  0 rows; insert is denied (42501); the rows are intact. Fixtures cleaned
  up.
- E2E `tests/e2e/runtime-gateway.spec.ts`, 8/8:
  - 401 for no key, a malformed key, an unknown key, and a user session
  - 400 validation
  - the observe-only DENY answered as ALLOW, with steps
  - an idempotent replay with the same decision id
  - forged body ids ignored
  - the decision shown on `/runtime`, and invisible to Tenant Two
  - a revoked key refused at once
- The API-key spec was re-run after the verify refactor: 4/4.

**Moved, not dropped.** A runtime *event* per gateway request belongs to
RUNTIME-P0-16, where TOOL_REQUEST/ALLOWED/DENIED event types exist. A
request is not an observed action, and writing it into DID now would
distort SHOULD/CAN/DID. The backlog row and story text say so.

**Not in scope.** The ENFORCE switch (with PLATFORM-P0-12), emergency
controls and tool filtering (RUNTIME-P0-18), and per-key rate limiting,
recorded for QA-P0-18.

**Full-suite regression** (§17.8, because `proxy.ts`, a migration and the
authentication path changed): `eslint` exit 0; `vitest` 55 files / 412
tests; **full Playwright 154/154**, the first fully green run of the day.

---

## 2026-09-25 — RUNTIME-P0-16: event types, sessions and decision fields

Master stories P0-18.

**Migration `0063_runtime_event_types.sql`** (applied live; additive):

- `runtime_events.event_type`: one of AUTHENTICATION, SESSION_STARTED,
  SESSION_ENDED, TOOL_REQUEST, TOOL_ALLOWED, TOOL_DENIED,
  TOOL_APPROVAL_REQUIRED, TOOL_EXECUTED, API_CALL, DATA_ACCESS, DELEGATION,
  POLICY_DECISION.
- Existing rows were **backfilled** from what they recorded: a tool means
  TOOL_EXECUTED, a resource or data classification means DATA_ACCESS,
  anything else is API_CALL. Every existing row was an observed action,
  so DID is unchanged. Live result: 8 TOOL_EXECUTED, 7 API_CALL,
  1 DATA_ACCESS.
- New columns: `session_id`, `decision_id` (FK to `runtime_decisions`) and
  `mcp_server`. MCP metadata is now first-class instead of living only in
  `raw`.
- `source` gains `gateway`. The public ingest route still refuses it, so
  only the gateway can claim it.
- Indexes: `decision_id`; (tenant, session) partial; and (tenant, agent,
  event_type, event_time) for the DID read.

**Code**

- **`OBSERVED_EVENT_TYPES`** (TOOL_EXECUTED, API_CALL, DATA_ACCESS,
  DELEGATION) is the contract for "what an agent actually DID".
  `getDid()` now reads only those, so a tool *request* or a gateway
  *decision* never counts as DID, and SHOULD/CAN/DID stays honest.
- **Ingestion** accepts `eventType` (validated against the list),
  `sessionId` and `mcpServer`. With no type it applies
  `inferEventType()`, the same rule as the backfill.
- `computeDedupeKey()` includes an explicit type, so a TOOL_REQUEST and
  its TOOL_EXECUTED are two events. When no type is sent the key is
  byte-for-byte unchanged, so existing sources keep their dedupe
  behaviour.
- `runtime_tools` and `runtime_resources` sightings update only for
  observed types.
- **Gateway decisions go on the timeline.** After the response, each new
  decision writes one `runtime_events` row: source `gateway`, type
  TOOL_ALLOWED, TOOL_DENIED or TOOL_APPROVAL_REQUIRED when a tool was
  named and POLICY_DECISION otherwise, linked by `decision_id` and
  idempotent on `gateway:<decisionId>`. This is the part moved here from
  RUNTIME-P0-15.
- **Truthful labels (§17.5).**
  - The activity stream said "Allowed" and "Blocked" for success and
    failure. Nothing was blocked, and nothing is while the gateway only
    observes. The labels are now "Succeeded" and "Failed" for observed
    actions.
  - Gateway events show their decision, e.g. "Deny (observed)".
  - The Result filter has Succeeded, Failed and Gateway decisions.
  - The event detail shows its type.
  - The shared helper is `app/(customer)/runtime/eventLabels.ts`, also
    used by the dashboard's activity table.

**Verified**

- Unit: 4 new cases (inferred types; legacy dedupe keys unchanged;
  explicit types separate; the decision-to-type map), plus a gateway
  timeline-event test (linked, typed, written once, not repeated on
  replay). Runtime module 39/39.
- E2E: a new gateway case (the decision is listed under "Gateway
  decisions" as "Deny (observed)", and the agent's DID stays `[]`); the
  runtime spec updated to the new filters. 17/17.
- Live SQL: gateway events 3/3 carry `decision_id`; every legacy row has
  an observed type.

---

## 2026-09-25 — RUNTIME-P0-17: SHOULD tools, unapproved tool use, and NOW

Master stories P0-19; codebase-map defect D7.

**What changed**

- **SHOULD tools.** SHOULD now carries `agent_contracts.allowed_tools`; it
  was hard-coded to `[]`. Old contracts without the field count as an
  empty list.
- **Observed tools.** `compareShouldCanDid()` reads the agent's distinct
  observed tools from `runtime_tools`, a registry that since RUNTIME-P0-16
  updates only for observed event types. The comparison exposes them as
  `didTools`.
- **New outcome `unapproved_tool`.** It fires for a used tool that is
  absent from a **non-empty** allowed list (case-insensitive), with the
  tool and the allowed list as evidence. An empty list does not restrict
  tools, the same rule as the gateway's decision (ACCESS-P0-11), so the
  two never disagree. Risk can turn this into a finding: RISK-P0-12,
  "unapproved tool usage".
- **NOW** (`now: NowEntry | null`): the agent's latest gateway decision,
  with its standing against SHOULD (approved, requires approval, not
  approved, not evaluated) and CAN (within, outside, not evaluated). It is
  read from the decision's own recorded steps (`nowFromDecision()`), so it
  never re-derives a verdict. An as-of historical comparison has no NOW.
- Both new reads go through the user session plus explicit tenant and
  agent filters.
- **UI** (`/runtime/agents/:id`): four columns in the user's wording
  (EXPERIENCE-P0-17): "Approved (SHOULD)", "Effective Access (CAN)",
  "Observed (DID)" and "Current Request (NOW)". SHOULD lists the allowed
  tools, DID lists the tools used, NOW shows the request, its standing and
  the decision ("… (observed)" when it was not enforced). The card title is
  "Approved vs Effective vs Observed vs Now".

**Verified**

- `compare.test.ts`, 6 new cases (45/45 in the module): SHOULD carries
  tools; an unapproved tool is flagged and the result is not healthy; an
  empty allowed list does not restrict; both reads are filtered to the
  tenant and agent; NOW is the latest decision and none for as-of; the
  step-to-standing mapping.
- E2E gateway spec: the comparison page shows NOW with "deny (observed)".
- Runtime, risk and FinanceBot specs: 22/22 under two workers.

**Full-suite regression** for P0-16 and P0-17 (§17.8, because ingestion
and the comparison changed): `eslint` exit 0; `vitest` 55 files / 422;
**full Playwright 156/156**.

---

## 2026-09-25 — RUNTIME-P0-18: emergency controls and tool filtering

Master stories P0-34 and P0-35.

**Migration `0064_runtime_emergency_controls.sql`** (applied live)

- `runtime_emergency_controls` holds four kinds of control:
  - `kill_switch`: every request in the tenant is denied
  - `tool_suspension`: requests naming the tool are denied
  - `mcp_server_suspension`: requests through the server are denied
  - `session_termination`: requests in the session are denied
- A control stays active until it is lifted. Rows are never deleted, so
  who engaged or lifted what, when and why is kept.
- A check makes the target null exactly when the control is the kill
  switch.
- A partial unique index allows only one active control per (type,
  target), so a second engage gets 409 `ALREADY_ENGAGED`.
- RLS: members can select; there are no client write policies.
- Indexes: the active controls per tenant (read on every gateway request),
  history, and both user FKs.

**Engine**

- `decideRuntimeRequest()`'s emergency step now also denies
  `MCP_SERVER_SUSPENDED` (for the new optional `request.mcpServer`) and
  `SESSION_TERMINATED` (for `context.sessionId`), besides `KILL_SWITCH` and
  `TOOL_SUSPENDED`.
- The gateway passes `loadActiveEmergencyState()` (service role, the key's
  tenant) into the decision as a promise. It resolves inside the same
  parallel wave, adding no round trip, and a failure fails closed.

**Tool filtering (P0-34)**

- `POST /api/gateway/v1/tools/filter`, agent-key auth, takes up to 200
  tool names.
- `filterToolsForAgent()` uses the same facts and rules as a decision. A
  tool is hidden for: kill switch, suspended tool or MCP server, an agent
  that may not act, no contract, or a tool outside a non-empty allowed
  list.
- **Observe-only: nothing is hidden.** `visible` is every tool, and
  `wouldHide` lists what enforcement would remove, with reasons.
- Filtering never replaces authorization: every call still goes through
  `/authorize`.
- A failed evaluation hides everything (fail closed).

**Emergency actions**

- Engaging or lifting a control needs `runtime.emergency` (server
  actions), a reason (enforced by the service and the database) and the
  UI's `ConfirmActionDialog`. Both are audited:
  `runtime.emergency_control_engaged` and `.lifted`.
- **Credential revocation:** `revokeAllAgentApiKeys()` (Foundation) plus a
  "Revoke all keys" button on Agent 360, with `runtime.emergency` or
  `agent.update`. It revokes every active key in one audited action,
  `agent_api_key.revoked_all`.
- Agent suspension already existed (lifecycle SUSPENDED gives DENY).

**UI.** An "Emergency controls" card on `/runtime`:

- An engage or release kill switch button. The card tints red while the
  switch is engaged.
- The active controls, each with a Lift button.
- A form to suspend a tool or MCP server, or to terminate a session.
- It says plainly that in observe-only mode the controls change the
  recorded decision and block nothing (§17.5).
- Read-only users see the card but no controls.

**Verified**

- **Unit:**
  - decisions: MCP server suspended; session terminated only for that
    session
  - `filterToolsForAgent`: approved and not approved; an empty list;
    suspended; every blanket reason
  - `filterGatewayTools`: observe-only hides nothing; validation
  - emergency service: state folding; engage validation and audit; 409 on
    a duplicate; the gateway reads only its tenant; lift is tenant-scoped,
    needs a reason and is audited
- **Live SQL** `tests/runtime/emergency-controls-isolation.sql`, 6/6: a
  member sees 1 own and 0 other controls; lift and delete touch 0 rows;
  engage is denied (42501); controls stay intact. Cleaned up.
- **E2E** `tests/e2e/emergency-controls.spec.ts`, 6/6:
  - the kill switch is engaged through the UI and the decision's emergency
    step reads KILL_SWITCH, with `effectiveDecision` still ALLOW; after
    release it reads NO_EMERGENCY_CONTROL
  - a tool suspension gives TOOL_SUSPENDED, and the filter lists the tool
    in `wouldHide` but still visible; after lifting it is gone from the
    list
  - the filter returns 401 without a key
  - a read-only user sees no controls
  - revoke-all gives 401 on the next call
- An aborted early run left the E2E tenant's kill switch engaged. It was
  lifted in SQL with a stated reason, and the spec now releases a leftover
  switch first. No active control remains anywhere.

**Full-suite regression**

- `eslint` exit 0; `vitest` 56 files / 434.
- **Full Playwright:** 158 passed, 1 failed, 3 did not run.
  - The failure was a strict-mode locator in `agent-api-keys.spec.ts`:
    "Revoke" also matched the new "Revoke all keys" button. It was fixed
    with `exact: true`.
  - The three tests that did not run are serial dependants of that
    failure.
- Re-run of the API-key, emergency and gateway specs after the fix:
  **25/25**.

---

## 2026-09-25 — Gateway modes now come from flags (with PLATFORM-P0-12)

- `getGatewayMode(tenantId)` reads `runtime_observe`, `runtime_enforce`
  and `tool_filtering` in one batched read inside the request's existing
  parallel wave.
- **ENFORCE is live** for any tenant a platform admin switches it on for:
  `effectiveDecision` is the real decision, and `/tools/filter` returns
  only visible tools.
- A tenant without `runtime_observe` gets 403 `GATEWAY_DISABLED` and no
  record. It never gets an ALLOW.
- Runtime ingestion honours `runtime_monitoring` (on by default).
- Tests are listed in the Platform audit log, same date.

## 2026-09-25 — Gateway decisions raise notifications (for OPERATIONS-P0-08)

`modules/runtime-assurance/decisionNotifications.ts` is Runtime's producer
side of OPERATIONS-P0-08.

- **Where it runs.** `authorizeRuntimeRequest()` hands each *newly
  recorded* decision to `notifyForDecision()`. It runs in the same
  after-response task as the audit row and the timeline event, so it adds
  no latency to the agent's answer.
- **What notifies.**
  - A replay never reaches it.
  - The pure `notificationForDecision()` returns a `runtime_alert` for an
    enforced DENY, `approval_required` for an enforced REQUIRE_APPROVAL,
    and nothing otherwise (observe-only, ALLOW, ALLOW_WITH_RESTRICTIONS).
- **Order of work.** The throttle lookup, then the agent's display name
  (Identity's new published `getAgentDisplayName()`), then `notify()`.
  The throttle is one per agent per type per 15 minutes, and a decision
  that raises nothing makes no lookups at all.
- **Failure.** It never throws.

`listRuntimeDecisions()` gained an optional `query` filter, matched in the
database, for Operations' search (see that audit log).

**Tests:**

- `decisionNotifications.test.ts` (new, 7 cases).
- `gateway.test.ts`: the notifier is called once per new decision and
  never on a replay; `searchTerm()` sanitising.
- E2E `gateway-enforcement.spec.ts`: an enforced DENY produces exactly one
  alert, for that tenant only; the other tenant's observe-only decision
  produces none; the enforced decision can be found by request id in its
  own tenant only.

## 2026-09-25 — Unregistered-agent events are quarantined as Shadow AI evidence (for IDENTITY-P0-12)

- **Migration 0067** (`0067_runtime_unregistered_agent_activity.sql`,
  applied live) is additive. It adds three nullable, length-checked
  columns to `runtime_event_quarantine` (`observed_agent_ref`,
  `application`, `tool`) and a partial index for the discovery read. RLS
  and the select-only policy are unchanged; writes stay service-role.
  - `agent_id` there is a foreign key, so an unregistered agent's claimed
    id or name goes in `observed_agent_ref`.
- **Event route.** `POST /api/v1/runtime/events` now takes exactly one of
  `agentId` (must be a UUID) or `agentRef`, and hands it to the new
  published entry point `ingestRuntimeEventByReference()`. The MCP bridge
  (INTEGRATION-P0-07) will use the same entry point. It resolves the
  reference through Identity's `resolveAgentReference()`, and the route's
  replay-window quarantine moved into it.
  - A unique match is ingested as before, and a resolved identity fills
    `identityId` when the caller sent none.
  - Otherwise `quarantineUnresolvedAgentEvent()` runs, which always
    throws, so nothing is recorded. It applies the same gates as normal
    ingestion, in order: `runtime_monitoring` must be on (403
    otherwise), and an event outside the replay window is quarantined
    as `REPLAY_WINDOW_VIOLATION`. After that, an unregistered agent is
    quarantined as `UNREGISTERED_AGENT` (404 `AGENT_NOT_REGISTERED`) and
    an ambiguous one as `AMBIGUOUS_AGENT` (409
    `AGENT_REFERENCE_AMBIGUOUS`).
- **Behaviour changes, deliberate.**
  - An unknown `agentId` used to answer 404 `AGENT_NOT_FOUND` and leave
    no record. It now answers 404 `AGENT_NOT_REGISTERED` and leaves
    quarantined evidence.
  - A non-UUID `agentId` used to reach the database and fail with 500.
    It is now 400, and quarantined.
  - A shape-invalid event's claimed agent goes in `observed_agent_ref`,
    not the `agent_id` foreign key: an unknown id there used to make the
    quarantine insert itself fail.
- **Published read.** `listUnregisteredAgentActivity(tenantId)` reads as
  the user under RLS, over 90 days and at most 2,000 rows. Grouping by
  reference is pure (`groupUnregisteredActivity`, unit-tested).
- **Tests.** `unregistered.test.ts` (8 cases) covers the four gates, the
  grouping, and the entry point: a resolved reference is ingested as its
  agent and identity; an unresolved one never is; a replay is quarantined
  against the resolved agent. E2E `shadow-ai.spec.ts` covers the refusal, quarantine,
  inbox, registration and the event recorded afterwards, with tenant
  isolation.

---

## 2026-10-10 — The Runtime Gateway moves behind the connector boundary (non-negotiable #20)

By user decision, agents now reach the gateway through their runtime's
connection: `/api/connect/v1/<connection>/gateway/authorize` and
`…/gateway/tools/filter`.

- **Unchanged:**
  - `authorizeRuntimeRequest()` and `filterGatewayTools()`;
  - the decision logic;
  - the agent API key model (FOUNDATION-P0-17).
- **What the receiver adds:**
  - the connection must exist and not be disabled;
  - the agent key must belong to the connection's organization.
- **Agent activity:** `POST /api/v1/runtime/events` (session-based) is
  removed. Agent activity arrives through a connection's `events` receiver,
  which calls `ingestRuntimeEventByReference()`, the same path the MCP bridge
  used, so quarantine, dedupe and replay rules are unchanged. GET
  `/api/v1/runtime/events` (the timeline) stays.

Recorded in full in the Integration audit log (INTEGRATION-P0-16).

### 2026-10-10 — Record provenance columns (Foundation migration 0115, owner request)

Foundation's migration 0115 added `created_at`, `updated_at`, `created_by`
and `updated_by` (where missing) and the `record_provenance` trigger to this
module's object tables: `runtime_tools`, `runtime_resources`, `runtime_emergency_controls`. Additive; no service changed. The rule is
CLAUDE.md §19.10; the mechanism and its verification are in the Foundation
log, the page work in the Experience log. A new object table of this module
follows the same pattern and joins `lib/provenance/tables.ts`.

### 2026-10-10 — Reads the organization's Global Configuration (owner request)

`modules/runtime-assurance/unregistered.ts` (window, `runtime.unregisteredWindowDays`) and `decisionNotifications.ts` (throttle, `runtime.alertThrottleMinutes`; `notificationForDecision()` takes it, default 15) read the organization's settings. Defaults equal the previous constants. Cross-module change by explicit
owner request; the mechanism is Foundation's `lib/config` (CLAUDE.md §19.11,
Foundation log).

### 2026-10-12 — High-risk findings review: WID-C03 (CLAUDE.md §19.12)

The gateway is advisory and Observe mode always says go ahead. Two tests in
`gateway.test.ts` now pin this:
- a decision that cannot be worked out is DENY in Enforce and advice only
  in Observe;
- the kill switch is recorded in Observe but does not block.

The knowledge base §4 was corrected. Open (owner): blocking in Observe for
the kill switch and lookup failures; detecting calls that bypass the
gateway.

Verified: `npx vitest run modules/runtime-assurance/gateway.test.ts`
passed.

### 2026-10-12 — Emergency controls block in every gateway mode (WID-C03, owner decision)

- `effectiveDecisionOf` (`gateway.ts`): in Observe mode the agent is told
  DENY when the decision, or any of its steps, denied with KILL_SWITCH,
  TOOL_SUSPENDED, MCP_SERVER_SUSPENDED, SESSION_TERMINATED or
  EVALUATION_FAILED. Every other denial only advises.
  - The steps matter: the first E2E run showed that the decision's own
    code names its first failing check, which may come before the
    emergency step.
- The tool filter hides those tools in Observe mode too.
- The emergency card, the Runtime page and the help text now say so.

Verified:
- `gateway.test.ts` (runtime suite): 75 passed.
- E2E: `emergency-controls`, `runtime-gateway` and `gateway-enforcement`
  pass.

Tracked in `docs/WonderID/FINDINGS-REMEDIATION.md`. Next: bypass
detection.

### 2026-10-12 — Agent suspension at the gateway, for "gateway only" (WID-C03, owner decision)

- New emergency control `agent_suspension` (target: the agent's id), in
  `EMERGENCY_CONTROL_TYPES` and the check constraint (migration 0144,
  applied). `toEmergencyState` folds it into `suspendedAgents`.
- `suspendAgentAtGateway` (`emergency.ts`, published in `service.ts`):
  - engaged by the system (`engaged_by` null) and audited as
    `runtime.emergency_control_engaged` with `automatic: true`;
  - an agent already suspended is left as it is.

  Risk calls it for a "gateway only" bypass. Administrators can also engage
  one through the existing engage path (the target must be an agent id).
- The decision engine (Access's `runtimeDecision.ts`) denies every call for
  a suspended agent (`AGENT_SUSPENDED`) and hides its tools.
  `AGENT_SUSPENDED` is in `ALWAYS_BLOCKING_CODES`, so it blocks in Observe
  mode too.
- The Runtime page lists it as "Agent suspended", liftable like the other
  controls.

Verified:
- `emergency.test.ts` and `runtimeDecision.test.ts`: new cases.
- `npm run typecheck`, eslint and `npm run build`: clean.
- E2E `runtime-gateway`: see the Risk entry of the same date.

### 2026-10-12 — WID-H07 (owner decision)

Typed text out of audit records: emergency control engage and lift reasons are passed as `typedText` (kept on `runtime_emergency_controls`). See the Foundation entry for the mechanism.

### 2026-10-15 — Page cursor validated (QA-P0-21)

`decodeCursor` (`events.ts`) accepts only an ISO timestamp and a UUID. The
cursor comes back from the browser and goes into a PostgREST `or()` filter,
so a crafted cursor could add clauses (within the caller's tenant; RLS and
the tenant filter still applied). Anything else gets 400 `INVALID_CURSOR`.
Tests: `events.test.ts` "decodeCursor"; `mcp-bridge.spec.ts`, which covers
the forged cursor and replay-window quarantine. See the QA entry of the same
date.

### 2026-12-25 — Request id reuse and replays under emergency controls (QA-P0-18)

Found by the QA gateway attack suite (QA entry of the same date).
`authorizeRuntimeRequest` (`gateway.ts`): a stored decision is returned only
for the same request (action, application, resource, tool, data class and
confirmed identity, compared trimmed and case-insensitive); a different
request under a used id is 409 `REQUEST_ID_REUSED`. A repeat whose fresh
evaluation is blocked by an emergency control (or cannot be evaluated) is
answered `effectiveDecision: DENY`; the stored row is not changed. The fresh
evaluation already ran in parallel, so no extra round trip. Tests:
`tests/runtime/gateway-attacks.test.ts` "replay and duplicates";
`gateway.test.ts`; `runtime-gateway.spec.ts` "QA-P0-18". Changed by the QA
session; no schema or type change.
