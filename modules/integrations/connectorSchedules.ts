import "server-only";

import { supabaseServer, supabaseServiceRole } from "@/lib/db/supabaseServer";
import { writeAudit } from "@/lib/audit/writeAudit";
import { ApiError } from "@/lib/shared/types/foundation";
import { connectionDriver } from "./framework/engine";
import { deleteConnectorFiles, listFilesForRetention } from "./framework/files";
import { createSystemSyncJob, runSyncJob } from "./syncJobs";
import { dueConnections, effectiveSchedule, filesToPurge, isConnectionSchedule, type ConnectionSchedule, type ScheduledConnection } from "./connectorScheduleRules";

/**
 * Connection schedules (integrations.schedule, migration 0111) and the
 * daily cron that runs them (/api/cron/connector-syncs). Each run is an
 * ordinary sync job (syncJobs.ts) of trigger `scheduled`, created for the
 * connection's own tenant and idempotent per (connection, window).
 */

/** Sets how often a connection syncs. The caller has checked integration.update; RLS scopes the row. */
export async function setConnectionSchedule(tenantId: string, actorId: string, integrationId: string, schedule: unknown): Promise<ConnectionSchedule> {
  if (!isConnectionSchedule(schedule)) throw new ApiError(400, "INVALID_INPUT", "schedule: manual, hourly or daily");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(integrationId)) throw new ApiError(404, "INTEGRATION_NOT_FOUND");
  const supabase = await supabaseServer();
  const { data, error } = await supabase
    .from("integrations")
    .update({ schedule })
    .eq("id", integrationId)
    .eq("tenant_id", tenantId)
    .eq("integration_type_id", "connector")
    .select("id")
    .maybeSingle();
  if (error) throw new ApiError(500, "SAVE_FAILED", "The schedule could not be saved");
  if (!data) throw new ApiError(404, "INTEGRATION_NOT_FOUND");
  await writeAudit({
    tenantId,
    actorId,
    actorType: "user",
    action: "integration.schedule_changed",
    objectType: "integration",
    objectId: integrationId,
    outcome: "success",
    metadata: { schedule },
  });
  return schedule;
}

export async function getConnectionSchedule(tenantId: string, integrationId: string): Promise<ConnectionSchedule> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.from("integrations").select("schedule").eq("id", integrationId).eq("tenant_id", tenantId).maybeSingle<{ schedule: string }>();
  if (error) throw new ApiError(500, "QUERY_FAILED", "The schedule could not be read");
  return isConnectionSchedule(data?.schedule) ? data.schedule : "manual";
}

/** failed: could not start; syncsFailed: started, then finished as failed. */
export type ScheduledRunSummary = { due: number; started: number; skipped: number; failed: number; syncsFailed: number; deferred: number; filesPurged: number };

/**
 * Runs every due connection, across tenants, with the service role (there
 * is no session in a cron). Each connection's tenant comes from its own
 * row, and every job, read and write below names that tenant. Runs go a
 * few at a time; connections not started before `budgetMs` wait for the
 * next run (their window is still open, so nothing is lost on an hourly
 * schedule; a daily one runs at the next cron).
 */
