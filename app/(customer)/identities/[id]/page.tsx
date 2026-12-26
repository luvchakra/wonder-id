import Link from "next/link";
import { getRecordProvenance } from "@/lib/provenance/recordProvenance";
import { notFound, redirect } from "next/navigation";
import { pageRef } from "@/lib/refs/objectRef";
import { requirePagePermission } from "@/lib/rbac/requirePagePermission";
import {
  getIdentity,
  getIdentityNames,
  listAccountableHumans,
  listAttributeDefinitions,
  listIdentities,
  listIdentityRelationships,
  listHumanLifecycleEvents,
  listLifecycleTasks,
  getOwnershipFootprint,
  allowedTransitions,
  HUMAN_TRANSITIONS,
  findDuplicatesOf,
  listActiveMergesFor,
} from "@/modules/agent-identity/service";
import { ApiError } from "@/lib/shared/types/foundation";
import { getIdentityAccessLedger, identityRelatedObjectIds, LEDGER_SOURCE_LABEL, LEDGER_STATUS_LABEL, type IdentityAccessEntry, type LedgerStatus } from "@/modules/access-governance/service";
import { RecordProvenance, Badge, Card, EmptyState, LinkButton, SeverityBadge, TabPanel, Tabs } from "@/modules/ui";
import { groupsOfUser } from "@/lib/users/groups";
import { listIdentityFindings } from "@/modules/risk/service";
import { listObjectHistory } from "@/modules/operations/service";
import { describeAuditEvent } from "../history";
import { AddRelationshipForm, EditIdentityForm, EndRelationshipButton, LifecycleTaskActions, LifecycleTransitionForm, UndoMergeForm, UnlinkSourceRecordButton } from "../IdentityForms";
import { listSourceLinksForIdentity } from "@/modules/integrations/service";
import { findMemberForPerson, getUserDetail } from "@/lib/users/users";
import { STATUS_LABEL as MEMBERSHIP_STATUS_LABEL, roleLabel } from "@/lib/users/userRules";
import { listAssignableRoles } from "@/lib/rbac/roles";
import { describeTerms, termsCurrent } from "@/lib/rbac/assignmentRules";
import { loadScopeOptions } from "../../settings/roles/scopeOptions";
import { RemoveRoleButton } from "../../settings/roles/RemoveRoleButton";
import { AssignRoleForm } from "../../settings/users/[userId]/UserActions";
import { IDENTITY_TYPE_LABEL, LIFECYCLE_EVENT_LABEL, LIFECYCLE_STATE_LABEL, LIFECYCLE_TASK_LABEL, lifecycleTaskTitle, RELATIONSHIP_LABEL, STATUS_LABEL, STATUS_TONE, TRANSITION_LABEL } from "../labels";
import { BrandName } from "@/modules/ui/BrandContext";

// IDENTITY-P0-15/16/17 — one identity: its details, accountable people,
// relationships and attributes. An AI agent's identity shows the agent's
// own fields and links to the agent, which stays canonical.

const HUMAN_LIFECYCLE_LABEL: Record<string, string> = {
  PRE_JOIN: "Joining",
  ACTIVE: "Active",
  LEAVE_PENDING: "Leaving",
  DISABLED: "Disabled",
  TERMINATED: "Terminated",
  ARCHIVED: "Archived",
};

const LEDGER_STATUS_TONE: Record<LedgerStatus, "success" | "warning" | "danger" | "neutral"> = {
  VALID: "success",
  EXPIRED: "warning",
  REVOKED: "neutral",
  UNPROVEN: "warning",
  ROGUE: "danger",
  LEGACY_EXCEPTION: "neutral",
  PENDING_RECONCILIATION: "neutral",
};

