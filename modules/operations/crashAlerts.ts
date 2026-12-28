import "server-only";

import { createHash } from "node:crypto";
import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import { safeErrorMessage } from "@/lib/security/redact";
import { platformEmailConfigured, sendPlatformEmail } from "./email";
import { portalRecipients } from "./portalEmails";

/**
 * Crash alerts by email (ticket HUB-03, owner request 2026-12-24). When a
 * production request crashes, the platform administrators get one email per
 * distinct crash per day, through WonderID's own mail server
 * (sendPlatformEmail). Free: no outside error service.
 *
 * The email never carries customer data: no error message (it can hold
 * values from a query or a form), no request address, host, headers or body,
 * no tenant. Only the error's type, the route pattern, where in the code it
 * was thrown, the deployment and the digest to look up in Vercel's logs.
 *
 * Never throws: reporting a crash must never cause another.
 */

/** One email per distinct crash per day. */
export const CRASH_ALERT_WINDOW_MINUTES = 24 * 60;

export type CrashContext = {
  /** Route pattern, e.g. /access/requests/[id]; never the real path. */
  routePath?: string;
  /** render, route, action or proxy. */
  routeType?: string;
  method?: string;
};

type ClaimResult = { alert: boolean; occurrences: number };

/**
 * The crash's identity: its type, its message with ids, numbers and quoted
 * values taken out, and the first stack frame. The same bug on a different
 * record, or on several routes during one outage, is one crash.
 */
export function crashFingerprint(err: unknown): string {
  const { name, message, stack } = parts(err);
  const normalized = message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<email>")
    .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, "<value>")
    .replace(/\d+/g, "<n>")
    .slice(0, 500);
  return createHash("sha256").update(`${name}\n${normalized}\n${topFrame(stack) ?? ""}`).digest("hex");
}

/** The email: what broke and where, never the data it was working on. */
export function crashAlertEmail(err: unknown, context: CrashContext, occurrences: number, now = new Date()): { subject: string; text: string } {
  const { name } = parts(err);
  const route = context.routePath || "unknown route";
  const digest = digestOf(err);
  const frame = topFrame(parts(err).stack);
  const commit = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7);
  const lines = [
    "WonderID hit an unexpected error in production.",
    "",
    `Error type: ${name}`,
    `Route: ${route}${context.routeType ? ` (${context.routeType})` : ""}`,
    ...(context.method ? [`Method: ${context.method}`] : []),
    ...(frame ? [`Thrown at: ${frame}`] : []),
    ...(digest ? [`Digest: ${digest}`] : []),
    ...(commit ? [`Deployment commit: ${commit}`] : []),
    `Time: ${now.toISOString()}`,
    `Times seen so far: ${occurrences}`,
    "",
    "The error message is left out because it can contain customer data. Open the wonder-id project's logs in Vercel and search for the digest or the route to see it.",
    "",
    "You get one email per distinct error per day.",
  ];
  const subject = route.startsWith("/api/cron/") ? `WonderID job failed: ${route.slice("/api/cron/".length)} (${name})` : `WonderID error: ${name} on ${route}`;
  return { subject, text: lines.join("\n") };
}

/** Called from instrumentation.ts's onRequestError for every crashed request. */
export async function reportCrash(err: unknown, context: CrashContext = {}): Promise<void> {
  try {
    if (process.env.VERCEL_ENV !== "production") return;
    if (isClientError(err)) return;
    const { name } = parts(err);
    const claim = await claimCrashAlert(crashFingerprint(err), name, context.routePath ?? "");
    if (!claim.alert) return;
    // No mail channel: nothing can be sent, so don't ask the portal (it counts each ask as one email).
    if (!(await platformEmailConfigured())) {
      console.error("crash alert not sent: no mail server set up");
      return;
    }
    const recipients = await portalRecipients("crash-alert", platformAdminEmails);
    if (recipients.length === 0) {
      console.error("crash alert not sent: no recipient");
      return;
    }
    const message = crashAlertEmail(err, context, claim.occurrences);
    const results = await Promise.all(recipients.map((to) => sendPlatformEmail({ to, ...message })));
    const failed = results.filter((r) => !r.ok);
    if (failed.length > 0) console.error("crash alert not sent", { failed: failed.length, reason: failed[0].ok ? null : failed[0].reason });
  } catch (err2) {
    console.error("reportCrash threw", { err: safeErrorMessage(err2) });
  }
}