export async function runScheduledSyncs(now = new Date(), opts: { budgetMs?: number; concurrency?: number } = {}): Promise<ScheduledRunSummary> {
  const started = Date.now();
  const budgetMs = opts.budgetMs ?? 240_000;
  const supabase = supabaseServiceRole();

  // INTEGRATION-P0-19: active identity sources with a schedule make the connection they read due too.
  const { data: sourceRows, error: sourcesError } = await supabase
    .from("identity_sources")
    .select("tenant_id, integration_id, schedule")
    .eq("template", "integration")
    .eq("status", "active")
    .neq("schedule", "manual")
    .not("integration_id", "is", null)
    .limit(2000);
  if (sourcesError) throw new Error("scheduled identity sources could not be listed");
  const sourceSchedules = new Map<string, { tenantId: string; schedule: string }[]>();
  for (const r of (sourceRows ?? []) as { tenant_id: string; integration_id: string; schedule: string }[]) {
    sourceSchedules.set(r.integration_id, [...(sourceSchedules.get(r.integration_id) ?? []), { tenantId: r.tenant_id, schedule: r.schedule }]);
  }

  type ConnectionRow = { id: string; tenant_id: string; schedule: string; status: string; config: Record<string, unknown> | null };
  const select = "id, tenant_id, schedule, status, config";
  const [own, viaSources] = await Promise.all([
    supabase.from("integrations").select(select).eq("integration_type_id", "connector").neq("schedule", "manual").neq("status", "disabled").order("id").limit(2000),
    sourceSchedules.size
      ? supabase.from("integrations").select(select).eq("integration_type_id", "connector").neq("status", "disabled").in("id", [...sourceSchedules.keys()].slice(0, 500))
      : Promise.resolve({ data: [] as ConnectionRow[], error: null }),
  ]);
  if (own.error || viaSources.error) throw new Error("scheduled connections could not be listed");
  const byId = new Map<string, ConnectionRow>();
  for (const r of [...((own.data ?? []) as ConnectionRow[]), ...((viaSources.data ?? []) as ConnectionRow[])]) byId.set(r.id, r);
  const connections: ScheduledConnection[] = [...byId.values()].map((r) => ({
    id: r.id,
    tenantId: r.tenant_id,
    // A source counts only for a connection of its own tenant.
    schedule: effectiveSchedule(r.schedule, (sourceSchedules.get(r.id) ?? []).filter((x) => x.tenantId === r.tenant_id).map((x) => x.schedule)),
    status: r.status,
    driver: connectionDriver(r.config ?? {}),
  }));

  // The newest scheduled job of each, in the last two days (enough for an hourly or daily window).
  const lastScheduled = new Map<string, string>();
  const tenantOf = new Map(connections.map((c) => [c.id, c.tenantId]));
  const ids = connections.map((c) => c.id);
  for (let i = 0; i < ids.length; i += 200) {
    const { data: jobs, error: jobsError } = await supabase
      .from("integration_sync_jobs")
      .select("integration_id, tenant_id, created_at")
      .eq("trigger", "scheduled")
      .in("integration_id", ids.slice(i, i + 200))
      .gte("created_at", new Date(now.getTime() - 2 * 86_400_000).toISOString())
      .order("created_at", { ascending: false });
    if (jobsError) throw new Error("scheduled jobs could not be listed");
    for (const j of (jobs ?? []) as { integration_id: string; tenant_id: string; created_at: string }[]) {
      // A job counts only for its own connection's tenant.
      if (tenantOf.get(j.integration_id) !== j.tenant_id) continue;
      if (!lastScheduled.has(j.integration_id)) lastScheduled.set(j.integration_id, j.created_at);
    }
  }

  const due = dueConnections(connections, lastScheduled, now);
  const summary: ScheduledRunSummary = { due: due.length, started: 0, skipped: 0, failed: 0, syncsFailed: 0, deferred: 0, filesPurged: 0 };
  const startedJobs: string[] = [];
  const queue = [...due];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      if (Date.now() - started > budgetMs) {
        summary.deferred++;
        continue;
      }
      const { connection, window } = next;
      try {
        // tenantId is the connection row's own tenant_id (read above), never a request value (§14).
        const job = await createSystemSyncJob(connection.tenantId, connection.id, "scheduled", window);
        if (!job) {
          summary.skipped++; // another run already took this window
          continue;
        }
        summary.started++;
        startedJobs.push(job.id);
        await writeAudit({
          tenantId: connection.tenantId,
          actorType: "system",
          action: "integration.scheduled_sync_started",
          objectType: "integration",
          objectId: connection.id,
          outcome: "success",
          metadata: { jobId: job.id, schedule: connection.schedule, window },
        });
        // runSyncJob records the job's own outcome, audit and failure notification.
        await runSyncJob(connection.tenantId, job.id);
      } catch {
        summary.failed++;
        console.error("scheduled sync could not start", { integrationId: connection.id });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 3) }, worker));

  summary.syncsFailed = await countFailedJobs(startedJobs);
  summary.filesPurged = await purgeReadFiles();
  return summary;
}

/** How many of this run's jobs finished as failed (for the platform's failure alert). Unreadable counts as 0, logged. */
async function countFailedJobs(jobIds: string[]): Promise<number> {
  let failed = 0;
  for (let i = 0; i < jobIds.length; i += 200) {
    const { count, error } = await supabaseServiceRole()
      .from("integration_sync_jobs")
      .select("id", { count: "exact", head: true })
      .in("id", jobIds.slice(i, i + 200))
      .eq("status", "failed");
    if (error) {
      console.error("scheduled sync outcomes could not be counted");
      continue;
    }
    failed += count ?? 0;
  }
  return failed;
}

/** Keeps each connection's newest received files; older files a sync has read are deleted. */
export async function purgeReadFiles(): Promise<number> {
  let purged = 0;
  for (const group of filesToPurge(await listFilesForRetention())) {
    try {
      purged += await deleteConnectorFiles(group.tenantId, group.integrationId, group.ids);
    } catch {
      console.error("connector files could not be purged", { integrationId: group.integrationId });
    }
  }
  return purged;
}
