import "server-only";

import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import { writeAudit } from "@/lib/audit/writeAudit";
import { ApiError } from "@/lib/shared/types/foundation";
import { accessConflictRulesFrom } from "./accessSodRules";
import { decisionRefusal, inForceKeys, requestRefusal, validateSodExceptionInput, type SodExceptionRow, type SodExceptionStatus } from "./accessSodExceptionRules";

/**
 * ACCESS-P0-22 part 2 — exceptions to access-combination SoD (rules in
 * accessSodExceptionRules.ts), stored in the canonical `policy_exceptions`
 * table with scope 'access_combination' (migration 0214).
 *
 * Every write uses the service role with the tenant checked on every row
 * (§14); members cannot write these rows directly (0214's insert policy).
 * Callers check `risk.manage` first; these functions add the separation
 * checks (nobody decides their own request or their own access), which the
 * database repeats (four-eyes constraint). Every attempt is audited,
 * refusals included (#11).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCOPE = "access_combination";
const COLUMNS = "id, tenant_id, policy_id, scope_id, identity_id, status, expires_at, requested_by, owner_id, reason, compensating_control, decided_by, decided_at, created_at";

type Row = {
  id: string;
  tenant_id: string;
  policy_id: string;
  scope_id: string;
  identity_id: string;
  status: SodExceptionStatus;
  expires_at: string;
  requested_by: string;
  owner_id: string;
  reason: string;
  compensating_control: string;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
};

export type SodException = SodExceptionRow & {
  policyId: string;
  ownerId: string;
  reason: string;
  compensatingControl: string;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
};

const toException = (r: Row): SodException => ({
  id: r.id,
  identityId: r.identity_id,
  ruleId: r.scope_id,
  policyId: r.policy_id,
  status: r.status,
  expiresAt: r.expires_at,
  requestedBy: r.requested_by,
  ownerId: r.owner_id,
  reason: r.reason,
  compensatingControl: r.compensating_control,
  decidedBy: r.decided_by,
  decidedAt: r.decided_at,
  createdAt: r.created_at,
});

/** The signed-in user behind an identity, if any (tenant filtered). */
async function identityUser(tenantId: string, identityId: string): Promise<{ exists: boolean; userId: string | null }> {
  const { data, error } = await supabaseServiceRole().from("identities").select("id, tenant_id, user_id").eq("tenant_id", tenantId).eq("id", identityId).maybeSingle();
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  if (!data || data.tenant_id !== tenantId) return { exists: false, userId: null };
  return { exists: true, userId: (data.user_id as string | null) ?? null };
}

/** The rule's identity policy, if the rule is an access-combination rule of this organization. */
async function ruleOwner(tenantId: string, ruleId: string): Promise<{ policyId: string; policyName: string } | null> {
  const { data, error } = await supabaseServiceRole()
    .from("policy_rules")
    .select("id, rule_type, condition, created_at, policies!inner(id, tenant_id, name, status, action, policy_category)")
    .eq("id", ruleId)
    .eq("policies.tenant_id", tenantId)
    .eq("policies.policy_category", "identity")
    .maybeSingle();
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  if (!data) return null;
  const p = (data as unknown as { policies: { id: string; tenant_id: string; name: string; status: "active"; action: string } }).policies;
  if (p.tenant_id !== tenantId) return null;
  const rules = accessConflictRulesFrom(tenantId, [{ ...p, policy_rules: [{ id: data.id as string, rule_type: data.rule_type as string, condition: data.condition, created_at: data.created_at as string }] }]);
  return rules.length ? { policyId: p.id, policyName: p.name } : null;
}

async function audit(tenantId: string, actorId: string, action: string, object: { type: "policy_exception" | "identity"; id: string }, outcome: "success" | "failure", metadata: Record<string, unknown>) {
  await writeAudit({ tenantId, actorId, actorType: "user", action, objectType: object.type, objectId: object.id, outcome, metadata });
}

/**
 * Asks to accept a combination for one identity under one rule. The
 * requester owns the compensating control. Refused for one's own access, an
 * unknown identity or rule, or when an exception is already open.
 */
export async function requestSodException(
  tenantId: string,
  actorId: string,
  input: { identityId?: unknown; ruleId?: unknown; reason?: unknown; compensatingControl?: unknown; expiresOn?: unknown },
  now = new Date(),
): Promise<SodException> {
  const identityId = typeof input.identityId === "string" ? input.identityId : "";
  const ruleId = typeof input.ruleId === "string" ? input.ruleId : "";
  if (!UUID_RE.test(identityId) || !UUID_RE.test(ruleId)) throw new ApiError(400, "VALIDATION_FAILED", "Choose the identity and the rule.");
  const valid = validateSodExceptionInput(input, now);
  if (!valid.ok) throw new ApiError(400, "VALIDATION_FAILED", valid.message);
  const [identity, rule] = await Promise.all([identityUser(tenantId, identityId), ruleOwner(tenantId, ruleId)]);
  if (!identity.exists || !rule) throw new ApiError(404, "NOT_FOUND", "No such identity or rule in this organization.");
  const refusal = requestRefusal(actorId, identity.userId);
  if (refusal) {
    await audit(tenantId, actorId, "access.sod_exception_requested", { type: "identity", id: identityId }, "failure", { identityId, ruleId, code: refusal.code });
    throw new ApiError(403, refusal.code, refusal.message);
  }
  const { data, error } = await supabaseServiceRole()
    .from("policy_exceptions")
    .insert({
      tenant_id: tenantId,
      scope_type: SCOPE,
      policy_id: rule.policyId,
      scope_id: ruleId,
      identity_id: identityId,
      reason: valid.value.reason,
      compensating_control: valid.value.compensatingControl,
      expires_at: valid.value.expiresAt,
      status: "pending",
      requested_by: actorId,
      owner_id: actorId,
    })
    .select(COLUMNS)
    .single();
  if (error?.code === "23505") throw new ApiError(409, "EXCEPTION_OPEN", "An exception for this identity and rule is already waiting or in force.");
  if (error || !data) throw new ApiError(500, "CREATE_FAILED", error?.message ?? "The exception could not be requested.");
  const row = data as unknown as Row;
  if (row.tenant_id !== tenantId) throw new ApiError(500, "CREATE_FAILED", "Tenant mismatch");
  await audit(tenantId, actorId, "access.sod_exception_requested", { type: "policy_exception", id: row.id }, "success", { identityId, ruleId, policyId: rule.policyId, expiresAt: row.expires_at });
  return toException(row);
}