/**
 * A scheduled job (nightly sweeps, hourly connector syncs) that finished but
 * had failures: `failures` counts them by part, e.g. { syncs: 2 }. Emails
 * the platform administrators at most once per job per day while it keeps
 * failing. Only the job's name and the counts: never a tenant, connection,
 * record or error message. A job that throws is reported by reportCrash().
 * Never throws.
 */
export async function reportJobFailures(job: string, failures: Record<string, number>, now = new Date()): Promise<void> {
  try {
    if (process.env.VERCEL_ENV !== "production") return;
    const parts = Object.entries(failures).filter(([, n]) => Number.isFinite(n) && n > 0);
    if (parts.length === 0) return;
    const fingerprint = createHash("sha256").update(`job\n${job}`).digest("hex");
    const claim = await claimCrashAlert(fingerprint, "JobFailure", `/api/cron/${job}`);
    if (!claim.alert) return;
    // No mail channel: nothing can be sent, so don't ask the portal (it counts each ask as one email).
    if (!(await platformEmailConfigured())) {
      console.error("job failure alert not sent: no mail server set up");
      return;
    }
    const recipients = await portalRecipients("job-failure", platformAdminEmails);
    if (recipients.length === 0) {
      console.error("job failure alert not sent: no recipient");
      return;
    }
    const message = jobFailureEmail(job, Object.fromEntries(parts), claim.occurrences, now);
    const results = await Promise.all(recipients.map((to) => sendPlatformEmail({ to, ...message })));
    if (results.some((r) => !r.ok)) console.error("job failure alert not sent", { job });
  } catch (err) {
    console.error("reportJobFailures threw", { err: safeErrorMessage(err) });
  }
}

/**
 * A test of the alert route (owner request 2026-12-28, after the first real
 * alert was dropped with no mail server): the same recipient lookup as a real
 * job-failure alert, the portal included, and the same sender, with a subject
 * and body that say it is a test. Not recorded as a crash. Returns where it
 * went; never throws.
 */
export async function sendTestAlert(now = new Date()): Promise<{ ok: true; to: string[] } | { ok: false; reason: "not_configured" | "no_recipient" | "failed" }> {
  try {
    if (!(await platformEmailConfigured())) return { ok: false, reason: "not_configured" };
    const recipients = await portalRecipients("job-failure", platformAdminEmails);
    if (recipients.length === 0) return { ok: false, reason: "no_recipient" };
    const real = jobFailureEmail("test", { "test failures": 1 }, 1, now);
    const message = {
      subject: `[Test] ${real.subject}`,
      text: `This is a test of WonderID's job-failure alert, sent from Platform admin › Email. Nothing failed.\n\n${real.text}`,
    };
    const results = await Promise.all(recipients.map((to) => sendPlatformEmail({ to, ...message })));
    const sent = recipients.filter((_, i) => results[i].ok);
    return sent.length > 0 ? { ok: true, to: sent } : { ok: false, reason: "failed" };
  } catch (err) {
    console.error("sendTestAlert threw", { err: safeErrorMessage(err) });
    return { ok: false, reason: "failed" };
  }
}

export function jobFailureEmail(job: string, failures: Record<string, number>, runs: number, now = new Date()): { subject: string; text: string } {
  const total = Object.values(failures).reduce((sum, n) => sum + n, 0);
  const commit = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7);
  const lines = [
    `WonderID's scheduled job "${job}" finished with ${total} failure${total === 1 ? "" : "s"}.`,
    "",
    ...Object.entries(failures).map(([part, n]) => `${part}: ${n} failed`),
    `Time: ${now.toISOString()}`,
    ...(commit ? [`Deployment commit: ${commit}`] : []),
    `Runs with failures so far: ${runs}`,
    "",
    `Which organizations or connections failed is left out because that is customer data. Open the wonder-id project's logs in Vercel and search for /api/cron/${job} to see them.`,
    "",
    "You get one email per job per day while it keeps failing.",
  ];
  return { subject: `WonderID job failed: ${job}`, text: lines.join("\n") };
}

