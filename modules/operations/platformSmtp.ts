import "server-only";

import { cache } from "react";
import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import { getPlatformSmtp } from "@/lib/db/env";
import { decryptSecret, encryptSecret } from "@/lib/security/encryptSecret";
import { safeErrorMessage } from "@/lib/security/redact";
import { sendSmtpMail, type SmtpServer } from "@/modules/integrations/service";
import { writePlatformAudit } from "@/modules/platform-admin/service";
import { smtpFrom, type SmtpSecurity, type SmtpSettingsInput } from "./smtpRules";
import { getBrand } from "@/modules/platform-admin/brandSettings";
import { brandEmail } from "./emailBrand";

/**
 * WonderID's own outgoing mail server (owner request, 2026-12-24: GoDaddy
 * email, set on the platform admin page). Stored in `platform_smtp_settings`
 * (0218), one row, password encrypted, service role only. Callers check
 * `requirePlatformAdmin()` before saving, testing or removing
 * (app/actions/platformSmtp.ts). The PLATFORM_SMTP_* environment variables
 * still work when nothing is saved here.
 */

export type PlatformSmtpView = {
  source: "console" | "environment" | "none";
  host: string | null;
  port: number | null;
  security: SmtpSecurity | null;
  username: string | null;
  hasPassword: boolean;
  fromEmail: string | null;
  fromName: string | null;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
  updatedAt: string | null;
};

type Row = {
  host: string;
  port: number;
  security: SmtpSecurity;
  username: string | null;
  encrypted_password: string | null;
  from_email: string;
  from_name: string | null;
  last_test_at: string | null;
  last_test_ok: boolean | null;
  last_test_error: string | null;
  updated_at: string | null;
};

const COLUMNS = "host, port, security, username, encrypted_password, from_email, from_name, last_test_at, last_test_ok, last_test_error, updated_at";

async function readRow(): Promise<Row | null> {
  const { data, error } = await supabaseServiceRole().from("platform_smtp_settings").select(COLUMNS).eq("id", true).maybeSingle<Row>();
  if (error) throw new Error(`platform mail server unreadable: ${error.message}`);
  return data ?? null;
}

async function serverOf(row: Row): Promise<SmtpServer> {
  return { host: row.host, port: row.port, security: row.security, username: row.username, password: row.encrypted_password ? await decryptSecret(row.encrypted_password) : null };
}

/**
 * The server WonderID's own mail goes through: the console's, else the
 * environment's, else null. Read once per request. An unreadable store falls
 * back to the environment, logged; it never invents a server.
 */
export const resolvePlatformSmtp = cache(async (): Promise<{ server: SmtpServer; from: string } | null> => {
  try {
    const row = await readRow();
    if (row) return { server: await serverOf(row), from: smtpFrom(row.from_email, row.from_name) };
  } catch (err) {
    console.error("platform mail server store unavailable", { err: safeErrorMessage(err) });
  }
  const env = getPlatformSmtp();
  if (!env) return null;
  const { from, ...server } = env;
  return { server, from };
});

/** What the console shows: never the password. */
export async function getPlatformSmtpSettings(): Promise<PlatformSmtpView> {
  const row = await readRow();
  if (row) {
    return {
      source: "console",
      host: row.host,
      port: row.port,
      security: row.security,
      username: row.username,
      hasPassword: Boolean(row.encrypted_password),
      fromEmail: row.from_email,
      fromName: row.from_name,
      lastTestAt: row.last_test_at,
      lastTestOk: row.last_test_ok,
      lastTestError: row.last_test_error,
      updatedAt: row.updated_at,
    };
  }
  const env = getPlatformSmtp();
  const none = { hasPassword: false, fromName: null, lastTestAt: null, lastTestOk: null, lastTestError: null, updatedAt: null };
  if (env) return { ...none, source: "environment", host: env.host, port: env.port, security: env.security, username: env.username, hasPassword: true, fromEmail: env.from };
  return { ...none, source: "none", host: null, port: null, security: null, username: null, fromEmail: null };
}

/** Saves (or replaces) the server. A blank password keeps the stored one. */
export async function savePlatformSmtpSettings(actorId: string, input: SmtpSettingsInput): Promise<void> {
  const existing = await readRow();
  // A user name removed means no sign-in: the stored password goes with it.
  const encrypted = !input.username ? null : input.password ? await encryptSecret(input.password) : (existing?.encrypted_password ?? null);
  const row = {
    id: true,
    host: input.host,
    port: input.port,
    security: input.security,
    username: input.username,
    encrypted_password: encrypted,
    from_email: input.fromEmail,
    from_name: input.fromName,
    // A changed server has not been tested yet.
    last_test_at: null,
    last_test_ok: null,
    last_test_error: null,
    updated_at: new Date().toISOString(),
    updated_by: actorId,
    ...(existing ? {} : { created_by: actorId }),
  };
  const summary = { host: input.host, port: input.port, security: input.security, fromEmail: input.fromEmail };
  const { error } = await supabaseServiceRole().from("platform_smtp_settings").upsert(row, { onConflict: "id" });
  if (error) {
    await writePlatformAudit({ actorId, action: "platform_smtp.saved", result: "failure", newValue: summary });
    throw new Error(`platform mail server not saved: ${error.message}`);
  }
  // Never the password; only whether it changed.
  await writePlatformAudit({
    actorId,
    action: "platform_smtp.saved",
    result: "success",
    oldValue: existing ? { host: existing.host, port: existing.port, security: existing.security, fromEmail: existing.from_email } : undefined,
    newValue: { ...summary, passwordChanged: Boolean(input.password) },
  });
}

/** Removes the saved server; the environment variables, if set, apply again. */
export async function removePlatformSmtpSettings(actorId: string): Promise<void> {
  const before = await readRow();
  if (!before) return;
  const { error } = await supabaseServiceRole().from("platform_smtp_settings").delete().eq("id", true);
  if (error) throw new Error(`platform mail server not removed: ${error.message}`);
  await writePlatformAudit({ actorId, action: "platform_smtp.removed", result: "success", oldValue: { host: before.host, port: before.port, fromEmail: before.from_email } });
}

/**
 * Sends one test message to `to` through the saved server and records the
 * result. Never reports success for a send that failed (§17.5).
 */
export async function sendPlatformSmtpTest(actorId: string, to: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const row = await readRow();
  if (!row) return { ok: false, error: "Save the server settings first." };
  let result: { ok: true } | { ok: false; error: string };
  try {
    const message = brandEmail(
      {
        subject: "WonderID test e-mail",
        text: "This message was sent through WonderID's mail server settings in the platform console. If you can read it, the settings work.\n\nWonderID\n",
      },
      await getBrand(),
    );
    await sendSmtpMail(await serverOf(row), { from: smtpFrom(row.from_email, row.from_name), to, ...message });
    result = { ok: true };
  } catch (err) {
    result = { ok: false, error: safeErrorMessage(err).slice(0, 500) };
  }
  const { error } = await supabaseServiceRole()
    .from("platform_smtp_settings")
    .update({ last_test_at: new Date().toISOString(), last_test_ok: result.ok, last_test_error: result.ok ? null : result.error })
    .eq("id", true);
  if (error) console.error("sendPlatformSmtpTest could not record the result", error.message);
  await writePlatformAudit({ actorId, action: "platform_smtp.tested", result: result.ok ? "success" : "failure", newValue: { host: row.host, port: row.port } });
  return result;
}
