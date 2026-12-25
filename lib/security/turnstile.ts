import "server-only";

import { cache } from "react";
import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import { decryptSecret, encryptSecret } from "@/lib/security/encryptSecret";
import { safeErrorMessage } from "@/lib/security/redact";
import { writePlatformAudit } from "@/modules/platform-admin/auditLog";

/**
 * ID-27, owner choice 2026-12-25: Cloudflare Turnstile (free) on the
 * sign-up form only, so password sign-in, automation credentials and the
 * end-to-end suite are unaffected.
 *
 * The keys live in the vendor console (owner request, 2026-12-25):
 * `platform_turnstile_settings` (0227), secret encrypted, service role only.
 * The check is on only after a platform administrator has confirmed a real
 * widget token with the saved secret (`enableTurnstile`). The
 * NEXT_PUBLIC_TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY environment
 * variables still work when nothing is saved there.
 */
const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 5_000;

export type TurnstileKeys = { siteKey: string; secret: string };

type Row = { site_key: string; encrypted_secret: string; enabled: boolean; last_check_at: string | null; last_check_ok: boolean | null; updated_at: string | null };
const COLUMNS = "site_key, encrypted_secret, enabled, last_check_at, last_check_ok, updated_at";

async function readRow(): Promise<Row | null> {
  const { data, error } = await supabaseServiceRole().from("platform_turnstile_settings").select(COLUMNS).eq("id", true).maybeSingle<Row>();
  if (error) throw new Error(`robot check settings unreadable: ${error.message}`);
  return data ?? null;
}

function envKeys(): TurnstileKeys | null {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const secret = process.env.TURNSTILE_SECRET_KEY;
  return siteKey && secret ? { siteKey, secret } : null;
}

/**
 * The keys sign-up uses, or null when the check is off. Read once per
 * request. A saved row decides (on only when turned on); an unreadable store
 * falls back to the environment, logged, so a database hiccup never blocks
 * sign-up with a half-known configuration.
 */
export const activeTurnstileKeys = cache(async (): Promise<TurnstileKeys | null> => {
  try {
    const row = await readRow();
    if (row) return row.enabled ? { siteKey: row.site_key, secret: await decryptSecret(row.encrypted_secret) } : null;
  } catch (err) {
    console.error("robot check settings unavailable", { err: safeErrorMessage(err) });
  }
  return envKeys();
});

/**
 * Asks Cloudflare whether the widget's token is genuine. Fails closed: a
 * missing token, a refusal or an unreachable Cloudflare all answer false.
 * The secret goes only to Cloudflare's fixed address (§18.5).
 */
export async function verifyTurnstile(secret: string, token: string | undefined, remoteIp?: string): Promise<boolean> {
  if (!secret || !token) return false;
  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp && remoteIp !== "unknown") body.set("remoteip", remoteIp);
  try {
    const res = await fetch(SITEVERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: unknown };
    return data.success === true;
  } catch (err) {
    console.error("verifyTurnstile: Cloudflare unreachable", { err: err instanceof Error ? err.name : "unknown" });
    return false;
  }
}

export type TurnstileView = { source: "console" | "environment" | "none"; siteKey: string | null; enabled: boolean; lastCheckAt: string | null; lastCheckOk: boolean | null };

/** What the console shows: never the secret. */
export async function getTurnstileSettings(): Promise<TurnstileView> {
  const row = await readRow();
  if (row) return { source: "console", siteKey: row.site_key, enabled: row.enabled, lastCheckAt: row.last_check_at, lastCheckOk: row.last_check_ok };
  const env = envKeys();
  return env ? { source: "environment", siteKey: env.siteKey, enabled: true, lastCheckAt: null, lastCheckOk: null } : { source: "none", siteKey: null, enabled: false, lastCheckAt: null, lastCheckOk: null };
}

/**
 * Saves the keys. Saving always leaves the check OFF until it is checked
 * again (`enableTurnstile`). A blank secret keeps the stored one.
 */
export async function saveTurnstileKeys(actorId: string, siteKey: string, secret: string | null): Promise<void> {
  const existing = await readRow();
  const encrypted = secret ? await encryptSecret(secret) : existing?.encrypted_secret;
  if (!encrypted) throw new Error("secret key required");
  const { error } = await supabaseServiceRole()
    .from("platform_turnstile_settings")
    .upsert(
      { id: true, site_key: siteKey, encrypted_secret: encrypted, enabled: false, last_check_at: null, last_check_ok: null, updated_at: new Date().toISOString(), updated_by: actorId, ...(existing ? {} : { created_by: actorId }) },
      { onConflict: "id" },
    );
  const newValue = { siteKey, secretChanged: Boolean(secret), enabled: false };
  await writePlatformAudit({ actorId, action: "platform_turnstile.saved", result: error ? "failure" : "success", oldValue: existing ? { siteKey: existing.site_key, enabled: existing.enabled } : undefined, newValue });
  if (error) throw new Error(`robot check settings not saved: ${error.message}`);
}

/**
 * Turns the check on, only when `token` (from the widget rendered with the
 * saved site key, on this site) is confirmed with the saved secret. This
 * proves both keys and the site address before sign-up depends on them.
 */
export async function enableTurnstile(actorId: string, token: string | undefined, remoteIp?: string): Promise<boolean> {
  const row = await readRow();
  if (!row) return false;
  const ok = await verifyTurnstile(await decryptSecret(row.encrypted_secret), token, remoteIp);
  const now = new Date().toISOString();
  const { error } = await supabaseServiceRole()
    .from("platform_turnstile_settings")
    .update({ enabled: ok, last_check_at: now, last_check_ok: ok, updated_at: now, updated_by: actorId })
    .eq("id", true);
  if (error) throw new Error(`robot check not updated: ${error.message}`);
  await writePlatformAudit({ actorId, action: "platform_turnstile.checked", result: ok ? "success" : "failure", newValue: { enabled: ok } });
  return ok;
}

/** Turns the check off; the keys stay saved. */
export async function disableTurnstile(actorId: string): Promise<void> {
  const { error } = await supabaseServiceRole().from("platform_turnstile_settings").update({ enabled: false, updated_at: new Date().toISOString(), updated_by: actorId }).eq("id", true);
  if (error) throw new Error(`robot check not turned off: ${error.message}`);
  await writePlatformAudit({ actorId, action: "platform_turnstile.disabled", result: "success", newValue: { enabled: false } });
}
