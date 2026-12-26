import "server-only";

import { supabaseServer, supabaseServiceRole } from "@/lib/db/supabaseServer";
import { writeAudit } from "@/lib/audit/writeAudit";
import { ApiError } from "@/lib/shared/types/foundation";
import { DEFAULT_LIST_LIMIT } from "@/lib/shared/pagination";
import type {
  Agent,
  AgentCriticality,
  AgentEnvironment,
  AgentFilter,
  CreateAgentResult,
} from "@/lib/shared/types/agent-identity";
import { toAgent } from "./mappers";
import { maybeMarkCertificationDue } from "./lifecycle";

export type CreateAgentInput = {
  agentName: string;
  agentType: string;
  displayName?: string;
  description?: string;
  purpose?: string;
  agentFramework?: string;
  modelProvider?: string;
  modelName?: string;
  modelVersion?: string;
  runtime?: string;
  environment?: AgentEnvironment;
  criticality?: AgentCriticality;
  dataClassification?: string;
  sourceSystem?: string;
  sourceObjectId?: string;
};

/**
 * IDENTITY-P0-04 — runs the duplicate-candidate check before ever inserting
 * a new `agents` row. If an existing agent scores at/above the match
 * threshold, the registration is diverted into a reviewable duplicate
 * candidate instead of silently creating a second record for the same
 * real-world agent; the caller (API route / server action) must present
 * that outcome to the user rather than assuming a new agent was created.
 */
export async function createAgent(
  tenantId: string,
  actorId: string,
  input: CreateAgentInput,
): Promise<CreateAgentResult> {
  if (!input.agentName.trim()) throw new ApiError(400, "INVALID_INPUT", "agentName is required");
  if (!input.agentType.trim()) throw new ApiError(400, "INVALID_INPUT", "agentType is required");

  const { findDuplicateCandidate, createDuplicateCandidate } = await import("./duplicates");
  const match = await findDuplicateCandidate(tenantId, input);
  if (match) {
    const candidate = await createDuplicateCandidate(
      tenantId,
      actorId,
      match.agent.id,
      input,
      match.score,
      match.matchedKeys,
    );
    return { kind: "duplicate_candidate", candidate };
  }

  const agent = await createAgentRow(tenantId, actorId, input);
  return { kind: "created", agent };
}

/**
 * The actual `agents` insert, extracted so both the normal registration
 * path above and `confirmDistinctAndRegister()` (a reviewer overriding a
 * duplicate-candidate finding) share one insert implementation. Runs as the
 * calling user via supabaseServer() — RLS's `with check (tenant_id in
 * (select current_tenant_ids()))` on `agents` (see
 * supabase/migrations/0012_identity_agents.sql) is the tenant-isolation
 * backstop; `agent.create` permission is enforced by the caller via
 * requirePermission() before this is invoked.
 */
export async function createAgentRow(
  tenantId: string,
  actorId: string,
  input: CreateAgentInput,
): Promise<Agent> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase
    .from("agents")
    .insert({
      tenant_id: tenantId,
      agent_name: input.agentName,
      agent_type: input.agentType,
      display_name: input.displayName ?? null,
      description: input.description ?? null,
      purpose: input.purpose ?? null,
      agent_framework: input.agentFramework ?? null,
      model_provider: input.modelProvider ?? null,
      model_name: input.modelName ?? null,
      model_version: input.modelVersion ?? null,
      runtime: input.runtime ?? null,
      environment: input.environment ?? "production",
      criticality: input.criticality ?? "medium",
      data_classification: input.dataClassification ?? null,
      source_system: input.sourceSystem ?? "manual",
      source_object_id: input.sourceObjectId ?? null,
    })
    .select()
    .single();

  if (error || !data) {
    throw new ApiError(500, "CREATE_FAILED", error?.message ?? "Failed to create agent");
  }

  await writeAudit({
    tenantId,
    actorId,
    actorType: "user",
    action: "agent.registered",
    objectType: "agent",
    objectId: data.id,
    outcome: "success",
    metadata: { agentName: input.agentName, agentType: input.agentType },
  });

  return toAgent(data);
}

/**
 * Fetches a single agent scoped to the caller's tenant via RLS. Lazily
 * resolves the ACTIVE -> CERTIFICATION_DUE transition on read per
 * IDENTITY-P0-02.1's note that this "can be computed on read rather than
 * requiring a background cron."
 */
export async function getAgent(tenantId: string, agentId: string): Promise<Agent | null> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase
    .from("agents")
    .select()
    .eq("id", agentId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  if (!data) return null;

  const agent = toAgent(data);
  return maybeMarkCertificationDue(tenantId, agent);
}

