# WonderID roadmap progress

What WonderID does today and what comes next, phase by phase. Built from the [knowledge base](KNOWLEDGE-BASE.md) and the [phase plan](run-order/RUN-ORDER.md).

✅ done · 🔶 partly done · ⬜ not started · progress counts partly done as half

**Overall: 70%** `███████░░░`

| # | Phase | Progress |
|---|---|---|
| 1 | [Foundation, sign-in and identity](#1-foundation-sign-in-and-identity) | `████████░░` 83% |
| 2 | [Applications, accounts and connections](#2-applications-accounts-and-connections) | `██████████` 97% |
| 3 | [Access requests](#3-access-requests) | `██████████` 100% |
| 4 | [Provisioning](#4-provisioning) | `██████░░░░` 62% |
| 5 | [AI agents](#5-ai-agents) | `██████████` 100% |
| 6 | [Risk, reviews and compliance](#6-risk-reviews-and-compliance) | `██████████` 100% |
| 7 | [Lifecycle and reviews for everyone](#7-lifecycle-and-reviews-for-everyone) | `██████████` 100% |
| 8 | [Roles, separation of duties and delegation](#8-roles-separation-of-duties-and-delegation) | `████████░░` 83% |
| 9 | [Agent ID and trusted credentials](#9-agent-id-and-trusted-credentials) | `░░░░░░░░░░` 0% |
| 10 | [Workflow, forms and configuration](#10-workflow-forms-and-configuration) | `██████░░░░` 59% |
| 11 | [Advanced governance](#11-advanced-governance) | `░░░░░░░░░░` 0% |
| 12 | [Intelligence and experience](#12-intelligence-and-experience) | `█░░░░░░░░░` 6% |
| 13 | [Release readiness](#13-release-readiness) | `█████████░` 92% |

## 1. Foundation, sign-in and identity — 83%

- ✅ Organizations, own web addresses and branding
- ✅ Vendor platform console: organizations, plans, flags, billing, health
- ✅ Product branding set in the vendor console: name, logo, icon, colours, words, support email (used across pages, the installed app and emails)
- ✅ Organization addresses and environments (dev, test, staging)
- ✅ One sign-in on the main address carries into the organization's own address
- ✅ Sign-in: password, Google
- 🔶 Sign-in with Microsoft and LinkedIn (app ready; provider keys pending)
- 🔶 Sign-up confirmation and password-reset emails sent through the GoDaddy mailbox (app ready; mail settings pending)
- 🔶 Crash alerts by email to the platform administrators, once per error per day (app ready; mail settings pending)
- 🔶 Failure alerts by email when a nightly job or connector sync fails, once per job per day (app ready; mail settings pending)
- 🔶 Single sign-on (SAML / OIDC)
- ✅ Two-step verification, and requiring it for everyone
- ✅ Vendor console requires two-step sign-in
- ✅ Password change needs the current password, signs out other sessions and is audited
- ✅ Delete my account: password (or typed email) and DELETE, closes an organization only you belong to, confirmation email
- ✅ Emailed confirmation, reset and invitation links work on any device, with a button and phone-width layout
- 🔶 Robot check on sign-up (Cloudflare Turnstile, set in the vendor console; keys pending)
- ✅ "Coming soon" for sign-up and sign-in until launch, with a waitlist and pilot invite links (vendor console)
- 🔶 Feedback / complaints form, read in the vendor console; customer tickets in the WonderApps portal switched off until it is live
- ✅ Roles, permissions, scoped assignments and policies
- ✅ Users, invitations and groups
- ✅ Automation credentials for the API
- ✅ One directory for every identity type
- ✅ Identity sources and matching
- ✅ Joiner, mover and leaver
- ⬜ Passkeys

## 2. Applications, accounts and connections — 97%

- ✅ Application catalog and onboarding
- ✅ Application discovery
- ✅ Connector framework and gateway
- ✅ Built-in connectors (HR, identity provider, LDAP, Active Directory, applications)
- ✅ Generic REST API connector, configured in its settings
- ✅ PowerShell connector (Windows servers over WinRM, scripts with any parameters)
- ✅ Database connectors (PostgreSQL, SQL Server, Oracle, MySQL, your own queries)
- ✅ CSV import and export
- ✅ Accounts inventory: orphaned, dormant, privileged
- ✅ Privileged credentials: which privileged accounts are vaulted and rotated (WonderID vault, CyberArk, CSV from any vault)
- 🔶 Privileged credential vault: encrypted storage, four-eyes checkout, one-time reveal (rotation by a connector still to come)
- ✅ Reconciliation of accounts, entitlements and grants
- ✅ Non-human identities from accounts
- ✅ Custom attributes
- ✅ Connection security: allowed hosts, threat model

## 3. Access requests — 100%

- ✅ Request catalog and request policies
- ✅ Approval engine
- ✅ Approval workflows: reusable multi-level patterns
- ✅ Access packages and birthright access
- ✅ Time-bound access and extensions
- ✅ Remove-access and account requests
- ✅ Requests for service accounts and AI agents
- ✅ Request tracking and one inbox

## 4. Provisioning — 62%

- ✅ Connectors remove access and disable accounts
- ✅ Connectors grant access and create accounts
- ✅ Safety guard on automatic changes
- ✅ Richer connection types (transforms, OAuth, certificates)
- ✅ Rogue access removed through connectors
- 🔶 SCIM, LDAP and HTTP writes
- 🔶 Saviynt removes access and suspends accounts (not yet tried on a live Saviynt)
- ✅ Read-only connections and unreachable private networks said plainly on screen
- ⬜ Relay into private networks
- ⬜ Microsoft Entra ID connector
- ⬜ HR system connector
- ✅ Internal fulfilment task assignment
- ⬜ ServiceNow ticketing

## 5. AI agents — 100%

- ✅ Agent registry, owners and lifecycle
- ✅ Agent discovery and shadow AI
- ✅ Runtime gateway and emergency stop
- ✅ Approved vs possible vs actual use (SHOULD / CAN / DID)
- ✅ Rogue agent detection
- ✅ MCP servers inventory
- ✅ Agent API keys

## 6. Risk, reviews and compliance — 100%

- ✅ Risk scoring and findings
- ✅ Investigations
- ✅ Rogue accounts
- ✅ Access review campaigns
- ✅ Campaign types (user manager, entitlement owner, application owner, role-based, event-based, micro-certification)
- ✅ Separation of duties (process)
- ✅ Control frameworks and evidence
- ✅ Privacy (GDPR, DPDP)
- ✅ Tamper-evident audit trail
- ✅ Ready-made reports and exports
- ✅ Billing (Stripe, Razorpay)

## 7. Lifecycle and reviews for everyone — 100%

- ✅ Shared rule engine
- ✅ Attribute rules
- ✅ Lifecycle rules
- ✅ Identity detail pages
- ✅ Entitlement types and classification
- ✅ Reviews for every identity type
- ✅ Reviews of administrators
- ✅ Review templates and SLA reporting
- ✅ Periodic reviews that repeat on their schedule
- ✅ Merging duplicate people
- ✅ Field-level audit detail

## 8. Roles, separation of duties and delegation — 83%

- ✅ Business and IT roles
- 🔶 Access-combination SoD
- ✅ SoD exceptions with owner, compensating control and expiry, approved by a second person
- ✅ Delegations
- ✅ Approved changes to governance objects
- 🔶 SoD violation workflow

## 9. Agent ID and trusted credentials — 0%

- ⬜ Agent onboarding with sponsors
- ⬜ Discovery rules and templates
- ⬜ Agent identifiers and credential bindings
- ⬜ Token service and AuthZEN
- ⬜ Gateway-issued tokens
- ⬜ Delegation grants and enforcement
- ⬜ Resume after approval
- ⬜ Kill switch everywhere
- ⬜ Richer runtime audit
- ⬜ Agent risk factors and suspension
- ⬜ Gateway security suite

## 10. Workflow, forms and configuration — 59%

- ⬜ Workflow designer
- ⬜ Event subscriptions and channels
- ⬜ Forms and e-mail templates
- 🔶 Configuration bundles
- ⬜ Certified connection types
- ✅ Onboarding templates
- ✅ Request baskets and drafts
- ✅ Request numbers (REQ and nine digits) with a barcode
- ✅ Short number keys in URLs
- ✅ AI agents found among MCP tools
- ✅ AI agents declared by MCP servers
- ✅ Old and new values in the audit trail for configuration changes
- ✅ The organization's own mail server (SMTP) for its e-mail
- ⬜ Generated identifiers
- ✅ Guided connector editor
- ⬜ Integrator test suite

## 11. Advanced governance — 0%

- ⬜ Mitigating controls and SoD workbench
- ⬜ Emergency and just-in-time access
- ⬜ External organizations and sponsors
- ⬜ Role mining and peer recommendations
- ⬜ SCIM receiver
- ⬜ Shared security events (SSF)
- ⬜ Cloud connectors
- ⬜ Agent discovery from A2A and SCIM

## 12. Intelligence and experience — 6%

- 🔶 Home dashboard and My Workspace
- ⬜ Insights and identity graph
- ⬜ Report builder
- ⬜ Evidence packs and posture reports
- ⬜ Risk score for every identity
- ⬜ Control history
- ⬜ Owner queues
- ⬜ Governed AI assistant

## 13. Release readiness — 92%

- ✅ Security hardening pass
- ✅ Protection against AI-assisted copying (robots.txt, noindex, per-person limits, client-bundle guard)
- ✅ Brownfield customer rehearsal
- ✅ Careers page with applications, run by WonderWorks
- ✅ Terms of Service and Privacy Policy pages
- ✅ Free-until-31-March-2027 notice on the home page, sign-up and Billing
- ✅ Paid prices and paid checkout hidden until 31 March 2027
- ✅ Automatic releases: each merge tested, then live with a change request
- 🔶 Closed organizations: full data export, and four-eyes deletion after retention (built, switched off)
- ✅ Where new members come from, as totals for the WonderApps portal (saving switched on 28 Dec 2026)
- ✅ WonderApps portal numbers leave out test accounts, our own accounts and the organizations made with them (migration 0232, live 28 Dec 2026)
- 🔶 A users list for the WonderApps portal, one row per real account with its details (migration 0235; not yet applied live)

---
Updated with every merge: change an item's mark, run `npm run roadmap` to recompute the percentages, and commit both in the same pull request.
