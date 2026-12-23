"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { resolveRef } from "@/lib/refs/objectRef";
import { requirePermission } from "@/lib/rbac/requirePermission";
import { refOf } from "@/lib/refs/objectRef";
import { ApiError } from "@/lib/shared/types/foundation";
import {
  addPolicyException,
  addPolicyRule,
  addAccessConflictRule,
  decideSodException,
  requestSodException,
  revokeSodException,
  createDataSource,
  createEntitlement,
  createManualAccessGrant,
  createPolicy,
  publishPolicy,
  decideAccessRequest,
  evaluatePolicies,
  linkEntitlementToDataSource,
  revokeException,
  updateDataSource,
  validateDataSourceInput,
} from "@/modules/access-governance/service";
import type {
  AccessRequestStatus,
  GrantType,
  PolicyAction,
  PolicyCategory,
  PolicyRuleType,
} from "@/lib/shared/types/access-governance";

export async function createEntitlementAction(applicationId: string, formData: FormData) {
  const ctx = await requirePermission("access.manage");
  await createEntitlement(
    ctx.tenantId!,
    applicationId,
    String(formData.get("name") ?? ""),
    String(formData.get("dataClassification") ?? "") || undefined,
  );
  redirect("/access");
}

export async function createManualGrantAction(agentId: string, formData: FormData) {
  const ctx = await requirePermission("access.manage");
  await createManualAccessGrant(
    ctx.tenantId!,
    ctx.userId,
    String(formData.get("accountId")),
    String(formData.get("entitlementId")),
    formData.get("grantType") as GrantType,
  );
  redirect(`/access/agents/${await refOf(ctx.tenantId!, "agents", agentId)}`);
}

export async function evaluateAgentAction(agentId: string) {
  const ctx = await requirePermission("access.read");
  await evaluatePolicies(ctx.tenantId!, agentId);
  redirect(`/access/agents/${await refOf(ctx.tenantId!, "agents", agentId)}`);
}

export async function decideAccessRequestAction(requestId: string, formData: FormData) {
  const ctx = await requirePermission("access.approve");
  await decideAccessRequest(ctx.tenantId!, ctx.userId, requestId, formData.get("decision") as AccessRequestStatus);
  redirect("/access/requests");
}

export async function createPolicyAction(formData: FormData) {
  const ctx = await requirePermission("policy.create");
  // ACCESS-P0-12: "publish now" makes it take effect, which needs policy.publish.
  const status = formData.get("status") === "active" ? "active" : "draft";
  if (status === "active" && !ctx.permissions.includes("policy.publish")) {
    throw new ApiError(403, "FORBIDDEN", "Publishing a policy requires policy.publish; save it as a draft instead");
  }
  const targetType = String(formData.get("targetType") ?? "");
  const targetValue = String(formData.get("targetValue") ?? "").trim();
  const policy = await createPolicy(
    ctx.tenantId!,
    {
      name: String(formData.get("name") ?? ""),
      policyCategory: formData.get("policyCategory") as PolicyCategory,
      action: formData.get("action") as PolicyAction,
      status,
      priority: Number.parseInt(String(formData.get("priority") ?? "0"), 10) || 0,
      scope: targetType && targetValue ? { targets: [{ type: targetType, value: targetValue }] } : {},
    },
    ctx.userId,
  );
  redirect(`/policies/${policy.ref ?? policy.id}`);
}

/** FOUNDATION-P0-34: a policy's page is addressed by its number. */
async function policyPath(tenantId: string, policyId: string): Promise<string> {
  const found = await resolveRef(tenantId, "policies", policyId);
  return `/policies/${found?.ref ?? policyId}`;
}

/** ACCESS-P0-12 — publish a draft or disabled policy; returns the real result for the button. */
export async function publishPolicyAction(policyId: string): Promise<{ ok: boolean; message: string }> {
  const ctx = await requirePermission("policy.publish");
  try {
    const p = await publishPolicy(ctx.tenantId!, ctx.userId, policyId);
    revalidatePath("/policies/[id]", "page");
    return { ok: true, message: `Published as version ${p.version}.` };
  } catch (err) {
    const e = err as { message?: string; code?: string };
    return { ok: false, message: e?.message || e?.code || "Publishing failed" };
  }
}

export async function addPolicyRuleAction(policyId: string, formData: FormData) {
  const ctx = await requirePermission("policy.update");
  const condition = JSON.parse(String(formData.get("condition") ?? "{}"));
  await addPolicyRule(ctx.tenantId!, policyId, formData.get("ruleType") as PolicyRuleType, condition, ctx.userId);
  redirect(await policyPath(ctx.tenantId!, policyId));
}

// ACCESS-P0-07 — policy_exceptions is now the canonical governance
// exception model; this action stays the policy-scoped entry point.
export async function addPolicyExceptionAction(policyId: string, formData: FormData) {
  const ctx = await requirePermission("policy.update");
  await addPolicyException(ctx.tenantId!, policyId, ctx.userId, {
    reason: String(formData.get("reason") ?? ""),
    agentId: String(formData.get("agentId") ?? "") || undefined,
    expiresAt: String(formData.get("expiresAt") ?? "") || undefined,
    businessJustification: String(formData.get("businessJustification") ?? "") || undefined,
    compensatingControl: String(formData.get("compensatingControl") ?? "") || undefined,
    residualRisk: (formData.get("residualRisk") as "low" | "medium" | "high" | "critical" | null) || undefined,
  });
  redirect(await policyPath(ctx.tenantId!, policyId));
}

export async function revokeExceptionAction(policyId: string, exceptionId: string) {
  const ctx = await requirePermission("policy.update");
  await revokeException(ctx.tenantId!, ctx.userId, exceptionId);
  redirect(await policyPath(ctx.tenantId!, policyId));
}

