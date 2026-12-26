import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/rbac/requirePagePermission";
import { listTenantMembersWithRoles } from "@/lib/rbac/roles";
import { listAuditLogs } from "@/modules/operations/service";
import { MAX_EXCEPTION_DAYS, SOD_CONFLICT_ACTION, listHeldAccessConflicts, listSoDRules, listSodExceptions, toSoDConflict, violationState } from "@/modules/access-governance/service";
import { listAgents } from "@/modules/agent-identity/service";
import { ApiError } from "@/lib/shared/types/foundation";
import { Badge, Card, EmptyState, LinkButton, TableContainer, Td, Th, Thead, Tr } from "@/modules/ui";
import { DecideSodException, RequestSodException, RevokeSodException } from "./SodExceptionControls";

// SOD › SoD Conflicts (owner request, 2026-10-10): every conflict an SoD
// rule caught, refused or allowed and recorded, read from the audit trail
// `enforceSoD()` writes (so it needs audit.read). Newest first, a page at a
// time (keyset on the audit time, §15).
// ACCESS-P0-22: above them, the identities that hold access an active rule
// says must not be combined, read from their current access.
// ACCESS-P0-22 part 2: each such combination is open, waiting on an
// exception, or mitigated by one until a date; someone with risk.manage asks
// or decides (never their own request or access).

const PAGE_SIZE = 50;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";

