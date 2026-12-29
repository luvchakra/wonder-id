# WonderID (WonderAgent lineage) — Module Ownership Map

> **2026-09-26 — WonderID.** Ownership is unchanged by the WonderID adoption: every
> WonderID capability is owned by the existing module that owns its domain (see
> `CLAUDE.md` §2 and `docs/plan/WONDERID-ROADMAP.md`). New tables are added to the
> list below by the story that creates them, in the same commit.

This is the authoritative map of who owns what. Before creating a table, route,
service, API contract or shared type, check here first — if it already exists (or is
listed as belonging to another module), consume it instead of duplicating it. If you
believe something is missing, propose the addition in your audit log rather than
silently creating it if it would live in a shared/foundation location.

Legend: **FA**=Foundation Agent, **IA**=Identity Agent, **INT**=Integration Agent,
**AA**=Access Agent, **RA**=Runtime Agent, **RiskA**=Risk Agent,
**CA**=Compliance Agent, **EA**=Experience Agent, **PA**=Platform Agent,
**OA**=Operations Agent, **QA**=QA Agent.

## 1. Database tables

**Record provenance (0115, 2026-10-10, owner decision; CLAUDE.md §19.10).**
Every object table below carries `created_at`, `updated_at`, `created_by` and
`updated_by`, filled by Foundation's `record_provenance` trigger from
`current_actor_id()`. The mechanism (functions, header, `lib/provenance`,
`modules/ui/RecordProvenance`) is Foundation-owned; the columns are additive
on each module's tables, and each module's object pages show them. A new
object table adds the same columns and trigger in its own migration and joins
`lib/provenance/tables.ts`. Append-only, event, run and snapshot tables are
excluded (list in the migration's header).

| Table | Owner | Notes |
|---|---|---|
| `tenants` | FA | Core tenant record. Slug is the tenant's address: policy-checked, immutable; `suspended_at`/`suspension_reason` (FOUNDATION-P0-22, 0095) |
| `tenant_domains` | FA | Hostnames a tenant is reached at: PLATFORM_SUBDOMAIN (label under `BASE_APP_HOST`, created by trigger) or CUSTOM_DOMAIN (verification P1). Select-only RLS; `resolve_tenant_host()` is the one public lookup (FOUNDATION-P0-22, 0095) |
| `tenant_settings` | FA | Per-tenant configuration |
| `users` | FA | Maps to Supabase Auth users |
| `member_sources` | FA | Where each new member came from (ID-55, 0229): one row per account, written once by the service, no tenant_id, no client access. Read by the portal only through `wonderapps_dashboard.new_members_by_source` (with `wonderapps_dashboard.excluded_accounts`) |
| `wonderapps_dashboard.own_addresses`, `wonderapps_dashboard.left_out` | FA | Who the WonderApps portal never counts (0232): own-address patterns (live only, no grant) and the view of people, membership rows and organizations left out, read by the shared WonderApps script that narrows the portal role's `wonderapps_dashboard_read` policies |
| `wonderapps_dashboard.users_list` | FA | The WonderApps portal's users list (0235): one row per sign-in account it counts (left_out rule), with name, email, times, sign-in method, source, plan, status and a flat `details` object of labels and counts. No secrets, IPs, devices or written content. SELECT only for the portal role |
| `tenant_memberships` | FA | User ↔ tenant, source of tenant context. Lifecycle (FOUNDATION-P0-23, 0096): invited, active, suspended, deactivated, removed; who changed it, when and why; invitation, account type, sign-in method. No self status change; last Tenant Administrator guarded in the database |
| `roles` | FA | Customer RBAC roles. System roles (tenant_id null) are protected in the database and change only by migration; custom roles (FOUNDATION-P0-25, 0098) are tenant-owned, with display name, status (inactive grants nothing), creator and copy source; never assigned outside their tenant |
| `permissions` | FA | Granular permission strings (e.g. `agent.read`), the stable ids. Catalogued (FOUNDATION-P0-24, 0097): resource, action, module, label and sensitivity are required; only migrations add keys |
| `role_permissions` | FA | Role ↔ permission |
| `user_roles` | FA | User ↔ role (scoped to tenant). `granted_by` (0096), never the user themselves; removing the last Tenant Administrator role is refused in the database. Terms (0100): scope (tenant, environment, application, agent), starts_at/expires_at, requires_mfa; a Tenant Administrator assignment stays unconditional |
| `groups` | FA | Tenant-owned groups of people (FOUNDATION-P0-26, 0099): name unique per tenant (case-insensitive), description, status. RLS select for the tenant's members; writes by the service only |
| `group_members` | FA | Group ↔ member (0099). Composite foreign keys keep the group and the member in the same tenant; nobody is recorded as adding themselves |
| `group_roles` | FA | Group ↔ role (0099): a system role or the tenant's own custom role (trigger); never granted by a member of the group (trigger, 42501). `getTenantContext()` combines these with direct roles on every request |
| `authorization_policies` | FA | Explicit tenant authorization policies (FOUNDATION-P0-19, 0100): DENY or REQUIRE_APPROVAL for permission keys or `prefix.*`, scoped to the tenant, environments, applications or agents, with exempt roles. Never covers `tenant.security.manage` (check constraint). RLS select for members; writes by the service with `tenant.security.manage`. Read on every request by `getTenantContext()` |
| `sso_connections` | FA | SAML/OIDC IdP configuration per tenant |
| `audit_logs` | FA (write primitive) / OA (read, presentation, search) | Foundation owns the schema and the `writeAudit()` utility every module calls; Operations owns audit views, evidence export and search over it. No module writes to this table by hand — always through the shared utility. Since 0104 (FOUNDATION-P0-29) append-only for every role and hash-chained per tenant (`chain_seq`, `prev_hash`, `row_hash`; `verify_audit_chain()`); rows leave only via `purge_audit_logs()` |
| `audit_log_purges` | FA | Checkpoints where a tenant's audit chain resumes after a retention purge (0104) |
| `agents` | IA | Canonical AI agent identity |
| `agent_identities` | IA | Correlation to IAM/service-account/workload identities |
| `agent_owners` | IA | Business/technical/IAM/application/data/escalation/delegated owner assignments, with delegation expiry and ownership-review stamps (IDENTITY-P0-13) |
| `agent_lifecycle_events` | IA | Audited lifecycle state transitions |
| `agent_contracts` | IA | The Approved Agent Contract (source of SHOULD) |
| `agent_relationships` | IA | Agent-to-agent / agent-to-tool relationships |
| `identities` | IA | WonderID common identity reference, one row per identity of any type (IDENTITY-P0-15). AI_AGENT rows mirror `agents` 1:1 by trigger (`agents` stays canonical); HUMAN rows for members are created by trigger on `tenant_memberships` (FA's table, read only) |
| `identity_attribute_definitions` | IA | Tenant-defined, typed identity attributes (IDENTITY-P0-16) |
| `lifecycle_rules` | IA | The organization's identity rules (IDENTITY-P0-21, migration 0166): attribute rules now, lifecycle rules with IDENTITY-P0-18's finish. A working copy and the published copy that runs; four-eyes publishing. Evaluated by OA's shared rule runtime (D12). Member reads; service-role writes from IA's `identityRulesService` |
| `lifecycle_rule_versions` | IA | Every published version of an identity rule, with who asked and who approved; append-only (migration 0166) |
| `identity_relationships` | IA | Relationships between identities (manager_of, owns, sponsors, …) with validity windows (IDENTITY-P0-16) |
| `identity_merges` | IA | Merges of two records of the same person, with what moved, so they can be undone (IDENTITY-P0-23, 0198); written only by `merge_identities()` / `unmerge_identities()` |
| `identity_lifecycle_events` | IA | Human lifecycle events (joiner, mover, leaver, rehire, …), from sources or people (IDENTITY-P0-18) |
| `identity_lifecycle_tasks` | IA | Governed work each lifecycle event opens; closed by people with a note (IDENTITY-P0-18) |
| `identity_sources` | INT | Identity source configuration: template, authority, precedence, mappings, correlation rules, leaver strategy (INTEGRATION-P0-08) |
| `identity_reconciliation_runs` | INT | Reconciliation runs with counts, errors, change log, guard and preview flags; written by the worker only (INTEGRATION-P0-09) |
| `identity_source_links` | INT | Which source record is which identity; written by the worker only |
| `connector_write_operations` | INT | Idempotency record of every connector write (the key is the lock); written by the write interface only (INTEGRATION-P0-11) |
| `pending_identity_correlations` | INT | Ambiguous matches waiting for a person; decided through INT's service, which calls IA's `applySourcedIdentities()` |
| `identity_source_conflicts` | IA | Open and resolved disagreements between identity sources on a person's owned field, both values and sources (WID-H01); written only by IA's `applySourcedIdentities()`, read by INT's Pending Matches page through IA's `listSourceDisagreements()` |
| `identity_source_changes` | IA | Each value a source record changed on an identity, with the value and provenance it replaced, for unlink with undo (WID-H01); written by IA's `applySourcedIdentities()`, undone by IA's `revertSourceRecord()` |
| `identity_source_rejections` | INT | Identities a source record was unlinked from; matching never links them again by itself (WID-H01); written by INT's `unlinkSourceRecord()` and removed when a person links the record back |
| `applications` | AA | Canonical application registry (governed access-graph entity); since ACCESS-P0-15 also the WonderID application catalog (type, owners as identities, classification, onboarding status) |
| `application_onboardings` | AA | ACCESS-P0-16: one onboarding record per application — versioned, hashed configuration; validation, simulation, four-eyes approval and promotion each tied to the hash they ran against. Members read only; the service writes (service role, tenant-filtered); since ACCESS-P0-34 (0171) the template it started from and the questionnaire's answers |
| `application_onboarding_templates` | AA | Onboarding templates per connection type (ACCESS-P0-34, 0171/0172): configuration defaults, default owners, entitlement types and a questionnaire. Typed by connector definition key (`connection_type_key`); `integration_type_id` is unused. Member reads, service-role writes |
| `accounts` | AA | Accounts an agent/identity holds on an application. Since ACCESS-P0-17 an account belongs to any identity (`identity_id`; `agent_id` only for an AI agent's), with correlation (matched / linked by hand / orphan / ambiguous), type, last use, last seen and missing-from-source |
| `account_reconciliation_runs` | AA | ACCESS-P0-17: one record per reconciliation of an application's accounts against its connector, under the promoted onboarding configuration. Members read only; the service writes |
| `access_reconciliation_runs` | AA | ACCESS-P0-27: one record per preview or apply of an application's entitlements and access against its connector, with counts, samples and the plan hash. Members read only; the service writes |
| `access_baselines` | AA | ACCESS-P0-25: when an application's accounts, and its entitlements and access, were first reconciled; access present then is legacy, later access without approval is rogue. Members read only; the service writes |
| `application_discoveries` | INT | INTEGRATION-P0-10: applications found by connectors, OpenAPI documents, SCIM metadata or manual reports; matched to the catalog or UNRECOGNIZED until a person registers (through Access's `registerApplication`), links, excepts or ignores with a reason. Members read only; the service writes |
| `onboarding_proposals` | INT | INTEGRATION-P0-12: proposals from an OpenAPI document or sample account (schema, identifier, correlation, entitlements, operations with evidence, risk, policies, assumptions, questions, destructive actions, tests) with AI provenance; the input is not stored (hash and size only). Applying writes only an onboarding draft. Members read only; the service writes |
| `entitlements` | AA | Roles/permissions/entitlements on an application; since ACCESS-P0-19 an optional owner (an identity) who approves requests for it; since ACCESS-P0-33 a type, `requestable`, `sox_relevant` and per-field provenance (0169) |
| `application_entitlement_types` | AA | An application's entitlement types and how each is requested, certified and timed (ACCESS-P0-33, 0169); registered from the connector or added by hand; member reads, service-role writes |
| `application_fulfilment_assignments` | AA | Who does an application's manual fulfilment tasks (ACCESS-P0-42, 0173): a person or a Foundation group, for the application and optionally per entitlement type. `access_fulfilment_tasks` gains the group assignee and the last reassignment. Member reads, service-role writes |
| `access_approval_links` | AA | One link per approver per opened stage (ACCESS-P0-38, 0175): token SHA-256 only, single-use, 72 hours; opens the request page, decides nothing. Member reads own, service writes |
| `access_request_drafts` | AA | A member's saved request baskets (ACCESS-P0-38, 0175). Member reads own, service writes |
| `access_delegations` | AA | Approver delegations (ACCESS-P0-23, 0176): delegator, delegate, scope, dates, reason, ended. Members see those they give or receive, access managers all; service writes. `access_request_approvals.decided_on_behalf_of` records a delegated decision |
| `agent_delegations` | AA | Delegation to AI agents (ACCESS-P0-23 part 4, 0200): from a person or an agent to an agent, named actions and applications, dates, status (pending, active, rejected, revoked), who asked and decided. Read by the Runtime Gateway's decision loader; members see the ones they asked for or give, access managers all; service writes |
| `governance_changes`, `governance_object_versions` | AA | Approved changes to governance objects (ACCESS-P0-35, 0179): a proposed change with its previous and proposed values, decided by someone other than the proposer; applied changes kept as numbered versions. Request policies first (`access_request_policies.version`). Readable by those who manage access; service writes |
| `entitlement_classification_rules`, `entitlement_classification_rule_versions` | AA | The organization's entitlement classification rules (ACCESS-P0-33 part 2, 0170): set privilege level, data classification, type, requestable or SOX flag when an entitlement is imported or changes, never over a person's value. A working copy and the published copy that runs; four-eyes publishing; append-only versions. Evaluated by OA's shared rule runtime (D12). Member reads; service-role writes from AA's `classificationRulesService` |
| `access_grants` | AA | Effective grants (direct, inherited, group, delegated, etc.) |
| `access_paths` | AA | Materialized/explainable path from agent → data |
| `policies` | AA | Identity/Access/Runtime/Agent/Lifecycle policy definitions |
| `policy_rules` | AA | Individual rule conditions within a policy |
| `policy_exceptions` | AA | Approved exceptions to a policy |
| `policy_evaluations` | AA | Evaluation results/audit trail of policy checks |
| `access_requests` | AA | Access requests (ACCESS-P0-06). Since ACCESS-P0-18 also requests for identities: subject and requester identity, the request policy applied and its result, assessed risk, duration and expiry, cancelled/expired states; one pending request per person and item. Identity requests are written by the service (policy evaluation decides the initial status). Since ACCESS-P0-20 a request names an application or an access package (`access_package_id`). Since ACCESS-P0-32 (0124) a request can `extend` held access, and the daily sweeps stamp `expiry_reminded_at` and `expiry_processed_at`; since ACCESS-P0-38 (0174) `basket_id`, shared by a basket's requests |
| `access_request_policies` | AA | ACCESS-P0-18: what may be requested and on what terms, per tenant default, application or entitlement (most specific wins): requestable, self/others scope, durations, justification, risk threshold, auto-approval, approval route. Members read only; the service writes |
| `approval_workflows` | AA | ACCESS-P0-43 (0204): reusable approval patterns of up to six levels (approvers, all or any one, lowest risk), versioned; `access_request_policies.approval_workflow_id` chooses one; `access_request_approvals.approver_group_id` and `stage_rule` carry a group's step and an any-one level. Members read only; the service writes |
| `access_request_approvals` | AA | ACCESS-P0-19: the approval steps of a catalog request — stage, who is asked (manager, entitlement owner, application owner, or access managers) and why, the action fingerprint the step is valid for, due time and escalation, and the decision (who, when, roles, comment). Members read only; the service writes; a trigger refuses a decision by the requester or subject |
| `access_packages` | AA | ACCESS-P0-20: bundles of access with an owner and a policy — who may discover and request them (identity types, departments), approval route/mode/timeout, durations, extension, certification frequency; draft/active/retired. Members read only; the service writes |
| `access_package_includes` | AA | ACCESS-P0-21: a role or package includes other active roles and packages (no loops, same tenant); `access_packages.kind` marks business and IT roles. Members read only; the service writes |
| `access_package_resources` | AA | ACCESS-P0-20: what a package includes (a live application's access or one of its entitlements). Members read only; the service writes |
| `access_package_assignments` | AA | ACCESS-P0-20: who holds a package (from an approved request or a direct assignment), until when, and its state (provisioning, active, partially failed, expired, revoked); one live assignment per identity and package. Members read only; the service writes |
| `access_package_assignment_items` | AA | ACCESS-P0-20: one work item per included resource — pending/fulfilled/failed on the way in, revoke-pending/revoked on the way out. Members read only; the service (later INTEGRATION-P0-13's pipeline) writes |
| `access_fulfilment_tasks` | AA | ACCESS-P0-29: one task per pending grant (0121) for the application's owner: claim, complete, fail with a reason, due after the SLA, closed as verified by reconciliation. Members read only; the service writes |
| `access_ledger` | AA | ACCESS-P0-24: one row per account and per entitlement of an account — where the access came from (request, access package, administrator, connection, unknown), the WonderID evidence behind it (request, assignment, approver, justification, dates), last verified/used, missing-from-source, and status (VALID, EXPIRED, REVOKED, UNPROVEN, and since ACCESS-P0-25 LEGACY_EXCEPTION and ROGUE against the application's baseline). Recomputed by `refreshAccessLedger()`; members read only; the service writes |
| `access_ledger_events` | AA | ACCESS-P0-24: the ledger's history, one row per recorded relationship and per change of status or source, missing from or seen again in its source. Append-only (trigger), members read only |
| `runtime_events` | RA | Normalized runtime event stream |
| `runtime_tools` | RA | Tool inventory observed/declared at runtime |
| `runtime_resources` | RA | Resource inventory observed at runtime |
| `risk_findings` | RiskA | Findings (rogue/policy/risk) |
| `risk_evidence` | RiskA | Evidence records backing a finding |
| `risk_ticket_counters` | RiskA | Per-organization counter for rogue-access ticket numbers (RA-000001), drawn by the `risk_findings_assign_ticket` trigger (0131) |
| `risk_access_tickets` | RiskA | One ticket per rogue account (RA-000001…), holding its rogue-access findings (`risk_findings.access_ticket_id`); opened and resolved only by triggers (0132) |
| `risk_severity_weights` | RiskA | Tenant-configurable severity-factor weight overrides (RISK-P0-02.2) |
| `certification_campaigns` | CA | Certification campaign definitions |
| `certification_items` | CA | Individual access items under review in a campaign |
| `certification_decisions` | CA | Reviewer decisions (approve/revoke/modify/delegate/request info) |
| `control_frameworks` | CA | ISO 27001/42001, NIST AI RMF/CSF, SOC 2, CIS; since 0105 (COMPLIANCE-P0-13) SOX ITGC, SOC 1, PCI DSS, GLBA, DORA, RBI ITGRC, SEBI CSCRF, CERT-In, GDPR, DPDP |
| `privacy_settings` | CA | DPO / grievance officer / EU representative contacts, applicable regimes, notice, SDF flag (COMPLIANCE-P0-12, 0103). RLS `privacy.view` |
| `privacy_processing_activities` | CA | Records of processing (GDPR Art. 30), lawful basis, transfers + safeguard, retention, DPIA (0103). RLS `privacy.view` |
| `privacy_consent_purposes` | CA | Tenant consent purposes with notice versions; readable to members (0103) |
| `privacy_consent_records` | CA | One row per consent grant; terms immutable (trigger); subject sees own, staff need `privacy.view` (0103) |
| `privacy_requests` | CA | Data-subject / data-principal requests with statutory `due_at`, one extension, verification, four-eyes erasure (check constraint); subject sees own, staff `privacy.view` (0103) |
| `privacy_retention_policies` | CA | Per-category retention (audit logs ≥ 365 days by constraint), applied by `/api/cron/privacy` (0103) |
| `privacy_legal_holds` | CA | Holds that stop retention for the categories they cover (0103) |
| `privacy_breach_incidents` | CA | Breach register with GDPR / DPDP notification timestamps (0103). RLS `privacy.view` |
| `controls` | CA | Individual controls within a framework |
| `control_mappings` | CA | Control ↔ WonderAgent policy mapping |
| `control_evidence` | CA | Evidence attached to a control |
| `governance_attestations` | CA | COMPLIANCE-P0-08 — broad governance attestation decisions (agent/policy/checklist/approver/decision/evidence) |
| `integrations` | INT | Configured integration instances |
| `integration_types` | INT | Catalog of supported connector types |
| `integration_credentials` | INT | Encrypted, server-only credential storage |
| `vault_credentials` | AA | ACCESS-P0-45 (0216): privileged credentials in WonderID's vault (metadata; never the password) |
| `vault_credential_versions` | AA | ACCESS-P0-45 (0216): the vault's encrypted passwords, append-only, service role only |
| `vault_checkouts` | AA | ACCESS-P0-45 (0216): checkout requests, four-eyes decisions, one-time reveal, check-in |
| `integration_sync_jobs` | INT | Async job records (status, counts, errors, correlation id) |
| `integration_objects` | INT | Raw imported objects prior to normalization. Since 0125 (FOUNDATION-P0-32) also `member` records (people to invite), applied by Foundation |
| `integration_mappings` | INT | Field/object mapping configuration per integration |
| `connector_receivers` | INT | A connection's receiving secret (encrypted, server-only; migration 0109) |
| `connector_files` | INT | CSV files received by a file connection or imported from an object page, until a sync reads them (server-only, no client policy; migration 0111). Also `integrations.schedule` and `integration_sync_jobs.schedule_window` (0111) |
| `connector_definitions` | INT | An organization's own connector definitions (immutable versions; built-in definitions live in `modules/integrations/framework/definitions`) |
| `connector_traffic` | INT | The Connector Gateway's traffic ledger: per connection, per minute, requests, errors, blocked, bytes and duration by host only (service-role writes, member reads; migration 0110) |
| `notifications` | OA | In-app/email notification records |
| `rule_runs` | OA | The automation run log of every module's rules (OPERATIONS-P0-11, D12, migration 0167; classification rules since 0170): each evaluation's outcome, planned effects and the rule version; written by the owning module through OA's `recordRuleRuns()`, read by members; append-only |
| `reports` | OA | Saved/scheduled report definitions |
| `platform_tenants` | PA | Platform-admin view/metadata of tenants (subscription, limits, status) |
| `environment_orders` | PA | Paid environments an organization's owner bought (migration 0161; test-mode payments while no provider is configured) |
| `platform_organization_profiles` | PA | Vendor-side organization details: description, contacts, company details (migration 0162; no client policies) |
| `organization_purge_requests` | PA | Four-eyes requests to delete a closed organization (ID-26, migration 0219); no client policies; outlives the organization. Functions `organization_purge_plan`, `purge_organization`, `export_organization_rows`, `organization_data_tables` (service role only) |
| `platform_organization_purge_settings` | PA | The deletion timeline (days after closing) and on/off switch for closed organizations, set under Global Configuration (ID-26, migration 0225); one row, service role only; `purge_organization` refuses while off |
| `platform_feature_flags` | PA | Global feature flag catalog |
| `feature_flags` | PA | Per-tenant feature flag state |
| `subscriptions` | PA | Per-tenant plan/subscription record. Since 0102 (PLATFORM-P1-04) also the billing provider link: provider, provider customer/subscription ids, price, interval, currency, period, cancel-at-period-end, `provider_state_at` (stale-event guard); status adds trialing/incomplete/paused |
| `billing_prices` | PA | Global price catalogue (plan × interval × currency, minor units, tax behaviour, lazily-created Stripe price / Razorpay plan ids). Select for authenticated; changed only through `/platform-admin/billing` (0102) |
| `billing_profiles` | PA | Tenant's invoiced legal entity, address, tax id (GSTIN/VAT), provider customer ids. RLS select needs `billing.view` (0102) |
| `billing_checkouts` | PA | Every checkout WonderID starts; the only way a webhook is matched to a tenant. RLS `billing.view` (0102) |
| `billing_invoices` | PA | Invoice ledger with gapless `WID/<FY>/<n>` numbers (`assign_invoice_number()` → `next_invoice_number()`, 0102/0106), tax breakdown and customer snapshot; amounts immutable once issued (trigger). RLS `billing.view` (0102) |
| `billing_invoice_sequences` | PA | Per-financial-year invoice counter; no policies (0102) |
| `billing_webhook_events` | PA | Signed webhook intake, idempotent on (provider, event_id), redacted payload, `claimed_at` single-processor claim (0106); vendor-only, no policies (0102) |
| `billing_adjustments` | PA | Maker-checker refunds / plan overrides / immediate cancellations; approver ≠ requester (check constraint); vendor-only (0102) |
| `platform_audit_logs` | PA | Platform-admin action audit (separate from tenant `audit_logs`) |
| `platform_branding` | PA | One row: the product name, words, support email, email sender name and colours set in Platform Admin › Branding (0038; widened by 0228, null = built-in value). Service role only; read by `getBrand()` |
| `platform_brand_assets` | PA | The uploaded logo, dark logo and icon (PNG/JPEG/WebP ≤ 512 KB), served publicly by `/brand/custom/<kind>` (0228). Service role only |
| `platform_config_versions` | PA | PLATFORM-P0-05.3 — version history for branding/feature-flag-default config changes, with rollback |
| `platform_ai_provider_configs` | PA | PLATFORM-P0-05.2 — per-tenant BYOK key override for OpenAI or Gemini (RLS enabled, zero client policies, mirrors `integration_credentials`); the platform-wide default keys are the `PLATFORM_OPENAI_API_KEY`/`PLATFORM_GEMINI_API_KEY` env vars, not rows in this table — migrations `0057`/`0058`, built 2026-09-16 |
| `platform_announcements` | PA | PLATFORM-P0-05.4 — maintenance-mode windows and platform notices (global or per-tenant scope); Experience Agent renders via the published `getActiveAnnouncements()` read contract, not by querying this table directly |
| `agent_duplicate_candidates` | IA | IDENTITY-P0-04 (duplicate detection/merge review) — migration `0041`, built 2026-09-14 |
| `agent_attestations` | IA | Planned — IDENTITY-P1-02 (attestation), not yet implemented |
| `integration_exports` | INT | Planned — INTEGRATION-P1-05 (SIEM export delivery/retry status), not yet implemented |
| `runtime_event_quarantine` | RA | RUNTIME-P0-11 (ingestion hardening: replay protection/quarantine) — migration `0043`, built 2026-09-14 |
| `risk_campaigns` / `risk_campaign_items` | RiskA | Planned — RISK-P1-03 (risk campaigns), not yet implemented |
| `platform_announcements` | PA | Planned — PLATFORM-P0-05.4 (maintenance mode/platform announcements); Experience Agent will need a read-only contract to render these in the customer shell once built |
| `notification_preferences` | OA | OPERATIONS-P0-05.1 (notification preferences) — migration `0048`, built 2026-09-14 |
| `tenant_smtp_settings` | OA | The organization's own outgoing mail server (owner test feedback item 14) — migration `0208`, built 2026-10-20; service role only, password encrypted |
| `platform_smtp_settings` | OA | WonderID's own outgoing mail server, set in the vendor console (`/platform-admin/email`, owner request 2026-12-24) — migration `0218`; one row, service role only, password encrypted |
| `governance_attestations` | CA | Planned — COMPLIANCE-P0-08 (broad Governance Attestation, resolved 2026-09-15), not yet implemented |

### Pending ownership/architecture decisions (2026-09-14 requirements refresh — not resolved, flagged for the user)

- **Tamper-evident evidence export** (Compliance's new COMPLIANCE-P0-06) overlaps with
  Operations Agent's existing ownership of generic audit-evidence export/presentation.
  Undecided: does Compliance build a control/certification-specific export package that
  calls into Operations' export primitive, or does Operations own the export mechanism
  entirely with Compliance only supplying the data? Do not build either side of this
  until the user picks a direction.
- **Auditor Workspace** (Compliance P2) implies an external/semi-external read-only
  access mode that fits neither the current customer RBAC model nor the platform-admin
  boundary (non-negotiable #3). Needs an explicit architecture decision before any P2
  design work starts.
- **Point-in-time effective access** (Runtime's new RUNTIME-P0-13) needs Access Agent
  to publish a new "effective access as of a given timestamp" contract; Access Agent's
  current `getEffectiveAccess()`/`explainAccessPath()` only resolve *current* state.
  Not yet requested of Access Agent — record here so it isn't invented unreviewed by
  Runtime Agent when this story is picked up.

### Governance requirements decisions (2026-09-15 — resolved same day via `AskUserQuestion`)

Full detail and section-by-section mapping in
[`docs/design/governance-requirements-reconciliation-2026-09-15.md`](governance-requirements-reconciliation-2026-09-15.md).
The user answered every open question from that pass; recorded here as the
now-current ownership assignments (each also detailed in its owning
module's own `## Requirements Refresh — 2026-09-15` section):

- **Human Oversight / Autonomy Model → Identity Agent** (new
  `agent_contracts` fields: autonomy level, allowed tools, human-approval
  requirement, required monitoring — `IDENTITY-P0-07`) **+ Access Agent**
  (enforces the resulting 4-state action-governance model —
  `ACCESS-P0-06`).
- **Governance Readiness Policy** — not separately decided; folds into
  whichever of the above actually ships (Identity's contract fields +
  Access's enforcement), not a distinct concept after all.
- **Governance Posture → Compliance Agent** (`COMPLIANCE-P0-07`) — a
  read-model computed from every other module's published contract, not a
  duplicated table; explicitly distinct from Risk Agent's risk score.
- **Governance Attestation → Compliance Agent, promoted to P0, broad scope**
  (`COMPLIANCE-P0-08`, new `governance_attestations` table — added to §1
  below). Identity Agent's own narrower `IDENTITY-P1-02` self-attestation
  concept is unchanged and still P1 — two different, both-legitimate
  attestation concepts now exist; do not merge them without asking again.
- **Governance Exceptions → Access Agent's `policy_exceptions`, broadened**
  (`ACCESS-P0-07`) to be the canonical exception model for any governance
  requirement, not just access policy. Compliance Agent's planned
  `CERT-P1-04` will reference this table rather than introduce its own.
- **Governance Drift → Risk Agent** (`RISK-P0-04`, a new `governance_drift`
  finding category in the existing `risk_findings`/`risk_evidence` — no new
  table).
- **Governance Evidence Pack → Compliance assembles, Operations exports**
  (`COMPLIANCE-P0-09` produces the structured per-agent bundle by calling
  every relevant module's contract; `OPERATIONS-P0-07` turns it into a
  downloadable PDF/CSV/JSON file, reusing `OPERATIONS-P0-01.2`'s existing
  export mechanism).
- **AI-Assisted Investigation → start now, read-only summaries only.**
  Foundation Agent owns a new shared `lib/ai/` primitive (`FOUNDATION-P0-16`
  — read-only, advisory-only, never a decision input, matching how
  `lib/audit/writeAudit()` is a Foundation-owned cross-module primitive);
  Experience Agent owns the UI surface (`EXPERIENCE-P0-14`).

### Master stories decisions (2026-09-25, resolved the same day via `AskUserQuestion`)

The user answered every open question in
[`docs/implementation/codebase-map.md`](../implementation/codebase-map.md) §6.
These are the current assignments. The stories are in each module's
`## Requirements Refresh — 2026-09-25` section.

- **Runtime Gateway: inside this app.** It was the `/api/gateway/v1/*`
  subtree of this Next.js app on Vercel, not a separate service, so there
  is no change to `CLAUDE.md` §2. Since 2026-10-10 (non-negotiable #20) it
  is served through an agent runtime's connection,
  `/api/connect/v1/:connection/gateway/…`.
- **Gateway ownership is split between Access and Runtime.**
  - **Access Agent** owns the deterministic decision function
    `evaluateRuntimeRequest()` (ACCESS-P0-11). There is one policy engine,
    not two.
  - **Runtime Agent** owns the endpoint, the sessions and the decision
    records (RUNTIME-P0-15/16/18).
- **Agent authentication uses per-agent API keys.** Foundation Agent owns
  the credential primitive and the `agent_api_keys` table
  (FOUNDATION-P0-17), as part of the authentication model (#14).
- **The gateway ships in OBSERVE_ONLY mode.** Decisions are evaluated and
  recorded, but nothing is blocked. ENFORCE is switched on per tenant or
  environment through a Platform feature flag (PLATFORM-P0-12).
- **Customer-facing wording shows both terms:** "Approved (SHOULD)",
  "Effective Access (CAN)", "Observed (DID)" and "Current Request (NOW)"
  (EXPERIENCE-P0-17). SHOULD/CAN/DID remain the canonical model terms in
  `CLAUDE.md` §9.
- **New inventories:**
  - **Identity** owns NHI and Shadow AI as extensions of discovery
    (IDENTITY-P0-11/12).
  - **Integration** owns MCP servers, tools and resources as
    `integration_objects` families, with no separate MCP tables unless
    they prove insufficient (INTEGRATION-P0-06).
  - **Access** owns `data_sources` beside `applications` (ACCESS-P0-13).
- **Permission keys:** add only the missing keys; none of the existing 35
  are renamed (FOUNDATION-P0-18).
- **Investigations are a new grouped record owned by Risk:** the
  `investigations` and `investigation_findings` tables (RISK-P0-11).

`agent_api_keys` (FA) now exists: migration `0061`, FOUNDATION-P0-17, done
2026-09-25. It is locked down like `integration_credentials`, with RLS on
and no client policies, and is reached only through
`lib/security/agentApiKeys.ts`. Its HTTP wrappers are
`/api/v1/agents/:id/api-keys[/:keyId]`: FA-owned sub-routes under IA's
agent prefix.

`runtime_decisions` (RA) now exists: migration `0062`, RUNTIME-P0-15, done
2026-09-25. It is immutable decision evidence. Members can read it
through RLS; only the gateway writes it, through the service role.

`runtime_emergency_controls` (RA) now exists: migration `0064`,
RUNTIME-P0-18. Members can read it; only the service role writes it,
behind `runtime.emergency`. Controls are lifted, never deleted.
The gateway's tool filter is RA's, like `/authorize`; since 2026-10-10 both are served through a connection's receiver, `/api/connect/v1/:connection/gateway/…` (INT routes, RA logic).

`data_sources` (AA) now exists: migration `0070`, ACCESS-P0-13. It has
tenant-scoped RLS (select, insert, update; no delete, since sources are
retired). Composite foreign keys keep its application reference, and
`entitlements.data_source_id`, within the same tenant. The routes are
`/api/v1/access/data-sources` and
`/api/v1/access/entitlements/:id/data-source` (AA), and the page is
`/access/data-sources`.

MCP servers, tools and resources (IntA) are `integration_objects` families
(`mcp_server` / `mcp_tool` / `mcp_resource`, migration `0069`), not new
tables. The inventory contract is `getMcpInventory()`, and the page is
`/integrations/mcp`.

`investigations`, `investigation_findings` and `investigation_events`
(RiskA) now exist: migration `0071`, RISK-P0-11.

- Members read them through RLS; only the service role writes, behind
  `risk.manage`.
- Composite foreign keys keep an investigation to its own tenant's
  findings.
- The routes are `/api/v1/risk/investigations/*` (RiskA), and the pages
  are `/risk/investigations` and `/risk/investigations/:id`.

`agent-identity` (IA) and `access-governance` (AA) are deliberately separate: IA owns
*who the agent is*; AA owns *what it can reach*. Integration (INT) owns the raw
imported objects and the mapping layer that correlates them into IA's/AA's canonical
tables — INT never writes directly into `agents`, `agent_identities`, `applications`,
`entitlements`, etc.; it publishes normalized data through a contract that IA/AA
consume and persist into their own tables.

## 2. API route prefixes

| Prefix | Owner |
|---|---|
| `/api/v1/auth`, `/api/v1/users` (incl. `/api/v1/users/invitations`, FOUNDATION-P0-32), `/api/v1/roles`, `/api/v1/tenant`, `/api/v1/sso` | FA |
| `/api/v1/agents`, `/api/v1/agents/:id` | IA |
| `/api/v1/identities` (list/create, `:id`, `:id/relationships`, `:id/lifecycle`, `relationships/:id`, `attributes`, `lifecycle-tasks`, `rules`, `rules/:id`, `rules/:id/simulate`, `rules/:id/publish`, `rules/:id/retire`, `rules/:id/runs`, `:id/disable-access`) and `/api/cron/identity-lifecycle` (daily end-date sweep, 2026-10-14) | IA |
| `/api/v1/integrations` (incl. `identity-sources`, `correlations`, `connectors`, `:id/connector-credentials`) | INT |
| `/api/v1/access`, `/api/v1/policies` | AA |
| `/api/v1/runtime` (events, agents/:id/compare, agents/:id/did, data-quality, quarantine) | RA |
| `/api/v1/findings`, `/api/v1/risk` | RiskA |
| `/api/v1/compliance` (campaigns, control-mappings, controls, items) | CA |
| `/api/v1/privacy` (settings, processing-activities, consent-purposes, consents, requests, retention, legal-holds, breaches, `me/*` self-service) and `/api/cron/privacy` (which also calls INT's `purgeConnectorTraffic()`, 2026-10-10) | CA |
| `/api/v1/billing` (overview, profile, checkout, portal, subscription, invoices, `webhooks/stripe`, `webhooks/razorpay`) | PA (customer-facing billing; Platform owns billing end to end) |
| `/api/v1/audit/integrity` | FA (verification primitive `lib/audit/integrity.ts`; Operations keeps the audit views) |
| `/api/v1/reports`, `/api/v1/audit`, `/api/v1/search`, `/api/v1/notifications`, `/api/v1/notification-preferences`, `/api/v1/jobs`, `/api/v1/exports` (object-page CSV export and import templates; registry `modules/operations/exportRegistry.ts`) | OA |
| `/api/v1/imports` (CSV import from an object page, through the tenant's File imports connection) and `/api/cron/connector-syncs` (scheduled connector syncs, received-file retention) | INT (2026-10-10, migration 0111) |
| `/api/connect/v1/:connection/*` (`events`, `webhook`, `file`, `gateway/authorize`, `gateway/tools/filter`) | INT — the connector framework's receivers, the only inbound path for an organization's data (non-negotiable #20, 2026-10-10). The gateway channels authenticate agents with API keys (FA) and call RA's `authorizeRuntimeRequest()` / `filterGatewayTools()`; the decision logic stays RA's. Replaces `/api/gateway/v1/*`, `/api/v1/integrations/webhooks/:id`, `/api/v1/integrations/mcp/:id/events` and `POST /api/v1/runtime/events`. |
| `/api/v1/ai/summarize` | FA — pure passthrough wrapper over `lib/ai/summarize.ts` (FOUNDATION-P0-16); added by Experience Agent to unblock `EXPERIENCE-P0-14`, since no domain module owns this cross-cutting primitive |
| `/api/platform/v1/tenants`, `/api/platform/v1/subscriptions`, `/api/platform/v1/features`, and all other `/api/platform/v1/*` | PA |

All API authorization happens server-side, inside the route handler or a shared
middleware — never inferred from the client.

## 3. UI route ownership (composition vs. domain logic)

Experience Agent (EA) owns the composition, layout, navigation and shared UI
components under `app/(customer)/*` and `modules/ui/*`. Domain modules own the data
fetching/business logic those pages call into, exposed as functions/hooks EA
composes — EA does not invent domain logic, and domain modules do not own page
layout. Platform Agent (PA) owns `app/platform-admin/*` end-to-end (both composition
and logic), since it is a separate authorization boundary that must not depend on the
customer-facing shell.

2026-10-01 additions: `/settings/billing` composes PA's `modules/billing`;
`/settings/privacy` and `/my-privacy` compose CA's `modules/privacy` (whose
contract types live in `modules/privacy/types.ts` and `rules.ts`, published
through `modules/privacy/service.ts`, since no other module consumes them yet);
`/audit/integrity` composes FA's `lib/audit/integrity.ts`; `/platform-admin/billing`
is PA's.

2026-10-12 (RISK-P0-13 core): `risk_findings.remediation_request_id` (0130), `accessRemediation.ts` and
`/api/v1/findings/{id}/request-removal` are RA's; they raise requests through AA's published
`submitAccessRequest`. The "Remove access" button on `/access/accounts/[id]` is a functional control on
EA's page.

2026-10-12 (INTEGRATION-P0-11 / P0-13): definition `write` sections, `writeCapabilitiesOf()`,
`setConnectionWrites()` / `getConnectionWrites()` / `connectionCanWrite()` / `startVerificationSync()`,
`/api/v1/integrations/{id}/writes` and the `verification` sync trigger (0128) are IA's;
the connector columns on `access_fulfilment_tasks` (0129) and `connectorFulfilment.ts` are AA's,
calling IA's published service.

2026-10-12 (FOUNDATION-P0-31): `automation_credentials`,
`automation_credential_usage` and `automation_credential_hit()` (0126) are FA's,
with `lib/security/automationCredentials.ts` / `automationCredentialRules.ts`,
`/api/v1/automation-credentials/*`, `/api/v1/tenant/configuration` and the
`/settings/automation` page (FA's functional page, composed of EA's shared
primitives). The `'automation'` membership account type and the
`CONFIGURATION_ADMIN` system role are FA's. 0127 changes IA's
`identity_sync_membership()` additively (an automation membership creates no
HUMAN identity), recorded in both audit logs.

2026-10-10 (Global Configuration): `tenant_config_versions`, `save_tenant_config()`,
`my_session_policy()` (0116) and `lib/config/*` are FA's (shared primitives every
module reads through `getTenantConfig()`); `/settings/configuration` is EA's page
over them. It is the first slice of PA's PLATFORM-P0-13 Configuration Studio,
built on FA's `tenant_settings`; the vendor-only platform boundary is unchanged.

2026-10-13 (FOUNDATION-P0-27, MFA required): `my_memberships()` (0152) and the
redefined `current_tenant_ids()` are FA's; `/verify-mfa` is FA's functional
page over EA's shared primitives.

2026-10-10 additions: `/sod` and `/sod/conflicts` compose AA's
`listSoDRules()` / `toSoDConflict()` (`modules/access-governance/sodRules.ts`)
and OA's `listAuditLogs()`; `/access/entitlements` composes AA's
`listEntitlementInventory()`; `/controls` (Control Center overview) composes
AA's policy, SoD and request-policy reads, FA's `listAuthorizationPolicies()`
and OA's `listAuditLogs()`. The sidebar's areas are EA's `modules/ui/shell-nav.ts`.

2026-10-21 (careers page, owner request): `/careers`, `/careers/[id]`, `/careers/status`, the landing
page's Careers section and `app/welcome/MarketingChrome.tsx` are EA's, over EA's `modules/careers`
(the server-only WonderWorks careers client; no table, no tenant data). `/platform-admin/careers` is
PA's page over the same module. Jobs and applications are stored and run by WonderWorks, not WonderID.

## 4. Shared TypeScript contracts

Location: `lib/shared/types/`.

- Owned and published by **Foundation Agent**: tenant, user, membership, role,
  permission, session/auth context, RBAC guard types, the `AuditEvent` type, base
  API response/error envelope types.
- Each domain module publishes its own contract types under
  `lib/shared/types/<module>.ts` (e.g. `lib/shared/types/agent-identity.ts`,
  `lib/shared/types/access-governance.ts`) — the module owns that file, but it lives
  in the shared location so other modules can import types without reaching into
  `modules/<owner>/internal/*`.
- A module may only add to or extend its own contract file. Changing a contract
  published by a different module requires that owning module's agent (or explicit
  user direction per `CLAUDE.md` §4 non-negotiable #14/#18).

## 5. Adding something not listed here

If a story needs a table, route or type that isn't listed above and doesn't
obviously belong to your module:

1. Check whether it's actually a variant of something already owned elsewhere.
2. If it's genuinely new and within your module's charter, add it and update this
   file in the same commit.
3. If it's ambiguous or would plausibly belong to another module, record the
   question in your audit log and stop rather than guessing.