async function loadException(tenantId: string, exceptionId: string): Promise<Row> {
  if (!UUID_RE.test(exceptionId)) throw new ApiError(404, "NOT_FOUND", "No such exception.");
  const { data, error } = await supabaseServiceRole().from("policy_exceptions").select(COLUMNS).eq("tenant_id", tenantId).eq("id", exceptionId).eq("scope_type", SCOPE).maybeSingle();
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  const row = data as unknown as Row | null;
  if (!row || row.tenant_id !== tenantId) throw new ApiError(404, "NOT_FOUND", "No such exception.");
  return row;
}

/**
 * Approves or rejects a pending request. The decider is neither the
 * requester nor the identity holding the combination. The update only
 * applies while the row is still pending, so two deciders cannot both win.
 */
export async function decideSodException(tenantId: string, actorId: string, exceptionId: string, decision: "approve" | "reject", note?: string, now = new Date()): Promise<SodException> {
  const row = await loadException(tenantId, exceptionId);
  const identity = await identityUser(tenantId, row.identity_id);
  const refusal = decisionRefusal(actorId, { status: row.status, requestedBy: row.requested_by }, identity.userId);
  if (refusal) {
    await audit(tenantId, actorId, "access.sod_exception_decided", { type: "policy_exception", id: row.id }, "failure", { decision, code: refusal.code });
    throw new ApiError(refusal.code === "NOT_PENDING" ? 409 : 403, refusal.code, refusal.message);
  }
  if (decision === "approve" && new Date(row.expires_at).getTime() <= now.getTime()) throw new ApiError(409, "EXPIRED", "This request's end date has passed; ask again with a new date.");
  const at = now.toISOString();
  const changes =
    decision === "approve"
      ? { status: "active", approved_by: actorId, decided_by: actorId, decided_at: at, start_date: at, decision_note: note?.trim().slice(0, 1000) || null }
      : { status: "rejected", decided_by: actorId, decided_at: at, decision_note: note?.trim().slice(0, 1000) || null };
  const { data, error } = await supabaseServiceRole().from("policy_exceptions").update(changes).eq("tenant_id", tenantId).eq("id", row.id).eq("status", "pending").select(COLUMNS).maybeSingle();
  if (error) throw new ApiError(500, "UPDATE_FAILED", error.message);
  if (!data) throw new ApiError(409, "NOT_PENDING", "This exception has already been decided.");
  await audit(tenantId, actorId, "access.sod_exception_decided", { type: "policy_exception", id: row.id }, "success", { decision, identityId: row.identity_id, ruleId: row.scope_id, expiresAt: row.expires_at });
  return toException(data as unknown as Row);
}

/** Ends an exception in force early; the combination is a violation again at once. */
export async function revokeSodException(tenantId: string, actorId: string, exceptionId: string, now = new Date()): Promise<void> {
  const row = await loadException(tenantId, exceptionId);
  if (row.status !== "active") throw new ApiError(409, "NOT_ACTIVE", "Only an approved exception can be revoked.");
  const { data, error } = await supabaseServiceRole()
    .from("policy_exceptions")
    .update({ status: "revoked", revoked_by: actorId, revoked_at: now.toISOString() })
    .eq("tenant_id", tenantId)
    .eq("id", row.id)
    .eq("status", "active")
    .select("id")
    .maybeSingle();
  if (error) throw new ApiError(500, "UPDATE_FAILED", error.message);
  if (!data) throw new ApiError(409, "NOT_ACTIVE", "Only an approved exception can be revoked.");
  await audit(tenantId, actorId, "access.sod_exception_revoked", { type: "policy_exception", id: row.id }, "success", { identityId: row.identity_id, ruleId: row.scope_id });
}

/** Pending and approved SoD exceptions (expired ones included, so the page can say so), newest first, at most 1,000. */
export async function listSodExceptions(tenantId: string, identityId?: string): Promise<SodException[]> {
  let query = supabaseServiceRole().from("policy_exceptions").select(COLUMNS).eq("tenant_id", tenantId).eq("scope_type", SCOPE).in("status", ["pending", "active"]);
  if (identityId) query = query.eq("identity_id", identityId);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(1000);
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  return ((data ?? []) as unknown as Row[]).filter((r) => r.tenant_id === tenantId).map(toException);
}

/** identity|rule keys of one identity's exceptions in force, for the preventive check. A failed read throws (never permission). */
export async function exceptionKeysInForce(tenantId: string, identityId: string, now = new Date()): Promise<Set<string>> {
  return inForceKeys(await listSodExceptions(tenantId, identityId), now);
}
