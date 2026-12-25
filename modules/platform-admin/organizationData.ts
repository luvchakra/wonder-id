import "server-only";

import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import { ApiError } from "@/lib/shared/types/foundation";
import { writePlatformAudit } from "./auditLog";
import { EXPORT_PAGE_SIZE, NO_PURGE, approvalProblem, toPlanRow, type PurgePlanRow, type PurgeRequest, type PurgeSettings } from "./organizationDataRules";

/**
 * ID-26: export a closed organization's data, and delete it once nothing
 * requires keeping it (migration 0219). Vendor console only: every caller
 * has passed requirePlatformAdmin(). The service role is used because these
 * are vendor operations on one organization named by id; every database
 * function filters by that tenant_id (§14).
 */

type RequestRow = { id: string; tenant_id: string; status: PurgeRequest["status"]; requested_by: string; requested_at: string; reason: string };
const toRequest = (r: RequestRow): PurgeRequest => ({ id: r.id, tenantId: r.tenant_id, status: r.status, requestedBy: r.requested_by, requestedAt: r.requested_at, reason: r.reason });

/** The deletion timeline and switch (Global Configuration). Unreadable means off (§17.4: a missing policy is never permission). */
export async function getPurgeSettings(): Promise<PurgeSettings> {
  const { data, error } = await supabaseServiceRole().from("platform_organization_purge_settings").select("grace_days, enabled").eq("id", true).maybeSingle();
  if (error || !data) return NO_PURGE;
  return { graceDays: (data.grace_days as number | null) ?? null, enabled: data.enabled === true };
}

export async function savePurgeSettings(actorId: string, next: PurgeSettings): Promise<void> {
  const before = await getPurgeSettings();
  const { error } = await supabaseServiceRole()
    .from("platform_organization_purge_settings")
    .update({ grace_days: next.graceDays, enabled: next.enabled, updated_at: new Date().toISOString(), updated_by: actorId })
    .eq("id", true);
  if (error) throw new ApiError(500, "UPDATE_FAILED", error.message);
  await writePlatformAudit({ actorId, action: "platform.organization_purge_settings_updated", oldValue: before, newValue: next, result: "success" });
}

/** The dry run: every closed organization (or one), what it holds and whether it may be deleted. Reads only. */
export async function getPurgePlan(tenantId?: string): Promise<PurgePlanRow[]> {
  const { data, error } = await supabaseServiceRole().rpc("organization_purge_plan", tenantId ? { p_tenant: tenantId } : {});
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(toPlanRow);
}

export async function getOpenPurgeRequest(tenantId: string): Promise<PurgeRequest | null> {
  const { data, error } = await supabaseServiceRole()
    .from("organization_purge_requests")
    .select("id, tenant_id, status, requested_by, requested_at, reason")
    .eq("tenant_id", tenantId)
    .eq("status", "requested")
    .maybeSingle();
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  return data ? toRequest(data as RequestRow) : null;
}

async function closedTenant(tenantId: string): Promise<{ id: string; slug: string; name: string }> {
  const { data, error } = await supabaseServiceRole().from("tenants").select("id, slug, name, status").eq("id", tenantId).maybeSingle();
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  if (!data) throw new ApiError(404, "TENANT_NOT_FOUND");
  if (data.status !== "deprovisioned") throw new ApiError(409, "NOT_CLOSED", "Only a decommissioned organization's data can be exported or deleted.");
  return { id: data.id as string, slug: data.slug as string, name: data.name as string };
}

/** The first platform administrator asks for the deletion. Nothing is deleted here. */
export async function requestPurge(actorId: string, tenantId: string, reason: string): Promise<PurgeRequest> {
  const text = reason.trim();
  if (text.length < 3 || text.length > 500) throw new ApiError(400, "INVALID_INPUT", "Give a reason of 3 to 500 characters.");
  const tenant = await closedTenant(tenantId);
  const { data, error } = await supabaseServiceRole()
    .from("organization_purge_requests")
    .insert({ tenant_id: tenant.id, tenant_slug: tenant.slug, tenant_name: tenant.name, reason: text, requested_by: actorId })
    .select("id, tenant_id, status, requested_by, requested_at, reason")
    .single();
  if (error) {
    if (error.code === "23505") throw new ApiError(409, "ALREADY_REQUESTED", "A deletion is already waiting for approval.");
    throw new ApiError(500, "INSERT_FAILED", error.message);
  }
  await writePlatformAudit({ actorId, tenantId, action: "platform.organization_purge_requested", newValue: { requestId: data.id }, result: "success" });
  return toRequest(data as RequestRow);
}

