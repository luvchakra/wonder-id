import "server-only";

import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import { writeAudit } from "@/lib/audit/writeAudit";
import { ApiError } from "@/lib/shared/types/foundation";
import { launchCampaign, previewCampaign } from "./campaigns";
import { launchFromTemplateInput, nextLaunchAfter, type RepeatMonths } from "./templateRules";
import { revalidateTemplate } from "./templates";

type Row = Record<string, unknown>;

/** At most this many repeats per run; the rest stay due and go on the next run. */
export const PERIODIC_BATCH = 25;

export type PeriodicRunResult = { due: number; launched: number; skipped: number; failed: number };

/**
 * Periodic campaigns repeat. Called by the daily compliance job. Each live
 * template that repeats and whose next launch has passed starts an
 * ordinary campaign, as the system, accountable to the template's reviewer
 * (else whoever saved it).
 *
 * A template is claimed first: its next_launch_at moves on by one period
 * only if it still holds the value this run read, so two runs at once
 * never start the same repeat twice, and a failed launch waits for the
 * next period instead of retrying in a loop. Runs with the service role;
 * every write is pinned to the template's own tenant (§14). Every outcome
 * is audited. Never throws for one template; a failed lookup throws so the
 * job reports it.
 */
export async function launchDuePeriodicCampaigns(now = new Date()): Promise<PeriodicRunResult> {
  const db = supabaseServiceRole();
  const { data, error } = await db
    .from("certification_campaign_templates")
    .select("*")
    .not("repeat_every_months", "is", null)
    .is("archived_at", null)
    .lte("next_launch_at", now.toISOString())
    .order("next_launch_at")
    .limit(PERIODIC_BATCH);
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  const templates = (data ?? []) as Row[];
  const result: PeriodicRunResult = { due: templates.length, launched: 0, skipped: 0, failed: 0 };

  for (const t of templates) {
    const tenantId = t.tenant_id as string;
    const templateId = t.id as string;
    const dueAt = t.next_launch_at as string;
    const months = t.repeat_every_months as RepeatMonths;
    try {
      const next = nextLaunchAfter(new Date(dueAt), months, now).toISOString();
      const { data: claimed, error: claimError } = await db
        .from("certification_campaign_templates")
        .update({ next_launch_at: next })
        .eq("tenant_id", tenantId)
        .eq("id", templateId)
        .eq("next_launch_at", dueAt)
        .is("archived_at", null)
        .select("id, tenant_id");
      if (claimError) throw new ApiError(500, "WRITE_FAILED", claimError.message);
      const mine = ((claimed ?? []) as Row[]).filter((r) => r.tenant_id === tenantId);
      if (!mine.length) {
        result.skipped++;
        continue; // another run took it
      }

      const v = revalidateTemplate(t);
      const accountable = ((t.reviewer_id as string | null) ?? (t.created_by as string | null)) || null;
      if ("error" in v || !accountable || !v.repeat_every_months) {
        result.failed++;
        await audit(tenantId, templateId, "failure", { dueAt, nextLaunchAt: next, error: "error" in v ? v.error : "the template names nobody to take items no one else can review" });
        continue;
      }
      const input = launchFromTemplateInput(v, accountable, now);
      if ((await previewCampaign(tenantId, input)).items === 0) {
        result.skipped++;
        await audit(tenantId, templateId, "success", { dueAt, nextLaunchAt: next, skipped: "nothing to review" });
        continue;
      }
      const campaign = await launchCampaign(tenantId, accountable, input, { templateId, system: true });
      result.launched++;
      await audit(tenantId, templateId, "success", { dueAt, nextLaunchAt: next, campaignId: campaign.id });
    } catch (err) {
      result.failed++;
      await audit(tenantId, templateId, "failure", { dueAt, error: err instanceof Error ? err.message.slice(0, 200) : "unknown" }).catch(() => undefined);
    }
  }
  return result;
}

async function audit(tenantId: string, templateId: string, outcome: "success" | "failure", metadata: Record<string, unknown>) {
  await writeAudit({
    tenantId,
    actorType: "system",
    action: "compliance.template_repeated",
    objectType: "certification_campaign_template",
    objectId: templateId,
    outcome,
    metadata,
  });
}