export default async function SoDConflictsPage({ searchParams }: { searchParams: Promise<{ before?: string }> }) {
  let ctx;
  try {
    ctx = await requirePagePermission("audit.read");
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) redirect("/sign-in");
    throw err;
  }
  const tenantId = ctx.tenantId!;
  const { before } = await searchParams;
  const cursor = before && !Number.isNaN(Date.parse(before)) ? before : null;
  const canReadPolicies = ctx.permissions.includes("policy.read");
  const canManageRisk = ctx.permissions.includes("risk.manage");
  const [page, members, agents, rules, held, exceptions] = await Promise.all([
    listAuditLogs(tenantId, { action: SOD_CONFLICT_ACTION }, cursor, PAGE_SIZE),
    listTenantMembersWithRoles(tenantId),
    listAgents(tenantId),
    canReadPolicies ? listSoDRules(tenantId) : Promise.resolve([]),
    canReadPolicies && !cursor ? listHeldAccessConflicts(tenantId) : Promise.resolve(null),
    canReadPolicies && !cursor ? listSodExceptions(tenantId) : Promise.resolve([]),
  ]);
  const now = new Date();
  const byId = new Map(exceptions.map((e) => [e.id, e]));
  const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const maxDate = isoDay(now.getTime() + (MAX_EXCEPTION_DAYS - 1) * 86_400_000);
  const defaultDate = isoDay(now.getTime() + 90 * 86_400_000);
  const conflicts = page.entries.map(toSoDConflict);
  const person = new Map(members.map((m) => [m.userId, m.displayName || m.email]));
  const agent = new Map(agents.map((a) => [a.id, a.displayName ?? a.agentName]));
  const policy = new Map(rules.map((r) => [r.policyId, r.policyName]));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-[-0.015em] text-foreground">SoD Conflicts</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Identities holding access that must not be combined, and each time someone tried an action that conflicts with one they had already performed for the same agent.</p>
      </div>
      {held ? (
        <Card className="p-4">
          <h2 className="text-sm font-semibold text-foreground">Access held together now</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            From each identity&apos;s current access, under the rules in effect.{held.capped ? " Only the first 20,000 grants were read." : ""}
          </p>
          <div className="mt-3" data-testid="held-access-conflicts">
            {held.conflicts.length === 0 ? (
              <EmptyState title="Nobody holds a forbidden combination" description="Identities appear here when their access breaks a rule in effect." />
            ) : (
              <TableContainer label="Access held together" bare>
                <Thead>
                  <tr>
                    <Th>Identity</Th>
                    <Th>Holds</Th>
                    <Th>Together with</Th>
                    <Th hideBelow="lg">Rule</Th>
                    <Th>Status</Th>
                  </tr>
                </Thead>
                <tbody>
                  {held.conflicts.map((c, i) => (
                    <Tr key={`${c.identityId}-${c.policyId}-${i}`}>
                      <Td>
                        <Link href={`/identities/${c.identityId}`} className="font-medium text-foreground hover:underline">
                          {c.identityName}
                        </Link>
                      </Td>
                      <Td>{c.left.map((e) => held.names.get(e) ?? "An entitlement").join(", ")}</Td>
                      <Td>{c.right.map((e) => held.names.get(e) ?? "An entitlement").join(", ")}</Td>
                      <Td hideBelow="lg">
                        <Link href={`/policies/${c.policyId}`} className="text-primary hover:underline">
                          {c.policyName}
                        </Link>
                      </Td>
                      <Td>
                        {(() => {
                          const state = violationState(exceptions, c.identityId, c.ruleId, now);
                          if (state.kind === "mitigated")
                            return (
                              <div className="space-y-1">
                                <Badge tone="info">Mitigated until {day(state.expiresAt)}</Badge>
                                {canManageRisk ? <RevokeSodException exceptionId={state.exceptionId} /> : null}
                              </div>
                            );
                          if (state.kind === "pending") {
                            const e = byId.get(state.exceptionId);
                            return (
                              <div className="space-y-1">
                                <Badge tone="warning">Exception waiting</Badge>
                                {canManageRisk && e && state.requestedBy !== ctx.userId ? <DecideSodException exceptionId={e.id} reason={e.reason} control={e.compensatingControl} until={day(e.expiresAt)} /> : null}
                              </div>
                            );
                          }
                          return (
                            <div className="space-y-1">
                              <Badge tone={c.blocking ? "danger" : "warning"}>Violation</Badge>
                              {canManageRisk ? <RequestSodException identityId={c.identityId} ruleId={c.ruleId} maxDate={maxDate} defaultDate={defaultDate} /> : null}
                            </div>
                          );
                        })()}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </TableContainer>
            )}
          </div>
        </Card>
      ) : null}
      <Card className="p-4">
        {conflicts.length === 0 ? (
          <EmptyState title={cursor ? "No older conflicts" : "No conflicts recorded"} description={cursor ? "This is the end of the list." : "Conflicts appear here when an SoD rule in effect catches one."} />
        ) : (
          <TableContainer label="SoD conflicts" bare>
            <Thead>
              <tr>
                <Th>When</Th>
                <Th>Person</Th>
                <Th>Tried</Th>
                <Th hideBelow="lg">Already did</Th>
                <Th hideBelow="lg">Agent</Th>
                <Th>Outcome</Th>
                <Th hideBelow="xl">Policy</Th>
              </tr>
            </Thead>
            <tbody>
              {conflicts.map((c) => (
                <Tr key={c.id}>
                  <Td>
                    <span className="whitespace-nowrap text-sm">{fmt(c.at)}</span>
                  </Td>
                  <Td>{c.actorId ? (person.get(c.actorId) ?? "A former member") : "—"}</Td>
                  <Td>
                    <code className="text-xs">{c.attemptedAction ?? "—"}</code>
                  </Td>
                  <Td hideBelow="lg">
                    <code className="text-xs">{c.conflictingAction ?? "—"}</code>
                  </Td>
                  <Td hideBelow="lg">
                    {c.agentId && agent.has(c.agentId) ? (
                      <Link href={`/agents/${c.agentId}`} className="text-primary hover:underline">
                        {agent.get(c.agentId)}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </Td>
                  <Td>
                    <Badge tone={c.blocked ? "danger" : "warning"}>{c.blocked ? "Refused" : "Allowed, recorded"}</Badge>
                  </Td>
                  <Td hideBelow="xl">
                    {c.policyId && policy.has(c.policyId) ? (
                      <Link href={`/policies/${c.policyId}`} className="text-primary hover:underline">
                        {policy.get(c.policyId)}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </TableContainer>
        )}
        <nav className="mt-3 flex flex-wrap items-center justify-end gap-2 text-sm" aria-label="Pages">
          {cursor ? (
            <LinkButton href="/sod/conflicts" variant="outline" size="sm">
              Newest
            </LinkButton>
          ) : null}
          {page.nextCursor ? (
            <LinkButton href={`/sod/conflicts?before=${encodeURIComponent(page.nextCursor)}`} variant="outline" size="sm">
              Older
            </LinkButton>
          ) : null}
        </nav>
      </Card>
    </div>
  );
}