export async function cancelPurge(actorId: string, tenantId: string): Promise<void> {
  const open = await getOpenPurgeRequest(tenantId);
  if (!open) throw new ApiError(404, "NOT_OPEN");
  const { error } = await supabaseServiceRole()
    .from("organization_purge_requests")
    .update({ status: "cancelled", decided_by: actorId, decided_at: new Date().toISOString() })
    .eq("id", open.id)
    .eq("tenant_id", tenantId)
    .eq("status", "requested");
  if (error) throw new ApiError(500, "UPDATE_FAILED", error.message);
  await writePlatformAudit({ actorId, tenantId, action: "platform.organization_purge_cancelled", newValue: { requestId: open.id }, result: "success" });
}

/**
 * A second platform administrator approves, which deletes the organization.
 * Refused while deleting is off in Global Configuration. The database
 * re-checks four-eyes and the plan, and writes the vendor audit row.
 */
export async function approvePurge(actorId: string, tenantId: string): Promise<{ rowsDeleted: number }> {
  const { enabled } = await getPurgeSettings();
  const [open, plan] = enabled ? await Promise.all([getOpenPurgeRequest(tenantId), getPurgePlan(tenantId)]) : [null, []];
  const problem = approvalProblem(open, actorId, plan[0] ?? null, enabled);
  if (problem) {
    await writePlatformAudit({ actorId, tenantId, action: "platform.organization_purge_refused", newValue: { reason: problem }, result: "failure" });
    const status = problem === "FOUR_EYES" ? 403 : 409;
    throw new ApiError(status, problem, problem === "PURGE_DISABLED" ? "Deleting organization data is switched off." : undefined);
  }
  const { data, error } = await supabaseServiceRole().rpc("purge_organization", { p_request: open!.id, p_approver: actorId });
  if (error) {
    await writePlatformAudit({ actorId, tenantId, action: "platform.organization_purge_refused", newValue: { reason: "DATABASE_REFUSED" }, result: "failure" });
    throw new ApiError(409, "PURGE_REFUSED", error.message);
  }
  return { rowsDeleted: Number(data ?? 0) };
}

/**
 * The whole organization as one JSON document, streamed table by table in
 * pages of 1,000 rows, so no single response or query grows with its size.
 * Stored secrets, ciphertext and key hashes are left out by the database.
 */
export async function exportOrganization(actorId: string, tenantId: string): Promise<{ slug: string; stream: ReadableStream<Uint8Array> }> {
  const tenant = await closedTenant(tenantId);
  const supabase = supabaseServiceRole();
  const { data: tables, error } = await supabase.rpc("organization_data_tables");
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  const names = ((tables ?? []) as unknown[]).map((t) => (typeof t === "string" ? t : String(Object.values(t as object)[0])));
  await writePlatformAudit({ actorId, tenantId, action: "platform.organization_exported", newValue: { tables: names.length }, result: "success" });

  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        controller.enqueue(enc.encode(`{"organization":${JSON.stringify({ id: tenant.id, slug: tenant.slug, name: tenant.name })},"exportedAt":${JSON.stringify(new Date().toISOString())},"tables":{`));
        for (const [i, name] of names.entries()) {
          controller.enqueue(enc.encode(`${i ? "," : ""}${JSON.stringify(name)}:[`));
          for (let offset = 0, first = true; ; offset += EXPORT_PAGE_SIZE) {
            const page = await supabase.rpc("export_organization_rows", { p_tenant: tenant.id, p_table: name, p_offset: offset, p_limit: EXPORT_PAGE_SIZE });
            if (page.error) throw new Error(`export of ${name} failed`);
            const rows = (page.data ?? []) as unknown[];
            for (const row of rows) {
              controller.enqueue(enc.encode(`${first ? "" : ","}${JSON.stringify(row)}`));
              first = false;
            }
            if (rows.length < EXPORT_PAGE_SIZE) break;
          }
          controller.enqueue(enc.encode("]"));
        }
        controller.enqueue(enc.encode(`},"complete":true}`));
        controller.close();
      } catch (err) {
        // A cut-off file is not valid JSON and lacks "complete": true, so it never passes for a full export (§17.5).
        console.error("organization export failed", { tenantId, error: err instanceof Error ? err.message : "unknown" });
        controller.error(err);
      }
    },
  });
  return { slug: tenant.slug, stream };
}