// Used only when the database can't be reached or its record is missing:
// one email per crash per server instance per window, so an outage still
// alerts without repeating on every request.
const seenInMemory = new Map<string, { alertedAt: number; occurrences: number }>();
const MEMORY_LIMIT = 500;

async function claimCrashAlert(fingerprint: string, errorName: string, routePath: string): Promise<ClaimResult> {
  try {
    const { data, error } = await supabaseServiceRole().rpc("claim_crash_alert", {
      p_fingerprint: fingerprint,
      p_error_name: errorName,
      p_route_path: routePath,
      p_window_minutes: CRASH_ALERT_WINDOW_MINUTES,
    });
    const row = Array.isArray(data) ? data[0] : data;
    if (!error && row) return { alert: row.alert === true, occurrences: Number(row.occurrences) || 1 };
    console.error("crash alert record unavailable", { err: error?.message ?? "no row" });
  } catch (err) {
    console.error("crash alert record unavailable", { err: safeErrorMessage(err) });
  }
  return claimInMemory(fingerprint);
}

export function claimInMemory(fingerprint: string, now = Date.now()): ClaimResult {
  const seen = seenInMemory.get(fingerprint);
  if (seen) {
    seen.occurrences += 1;
    if (now - seen.alertedAt < CRASH_ALERT_WINDOW_MINUTES * 60_000) return { alert: false, occurrences: seen.occurrences };
    seen.alertedAt = now;
    return { alert: true, occurrences: seen.occurrences };
  }
  if (seenInMemory.size >= MEMORY_LIMIT) seenInMemory.delete(seenInMemory.keys().next().value as string);
  seenInMemory.set(fingerprint, { alertedAt: now, occurrences: 1 });
  return { alert: true, occurrences: 1 };
}

/** Every platform administrator's address (the vendor console's own people). */
export async function platformAdminEmails(): Promise<string[]> {
  const supabase = supabaseServiceRole();
  const { data: admins, error } = await supabase.from("platform_admins").select("user_id");
  if (error) {
    console.error("crash alert: platform administrators unreadable", { err: error.message });
    return [];
  }
  const ids = (admins ?? []).map((a: { user_id: string }) => a.user_id);
  if (ids.length === 0) return [];
  const { data: users, error: usersError } = await supabase.from("users").select("email").in("id", ids);
  if (usersError) {
    console.error("crash alert: platform administrator emails unreadable", { err: usersError.message });
    return [];
  }
  return [...new Set((users ?? []).map((u: { email: string | null }) => u.email?.trim()).filter((e): e is string => !!e))];
}

function parts(err: unknown): { name: string; message: string; stack: string } {
  if (err instanceof Error) return { name: (err.name || "Error").slice(0, 200), message: err.message ?? "", stack: err.stack ?? "" };
  return { name: "NonError", message: typeof err === "string" ? err : "", stack: "" };
}

function digestOf(err: unknown): string | null {
  const digest = (err as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && /^[\w-]{1,64}$/.test(digest) ? digest : null;
}

/** The first stack frame's file and line, relative to the app; never anything else from the stack. */
export function topFrame(stack: string): string | null {
  for (const line of stack.split("\n").slice(1)) {
    const match = line.match(/\(?((?:file:\/\/)?[^\s()]+):(\d+):(\d+)\)?\s*$/);
    if (!match) continue;
    const file = match[1].replace(/^file:\/\//, "").replace(/^.*?\/(\.next|app|lib|modules|node_modules)\//, "$1/");
    return `${file}:${match[2]}`;
  }
  return null;
}

/** A deliberate 4xx (ApiError with a status below 500) is not a crash. */
function isClientError(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500;
}