/**
 * ACCESS-P0-13 — data sources. These return a state for the form to show
 * (the real result or the real error) instead of redirecting, so a
 * rejected input is never presented as saved (§17.5).
 */
export type DataSourceFormState = { status: "idle" } | { status: "saved"; message: string } | { status: "error"; message: string };

function formError(err: unknown): DataSourceFormState {
  const e = err as { message?: string; code?: string };
  return { status: "error", message: e?.message || e?.code || "Something went wrong" };
}

export async function createDataSourceAction(_prev: DataSourceFormState, formData: FormData): Promise<DataSourceFormState> {
  const ctx = await requirePermission("access.manage");
  try {
    const input = validateDataSourceInput({
      name: formData.get("name"),
      kind: formData.get("kind"),
      applicationId: formData.get("applicationId") || null,
      classification: formData.get("classification"),
      owner: formData.get("owner"),
      description: formData.get("description"),
    });
    const created = await createDataSource(ctx.tenantId!, ctx.userId, input);
    revalidatePath("/access/data-sources");
    return { status: "saved", message: `Added ${created.name}.` };
  } catch (err) {
    return formError(err);
  }
}

export async function linkEntitlementDataSourceAction(_prev: DataSourceFormState, formData: FormData): Promise<DataSourceFormState> {
  const ctx = await requirePermission("access.manage");
  try {
    const entitlementId = String(formData.get("entitlementId") ?? "");
    const dataSourceId = String(formData.get("dataSourceId") ?? "");
    if (!entitlementId || !dataSourceId) return { status: "error", message: "Choose an entitlement and a data source." };
    await linkEntitlementToDataSource(ctx.tenantId!, ctx.userId, entitlementId, dataSourceId);
    revalidatePath("/access/data-sources");
    return { status: "saved", message: "Linked." };
  } catch (err) {
    return formError(err);
  }
}

export async function reclassifyDataSourceAction(dataSourceId: string, _prev: DataSourceFormState, formData: FormData): Promise<DataSourceFormState> {
  const ctx = await requirePermission("access.manage");
  try {
    await updateDataSource(ctx.tenantId!, ctx.userId, dataSourceId, { classification: String(formData.get("classification") ?? "") || null });
    revalidatePath("/access/data-sources");
    return { status: "saved", message: "Saved." };
  } catch (err) {
    return formError(err);
  }
}

// ACCESS-P0-22: a rule naming access one identity must not hold together,
// added to an identity policy as a new version of it.
export type AccessRuleState = { status: "idle" } | { status: "saved"; message: string } | { status: "error"; message: string };

export async function addAccessConflictRuleAction(_prev: AccessRuleState, formData: FormData): Promise<AccessRuleState> {
  const ctx = await requirePermission("policy.update");
  try {
    await addAccessConflictRule(ctx.tenantId!, ctx.userId, {
      policyId: formData.get("policyId"),
      left: formData.getAll("left").map(String),
      right: formData.getAll("right").map(String),
    });
    revalidatePath("/sod");
    return { status: "saved", message: "Rule added. It applies while its policy is in effect." };
  } catch (err) {
    const e = err as { message?: string; code?: string };
    return { status: "error", message: e?.message || e?.code || "The rule could not be added." };
  }
}

// ACCESS-P0-22 part 2: exceptions to access that must not be combined. One
// person with risk management asks (owning the compensating control); a
// different one decides. The service refuses self-decisions; the database
// repeats the four-eyes rule.
export type SodExceptionState = { status: "idle" } | { status: "saved"; message: string } | { status: "error"; message: string };

const failed = (err: unknown, fallback: string): SodExceptionState => {
  const e = err as { message?: string; code?: string };
  return { status: "error", message: e?.message || e?.code || fallback };
};

export async function requestSodExceptionAction(_prev: SodExceptionState, formData: FormData): Promise<SodExceptionState> {
  const ctx = await requirePermission("risk.manage");
  try {
    await requestSodException(ctx.tenantId!, ctx.userId, {
      identityId: formData.get("identityId"),
      ruleId: formData.get("ruleId"),
      reason: formData.get("reason"),
      compensatingControl: formData.get("compensatingControl"),
      expiresOn: formData.get("expiresOn"),
    });
    revalidatePath("/sod/conflicts");
    return { status: "saved", message: "Exception requested. Another person with risk management decides it." };
  } catch (err) {
    return failed(err, "The exception could not be requested.");
  }
}

export async function decideSodExceptionAction(_prev: SodExceptionState, formData: FormData): Promise<SodExceptionState> {
  const ctx = await requirePermission("risk.manage");
  const decision = formData.get("decision") === "approve" ? "approve" : "reject";
  try {
    await decideSodException(ctx.tenantId!, ctx.userId, String(formData.get("exceptionId") ?? ""), decision, String(formData.get("note") ?? ""));
    revalidatePath("/sod/conflicts");
    return { status: "saved", message: decision === "approve" ? "Approved. The combination is mitigated until the end date." : "Rejected. The combination stays a violation." };
  } catch (err) {
    return failed(err, "The decision could not be saved.");
  }
}

export async function revokeSodExceptionAction(_prev: SodExceptionState, formData: FormData): Promise<SodExceptionState> {
  const ctx = await requirePermission("risk.manage");
  try {
    await revokeSodException(ctx.tenantId!, ctx.userId, String(formData.get("exceptionId") ?? ""));
    revalidatePath("/sod/conflicts");
    return { status: "saved", message: "Revoked. The combination is a violation again." };
  } catch (err) {
    return failed(err, "The exception could not be revoked.");
  }
}