/**
 * Lists agents in the caller's tenant. `filter.status ===
 * "discovered_unregistered"` was IDENTITY-P0-01.3's original discovery-inbox
 * filter, kept returning an empty `Agent[]` here for backward compatibility
 * with any existing caller of this exact shape — but the real, reconciled
 * discovery inbox (three categories: new/likely-duplicate/orphaned, a
 * different shape than `Agent[]`) is now `buildDiscoveryInbox()`
 * (IDENTITY-P0-05, ./discovery.ts), reading through Integration Agent's now-
 * published `getNormalizedObjects()` contract. See the Identity Agent audit
 * log's 2026-09-14 entry.
 */
export async function listAgents(tenantId: string, filter?: AgentFilter): Promise<Agent[]> {
  if (filter?.status === "discovered_unregistered") {
    return [];
  }

  const supabase = await supabaseServer();
  // Explicit tenant filter, not RLS alone (CLAUDE.md §14): RLS admits every
  // tenant the user is an active member of, so without this a member of two
  // organizations saw both organizations' agents in whichever one was
  // selected (found 2026-09-25, codebase-map D10).
  let query = supabase
    .from("agents")
    .select()
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(DEFAULT_LIST_LIMIT);
  if (filter?.lifecycleState) {
    query = query.eq("lifecycle_state", filter.lifecycleState);
  }

  const { data, error } = await query;
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);

  const agents = (data ?? []).map(toAgent);
  return Promise.all(agents.map((a) => maybeMarkCertificationDue(tenantId, a)));
}

/**
 * RISK-P0-02.1 — the sink for `agents.risk_score`, the deterministic
 * weighted score `evaluateAgentRisk()` (Risk Agent) recomputes on every
 * evaluation run. This is a system-triggered side effect of risk
 * evaluation (not a user editing the agent through `agent.update`), so it
 * runs via the service-role client and — per CLAUDE.md §14 — must verify
 * the tenant_id of the row it touches itself, visibly, since RLS isn't
 * doing that job for a service-role caller. No separate audit event: a
 * routine score refresh is not itself a new security-relevant state
 * change (matching `createOrUpdateFinding()`'s own discipline of only
 * auditing a genuinely new state, not every re-evaluation refresh).
 */
/**
 * The names and page numbers of a set of agents, for lists in other modules
 * that hold agent ids (a campaign's items). One query, read as the user under
 * RLS and filtered by tenant (§14, §15.1 #4). Unknown ids are left out.
 */
export async function getAgentLabels(tenantId: string, agentIds: string[]): Promise<Record<string, { name: string; ref: number | null }>> {
  const ids = [...new Set(agentIds.filter(Boolean))];
  if (ids.length === 0) return {};
  const supabase = await supabaseServer();
  const { data, error } = await supabase.from("agents").select("id, agent_name, display_name, ref").eq("tenant_id", tenantId).in("id", ids);
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  const labels: Record<string, { name: string; ref: number | null }> = {};
  for (const a of (data ?? []) as Array<{ id: string; agent_name: string; display_name: string | null; ref: number | null }>) {
    labels[a.id] = { name: a.display_name || a.agent_name, ref: a.ref ?? null };
  }
  return labels;
}

export async function updateAgentRiskScore(tenantId: string, agentId: string, riskScore: number): Promise<void> {
  const supabase = supabaseServiceRole();
  const { error } = await supabase
    .from("agents")
    .update({ risk_score: riskScore })
    .eq("id", agentId)
    .eq("tenant_id", tenantId);
  if (error) throw new ApiError(500, "UPDATE_FAILED", error.message);
}

/**
 * WID-C03 (owner decision 2026-10-12): turns "gateway only" on or off for
 * an agent. When on, an action the agent takes around the Runtime Gateway
 * is a critical finding and suspends the agent at the gateway. The route
 * checks `runtime.emergency` (arming an automatic emergency control);
 * the update runs under the caller's session (RLS) with an explicit tenant
 * filter, and is audited.
 */
export async function setAgentGatewayOnly(tenantId: string, actorId: string, agentId: string, enabled: unknown): Promise<Agent> {
  if (typeof enabled !== "boolean") throw new ApiError(400, "VALIDATION_FAILED", "enabled: true or false");
  const supabase = await supabaseServer();
  const { data, error } = await supabase.from("agents").update({ gateway_only: enabled }).eq("id", agentId).eq("tenant_id", tenantId).select().maybeSingle();
  if (error) throw new ApiError(500, "UPDATE_FAILED", error.message);
  if (!data || data.tenant_id !== tenantId) throw new ApiError(404, "AGENT_NOT_FOUND");
  await writeAudit({
    tenantId,
    actorId,
    actorType: "user",
    action: "agent.gateway_only_changed",
    objectType: "agent",
    objectId: agentId,
    outcome: "success",
    metadata: { enabled },
  });
  return toAgent(data);
}