// ACCESS-P0-24 — "why does this identity have this access?": each account and
// entitlement with where it came from and the approval behind it, if any.
function AccessLedgerList({ entries, refreshed }: { entries: IdentityAccessEntry[]; refreshed: boolean }) {
  return (
    <div className="space-y-3">
      {!refreshed ? (
        <p role="status" className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning">
          Could not recheck this access just now; showing what was last recorded.
        </p>
      ) : null}
      {entries.length === 0 ? (
        <EmptyState title="No access recorded" description="Accounts and access appear here once a connection or a file reports them." />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {entries.map((e) => (
            <li key={e.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2.5 text-sm">
              <span className="min-w-0">
                <span className="font-medium text-foreground">{e.applicationName ?? "An application"}</span>
                <span className="text-muted-foreground"> · {e.entitlementName ?? `account ${e.accountName ?? ""}`.trim()}</span>
                <span className="block text-xs text-muted-foreground">
                  {e.requestId ? (
                    <Link href={`/access/requests/${e.requestId}`} className="text-primary hover:underline">
                      {LEDGER_SOURCE_LABEL[e.source]}
                    </Link>
                  ) : (
                    LEDGER_SOURCE_LABEL[e.source]
                  )}
                  {e.approvedAt ? ` · approved ${e.approvedAt.slice(0, 10)}` : ""}
                  {e.expiryAt ? ` · until ${e.expiryAt.slice(0, 10)}` : ""}
                  {e.missingFromSourceAt ? ` · not found in the source since ${e.missingFromSourceAt.slice(0, 10)}` : ""}
                </span>
              </span>
              <Badge tone={LEDGER_STATUS_TONE[e.status]}>{LEDGER_STATUS_LABEL[e.status]}</Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Owner feedback 2026-10-14 — a person's ID roles (the roles that manage
// WonderID), read and changed through Foundation's user services, which
// check the tenant, refuse self-grants and audit. Null member: no WonderID
// membership here yet.
async function loadIdRoles(tenantId: string, person: { userId: string | null; email: string | null }, canAssign: boolean) {
  const userId = await findMemberForPerson(tenantId, person);
  if (!userId) return { ok: true as const, member: null, assignable: [], scope: null };
  const [member, assignable, scope] = await Promise.all([
    getUserDetail(tenantId, userId),
    canAssign ? listAssignableRoles(tenantId) : Promise.resolve([]),
    loadScopeOptions(tenantId),
  ]);
  return { ok: true as const, member, assignable, scope };
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-foreground">{children ?? <span className="text-muted-foreground">—</span>}</dd>
    </div>
  );
}

export default async function IdentityDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; merged?: string; unmerged?: string }> }) {
  let ctx;
  try {
    ctx = await requirePagePermission("identity.read");
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) redirect("/sign-in");
    throw err;
  }
  const [{ id: rawId }, search] = await Promise.all([params, searchParams]);
  const requestedTab = search.tab;
  const tenantId = ctx.tenantId!;
  // FOUNDATION-P0-34: the URL carries the identity's number; an old UUID link redirects.
  const id = await pageRef(tenantId, "identities", rawId, (n) => `/identities/${n}`, search);
  const canManage = ctx.permissions.includes("identity.manage");
  const canReadAccess = ctx.permissions.includes("access.read");
  const canReadRisk = ctx.permissions.includes("risk.read");
  const canReadAudit = ctx.permissions.includes("audit.read");
  const identity = await getIdentity(tenantId, id);
  if (!identity) notFound();

  const personIdentity = identity.identityType === "HUMAN" || identity.identityType === "EXTERNAL";
  const canAssignIdRoles = ctx.permissions.includes("roles.assign") || ctx.permissions.includes("role.manage");
  const canSeeIdRoles = identity.identityType === "HUMAN" && (canAssignIdRoles || ctx.permissions.includes("users.view") || ctx.permissions.includes("roles.view"));
  const [relationships, definitions, refs, people, candidates, lifecycleEvents, lifecycleTasks, ledger, provenance, sourceLinks, groups, findings, activity, idRoles, merges, duplicates] = await Promise.all([
    listIdentityRelationships(tenantId, id),
    listAttributeDefinitions(tenantId),
    getIdentityNames(tenantId, [identity.ownerIdentityId, identity.sponsorIdentityId, identity.managerIdentityId].filter(Boolean) as string[]),
    canManage ? listAccountableHumans(tenantId) : Promise.resolve([]),
    canManage ? listIdentities(tenantId, { pageSize: 200 }).then((r) => r.rows.map((x) => ({ id: x.id, displayName: x.displayName, identityType: x.identityType }))) : Promise.resolve([]),
    personIdentity ? listHumanLifecycleEvents(tenantId, id) : Promise.resolve([]),
    personIdentity ? listLifecycleTasks(tenantId, { identityId: id }) : Promise.resolve([]),
    canReadAccess ? getIdentityAccessLedger(tenantId, id) : Promise.resolve(null),
    getRecordProvenance(tenantId, "identities", id),
    identity.identityType === "AI_AGENT" ? Promise.resolve([]) : listSourceLinksForIdentity(tenantId, id),
    // IDENTITY-P0-17: the WonderID groups of the identity's user, its findings, and what happened to it.
    identity.userId ? groupsOfUser(tenantId, identity.userId) : Promise.resolve(null),
    canReadRisk ? listIdentityFindings(tenantId, { identityId: id, agentId: identity.agentId ?? null }) : Promise.resolve(null),
    // Owner feedback (21 Oct): the audit history covers the identity, its user and agent, its accounts and the requests for it.
    canReadAudit
      ? (canReadAccess ? identityRelatedObjectIds(tenantId, id) : Promise.resolve({ accountIds: [], requestIds: [] })).then((related) =>
          listObjectHistory(tenantId, [id, identity.userId ?? "", identity.agentId ?? "", ...related.accountIds, ...related.requestIds], 100),
        )
      : Promise.resolve(null),
    canSeeIdRoles ? loadIdRoles(tenantId, { userId: identity.userId, email: identity.email }, canAssignIdRoles).catch(() => ({ ok: false as const })) : Promise.resolve(null),
    // IDENTITY-P0-23: merges in effect, and other records that look like the same person.
    personIdentity ? listActiveMergesFor(tenantId, id) : Promise.resolve([]),
    canManage && personIdentity && !identity.mergedIntoIdentityId ? findDuplicatesOf(tenantId, identity).catch(() => []) : Promise.resolve([]),
  ]);
  const mergeNames = merges.length ? await getIdentityNames(tenantId, merges.map((m) => (m.survivorIdentityId === id ? m.mergedIdentityId : m.survivorIdentityId))) : new Map<string, { displayName: string; ref: number | null }>();
  const idMember = idRoles?.ok ? idRoles.member : null;
  // Nobody changes their own ID roles (the service and database refuse it too).
  const canChangeIdRoles = canAssignIdRoles && !!idMember && idMember.userId !== ctx.userId;
  const scopeName = new Map(idRoles?.ok && idRoles.scope ? [...idRoles.scope.applications, ...idRoles.scope.agents].map((o) => [o.id, o.label]) : []);
  const openTasks = lifecycleTasks.filter((t) => t.status === "open");
  const footprint = openTasks.some((t) => t.taskType === "transfer_ownership") ? await getOwnershipFootprint(tenantId, id) : null;
  const transitionOptions = allowedTransitions(identity.lifecycleState).map((to) => {
    const event = HUMAN_TRANSITIONS[identity.lifecycleState!][to]!;
    return { toState: to, label: TRANSITION_LABEL[event] ?? to, needsReason: ["leaver", "disabled", "terminated", "hire_cancelled"].includes(event) };
  });

  const ref = (refId: string | null) =>
    refId && refs.get(refId) ? (
      <Link href={`/identities/${refs.get(refId)!.ref ?? refId}`} className="text-primary hover:underline">
        {refs.get(refId)!.displayName}
      </Link>
    ) : null;
  const isAgent = identity.identityType === "AI_AGENT";
  const isPerson = identity.identityType === "HUMAN" || identity.identityType === "EXTERNAL";
  const needsOwner = !isPerson && !isAgent;
  const now = new Date();
  const current = relationships.filter((r) => r.validTo === null || new Date(r.validTo) > now);
  const past = relationships.filter((r) => !current.includes(r));
  const applicable = definitions.filter((d) => d.identityType === null || d.identityType === identity.identityType);
  const storedKeys = Object.keys(identity.attributes);
  const byName = new Map(definitions.map((d) => [d.name, d]));
  const shownKeys = [...new Set([...applicable.filter((d) => d.active).map((d) => d.name), ...storedKeys])];
  const today = now.toISOString().slice(0, 10);
  const expired = identity.identityType === "EXTERNAL" && identity.endDate !== null && identity.endDate < today && identity.status === "active";

  const tabs = [
    { value: "overview", label: "Overview" },
    ...(idRoles ? [{ value: "id-roles", label: "ID Roles", ...(idMember ? { count: idMember.roles.length } : {}) }] : []),
    ...(isPerson ? [{ value: "lifecycle", label: "Lifecycle", count: openTasks.length }] : []),
    ...(ledger ? [{ value: "access", label: "Access", count: ledger.entries.length }] : []),
    ...(groups ? [{ value: "groups", label: "Groups", count: groups.length }] : []),
    ...(findings ? [{ value: "risk", label: "Risk", count: findings.filter((f) => !["resolved", "false_positive"].includes(f.status)).length }] : []),
    { value: "relationships", label: "Relationships", count: current.length },
    { value: "attributes", label: "Attributes", count: storedKeys.length },
    ...(canManage ? [{ value: "edit", label: "Edit" }] : []),
    // Owner feedback (21 Oct): the audit history is the last tab.
    ...(activity ? [{ value: "activity", label: "Audit history" }] : []),
  ];

  return (
    <div className="space-y-5">
      <nav aria-label="Breadcrumb" className="text-xs text-muted-foreground">
        <Link href="/identities" className="hover:text-foreground hover:underline">
          Identities
        </Link>
        <span aria-hidden> / </span>
        <span className="text-foreground">{identity.displayName}</span>
      </nav>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="break-words text-[22px] font-semibold tracking-[-0.015em] text-foreground">{identity.displayName}</h1>
          <RecordProvenance record={provenance} className="mt-1" />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone="info">{IDENTITY_TYPE_LABEL[identity.identityType]}</Badge>
            <Badge tone={STATUS_TONE[identity.status]}>{STATUS_LABEL[identity.status]}</Badge>
            {identity.privileged ? <Badge tone="warning">Privileged</Badge> : null}
            {expired ? <Badge tone="danger">Past end date</Badge> : null}
            {needsOwner && !identity.ownerIdentityId ? <Badge tone="danger">No owner</Badge> : null}
          </div>
        </div>
        {isAgent && identity.agentId ? (
          <LinkButton href={`/agents/${identity.agentId}`} variant="outline" size="sm">
            Open the AI agent
          </LinkButton>
        ) : null}
        {/* Owner feedback 2026-10-14: a governed person with no WonderID sign-in can be given one. */}
        {identity.identityType === "HUMAN" && identity.email && !identity.userId && (ctx.permissions.includes("users.invite") || ctx.permissions.includes("users.create")) ? (
          <LinkButton href={`/settings/users/new?identity=${identity.id}`} variant="outline" size="sm">
            Give <BrandName /> access
          </LinkButton>
        ) : null}
      </div>

      {isAgent ? (
        <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          This identity follows its AI agent: name, type, status, purpose and risk come from the agent. Agent ownership, contract and
          lifecycle are managed on the agent.
        </p>
      ) : null}

      {search.merged ? (
        <p role="status" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
          Merged. The other record&apos;s access now belongs to this one.
        </p>
      ) : null}
      {search.unmerged && !merges.length ? (
        <p role="status" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
          The merge was undone. Both records are back as they were.
        </p>
      ) : null}
      {merges.length ? (
        <div className="space-y-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" data-testid="identity-merges">
          {merges.map((m) => {
            const otherId = m.survivorIdentityId === id ? m.mergedIdentityId : m.survivorIdentityId;
            const other = mergeNames.get(otherId);
            const link = (
              <Link href={`/identities/${other?.ref ?? otherId}`} className="text-primary hover:underline">
                {other?.displayName ?? "another record"}
              </Link>
            );
            return (
              <div key={m.id}>
                {m.survivorIdentityId === id ? <>Merged from {link}</> : <>Merged into {link}</>} on {m.mergedAt.slice(0, 10)}
                {m.reason ? ` · ${m.reason}` : ""}
                {canManage ? <UndoMergeForm mergeId={m.id} identityId={id} label={other?.displayName ?? "the merge"} /> : null}
              </div>
            );
          })}
        </div>
      ) : null}

      <Card className="p-4">
        <Tabs tabs={tabs} ariaLabel="Identity sections" defaultValue={tabs.some((t) => t.value === requestedTab) ? requestedTab : "overview"}>
          <TabPanel value="overview" className="pt-4">
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Detail label="Email">{identity.email}</Detail>
              <Detail label="Username / account">{identity.username}</Detail>
              <Detail label="Subtype">{identity.subtype}</Detail>
              {isPerson ? <Detail label="Lifecycle">{identity.lifecycleState ? HUMAN_LIFECYCLE_LABEL[identity.lifecycleState] : null}</Detail> : null}
              {!isPerson ? <Detail label="Owner">{ref(identity.ownerIdentityId)}</Detail> : null}
              {identity.identityType === "EXTERNAL" || isAgent ? <Detail label="Sponsor">{ref(identity.sponsorIdentityId)}</Detail> : null}
              {isPerson ? <Detail label="Manager">{ref(identity.managerIdentityId)}</Detail> : null}
              {isPerson ? <Detail label="Job title">{identity.title}</Detail> : null}
              {isPerson ? <Detail label="Department">{identity.department}</Detail> : null}
              {identity.identityType === "EXTERNAL" ? <Detail label="Organization">{identity.organization}</Detail> : null}
              {isPerson ? <Detail label="Location">{identity.location}</Detail> : null}
              {!isPerson ? <Detail label="Purpose">{identity.purpose}</Detail> : null}
              <Detail label="Start date">{identity.startDate}</Detail>
              <Detail label="End date">{identity.endDate}</Detail>
              <Detail label="Source">
                {identity.sourceSystem === "wonderid" ? <><BrandName /> member</> : identity.sourceSystem}
                {identity.sourceNativeId ? <span className="block font-mono text-xs text-muted-foreground">{identity.sourceNativeId}</span> : null}
              </Detail>
              {isAgent && identity.riskScore !== null ? <Detail label="Risk score">{identity.riskScore}</Detail> : null}
              <Detail label="Added">{new Date(identity.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</Detail>
            </dl>
            {sourceLinks.length ? (
              <details className="mt-5 rounded-md border border-border" data-testid="source-records">
                <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-foreground">
                  Source records <span className="text-muted-foreground">({sourceLinks.length})</span>
                </summary>
                <ul className="divide-y divide-border border-t border-border text-sm">
                  {sourceLinks.map((l) => (
                    <li key={`${l.sourceId}:${l.externalId}`} className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                      <span className="min-w-0">
                        {l.sourceName} <span className="break-all font-mono text-xs text-muted-foreground">{l.externalId}</span>
                        {l.present ? null : <span className="text-xs text-muted-foreground"> · not in the latest full import</span>}
                      </span>
                      {canManage ? <UnlinkSourceRecordButton identityId={identity.id} sourceId={l.sourceId} externalId={l.externalId} label={`${l.sourceName} record ${l.externalId}`} /> : null}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {canManage && personIdentity && !identity.mergedIntoIdentityId ? (
              <p className="mt-5 text-sm">
                {duplicates.length ? (
                  <span className="text-muted-foreground">
                    Possible duplicate: {duplicates.map((d) => d.identity.displayName).join(", ")} ·{" "}
                  </span>
                ) : null}
                <Link href={`/identities/${identity.ref ?? identity.id}/merge`} className="text-primary hover:underline">
                  {duplicates.length ? "Compare and merge" : "Merge with another record"}
                </Link>
              </p>
            ) : null}
            <p className="mt-5 text-xs text-muted-foreground">
              Changes to identities are recorded in the{" "}
              <Link href="/audit?objectType=identity" className="text-primary hover:underline">
                audit trail
              </Link>
              .
            </p>
          </TabPanel>

          {idRoles ? (
            <TabPanel value="id-roles" className="space-y-4 pt-4">
              {!idRoles.ok ? (
                <p role="alert" className="text-sm text-destructive">
                  ID roles couldn&apos;t be loaded. Nothing was changed.
                </p>
              ) : !idMember ? (
                <EmptyState title="No WonderID access" description="They need WonderID access before they can hold an ID role." />
              ) : (
                <>
                  {idMember.status !== "active" ? (
                    <p className="text-xs text-muted-foreground">Held, but not in effect while their membership is {MEMBERSHIP_STATUS_LABEL[idMember.status].toLowerCase()}.</p>
                  ) : null}
                  {idMember.roles.length === 0 ? (
                    <EmptyState title="No ID roles" description="ID roles decide what they can manage in WonderID." />
                  ) : (
                    <ul className="divide-y divide-border rounded-lg border border-border" aria-label="ID roles held">
                      {idMember.roles.map((r) => {
                        const label = r.displayName || roleLabel(r.role);
                        return (
                          <li key={r.role} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2.5 text-sm">
                            <span className="min-w-0">
                              <span className="font-medium text-foreground">{label}</span>
                              <span className="text-muted-foreground"> · {r.custom ? "Custom" : "System"}</span>
                              {r.active ? null : (
                                <Badge tone="warning" className="ml-2">
                                  Inactive
                                </Badge>
                              )}
                              <span className="block text-xs text-muted-foreground">
                                {describeTerms(r.terms, (sid) => scopeName.get(sid) ?? "Not found")}
                                {termsCurrent(r.terms, now) ? "" : " · not in effect"}
                              </span>
                            </span>
                            {canChangeIdRoles ? <RemoveRoleButton userId={idMember.userId} role={r.role} label={label} /> : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {canChangeIdRoles && idRoles.scope ? (
                    <details className="rounded-md border border-border">
                      <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-foreground">Add ID role</summary>
                      <div className="border-t border-border p-3">
                        <AssignRoleForm
                          userId={idMember.userId}
                          roles={idRoles.assignable.map((r) => ({ name: r.name, label: idMember.roles.some((a) => a.role === r.name) ? `${r.displayName} (change terms)` : r.displayName }))}
                          applications={idRoles.scope.applications}
                          agents={idRoles.scope.agents}
                        />
                      </div>
                    </details>
                  ) : null}
                  {canAssignIdRoles && idMember.userId === ctx.userId ? <p className="text-xs text-muted-foreground">Another administrator manages your own ID roles.</p> : null}
                </>
              )}
            </TabPanel>
          ) : null}

          {isPerson ? (
            <TabPanel value="lifecycle" className="space-y-6 pt-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">Lifecycle state</span>
                <Badge tone="info">{identity.lifecycleState ? LIFECYCLE_STATE_LABEL[identity.lifecycleState] : "Not set"}</Badge>
              </div>
              {canManage && identity.lifecycleState ? <LifecycleTransitionForm identityId={identity.id} options={transitionOptions} /> : null}

              <section aria-labelledby="open-work">
                <h2 id="open-work" className="text-sm font-semibold text-foreground">
                  Open work
                </h2>
                {openTasks.length === 0 ? (
                  <p className="mt-1 text-sm text-muted-foreground">Nothing open.</p>
                ) : (
                  <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
                    {openTasks.map((t) => (
                      <li key={t.id} className="grid grid-cols-1 gap-3 px-3 py-3 lg:grid-cols-[1fr_22rem]">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground">{lifecycleTaskTitle(t)}</p>
                          <p className="text-xs text-muted-foreground">
                            {t.eventType ? (LIFECYCLE_EVENT_LABEL[t.eventType] ?? t.eventType) : "Identity rule"} · {LIFECYCLE_TASK_LABEL[t.taskType]?.help}
                            {t.assigneeName ? ` · for ${t.assigneeName}` : ""}
                          </p>
                          {t.taskType === "transfer_ownership" && footprint ? (
                            <p className="mt-1 text-xs text-foreground">
                              {footprint.ownedIdentities + footprint.sponsoredIdentities + footprint.directReports + footprint.ownedAgents === 0
                                ? "Owns, sponsors and manages nothing: close this as Done."
                                : `Owns ${footprint.ownedIdentities} identities, sponsors ${footprint.sponsoredIdentities}, manages ${footprint.directReports}, owns ${footprint.ownedAgents} AI agents.`}
                            </p>
                          ) : null}
                        </div>
                        {canManage ? <LifecycleTaskActions taskId={t.id} taskType={t.taskType} people={people.filter((p) => p.id !== identity.id)} /> : null}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section aria-labelledby="history">
                <h2 id="history" className="text-sm font-semibold text-foreground">
                  History
                </h2>
                {lifecycleEvents.length === 0 ? (
                  <p className="mt-1 text-sm text-muted-foreground">No lifecycle events yet.</p>
                ) : (
                  <ol className="mt-2 space-y-2">
                    {lifecycleEvents.map((e) => (
                      <li key={e.id} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                        <span className="font-medium text-foreground">{LIFECYCLE_EVENT_LABEL[e.eventType] ?? e.eventType}</span>
                        {e.fromState || e.toState ? (
                          <span className="text-muted-foreground">
                            {e.fromState ? LIFECYCLE_STATE_LABEL[e.fromState] : "New"} → {e.toState ? LIFECYCLE_STATE_LABEL[e.toState] : "—"}
                          </span>
                        ) : null}
                        {e.changedFields.filter((f) => f !== "lifecycleState").length ? (
                          <span className="text-xs text-muted-foreground">({e.changedFields.filter((f) => f !== "lifecycleState").join(", ")})</span>
                        ) : null}
                        <span className="text-xs text-muted-foreground">
                          · {e.origin === "source" ? "from an identity source" : e.origin === "schedule" ? "on schedule" : "by a person"} ·{" "}
                          {new Date(e.createdAt).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                        </span>
                        {e.note ? <span className="w-full text-xs text-foreground">“{e.note}”</span> : null}
                      </li>
                    ))}
                  </ol>
                )}
                {lifecycleTasks.some((t) => t.status !== "open") ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {lifecycleTasks.filter((t) => t.status !== "open").length} closed task(s); see the{" "}
                    <Link href="/identities/lifecycle?status=all" className="text-primary hover:underline">
                      lifecycle work
                    </Link>{" "}
                    list.
                  </p>
                ) : null}
              </section>
            </TabPanel>
          ) : null}

          {ledger ? (
            <TabPanel value="access" className="pt-4">
              <AccessLedgerList entries={ledger.entries} refreshed={ledger.refreshed} />
            </TabPanel>
          ) : null}

          {groups ? (
            <TabPanel value="groups" className="pt-4">
              {groups.length === 0 ? (
                <EmptyState title="In no groups" description="WonderID groups this person's user belongs to appear here." />
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {groups.map((g) => (
                    <li key={g.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2.5 text-sm">
                      <span className="min-w-0">
                        <Link href={`/settings/groups/${g.id}`} className="font-medium text-primary hover:underline">
                          {g.name}
                        </Link>
                        <span className="block text-xs text-muted-foreground">{g.roles.length ? `ID roles: ${g.roles.map((r) => r.displayName).join(", ")}` : "No ID roles"}</span>
                      </span>
                      {g.status !== "active" ? <Badge tone="neutral">{g.status}</Badge> : null}
                    </li>
                  ))}
                </ul>
              )}
            </TabPanel>
          ) : null}

          {findings ? (
            <TabPanel value="risk" className="pt-4">
              {findings.length === 0 ? (
                <EmptyState title="No findings" description="Rogue access on this identity's accounts, and an AI agent's own findings, appear here." />
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {findings.map((f) => (
                    <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-sm">
                      <span className="min-w-0">
                        {f.category === "rogue_access" ? (
                          <Link href={`/risk/rogue-accounts/${f.id}`} className="font-medium text-primary hover:underline">
                            {f.title}
                          </Link>
                        ) : f.agentId ? (
                          <Link href={`/risk/rogue/${f.agentId}`} className="font-medium text-primary hover:underline">
                            {f.title}
                          </Link>
                        ) : (
                          <span className="font-medium text-foreground">{f.title}</span>
                        )}
                        <span className="block text-xs text-muted-foreground">
                          {f.ticketNumber ? `${f.ticketNumber} · ` : ""}
                          {f.status.replace(/_/g, " ")} · found {f.createdAt.slice(0, 10)}
                        </span>
                      </span>
                      <SeverityBadge severity={f.severity} />
                    </li>
                  ))}
                </ul>
              )}
            </TabPanel>
          ) : null}

          {activity ? (
            <TabPanel value="activity" className="pt-4">
              {activity.length === 0 ? (
                <EmptyState title="No changes recorded" description="Changes to this identity, its sign-in, its accounts and its access requests appear here." />
              ) : (
                <ol className="divide-y divide-border rounded-lg border border-border">
                  {activity.map((a) => {
                    const { title, detail } = describeAuditEvent(a);
                    return (
                      <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2 text-sm">
                        <span className="min-w-0">
                          <span className="font-medium text-foreground">{title}</span>
                          <span className="block text-xs text-muted-foreground">
                            {a.actorName ? `By ${a.actorName}` : a.actorType === "integration" ? "By a connection" : <>By <BrandName /></>}
                            {detail ? ` · ${detail}` : ""}
                          </span>
                        </span>
                        <span className="flex items-center gap-2 text-xs text-muted-foreground">
                          {a.outcome === "failure" ? <Badge tone="danger">Failed</Badge> : null}
                          <time dateTime={a.createdAt}>{a.createdAt.slice(0, 16).replace("T", " ")} UTC</time>
                        </span>
                      </li>
                    );
                  })}
                </ol>
              )}
              <p className="mt-2 text-xs text-muted-foreground">
                The latest 100.{" "}
                <Link href="/audit" className="text-primary hover:underline">
                  Full audit log
                </Link>
              </p>
            </TabPanel>
          ) : null}

          <TabPanel value="relationships" className="space-y-5 pt-4">
            {current.length === 0 ? (
              <EmptyState title="No current relationships" description={canManage ? "Add one below." : undefined} />
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {current.map((r) => {
                  const other = r.other ? (
                    <Link href={`/identities/${r.other.ref ?? r.other.id}`} className="font-medium text-primary hover:underline">
                      {r.other.displayName}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">an identity</span>
                  );
                  const sentence =
                    r.direction === "outgoing" ? (
                      <>
                        This identity {RELATIONSHIP_LABEL[r.relationshipType]} {other}
                      </>
                    ) : (
                      <>
                        {other} {RELATIONSHIP_LABEL[r.relationshipType]} this identity
                      </>
                    );
                  return (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-sm">
                      <span className="min-w-0">
                        {sentence}
                        {r.validTo ? <span className="block text-xs text-muted-foreground">Until {r.validTo.slice(0, 10)}</span> : null}
                      </span>
                      {canManage ? (
                        <EndRelationshipButton identityId={identity.id} relationshipId={r.id} label={`${RELATIONSHIP_LABEL[r.relationshipType]} ${r.other?.displayName ?? ""}`} />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
            {canManage ? (
              <div>
                <h2 className="mb-2 text-sm font-semibold text-foreground">Add a relationship</h2>
                <AddRelationshipForm identityId={identity.id} candidates={candidates} />
              </div>
            ) : null}
            {past.length ? (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">Ended relationships ({past.length})</summary>
                <ul className="mt-2 space-y-1 text-muted-foreground">
                  {past.map((r) => (
                    <li key={r.id}>
                      {r.direction === "outgoing" ? "This identity" : (r.other?.displayName ?? "An identity")} {RELATIONSHIP_LABEL[r.relationshipType]}{" "}
                      {r.direction === "outgoing" ? (r.other?.displayName ?? "an identity") : "this identity"} · {r.validFrom.slice(0, 10)} to{" "}
                      {r.validTo?.slice(0, 10)}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </TabPanel>

          <TabPanel value="attributes" className="pt-4">
            {shownKeys.length === 0 ? (
              <EmptyState
                title="No attributes"
                description={canManage ? "Define attributes for your organization under Administration → Identity Attributes." : undefined}
              />
            ) : (
              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {shownKeys.map((key) => {
                  const def = byName.get(key);
                  const value = identity.attributes[key];
                  const hidden = def?.sensitive && !canManage;
                  return (
                    <Detail key={key} label={`${def?.displayName ?? key}${def && !def.active ? " (retired)" : ""}`}>
                      {value === undefined || value === null ? null : hidden ? (
                        <span className="text-muted-foreground">Hidden (sensitive)</span>
                      ) : typeof value === "boolean" ? (
                        value ? "Yes" : "No"
                      ) : (
                        String(value)
                      )}
                    </Detail>
                  );
                })}
              </dl>
            )}
          </TabPanel>

          {canManage ? (
            <TabPanel value="edit" className="pt-4">
              <EditIdentityForm
                identity={{
                  id: identity.id,
                  identityType: identity.identityType,
                  displayName: identity.displayName,
                  username: identity.username,
                  email: identity.email,
                  subtype: identity.subtype,
                  status: identity.status,
                  ownerIdentityId: identity.ownerIdentityId,
                  sponsorIdentityId: identity.sponsorIdentityId,
                  managerIdentityId: identity.managerIdentityId,
                  department: identity.department,
                  title: identity.title,
                  location: identity.location,
                  organization: identity.organization,
                  purpose: identity.purpose,
                  startDate: identity.startDate,
                  endDate: identity.endDate,
                  privileged: identity.privileged,
                  attributes: identity.attributes,
                  accountLinked: Boolean(identity.userId) && identity.sourceSystem === "wonderid",
                }}
                people={people.filter((p) => p.id !== identity.id)}
                definitions={definitions}
              />
            </TabPanel>
          ) : null}
        </Tabs>
      </Card>
    </div>
  );
}
