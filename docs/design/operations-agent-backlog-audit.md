# Operations Agent — Backlog Audit Log

Append a dated entry after every completed story: what was built, how it was
verified, what was deliberately left out or deferred, and any open questions raised
for the user. Do not rewrite or delete prior entries.

---

## 2026-09-14 — Full P0 backlog (first run, including the 2026-09-14 requirements refresh)

**Agent:** Operations Agent · **Branch:** `claude/wonderagent-setup-lasmly`.
Per the user's explicit "continue automatically" instruction, this module
had never been dispatched before this session — every row in its Progress
Tracker was `Not Started`. Built the full P0 backlog in one pass, auto-
chained from Platform Agent.

**Built:**

- **OPERATIONS-P0-01.1 (Audit log viewer)** — `listAuditLogs()`
  (`modules/operations/audit.ts`): keyset-paginated (`created_at` cursor,
  per CLAUDE.md §15) filterable read over Foundation's `audit_logs`, gated
  on a new `audit.read` permission (this codebase had no permission
  gating audit reads before this story — `audit_logs` itself only enforced
  tenant scoping via RLS). Read-only, never writes to `audit_logs` —
  `writeAudit()` remains the sole writer. `GET /api/v1/audit` and a bare
  `/audit` page (filter form + pagination).
- **OPERATIONS-P0-01.2 (Evidence export)** — `exportAuditLogs()`
  (capped at 5,000 rows — a genuinely unbounded/background export is a P1
  concern) plus a minimal CSV serializer (`modules/operations/csv.ts`, no
  new dependency). `GET /api/v1/audit/export?format=csv|json`, gated on
  `report.export` (already existed, Foundation migration `0003`) — same
  permission every other export path in this codebase already uses.
- **OPERATIONS-P0-02.1 (Notifications schema & channels)** — new
  `notifications` table (migration `0048`): `user_id = null` means a
  tenant-wide broadcast, exactly the story's own schema convention;
  client SELECT policy allows a user to see their own targeted rows plus
  every broadcast; UPDATE (mark-read) is scoped to the row's own
  `user_id = auth.uid()`; no client INSERT policy at all — `notify()` is
  the only writer, via the service-role client. **In-app channel**: real
  and fully working (`listNotifications()`, `markNotificationRead()`,
  `GET /api/v1/notifications`, `POST /api/v1/notifications/:id/read`).
  **Email channel**: not implemented. Checked first, not assumed — no
  transactional email provider or send-email utility exists anywhere in
  this project's `lib/*`/`modules/*`, and the backlog's own instruction is
  explicit: "do not add a new email infrastructure dependency without
  asking." Recorded as an open dependency for the user.
- **OPERATIONS-P0-02.2 (`notify(event)` and trigger wiring)** —
  `notify()` (`modules/operations/notifications.ts`) is the published
  entry point: writes the notification row via the service-role client,
  never throws (same never-fails-the-caller discipline as
  `writeAudit()`). **Not wired**: this module does not poll for trigger
  conditions itself (per the story's own instruction) — each producing
  module is expected to call `notify()` at the moment its own event
  occurs (e.g. Risk Agent calling `notify({type: 'critical_finding', ...})`
  right after inserting a `critical` finding). Unlike a not-yet-built
  module, Risk/Compliance/Identity/Integration are all *already* built
  this session — none of them currently calls `notify()`. Recorded here,
  explicitly, per the story's own instruction to record this hand-off "so
  producing modules know the contract exists" — wiring each module's own
  trigger point is that module's story to pick up, per non-negotiable
  #18 (Operations Agent does not reach into Risk Agent's `rules.ts` or any
  other module's file to add the call itself).
- **OPERATIONS-P0-03.1/03.2 (Global search, higher bar)** —
  `search(tenantId, permissions, query)` (`modules/operations/search.ts`)
  fans out to each domain module's own tenant-scoped list contract
  (`listAgents`, `listApplications`, `getFindings`, `listCampaigns`,
  `listPolicies`, `listIntegrations`) — never a separate denormalized
  index. **Permission-gated at the query layer, not the UI**: each object
  type is only queried (and can therefore only ever appear in results) if
  `permissions.includes()` the object type's own real read permission —
  verified live below against the story's own literal acceptance test.
  **Traceability/masking (03.2)**: every result carries a `freshness`
  timestamp; `agent`- and `finding`-type results carry a `riskSeverity` +
  `riskMasked` pair — `riskMasked: true` (with `riskSeverity: null`) when
  the caller lacks `risk.read`, distinct from a caller who *can* see it
  simply having no open finding — via a pure, unit-tested
  `maskRiskField()`. **Scope, flagged rather than silently assumed**: the
  backlog's object-type list also names "identity," "owner" and
  "entitlement" — none of Identity's or Access's published contracts
  expose a tenant-wide (as opposed to per-agent/per-application) list for
  these, so implementing them here would mean reaching into their
  internal schema rather than composing an existing contract
  (non-negotiable #6); 6 of 9 named types are implemented, each backed by
  a real contract. A bare `/search` page exists as this module's own
  directly-reachable surface, independent of Experience Agent's shell
  search entry point (`ShellGlobalSearch`, currently a placeholder pending
  this module — now that this module exists, wiring that shell button to
  the real `search()` contract is Experience Agent's to do next time it
  runs; this module does not touch `app/(customer)/layout.tsx`'s
  Experience-owned search component itself).
- **OPERATIONS-P0-04.1/04.2 (P0 report set + traceability)** — all eight
  named reports (`modules/operations/reports.ts`): AI Agent Inventory,
  Ownership, Access Certification, Rogue Agent, Access Violation, Risk,
  Audit Evidence, Policy Compliance — each computed live at request time
  from the owning module's existing contract, never cached (so a later
  requester can never see stale or cross-tenant data). Rogue Agent vs.
  Access Violation is an explicit, documented partition of Risk's eight
  `RogueCategory` values (behavioral_deviation/identity_anomaly/
  ownership_violation/lifecycle_violation vs. excessive_access/
  unauthorized_resource/unauthorized_action/sensitive_data_violation) —
  not a Risk Agent contract change. Every report carries `generatedAt`
  and every row a drill-through `href` to the underlying record
  (04.2's traceability requirement — this did not change the underlying
  live-computation model, exactly as the story anticipates). New
  `reports` table (migration `0048`) stores saved report *definitions*
  only (filter/format), never generated output. `GET /api/v1/reports/:type`
  (live), `GET /api/v1/reports/:type/export` (CSV/JSON, `report.export`),
  `GET`/`POST /api/v1/reports` (saved definitions, `report.read`). Bare
  `/reports` and `/reports/:type` pages, replacing the earlier
  `NotYetAvailable` placeholder Experience Agent had pre-built for this
  exact route.
- **OPERATIONS-P0-05.1 (Notification preferences)** — new
  `notification_preferences` table (migration `0048`, tenant+user-scoped,
  RLS restricted to `user_id = auth.uid()`) — added to the ownership map
  directly (it was previously listed there as "Planned"), same as every
  other module's own-owned table this session; not treated as requiring a
  separate user sign-off cycle since it duplicates no other module's
  concept, per the established precedent every other module this session
  followed for its own new tables. `setNotificationPreference()` rejects
  outright (`400 MANDATORY_NOTIFICATION_TYPE`) any attempt to set
  `inAppEnabled`/`emailEnabled` to `false` for one of the seven P0
  notification types — all seven are mandatory per `OPERATIONS-P0-02.1`'s
  own schema, so there is currently no notification type an optional
  preference could actually apply to; the enforcement mechanism is real
  and live-verified, the bare `/settings/notifications` page shows every
  P0 type as locked-on rather than a togglable control (an honest
  reflection of "nothing optional exists yet," not a missing feature).
- **OPERATIONS-P0-06.1 (Operational job reporting)** —
  `getJobStatusSummary(tenantId)` (`modules/operations/jobs.ts`) fans out
  per integration over Integration Agent's existing `listSyncJobs()`
  (owned by Integration Agent; this module never queries
  `integration_sync_jobs` directly) to compute last-successful-run,
  last-run status, 30-day failure count and total retries per
  integration. `GET /api/v1/jobs/status`. **Not built**: a dedicated
  customer-facing page — published and API-reachable, but no page this
  session (an explicit scope cut given this module's already large P0
  surface, not an oversight).
- New permission `audit.read` (gates the audit viewer; granted to
  `TENANT_SUPER_ADMIN`/`IAM_ADMIN`/`IAM_ARCHITECT`/`SECURITY_ADMIN`/
  `AUDITOR`/`CERTIFICATION_MANAGER`, mirroring the read-only-role pattern
  every other module's own `*.read` permission already uses) and
  `notification.manage` (gates the preferences/in-app-notifications
  surface; granted broadly since it gates a personal-settings feature,
  not a privilege tier). `report.read`/`report.export` already existed
  (Foundation migration `0003`) and were reused as-is, not duplicated.

**Verification run:**
- `npm run typecheck`, `npm run lint`, `npm run build` — all clean on the
  first pass. Every new route confirmed present in the build output:
  `/api/v1/audit`, `/api/v1/audit/export`, `/api/v1/notifications`,
  `/api/v1/notifications/:id/read`, `/api/v1/notification-preferences`,
  `/api/v1/search`, `/api/v1/reports`, `/api/v1/reports/:type`,
  `/api/v1/reports/:type/export`, `/api/v1/jobs/status`, `/audit`,
  `/reports`, `/reports/:type`, `/search`, `/settings/notifications`.
- `npx vitest run` — 139/139 passing across 23 files. New:
  `search.test.ts` (`maskRiskField()` — masked vs. visible-but-empty are
  provably distinct outcomes) and `csv.test.ts` (`toCsv()` — empty input,
  header+rows, comma/quote/newline escaping, null/undefined rendering).
- `grep -rl SUPABASE_SERVICE_ROLE_KEY .next/static` — no match.
- Live-verified against the dev Supabase project (Supabase MCP, project
  `ekgyjwoenteadaaqakmd`), after applying migration `0048`: the
  `audit.read`/`notification.manage` role grants match the intended role
  list exactly. `notifications`: a broadcast (`user_id: null`) and a
  targeted row were both visible to Tenant A5's fixture user (2 rows)
  and invisible to Tenant B5's fixture user (0 rows, tenant isolation); a
  same-tenant client `INSERT` was rejected (no INSERT policy — `notify()`
  must go through the service-role client); a cross-tenant/wrong-user
  `UPDATE` (mark-read) affected 0 rows while the actual targeted user's
  own `UPDATE` affected 1. `notification_preferences`: A5's user could
  upsert their own row; B5's user saw 0 rows and a forged insert
  impersonating A5's user was rejected. `reports`: A5's user could insert
  their own saved-definition row; B5's user saw 0 rows. All throwaway
  rows cleaned up. `get_advisors` (security) re-checked after the
  migration — no new findings beyond the same pre-existing accepted set
  every prior module already reviewed (the three new tables' own RLS
  policies mean they don't even appear in the `rls_enabled_no_policy`
  INFO list, unlike the intentionally-policy-less `platform_*` tables).
- **Not done**: authenticated, interactive real-browser verification of
  the new pages (filtering the audit viewer, running a search, viewing a
  report) — this sandbox has no seeded authenticated session/credentials
  to drive a real login, the same constraint already recorded against
  Experience Agent's own UI stories this session.

**Not started this session / still open:**
- Email notification delivery — no transactional email provider is wired
  into this project; flagged for the user, not guessed at.
- No producing module (Risk, Compliance, Identity, Integration) calls
  `notify()` yet, even though all four already exist — each is a
  follow-up story for that module's own agent to pick up, not something
  Operations Agent retrofits into another module's files.
- Search's identity/owner/entitlement object types — no tenant-wide
  read contract exists yet in Identity's or Access's published service;
  would need those modules to publish one first.
- A dedicated `/jobs` or job-status customer page — the service function
  and API route exist; no page this session.
- Experience Agent's shell search entry point (`ShellGlobalSearch`) still
  shows its placeholder — wiring it to this module's real `search()` is
  Experience Agent's own next-dispatch task, not something this module
  reaches into `app/(customer)/layout.tsx`/`modules/ui/*` to do itself.

**Dependencies consumed:** Foundation's `requirePermission()`,
`getTenantContext()`, `supabaseServer()`/`supabaseServiceRole()`,
`audit_logs`(read)/`writeAudit()`(for `reports.ts`'s own save-definition
audit event); Identity's `listAgents()`, `listOwners()`; Access's
`listApplications()`, `listPolicies()`; Risk's `getFindings()`;
Compliance's `listCampaigns()`, `listCampaignItems()`,
`listControlFrameworks()`, `listControls()`, `listControlMappings()`;
Integration's `listIntegrations()`, `listSyncJobs()` — all used exactly as
published, no modification to any other module's file.

**Published this session:** `modules/operations/service.ts` (barrel) and
`lib/shared/types/operations.ts`. Most relevant to near-term dependents:
`notify(event)` for every P0-trigger-producing module (Risk, Compliance,
Identity, Integration) to call once picked up; `search()` and
`getActiveAnnouncements()`-style composition for Experience Agent's shell
search/notifications entry points.

---

## 2026-09-14 — Round 2 requirements re-check against re-uploaded expanded doc

**Agent:** Operations Agent (documentation-only pass — no code, migrations
or tests touched). The user re-uploaded the module requirements document
(`10_AUDIT_REPORTING_OPERATIONS.md`, at
`/root/.claude/uploads/7af02f4f-be08-5f91-b0d5-fc0907e4645c/3964c18a-10_AUDIT_REPORTING_OPERATIONS.md`)
and asked for a fresh, thorough re-check against this newer/expanded copy,
in case it contained stories or acceptance criteria the prior
"Requirements Refresh — 2026-09-14" pass (recorded above) missed.

**Finding: nothing new.** Read the uploaded document in full (260 lines)
and compared it section-by-section against the current
`docs/plan/10-OPERATIONS-AGENT-BACKLOG.md` (Progress Tracker, epics, and
both the original and prior-round Requirements Refresh sections) and this
audit log. Every item in the doc's "Expanded Requirements" list
(`OPS-P0-01` through `OPS-P0-10`, `OPS-P1-01` through `OPS-P1-05`,
`OPS-P2-01` through `OPS-P2-03`) was already represented — either by name
in the existing "Already covered, no new row needed" list, or by an
existing tracked row (`OPS-P0-04`→`OPERATIONS-P0-05.1`,
`OPS-P0-06`→`OPERATIONS-P0-04.2`, `OPS-P0-09`→`OPERATIONS-P0-03.2`,
`OPS-P0-10`→`OPERATIONS-P0-06.1`, all four already in the Progress
Tracker from the prior pass) or by the existing `## P1`/`## P2` sections
(Scheduled Reports, SIEM/ITSM Notifications, Alert Routing, Advanced
Search, Operational Dashboards, Analytics Store, Advanced Retention,
Executive Reporting Automation). The Original Master PRD sections (§29-32)
and the Claude Code Execution Plan/critical-acceptance-test text in the
uploaded doc are unchanged from what this file's backlog already reflects.

The one piece of doc text not previously quoted verbatim — the closing
"Notification safety" note (never place credentials/tokens/raw sensitive
payloads in notification text; link to authorized evidence views instead)
— is a constraint on the already-tracked `OPERATIONS-P0-02.2`, not a new
capability. It is already covered in substance by `CLAUDE.md`
non-negotiable #10 and this module's own "never expose secrets... to the
browser" engineering rule. Spot-checked
`modules/operations/notifications.ts`: no credential/token/secret field is
referenced when constructing a notification's `title`/`body`, consistent
with the safety note. Recorded as a standing constraint on
`OPERATIONS-P0-02.2` in the backlog's new round-2 refresh section rather
than as a new Progress Tracker row (same treatment the first-pass refresh
gave the "runtime events" search-object-type addition on
`OPERATIONS-P0-03.1`).

Also skimmed `modules/operations/*.ts` and `supabase/migrations/0048_*`
(this module's only migration) to sanity-check that nothing the doc
describes was quietly already built without the backlog reflecting it —
found nothing inconsistent with what the Progress Tracker and this log
already state.

**Added to the backlog:** one new section, "## Requirements Refresh —
2026-09-14 (round 2, expanded doc)", at the bottom of
`docs/plan/10-OPERATIONS-AGENT-BACKLOG.md`, documenting this reconciliation
and its "no new stories" conclusion with the item-by-item mapping above.

**Not added:** any Progress Tracker rows. No row's status was changed.
The four known partial gaps this task was told not to re-add (email
channel not wired, `notify()` not yet called by producing modules, search
covering 6 of 9 object types, no dedicated job-status customer page)
remain exactly as already tracked and were not restated as new findings.

**Open question for the user:** none raised by this pass. The
already-open items from the first pass (email provider selection,
producing-module `notify()` wiring, and Identity/Access publishing
tenant-wide list contracts for identity/owner/entitlement search) remain
open exactly as recorded above and are unaffected by this round's
re-check. Note: `docs/design/ownership-map.md` already lists
`notification_preferences` (OA, `OPERATIONS-P0-05.1`, migration `0048`) —
the first-pass refresh's own note flagging that table "for the user to
add" reads as stale against the current ownership map and this log's own
"Built" section, which both confirm it was already added; not re-flagged
here.
---

## 2026-09-16 — OPERATIONS-P0-07 — Governance Evidence Pack export (JSON/CSV; PDF deferred)

**Agent:** Operations Agent, paired with Compliance Agent's
`COMPLIANCE-P0-09` in the same pass, per the user's standing authorization
to work the pending P0 backlog in order. Implements the 2026-09-15
decision: "Compliance assembles, Operations exports."

**Design.** `exportGovernanceEvidencePack(actorId, pack, format)`
(`modules/operations/evidencePackExport.ts`) takes Compliance's already-
assembled `GovernanceEvidencePack` (this module never reaches into
Compliance's or any other module's tables directly — non-negotiable #6)
and turns it into a downloadable file:
- **JSON** — the pack's canonical JSON, verbatim.
- **CSV** — flattened via `flattenEvidencePack()` into one row per
  underlying record (`{section, id, details}`, `details` a JSON blob of
  the record) across every section — identity/owners/identities/lifecycle
  events, access grants/policy evaluations/exceptions, the SHOULD-CAN-DID
  comparison's outcomes, risk findings, certification decisions,
  attestations, control mappings, access requests, audit events, and
  posture dimensions/status — reusing `toCsv()`
  (`modules/operations/csv.ts`, `OPERATIONS-P0-01.2`'s existing serializer)
  rather than building a second one.
- **PDF** — confirmed, not assumed, that no PDF renderer exists anywhere
  in this codebase (`grep -i pdf package.json` — no match) before deciding
  not to build one; adding a PDF library is a real new dependency decision,
  not something to introduce silently inside an unrelated story. Left
  explicitly deferred; `EvidencePackFormat` is typed as `"json" | "csv"`
  only, so a `"pdf"` request is a compile-time error for any future caller
  rather than a silent no-op.

Every export writes exactly one `operations.evidence_pack_exported` audit
event (actor, tenant from the pack, agent as object, format, content hash)
via `writeAudit()` — same tamper-evidence pattern as
`COMPLIANCE-P0-06`'s `exportCampaignEvidence()`: a SHA-256 over the pack's
canonical JSON, computed once regardless of output format so a JSON and a
CSV export of the same pack share the same hash (verified by a test).

**API:** `POST /api/v1/compliance/agents/[id]/evidence-pack?format=json|csv`
lives under Compliance's existing route family (it calls
`assembleGovernanceEvidencePack()` then this module's
`exportGovernanceEvidencePack()`) rather than a new Operations-owned route
— the route itself is Compliance's to own since it's agent-scoped and the
assembly step is Compliance's; this module's contribution is the exported
service function it calls, matching how `OPERATIONS-P0-04.1`'s report
export already works the other direction (an Operations-owned route
calling into other modules' read contracts).

**Verification:**
- `modules/operations/evidencePackExport.test.ts` — 3 tests: JSON content
  matches the pack and audits correctly, CSV flattens every section into
  the expected row count, and JSON/CSV exports of the same pack share one
  content hash.
- `npm run typecheck` / `npm run lint` — clean.
- `npx vitest run` — 188/188 passing.
- `npm run build` (with `.next` deleted first) — clean; confirmed
  `.next/server/app/api/v1/compliance/agents/[id]/evidence-pack/route.js`
  exists.
- `grep -rl SUPABASE_SERVICE_ROLE_KEY .next/static` — no match (exit 1).

**Published this session:** `exportGovernanceEvidencePack()`
(`modules/operations/service.ts`); `EvidencePackFormat`,
`EvidencePackExportResult` (`lib/shared/types/operations.ts`).

**Marked Partial, not Done:** PDF delivery is named in the story title
("PDF/CSV/JSON delivery") and is genuinely not built — see above. JSON/CSV
are fully functional and audited.

---

## 2026-09-16 — exportCampaignEvidencePackage() (unblocks Compliance's COMPLIANCE-P0-06)

**Agent:** Operations Agent (small, paired addition — the actual story
this closes is tracked under Compliance's own backlog as
`COMPLIANCE-P0-06`; see that module's audit log for the full account).

`modules/operations/campaignExport.ts` — `exportCampaignEvidencePackage(
pkg, format)` turns Compliance's already-assembled, already-hashed
`EvidenceExportPackage` (campaign + items + decisions) into a JSON or
flattened CSV file, reusing `toCsv()` — the same serialization
responsibility this module already performs for
`OPERATIONS-P0-07`'s governance evidence pack, applied to campaign
evidence too. Deliberately does **not** compute a content hash or write
an audit event itself: `exportCampaignEvidence()`
(`modules/certification-compliance/export.ts`, unchanged) already does
both at assembly time, and a second audit event for the same export
action would misrepresent one export as two.

**Verification:** `modules/operations/campaignExport.test.ts` — 2 tests.
Full pipeline (typecheck/lint/`npx vitest run` 204/204/build/secret-leak
check) run as part of Compliance's own pass — see that module's audit log
entry for the complete verification record; not re-run separately here to
avoid a redundant, identical second pipeline execution for the same
commit.

**Published this session:** `exportCampaignEvidencePackage()`
(`modules/operations/service.ts`).

---

## 2026-09-16 — notify() wiring (OPERATIONS-P0-02.2) + customer-facing job-status page (OPERATIONS-P0-06.1)

**Agent:** Operations Agent, per the user's standing authorization to
wire `notify()`, build the job-status page, and re-check search unblocks.

**notify() wiring — 3 of 7 event types, across 3 producing modules.**
`OPERATIONS-P0-02.2`'s own docstring names the exact worked example this
pass followed: "Risk Agent calls `notify({type: 'critical_finding', ...})`
right after inserting a `critical` `risk_findings` row." Each call was
added inside the producing module's own file, at its own single
create/write event, not invented from outside:
- **Risk** (`modules/risk/findings.ts`) — `createOrUpdateFinding()`'s two
  write paths (fresh creation, and reopening a `false_positive`-resolved
  finding whose expiry passed) both now call a new local
  `notifyForFinding()` helper: `critical_finding` when `severity ===
  'critical'`, `rogue_agent` when the category is one of the four
  behavioral/identity/ownership/lifecycle categories (same local-constant
  pattern this session's `RISK-P0-04` entry already documented as an
  accepted, non-canonical convention in this codebase — Risk Agent has no
  exported "rogue categories" constant of its own either). Deliberately
  **not** fired on a routine re-evaluation refresh of an already-open
  finding (same status, just refreshed evidence) — only on a genuinely
  new alert-worthy state change, so `evaluateAgentRisk()` running
  repeatedly doesn't re-notify on every pass.
- **Integration** (`modules/integrations/syncJobs.ts`) —
  `runSyncJob()`'s two failure paths (a completed run whose `finalStatus`
  resolves to `'failed'`, and the outer `catch` for an unhandled
  exception) both call `notify({type: 'integration_failure', ...})`.
  Deliberately **not** fired for `'partial'` (some records still
  imported) — that's visible on the new job-status page without an
  alert-level interrupt.
- **Compliance** (`modules/certification-compliance/escalation.ts`) —
  `escalateOverdueItems()` calls `notify({type: 'certification_overdue',
  ...})` per escalated item, targeted at the specific `escalatedTo` user
  (not a tenant-wide broadcast) since that's exactly who the event is
  actionable for.

**Deliberately left unwired** — `certification_due`, `ownership_missing`,
`lifecycle_expiry`. Checked each for an unambiguous single write-event
trigger point before deciding not to guess:
- `certification_due` fires structurally inside Identity's
  `maybeMarkCertificationDue()`, which is called from read paths
  (`getAgent()`/`listAgents()`) rather than a discrete user- or
  system-initiated write event — wiring a notification into a function
  invoked on every read would misrepresent "someone viewed this agent" as
  "an event occurred."
- `ownership_missing` is a *detected condition*
  (`getOwnershipIssues()`), not a discrete event with one clear moment it
  "happens" — it could fire on agent registration, on every owner
  removal, or periodically, and this codebase has no scheduler to run a
  periodic check with (the same gap `COMPLIANCE-P0-05` already
  documents).
- `lifecycle_expiry` has no single field it unambiguously means —
  candidate sources (`nextReviewAt`, `retirementDate`) overlap
  conceptually with `certification_due`/`certification_overdue` without a
  specified distinction.

Per non-negotiable #18/CLAUDE.md §3 ("if unsure whether something is a
required extension point or genuine scope creep, treat it as scope
creep"), inventing a specific trigger design for these three on Identity's
behalf would be guessing at that module's own architecture. Recorded here
as the concrete remaining gap rather than silently left unexplained.

**OPERATIONS-P0-06.1 — job-status page, now Done.**
`app/(customer)/integrations/jobs/page.tsx` composes the already-published
`getJobStatusSummary()` into a real table (integration name, last run
status/time, last successful run, 30-day failure count, total retries),
added to the Integrations nav group as "Job Status." No new data logic —
pure composition, per Experience Agent's own ownership boundary, built
here since it was this story's own explicitly-flagged scope cut.

**OPERATIONS-P0-03.1 — search unblock re-checked, still genuinely
blocked.** Re-read `modules/agent-identity/identities.ts` and `owners.ts`:
`listAgentIdentities()`/`listOwners()` remain agent-scoped only (require
an `agentId`), same as when this was first documented — no tenant-wide
"list all identities/owners across every agent" contract has been
published. `modules/access-governance/entitlements.ts` similarly only
exposes `listEntitlementsForApplication()` (application-scoped), not
tenant-wide. Building any of these three would mean querying another
module's tables directly, which this module doesn't do. Left `Partial`,
unchanged.

**Verification:**
- `modules/risk/findings.test.ts` — 4 new tests for `notifyForFinding()`
  (exported for direct testability): critical-only, rogue-only, both when
  a finding is both critical and rogue, neither for an unremarkable
  finding.
- `modules/certification-compliance/escalation.test.ts` (new) — 3 tests:
  notifies the escalated-to user, falls back to the campaign creator when
  there's no business owner, notifies nothing when there's nothing
  overdue.
- `npm run typecheck` / `npm run lint` — clean, including across the two
  new Risk→Operations and Integration→Operations circular module
  references (both already-established patterns this session, per the
  `COMPLIANCE-P0-09` audit entry's precedent).
- `npx vitest run` — 214/214 passing (up from 207).
- `npm run build` (with `.next` deleted first) — clean; confirmed
  `/integrations/jobs` compiled.
- `grep -rl SUPABASE_SERVICE_ROLE_KEY .next/static` — no match (exit 1).

**Published this session:** none new from Operations itself — `notify()`
was already published; the new call sites live in the producing modules'
own files. `notifyForFinding()` is a newly-exported (for testability)
helper in `modules/risk/findings.ts`.

---

## 2026-09-16 — pagination pass (QA-P0-04.3 follow-up, user-prioritized "what's left before launch")

Capped 1 previously-unbounded query with the new shared
`DEFAULT_LIST_LIMIT` (`lib/shared/pagination.ts`, 200): `savedReports.ts`'s
`listSavedReportDefinitions()`. `audit.ts`'s `listAuditLogs()` and
`notifications.ts`'s `listNotifications()`/its own `.limit(100)` were
already real/bounded before this pass (QA's original finding excluded
them) and were the precedent this pass's shared constant follows.

---

## 2026-09-16 — OPERATIONS-P0-02.1 email channel resolved (Resend)

Previously `Partial`: the backlog explicitly forbade adding a new email
infrastructure dependency without asking. User picked Resend as part of
the same "what's left before launch" prioritization pass (after the
pagination pass, §above).

**Built:**
- `lib/db/env.ts` — `getResendApiKey()`/`getResendFromEmail()`, both
  deliberately optional (same shape as `getPlatformOpenAiApiKey()`): a
  deployment with neither set stays in-app-only, no crash, no error.
- `modules/operations/email.ts` — `sendNotificationEmail(event)`,
  internal-only (never exported via `service.ts`; `notify()` is the only
  caller). Calls Resend's REST API directly via `fetch()` (no new npm
  dependency, matching this codebase's minimal-dependency ethos — same
  choice already made for OpenAI/Gemini). Never throws (mirrors
  `writeAudit()`/`notify()`'s own discipline). Recipient resolution:
  `event.userId` set → that one user; unset → every active
  `tenant_memberships` row for the tenant (the same broadcast semantics
  the in-app channel already uses), each filtered by their
  `notification_preferences.email_enabled` (defaults to on when no row
  exists, per OPERATIONS-P0-05.1's own documented default). Since every
  P0 notification type is mandatory in this build, `email_enabled` can
  never actually be set to `false` via `setNotificationPreference()`
  today — so in practice every recipient always gets the email — but the
  real preference row is still read rather than hard-coded, so this stays
  correct once a non-mandatory (P1) type exists.
- `notifications.ts`'s `notify()` now calls `sendNotificationEmail(event)`
  after the in-app insert. Deliberately NOT wrapped in `next/server`'s
  `after()` — `notify()`'s call graph includes deep service-layer chains
  outside any request scope (e.g. `evaluateAgentRisk() →
  createOrUpdateFinding() → notifyForFinding() → notify()`), and `after()`
  throws when called outside an active request. Awaited inline instead;
  the added latency (a single Resend call, or `Promise.all()`'d for a
  broadcast) was judged an acceptable trade-off against the real risk of
  a genuinely fire-and-forget promise getting cut off mid-flight in a
  serverless invocation before delivery completes.
- `.env.local.example` documents `RESEND_API_KEY`/`RESEND_FROM_EMAIL`.
- `/settings/notifications`'s existing copy ("Email: On (mandatory)")
  already accurately described this intended behavior — updated its code
  comment only, no UI change needed.

**Verification:**
- New `modules/operations/email.test.ts` (6 tests): silent no-op when
  unconfigured; targeted-user send with the exact Resend request body
  asserted; tenant-wide broadcast to every active member; a recipient
  with `email_enabled: false` excluded; a non-OK Resend response and a
  rejected `fetch()` both resolve without throwing.
- `npm run typecheck` clean, `npm run lint` clean, `npx vitest run`
  232/232 (up from 226), `npm run build` (with `.next` deleted first)
  clean, `grep -rl SUPABASE_SERVICE_ROLE_KEY .next/static` no match.

Progress Tracker: OPERATIONS-P0-02.1 moves from `Partial` to `Done`.
OPERATIONS-P0-02.2's own text updated to point at this resolution rather
than the old "enqueue" language.

## 2026-09-16 — OPERATIONS-P0-07: real PDF renderer for the Governance Evidence Pack

**User decision (bucket B, "continue uninterrupted" pass):** "Add pdf-lib
(Recommended)" — a new npm dependency, explicitly approved rather than
building a hand-rolled PDF writer or continuing to defer the format.

**Built:**
- `pdf-lib` added to `package.json`/`package-lock.json` (5 packages
  total including its own small dependency tree — `@pdf-lib/standard-
  fonts`, `@pdf-lib/upng`, `pako`, etc.).
- `modules/operations/evidencePackPdf.ts` (new) — `renderEvidencePackPdf(pack):
  Promise<Uint8Array>`. Renders one section per `GovernanceEvidencePack`
  category (identity, effective access & policy, SHOULD/CAN/DID, risk
  findings, certification decisions, attestations, control mappings,
  remediation, posture) as a human-readable summary line per record —
  deliberately not a raw-field dump (the JSON export already serves that
  need); paginates automatically via a small `PageWriter` helper when a
  page fills up, and strips characters outside `StandardFonts.Helvetica`'s
  WinAnsi range (free-text justification/reason fields could otherwise
  throw and abort the whole export).
- `modules/operations/evidencePackExport.ts` — `exportGovernanceEvidencePack()`
  gains a `"pdf"` branch (`contentType: "application/pdf"`), calling the
  new renderer. `contentHash` is still computed once, over the pack's
  canonical JSON, regardless of output format — a JSON, CSV and PDF
  export of the same pack now all share the same hash, extending the
  existing JSON/CSV invariant to the new format rather than special-casing
  it.
- `lib/shared/types/operations.ts` — `EvidencePackFormat` gains `"pdf"`;
  `EvidencePackExportResult.content` widened to `string | Uint8Array`
  (PDF bytes vs. JSON/CSV text).
- `modules/operations/campaignExport.ts` — `exportCampaignEvidencePackage()`'s
  (COMPLIANCE-P0-06, a distinct campaign-scoped export, not this story's
  agent-scoped pack) `format` parameter narrowed to `Exclude<EvidencePackFormat,
  "pdf">`, since widening `EvidencePackFormat` would otherwise let a
  future caller silently pass `"pdf"` into a function with no PDF branch
  — it would fall through to the JSON branch while still claiming a
  `.pdf` filename and the JSON content type. No renderer built for that
  shape in this pass; out of this story's scope.
- `app/api/v1/compliance/agents/[id]/evidence-pack/route.ts` — accepts
  `?format=pdf`, returns the PDF bytes as the response body (`Buffer.from()`
  wrapping the `Uint8Array` for `NextResponse`'s `BodyInit` typing) with
  `Content-Type: application/pdf` and a `Content-Disposition: attachment`
  header, same pattern the existing `csv` branch already used.
- `app/api/v1/compliance/campaigns/[id]/export/route.ts` — untouched
  behaviorally; its `"csv" as EvidencePackFormat` cast was replaced with
  a direct `"csv"` literal (now narrower-typed) and its `NextResponse`
  body cast updated for the widened `EvidencePackExportResult.content`
  type, no functional change.

**No UI wiring in this pass:** no page in the repository calls the
evidence-pack export route yet (confirmed via search) — it has been
API-level-only since COMPLIANCE-P0-09/OPERATIONS-P0-07 were built, and
stays that way here; Experience Agent's composition pass is where a
"download PDF/CSV/JSON" control would be added.

**Verification:** `modules/operations/evidencePackExport.test.ts`
extended with 2 new tests (PDF output starts with the `%PDF-` signature
and shares its content hash with the JSON export of the same pack; a
pack with every section empty still renders without throwing). Existing
JSON/CSV tests updated only for the now-widened `content` type (`as
string` casts where the test already knew the format was text).
`modules/operations/campaignExport.test.ts` similarly updated for the
widened type, no behavioral change. Full pipeline: `npm run typecheck`
clean, `npm run lint` clean, `npx vitest run` 260/260 (up from 258), `npm
run build` (with `.next` deleted first) clean, `grep -rl
SUPABASE_SERVICE_ROLE_KEY .next/static` no match. No schema/migration
change.

## 2026-09-19 — OPERATIONS-P0-03.1: the last three search object types

Closed the gap this row had carried since it was first built: "identity"
and "owner" and "entitlement" were three of the nine named search object
types with no tenant-wide list contract to compose. Rather than leave it
recorded-and-blocked indefinitely, published the missing contracts in
their owning modules (`docs/design/identity-agent-backlog-audit.md` and
`docs/design/access-agent-backlog-audit.md`, both dated today) and wired
them in here:

- **`identity`** — `listIdentitiesForTenant()`. Matches on the identity's
  `externalReference` (the service-account email/client ID an
  administrator would actually search for); titled by it, subtitled by
  the owning agent's name, linked to `/agents/{agentId}`.
- **`owner`** — `listOwnersForTenant()`. Matches on the owner's display
  name OR email; titled by display name (falling back to email when unset
  — not every `users` row has one), subtitled by `"{owner type} of {agent
  name}"`, linked to `/agents/{agentId}`.
- **`entitlement`** — `listEntitlementsForTenant()`. Matches on the
  entitlement's own name; titled by it, subtitled by its application,
  linked to `/access` (same as the existing `application` result — no
  entitlement-detail route exists to link to more specifically).

`lib/shared/types/operations.ts`'s `SearchObjectType` gained the three new
literals. No UI change needed at all: `ShellSearchAndNotifications.tsx`
already renders `objectType` generically (`r.objectType.replace(/_/g, "
")` as a badge label), so the three new types render correctly with zero
Experience Agent involvement.

**Verified:** typecheck, lint clean. New `modules/operations/search.test.ts`
coverage (this file previously tested only the pure `maskRiskField()`
helper, never `search()` itself) — 11 tests: empty-query short-circuit,
each new type matches on its intended field (identity by external
reference, owner by name and separately by email, entitlement by name),
owner's email fallback when no display name is set, permission-gating
proven both ways for the two new permission-gated groups (`agent.read`
withholds identity/owner and the dependency isn't even called;
`access.read` withholds entitlement the same way — the story's own
"never enters the returned array, and don't even fetch it" bar), and one
full sweep asserting all nine named object types are returned together.
Full vitest suite 325/325 (was 317). `npm run build` (fresh `.next`)
clean. No schema/migration change.

**Progress Tracker:** OPERATIONS-P0-03.1 moved from `Partial` to `Done` —
all nine named object types are now implemented, each backed by a real
tenant-wide list function.

## 2026-09-19 (later) — OPERATIONS-P0-02.2: the last 3 trigger types wired

All 7 P0 notification types are now wired. The last three
(`certification_due`, `ownership_missing`, `lifecycle_expiry`) were left
unwired at this module's own original pass specifically because each
needed a real product decision the backlog didn't specify — not a code
gap, a decision gap. At the user's explicit direction ("pick reasonable
defaults, document them clearly"), this pass made those three decisions
and wired all three: `certification_due` and `ownership_missing` in
Identity Agent's own files (`modules/agent-identity/lifecycle.ts`/
`owners.ts` — see that module's audit log), `lifecycle_expiry` in Access
Agent's (`modules/access-governance/policies.ts` — see that module's
audit log).

**This module's own contribution: `wasRecentlyNotified()`**
(`modules/operations/notifications.ts`), a small dedup guard for
exactly one of the three — `lifecycle_expiry`, the only one of the
three whose trigger condition is a passively-true state discovered by a
periodic sweep rather than a discrete write event. Reuses the
`notifications` table itself as the "was this already sent" record
(`type` + `referenceId` already uniquely identifies "this condition, for
this row") rather than adding a bespoke dedup column to Access Agent's
own schema for one caller. The other two triggers are wired at genuine
write events and are naturally idempotent without it (see Identity's
audit log) — this helper is available for a future producing module
that finds itself in the same "sweep, not event" shape, not a general
requirement on every `notify()` caller.

**Verified:** typecheck, lint clean. Full vitest suite 342/342 (was
325 before this whole pass — the increase is split across
`modules/agent-identity/lifecycle.test.ts` (+5), `modules/agent-identity/
owners.test.ts` (new, 4), and `modules/access-governance/policies.test.ts`
(new, 8) — this module's own `notifications.ts` change has no dedicated
new test file since `wasRecentlyNotified()` is exercised through its one
real caller's tests, matching this module's existing pattern for thin
query helpers). `npm run build` (fresh `.next`) clean.

**Progress Tracker:** OPERATIONS-P0-02.2 moved from `Partial` to `Done`.

## 2026-09-25 — OPERATIONS-P0-08: runtime and approval notifications (master P0-41)

**What changed.**

- Two new mandatory notification types, `runtime_alert` and
  `approval_required` (`lib/shared/types/operations.ts`), with migration
  `0066_operations_runtime_notification_types.sql`. The migration is
  additive: it widens the type check constraints on `notifications` and
  `notification_preferences` from 0048, removes nothing, and leaves RLS and
  policies unchanged. It also adds the index
  `(tenant_id, type, reference_id, created_at desc)` for the throttle
  lookup. It was applied to the live project.
- The trigger is Runtime Agent's, per this module's rule that producing
  modules call `notify()` at their own event. See
  `modules/runtime-assurance/decisionNotifications.ts` and the Runtime
  audit log. The rules:
  - Only a decision that actually stopped the agent notifies: DENY or
    REQUIRE_APPROVAL *as enforced*.
  - An observe-only decision told the agent to proceed. Notifying on it
    would imply something was blocked or is waiting on a person when
    nothing is (§17.5), so it stays on the Runtime page only.
  - One notification per agent and type per 15 minutes, via the existing
    `wasRecentlyNotified()`. It is called with a fraction of a day; no
    signature change was needed.
- Search now covers Runtime Gateway decisions (`runtime_decision`, only for
  callers with `runtime.read`):
  - Operations' `search()` goes through Runtime's published
    `listRuntimeDecisions(tenantId, { query })`, never the table directly
    (#6).
  - The match runs in the database under RLS against request id, action,
    tool, application, resource and decision code, newest 25.
  - Before it reaches the PostgREST `or()` filter, the term is reduced to
    `[A-Za-z0-9_.:/@-]`, so it cannot change the filter's structure.
    `searchTerm()` has a unit test for this.
- The notification settings page lists the two new types as locked-on,
  with no code change: it renders `MANDATORY_NOTIFICATION_TYPES`.

**Deliberately left out.**

- "Search covers investigations": the investigations record does not exist
  yet (RISK-P0-12, Risk-owned). It will be added to `search()` in that
  story.
- Approval-required notifications go to the whole tenant, like every other
  P0 type. There is no approval queue behind REQUIRE_APPROVAL yet, so the
  notification points to the Runtime page. Routing to approvers only
  belongs with that queue (P1, per master P1 approvals).
- The throttle check and the insert are not atomic. Two denials for the
  same agent in the same instant can both notify. That is a duplicate
  alert, never a missed one, so it was accepted.

**Verified:**

- `decisionNotifications.test.ts` (new): 7 cases, covering the three
  outcome rules, the throttle, no lookups when nothing is raised, never
  throwing, and the unknown-agent fallback.
- `gateway.test.ts`: the notifier is called once per new decision and
  never on a replay; `searchTerm()` sanitising.
- `search.test.ts`: decisions only with `runtime.read`, through Runtime's
  contract.
- E2E `gateway-enforcement.spec.ts`, 4/4 plus setup:
  - With ENFORCE on for E2E Tenant Two only, its DENY raised exactly one
    `runtime_alert`, visible to Tenant Two and not Tenant One.
  - Tenant One's observe-only decision raised none.
  - The enforced decision is found by request id in Tenant Two's search
    and not in Tenant One's.
- Live check: the stored row is `runtime_alert`, broadcast (`user_id`
  null), `reference_type` agent, and holds no key material.
- Full pipeline (§17.8: notifications and a migration): eslint clean,
  vitest 450/450, Playwright **166/166** (7.9 min).

**Progress Tracker:** `Partial`. Search over investigations is waiting on
RISK-P0-11, where the record is created.

**2026-09-25 follow-up:** search now also covers investigations
(RISK-P0-11), through Risk's `listInvestigations({ query })`, matched in
the database by reference or title and only for `risk.read`.
OPERATIONS-P0-08 is `Done`.

---

## 2026-09-25 — Evidence pack PDF wording (with EXPERIENCE-P0-17)

The evidence pack PDF's comparison section now uses the product's
wording: its heading is "Approved (SHOULD) vs Effective Access (CAN) vs
Observed (DID)", and each line leads with its label. It is a text change
only. The pack's data and structure are unchanged, and the operations
unit tests pass. Recorded in full in the Experience audit.

---

## 2026-09-26 — `lifecycle_task` notification type (for IDENTITY-P0-18)

Migration 0085 widens both notification type checks with `lifecycle_task`,
using the additive pattern of 0066. No value was removed. It is added to
the `NotificationType` contract, and it is not mandatory (a preference).
The Identity module sends it to a person's manager when a joiner, mover,
leaver or rehire opens work for them (`humanLifecycleService.ts`). It was
applied live. Nothing else in this module changed.

---

## 2026-10-01 — Cross-module note: two notification types added (billing, privacy)

Platform's migration `0102` widened `notifications_type_check` and
`notification_preferences_type_check` additively with `billing_alert` and
`privacy_deadline`. `NotificationType` and `MANDATORY_NOTIFICATION_TYPES` in
`lib/shared/types/operations.ts` gained both; regulatory deadlines are not
suppressible. They are produced by `modules/billing/webhooks.ts` and
`modules/privacy/service.ts` through the existing `notify()` /
`wasRecentlyNotified()`, addressed to permission holders, not broadcast.
Nothing in Operations' own code changed. This was done under the user's
explicit request. Recorded here per non-negotiable #14.

---

## 2026-10-10 — Object-page CSV export (`/api/v1/exports/:object`)

User requirement: "csv should be allowed to be imported in the ui directly
for each object, page for each object should have an action drop down with
import and export options." This entry is the export half and the import
templates. The import itself (`POST /api/v1/imports`, through the connector
framework, non-negotiable #20) is the Integration Agent's.

**Built:**

- `modules/operations/exportRegistry.ts`: one entry per object list page,
  30 in all. Each entry has a source (a tenant table, or for two computed
  inventories the owning module's published service), its columns (header
  → field, with optional same-tenant id → name lookups), the page's own
  read permission and the audit prefix. `objectActionsFor()` gives each
  page the items of its Actions menu. Importable kinds (identity, account,
  entitlement, access_grant, application) export under the framework's
  `CANONICAL_FIELDS` names, so an exported file imports back unchanged.
  The template header comes from `CANONICAL_FIELDS`.
- `modules/operations/csvWriter.ts`: RFC 4180 quoting with CRLF line ends,
  a UTF-8 BOM, and a formula-injection guard. A text cell that starts with
  `= + - @`, a tab or CR gets a leading `'`. Numbers and booleans are written
  as they are.
- `modules/operations/exports.ts` and `app/api/v1/exports/[object]/route.ts`:
  - The tenant comes from `requirePermission()` only.
  - The caller needs the page's read permission **and** `report.export`, as
    every other export path here does.
  - Reads use the user-scoped client (RLS) plus an explicit `tenant_id`
    filter. Roles also include the built-in (`tenant_id is null`) rows the
    page lists.
  - Rows are range-paged at the database 1,000 at a time and stop at 50,000
    (`X-Export-Row-Cap`). A truncated file says so on its last line.
  - The first page is read before the response starts, so a failing query
    returns an error status, not a cut-off 200.
  - Responses are `Content-Disposition: attachment` with a dated name and
    `Cache-Control: no-store`.
  - Each export writes an audit event `<module>.exported` with the object,
    row count, filters and truncation flag, on success, failure or cancel
    (#11).
  - `?template=1` returns only the canonical header row, and needs only the
    read permission.
- The identity directory views pass their `status` filter through, checked
  against an allow-list. Other page filters are not applied (the export is
  the whole list).
- The audit page's old "Export CSV" link (to `/api/v1/audit/export`) is
  replaced by the menu. That route is kept for existing callers.

**Not exportable (no menu):**

- `/settings/users`: the directory is served only through a service-role
  RPC, and this export never uses the service role.
- Review queues and derived views: `/agents/discovery`, `/agents/duplicates`,
  `/integrations/correlations`, `/risk/rogue` (findings cover it),
  `/access/catalog`.
- `/integrations/connectors`, which is the product catalog, not tenant
  records.
- Dashboards and settings pages.

**Verified:**

- `npx vitest run modules/ui modules/operations lib tests/architecture app`:
  287/287. New tests: csvWriter 7, exportRegistry 13, importCsv 8,
  ObjectActionsMenu 2.
- eslint clean on every changed file.
- `tsc --noEmit` is clean except the `@/assets/*.png` declarations, which
  need the build-generated `next-env.d.ts` that this worktree lacks.
- No migration. No database access.

### 2026-10-10 — Import menu items need the page's manage permission

- `objectActionsFor()` offers **Import CSV…** only to a viewer who has both:
  - `integration.execute`;
  - the permission that manages the page's records
    (`IMPORT_MANAGE_PERMISSIONS`: `identity.manage` or `access.manage`).

  This matches the import endpoints, which now check both. An import adds
  and updates the page's records.
- Each item carries `scope`, the page's export key, so a new identity takes
  that page's type.
- `exportRegistry.test.ts` was updated; the operations suite is green within
  the 617-test run recorded in the Integration log.

### 2026-10-10 — Record provenance columns (Foundation migration 0115, owner request)

Foundation's migration 0115 added `created_at`, `updated_at`, `created_by`
and `updated_by` (where missing) and the `record_provenance` trigger to this
module's object tables: `reports`, `notification_preferences`. Additive; no service changed. The rule is
CLAUDE.md §19.10; the mechanism and its verification are in the Foundation
log, the page work in the Experience log. A new object table of this module
follows the same pattern and joins `lib/provenance/tables.ts`.

### 2026-10-11 — Notification type `fulfilment_task` (added by the Access Agent, ACCESS-P0-29)

Migration 0122 adds `fulfilment_task` to the `notifications` and
`notification_preferences` type checks, additively (the 0085/0102 pattern),
and to `NotificationType`. It is sent through `notify()` when a fulfilment
task opens, and again once a day while it is overdue. It is not mandatory,
so members can turn it off.

### 2026-10-11 — Members on the Users page's Actions menu (for FOUNDATION-P0-32)

- **New export entry `members`.** It needs `users.view`; its source is the
  service `members`, Foundation's directory through `listUsers`, page by
  page up to the export cap.
- **Columns.** The columns use the canonical names (`externalId`, `email`,
  `displayName`, `roles`), so an exported file imports back unchanged.
- **Import.** `importKind: "member"` puts "Import CSV…" on the Users page
  for whoever has `users.invite` and `integration.execute`.

**Verified.** The export-registry unit tests (canonical columns; every
importable kind on some page) and the bulk-invitations E2E.

### 2026-10-14 — OPERATIONS-P0-11 (runtime part): the shared rule runtime (D12)

Decision D12 (approved 2026-10-12) puts one rule runtime in Operations for
every module's rule tables. This is its code half, in `modules/operations/rules`:

- **`expression.ts`, the condition language of design §5.2.1.** It parses and
  evaluates `and`, `or`, `not`, `exists`, `changed`, the comparisons
  `= != ≠ < > <= >= in matches was`, lists, and references under `identity`,
  `old`, `new`, `manager`, `owner`, `sponsor`, `organization`, `source`,
  `application`, `entitlement` and `event`.
  - Code evaluates it; no model or SQL is involved (#9, #19).
  - It fails closed: a missing value makes every comparison false, except
    `exists` and `!=`.
  - It reads own properties only, so no prototype members. Text compares
    without case.
  - Input is bounded: 4,000 characters, a nesting depth of 32, and patterns of
    at most 200 characters with no nested repeats.
  - `validateCondition` rejects an attribute the organization has not defined.
- **`runtime.ts`, rule evaluation.** A rule has a trigger, scope, condition,
  effects, mode (enforce or report-only), priority, version and status, and
  every effect comes from the effect catalogue. `evaluateRules` works like
  this:
  - It runs the published rules for one event in priority order.
  - A later rule sees the attributes an earlier *enforced* rule set; a
    report-only rule changes nothing.
  - A rule that cannot be evaluated becomes an error entry with no effects.
  - A granting effect becomes a request unless the rule was approved under
    four-eyes (#15).
  - It returns run-log entries holding the rule version, the outcome and the
    planned effects.
- **`runtime.ts`, validation and simulation.**
  - `validateRule` checks the trigger, the condition, the effect parameters
    and the attributes.
  - `simulateRules` runs drafts as if enforced and lists who gains, loses or
    changes what, leaving out changes that set a value it already has.
  - It holds the run when the share of identities affected is above the
    mass-change guard.
- **Pure.** There is no I/O or clock. The owning module carries out the
  planned effects through its own governed paths and stores the run log with
  its own timestamps.

**Verified.** `npx vitest run modules/operations/rules`: 2 files, 25 tests
passed. `npm run typecheck` is clean, and eslint is clean on the new files.

**Left out.**
- *Storing the run log.* It needs a table, and the database tool was not
  available in this session.
- *The run-log page.*
- *Computed values with the connector mapping templates.* Effect values are
  literals or references for now.
- *Wiring into the owners' rule tables.* That is IDENTITY-P0-18 (finish),
  IDENTITY-P0-21 and ACCESS-P0-33.

The row is Partial in the live phase doc.

### 2026-10-14 — OPERATIONS-P0-11 (runtime part) done: the run log is stored

- **Migration 0167 `rule_runs`:** the automation run log for every module's
  rule table. It records the rule and version, the subject, the trigger, the
  mode, the outcome (`applied`, `reported`, `not_matched`, `out_of_scope`,
  `skipped` or `error`), the planned effects and a detail. Members read it;
  the owning module writes it through the service role. An update trigger
  refuses any change, and members cannot insert or delete.
- **`modules/operations/rules/runLog.ts`:**
  - `recordRuleRuns` throws on failure, so a rule's effect is never left
    unlogged silently;
  - `listRuleRuns` filters by tenant and returns nothing for a malformed id.
- **Templates.** The runtime gained template values
  (`{ template: "{identity.firstName} {identity.lastName}" }`), and
  `validateRule` and `ruleReferences` check and list the references inside
  them.
- **Contract.** The runtime, the condition language and the run log are
  exported from `modules/operations/service.ts`.
- **First user:** Identity's attribute rules (IDENTITY-P0-21). The rule page
  shows each rule's recent runs.

### 2026-10-14 — The rule runtime's second user: classification rules

Additive changes made for Access's classification rules (ACCESS-P0-33 part 2):

- **`sameRuleDefinition(a, b)`** in `modules/operations/rules/runtime.ts`:
  compares two rule definitions as canonical JSON (keys sorted), so "nothing
  to publish" does not depend on the key order the database returns.
- **`RuleTable`** in `runLog.ts` now also accepts
  `entitlement_classification_rules`, matching `rule_runs`' widened check in
  migration 0170 (Access's migration).

Verified with the Access work: the Operations rule tests still pass inside
`npx vitest run modules tests/architecture lib`, and so do the run-log rows
for classification rules in `classification-rules.spec.ts`.

## 2026-10-14 — Two control-evidence reports (COMPLIANCE-P0-14 part 2)

Report types `revocation_closure` (Compliance's `listRevocations`) and
`leaver_removal_sla` (Access's `leaverRemovalTasks`, 90 days, with the
person's name from Identity) join the registry: the type, the three lists
of valid types (page, JSON and CSV routes) and the Reports page. Same
live-computation model and per-row drill-through as the others. Verified
by the E2E named in the Compliance audit log, same date.

## 2026-10-15 — Audit Trail shows attribute-level changes (FOUNDATION-P0-33)

The Audit Trail (`/audit`) shows, under an event's action, a folded
"N changes" list read from `metadata.changes` (`readFieldChanges`, which
drops malformed entries): each field with old → new, or why its values are
not shown. No new controls beyond the fold. Details and verification are in
the Foundation audit log's entry of the same date.

## 2026-10-20 — The organization's own mail server (owner test feedback item 14)

Owner request: "Define a new admin menu under Org settings for SMTP setup,
keep generic configs."

Built:
- **Migration 0208** (applied to the project and read back: RLS on, no
  client policy, `record_provenance` trigger): `tenant_smtp_settings`, one
  row per organization: host, port, security (`ssl` or `starttls`; plain
  SMTP is refused so a password never crosses the network in the clear),
  user name, encrypted password, From address and name, on/off, and the
  last test's time, result and error. Service role only, like
  `integration_credentials` (§14); on the provenance list (§19.10), shown
  on the page from the service because `getRecordProvenance` reads under
  RLS.
- **`modules/operations/smtpSettings.ts`**: get (password never returned,
  only whether one is stored), save (encrypts with `encryptSecret`; a
  removed user name drops the password; a change clears the last test),
  remove, and send a test to the signed-in administrator, recording the
  result. Every one is audited (`smtp_settings.created/updated/removed/
  tested`), never with the password; the test's recipient is typed text.
  Rules in `smtpRules.ts` (host name, port with SSL 465 / STARTTLS 587
  defaults, password needed for a new user name, From address, From name
  stripped of quotes, angle brackets and line breaks).
- **`email.ts`**: one channel per send, resolved once per notification: the
  organization's server when set and on, else Resend as before.
  `sendTenantEmail` is published and now also sends Foundation's invitation
  e-mail (`lib/users/users.ts`), which no longer calls Resend itself; its
  entry left the outbound allowlist of the connector-boundary test.
- **Page** `/settings/email`, Administration › Organization Settings ›
  Email (SMTP), gated by `notification.manage` (the Notifications page's
  permission): one form with Save; Send test e-mail and Remove server once
  saved. Help guide (Notifications article), knowledge base, roadmap.
- The SMTP send itself is the Integration module's new `smtp` driver
  (non-negotiable #20); see the Integration audit log, same date.

Verified: `npm run typecheck` (only the known missing-asset image errors of
`app/welcome`); eslint on the changed files; `npx vitest run modules/operations
lib/provenance tests/architecture modules/ui lib/users app/actions` — 33
files, 261 tests passed, including new `smtpRules.test.ts` and three new
`email.test.ts` cases (SMTP chosen over Resend, a failed SMTP send is "not
sent", nothing configured is "not sent"). Isolation: `tests/operations/
smtp-settings-isolation.sql` run on the project, rolled back: a member of
the organization that owns the row sees 0 rows. Advisors: only the expected
"RLS enabled, no policy" notice, as for the other secret tables.

Not verified here: a real send through GoDaddy. This container cannot open
SMTP connections (port 465 timed out), and the password can only be stored
encrypted by the running app, so the owner saves the settings on the page
and uses Send test e-mail.

## 2026-10-20 — Email (SMTP): provider presets (owner request)

Owner request: "give some popular options here as dropdown to start with
like GoDaddy, GMail, MS Exchange, ReSend etc". `SMTP_PRESETS` in
`modules/operations/smtpRules.ts` lists GoDaddy (Workspace Email), Gmail /
Google Workspace, Microsoft 365 / Exchange Online, Outlook.com, Resend,
SendGrid, Mailgun and Zoho Mail with each one's server, security and port
(and the fixed user name for Resend and SendGrid). The page's new Provider
select fills those fields (all stay editable), shows one line of advice
where a provider needs it (app password, API key), and opens on the
provider matching a saved server (`presetForHost`), or "Other". Nothing new
is stored. The help guide names the providers except Resend, since its
content test keeps WonderID's own vendors out of customer text. Verified: `npx vitest run modules/operations/smtpRules.test.ts`
(10 passed: every preset passes `checkSmtpSettings`; host matching), eslint
on the changed files, typecheck clean apart from the known `app/welcome`
image errors.

## 2026-10-21 — Per-person limit on CSV exports

`GET /api/v1/exports/:object` calls `limitMember("member:export", …)` after
its permission checks: 30 exports an hour per person, then 429 with
`Retry-After`. Part of the AI reverse-engineering hardening; detail in the
Foundation audit log, same date.

## 2026-10-21 — `listObjectHistory()`: an object's audit events with actor names

For the identity page's Audit history tab (owner feedback, 21 Oct; detail in
the Identity audit log). It wraps `listObjectActivity()` (as the user, under
RLS, tenant-filtered, `audit_logs_tenant_object_idx`) and names the user
actors those events carry, from the global users table, names only (the
record-provenance pattern). No new writer; `writeAudit()` stays the only one.

## 2026-12-24 — Notification settings say when email isn't set up

Gap review (24 Dec): production has no `RESEND_API_KEY` and no organization
has its own mail server, so notifications and invitations stay in the app,
while Organization Settings › Notifications showed "Email: On (mandatory)".
New `emailDeliveryConfigured(tenantId)` (`modules/operations/email.ts`,
exported from `service.ts`) reports whether either channel exists, using the
same `resolveChannel()` the senders use; it never throws and counts an
unreadable setting as not set up. The Notifications page reads it beside the
preferences (one `Promise.all`) and shows Email as "Not set up", with one
line linking to Email (SMTP), when there is no channel. Help guide updated.
Invitations already reported "No email was sent" honestly (unchanged).
Sending itself starts once the owner saves the provider key and sender in
Vercel; no code change needed for that. Verified: `npx vitest run
modules/operations/email.test.ts modules/ui/help` (3 files, 30 passed),
eslint on changed files clean, typecheck clean apart from the known
`app/welcome` image errors.

## 2026-12-24 — WonderID's own mail server, set in the vendor console

Owner: "use godaddy email", then "smtp config should be in platform admin
page". New `platform_smtp_settings` (migration `0218`, one row, no
tenant_id, RLS on with no client policy, provenance trigger, in
`PROVENANCE_TABLES`), owned by Operations. `modules/operations/platformSmtp.ts`
reads, saves (password via `encryptSecret`, kept when left blank), removes
and tests it; every change goes to the platform audit log (no password).
`resolvePlatformSmtp()` uses the console's row, else the `PLATFORM_SMTP_*`
variables (`lib/db/env.ts`), else nothing. E-mail order is now: the
organization's server, then WonderID's server, then Resend.
`sendPlatformEmail({ to, subject, text })` sends WonderID's own messages
(for the sign-up e-mail hook) and never uses an organization's server.
Vendor console page `/platform-admin/email` reuses the organization form
(`SmtpSettingsForm`, now taking `actions` and `switchLabel`); actions in
`app/actions/platformSmtp.ts` call `requirePlatformAdmin()`. The
organization Email (SMTP) page says "no e-mail is sent" when neither server
exists. `platform-admin/service` now exports `writePlatformAudit`.
Verified: vitest on modules/operations, app/actions/platformSmtp,
app/actions/smtp, lib/provenance, tests/architecture and the email settings
page (18 files, 132 passed, including denied-user tests), eslint clean,
typecheck clean apart from the known `app/welcome` image errors. Migration
not yet applied: waiting for the owner's go-ahead (single database, so it
reaches production).

## 2026-12-24 — Crash alerts by email (ticket HUB-03)

Owner request (via the WonderApps project): free crash alerts by email, no
paid service, no repeat emails for the same crash, no customer data in the
email. Before this WonderID had no error reporting beyond `console.error`
and the customer error screen.

- `instrumentation.ts` (new, repository root): Next's `onRequestError`
  passes every server crash (page, route handler, server action, proxy) to
  `reportCrash()`. Browser-side errors are not covered.
- `modules/operations/crashAlerts.ts`: production only (`VERCEL_ENV`),
  skips deliberate 4xx `ApiError`s. A crash's fingerprint is a SHA-256 of
  its type, its message with ids, emails, numbers and quoted values removed,
  and the first stack frame, so one bug on many records or routes is one
  crash. Emails every `platform_admins` member through `sendPlatformEmail`,
  at most once per fingerprint per 24 hours. The email holds the error type,
  route pattern, file and line, digest, commit, time and count; never the
  message, real path, host, headers, body or tenant.
- `platform_crash_alerts` + `claim_crash_alert()` (migration `0220`, no
  tenant_id, vendor operational record, RLS on with no client policy,
  execute for service_role only): one atomic upsert decides whether to send,
  so two servers crashing together send one email. Until the migration is
  applied, or whenever the database is unreachable, an in-memory record per
  server instance does the same job.

Verified: `npx vitest run modules/operations/crashAlerts.test.ts` (11
passed), eslint clean on changed files, typecheck clean apart from the known
`app/welcome` image errors, `next build` passes, and a throwaway crashing
route under `next dev` with `VERCEL_ENV=production` reached `reportCrash()`
and was deduplicated on the second request (route removed). Not done: a live
email, which needs a mailbox saved on Platform admin › Email. Migration
`0220` (first numbered 0219; renumbered on 2026-12-25 because main took 0219 for `0219_platform_organization_purge`) applied 2026-12-24 with the owner's OK (version 20261224160331): RLS
on, execute for service_role only (anon and authenticated refused); the only
advisor note is the expected INFO "RLS enabled, no policy".

## 2026-12-24 — Failure alerts for scheduled jobs (ticket ID-23)

Owner request (medium-priority tickets, via the WonderApps project): nobody
was told when a nightly job or a connector sync failed. Builds on the crash
alerts above.

- `reportJobFailures(job, counts)` in `modules/operations/crashAlerts.ts`:
  production only; emails the platform administrators at most once per job
  per day while it keeps failing, reusing `claim_crash_alert()` (fingerprint
  of the job name, `error_name` "JobFailure"), so no new migration. The email
  holds the job name and failure counts only, never a tenant, connection,
  record or message.
- Every cron route calls it with its own failure counts: connector-syncs
  (syncs that could not start, syncs that finished failed), identity-lifecycle
  (leavers not processed), access-governance (ledger refresh failures),
  compliance-escalate-overdue and access-exception-expiry-reminders
  (organizations not swept; the compliance job also counts repeating
  campaigns not launched), privacy (organizations not processed, failed
  traffic purge). A job that throws is still reported by `reportCrash()`,
  whose subject now reads "WonderID job failed: <job>" for `/api/cron/*`.
- Integration change, recorded in its audit log: `ScheduledRunSummary` gains
  `syncsFailed`.

Verified: `npx vitest run modules/operations app/api/cron modules/integrations
tests/architecture` (64 files, 829 passed, including 7 new job-alert tests
and 4 new cron route tests, one refusing a caller without the cron secret),
eslint clean, typecheck clean apart from the known `app/welcome` image
errors. Not done: a live email (needs the Platform admin › Email mailbox).

## 2026-12-25 — Test e-mail goes to an address you type

Owner asked for a test button where he can enter his own address. Both mail
server forms (organization Email (SMTP) and Platform admin › Email) now have
"Send test to"; blank means the signed-in person's own address, as before.
`smtpTestRecipient()` (`smtpRules.ts`, pure) validates it, rejecting
anything that is not one address (no header injection). Verified: vitest on
modules/operations, app/actions and the email settings page (130 passed),
eslint clean, typecheck clean apart from the known `app/welcome` images.

## 2026-12-26 — The branding logo in every email (ID-33)

Owner decision (via WonderApps, 26 Dec, "yes" to "Put the logo in WonderID's
emails?"). Reconciled with the 25 Dec no-"Show images" rule by carrying the
logo inside the message: `deliver()` (`modules/operations/email.ts`) now adds
an HTML part (`brandedHtml()`: escaped text, line breaks, https links, the
logo on top) with the logo as an inline attachment referenced by
`cid:brand-logo` — nodemailer `attachments` (multipart/related, checked by
building a message) and Resend `attachments[].content_id`. The logo is the
uploaded Branding logo (`platform_brand_assets`), else a 3.5 KB built-in copy
(`emailLogo.generated.ts`, 307×64, 64 colours). The plain-text part is
unchanged. `SmtpMessage` (Integration's smtp driver) gains optional `html`
and `inline` — additive. `tests/architecture/email-plain-text.test.ts` now
allows HTML but fails on any image not by `cid:` or any remote resource.

Verified: `npx vitest run modules/operations tests/architecture
modules/integrations/framework` 35 files, 591 tests pass; typecheck and
eslint clean.

## 2026-12-26 — Built-in e-mail logo under 3 KB

Gmail shows an attachment paperclip for larger inline pictures (WonderApps
review). The built-in logo was 307 x 64, 3,587 bytes. Now 288 x 60, 32
colours, 2,646 bytes, shown at 144 x 30 (`LOGO_HEIGHT` 30). New test in
`emailBrand.test.ts` keeps it under 3 KB. An uploaded logo (Platform Admin ›
Branding) is sent as uploaded; none is uploaded today. Verified:
`npx vitest run modules/operations lib/auth app/api/auth
tests/architecture/email-plain-text.test.ts` 186/186, eslint clean. Account
email hook covers sign-up, recovery, email change, invite, magic link, OTP,
reauthentication and security notices; it stays off until a mailbox is saved.

## 2026-12-27 — Alerts follow the WonderApps portal's Emails menu

Owner request (relayed from the WonderApps project): one menu listing every
email the apps send him, where changing the address changes the recipient.
`modules/operations/portalEmails.ts`: `EMAIL_CATALOGUE` (crash alert, job
failure; account emails and organization notifications as `fixed`), published
daily by `/api/cron/portal-emails` (05:15 UTC) to
`https://wonderapps.biz/api/app-emails` with `Bearer PORTAL_EMAIL_KEY`. Before
each crash or job-failure alert, `portalRecipients()` posts `{"send":id}` and
sends to exactly the answer; `[]` means switched off. No key, an error, a
malformed answer or no answer within 4 s: the platform administrators, as
before. Only those two platform alerts use it; account emails and
organization notifications never ask the portal, and the portal never
decides who is a platform administrator. `connector-boundary.test.ts`
allowlist gains `portalEmails.ts` (owner's own portal, his request). No schema
change. Today no email is delivered at all (no mailbox on Platform admin ›
Email), so this changes nothing visible until one is saved.

Verified: `npx vitest run modules/operations/portalEmails.test.ts
modules/operations/crashAlerts.test.ts app/api/cron/portal-emails
tests/architecture/connector-boundary.test.ts` 36/36; eslint clean;
typecheck clean apart from 14 errors already on main (welcome page images).

## 2026-12-28 — Portal email list: the mail server test

The first daily list reached the WonderApps portal at 06:08:46 UTC on
28 Dec (Hobby crons can run well after their minute). The list now also has
`test-email` ("WonderID test e-mail", Platform admin › Email or Settings ›
Email, on demand), fixed to the typed or signed-in address. Verified:
`npx vitest run modules/operations/portalEmails.test.ts` passes; eslint clean.

## 2026-12-28 — No portal "send" call while no mail server is set up

WonderApps chose this. A crash or job-failure alert now checks
`platformEmailConfigured()` (new in `email.ts`) before it asks the portal.
With no mail channel it logs "not sent: no mail server set up" and stops, so the
portal no longer counts emails that can't go out. This happened on 28 Dec
06:29 UTC. A real delivery failure after a send call still counts on the
portal's side, and WonderID's log records it. Tests are in `crashAlerts.test.ts`
(no channel means no ask and no send; with a channel, one ask and one send).
`npx vitest run modules/operations`: 14 files, 139 tests pass.

## 2026-12-28 — "Send a test alert" on Platform admin › Email

Owner request (via WonderApps): the 28 Dec job-failure alert was dropped
because no mail server was saved, so he asked for it to be tried again. The job
has since been fixed (PR 362), so it won't fail on its own. `sendTestAlert()` in
`crashAlerts.ts` uses the real route: a mail-server check, then
`portalRecipients("job-failure")`, then `sendPlatformEmail`. Its subject starts
"[Test]" and its body says nothing failed. It is not recorded as a crash. A
folded "Alerts" section on the page (shown once a server is saved) has one
button. `sendTestAlertAction` requires a platform admin and writes
`platform_alert.tested` to the platform audit log. Tests in `crashAlerts.test.ts`
and `app/actions/platformSmtp.test.ts` cover denied and allowed, sent, and each
reason for not sending. `npx vitest run app/actions/platformSmtp.test.ts
modules/operations`: 15 files, 149 tests pass. eslint is clean.
