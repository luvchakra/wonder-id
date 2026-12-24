import "server-only";

import { supabaseServer, supabaseServiceRole } from "@/lib/db/supabaseServer";
import { decryptSecret, encryptSecret } from "@/lib/security/encryptSecret";
import { writeAudit } from "@/lib/audit/writeAudit";
import { ApiError } from "@/lib/shared/types/foundation";
import type { VaultedCredential } from "./privilegedCredentialRules";
import {
  approvedUntil,
  cancelRefusal,
  checkInRefusal,
  decisionRefusal,
  effectiveStatus,
  parseCredentialInput,
  parsePassword,
  parseReason,
  parseWindow,
  revealRefusal,
  rotationDue,
  VaultInputError,
  type CheckoutStatus,
  type Refusal,
} from "./vaultRules";

/**
 * ACCESS-P0-45 — the privileged credential vault (migration 0216).
 *
 * Passwords are encrypted with encryptSecret() (AES-256-GCM) into
 * vault_credential_versions, which no customer session can read. They are
 * decrypted in one place only, revealCheckout(), for the person whose
 * checkout someone else approved, once, inside its window (owner decision,
 * 2026-12-24; CLAUDE.md §1 #10). Nothing here logs or audits a password.
 *
 * Reads run as the user under RLS with the tenant filtered explicitly.
 * Writes use the service role after the caller's requirePermission(), and
 * every statement filters by the session's tenant (§14). Every change and
 * every refusal is audited (#11).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const VAULT_LIST_CAP = 500;

export type VaultCredential = {
  id: string;
  ref: number;
  name: string;
  description: string | null;
  accountId: string | null;
  accountName: string | null;
  accountRef: number | null;
  applicationName: string | null;
  rotationDays: number;
  checkoutMinutes: number;
  status: "active" | "retired";
  currentVersion: number;
  lastRotatedAt: string | null;
  rotationDue: boolean;
  createdAt: string;
};

export type VaultCheckout = {
  id: string;
  ref: number;
  credentialId: string;
  requestedBy: string;
  requesterName: string | null;
  reason: string;
  windowMinutes: number;
  status: CheckoutStatus;
  decidedBy: string | null;
  deciderName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  approvedUntil: string | null;
  revealedAt: string | null;
  checkedInAt: string | null;
  createdAt: string;
};

const CREDENTIAL_COLUMNS =
  "id, tenant_id, ref, name, description, account_id, rotation_days, checkout_minutes, status, current_version, last_rotated_at, rotation_due, created_at, accounts(account_name, external_account_ref, ref, applications(name, display_name))";
const CHECKOUT_COLUMNS =
  "id, tenant_id, ref, credential_id, requested_by, reason, window_minutes, status, decided_by, decided_at, decision_note, approved_until, revealed_at, checked_in_at, created_at";

type CredentialRow = {
  id: string;
  tenant_id: string;
  ref: number;
  name: string;
  description: string | null;
  account_id: string | null;
  rotation_days: number;
  checkout_minutes: number;
  status: "active" | "retired";
  current_version: number;
  last_rotated_at: string | null;
  rotation_due: boolean;
  created_at: string;
  accounts: { account_name: string | null; external_account_ref: string; ref: number | null; applications: { name: string; display_name: string | null } | null } | null;
};

type CheckoutRow = {
  id: string;
  tenant_id: string;
  ref: number;
  credential_id: string;
  requested_by: string;
  reason: string;
  window_minutes: number;
  status: CheckoutStatus;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  approved_until: string | null;
  revealed_at: string | null;
  checked_in_at: string | null;
  created_at: string;
};

function toCredential(r: CredentialRow, now: Date): VaultCredential {
  return {
    id: r.id,
    ref: r.ref,
    name: r.name,
    description: r.description,
    accountId: r.account_id,
    accountName: r.accounts ? (r.accounts.account_name ?? r.accounts.external_account_ref) : null,
    accountRef: r.accounts?.ref ?? null,
    applicationName: r.accounts?.applications ? (r.accounts.applications.display_name ?? r.accounts.applications.name) : null,
    rotationDays: r.rotation_days,
    checkoutMinutes: r.checkout_minutes,
    status: r.status,
    currentVersion: r.current_version,
    lastRotatedAt: r.last_rotated_at,
    rotationDue: rotationDue({ rotationDue: r.rotation_due, lastRotatedAt: r.last_rotated_at, rotationDays: r.rotation_days, currentVersion: r.current_version }, now),
    createdAt: r.created_at,
  };
}

function toCheckout(r: CheckoutRow, names: Map<string, string>, now: Date): VaultCheckout {
  return {
    id: r.id,
    ref: r.ref,
    credentialId: r.credential_id,
    requestedBy: r.requested_by,
    requesterName: names.get(r.requested_by) ?? null,
    reason: r.reason,
    windowMinutes: r.window_minutes,
    status: effectiveStatus({ status: r.status, approvedUntil: r.approved_until }, now),
    decidedBy: r.decided_by,
    deciderName: r.decided_by ? (names.get(r.decided_by) ?? null) : null,
    decidedAt: r.decided_at,
    decisionNote: r.decision_note,
    approvedUntil: r.approved_until,
    revealedAt: r.revealed_at,
    checkedInAt: r.checked_in_at,
    createdAt: r.created_at,
  };
}

const facts = (r: CheckoutRow) => ({ status: r.status, requestedBy: r.requested_by, approvedUntil: r.approved_until, revealedAt: r.revealed_at });

function asInput(err: unknown): never {
  if (err instanceof VaultInputError) throw new ApiError(400, "INVALID_INPUT", err.message);
  throw err;
}

async function audit(tenantId: string, actorId: string, action: string, objectType: string, objectId: string, outcome: "success" | "failure", metadata: Record<string, unknown> = {}) {
  await writeAudit({ tenantId, actorId, actorType: "user", action, objectType, objectId, outcome, metadata });
}

async function refuse(tenantId: string, actorId: string, action: string, objectType: string, objectId: string, r: Refusal): Promise<never> {
  await audit(tenantId, actorId, action, objectType, objectId, "failure", { code: r.code });
  throw new ApiError(r.status, r.code, r.message);
}

async function userNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  // Only ids read from this tenant's checkouts; names, never other columns.
  const { data } = await supabaseServiceRole().from("users").select("id, display_name, email").in("id", unique);
  return new Map((data ?? []).map((u: { id: string; display_name: string | null; email: string | null }) => [u.id, u.display_name ?? u.email ?? ""]));
}

// --- Reads (as the user, under RLS) ----------------------------------------

export async function listVaultCredentials(tenantId: string, now = new Date()): Promise<{ credentials: VaultCredential[]; pendingCheckouts: number }> {
  const supabase = await supabaseServer();
  const [creds, pending] = await Promise.all([
    supabase.from("vault_credentials").select(CREDENTIAL_COLUMNS).eq("tenant_id", tenantId).order("status").order("name").limit(VAULT_LIST_CAP).returns<CredentialRow[]>(),
    supabase.from("vault_checkouts").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("status", "pending"),
  ]);
  if (creds.error) throw new ApiError(500, "QUERY_FAILED", creds.error.message);
  return { credentials: (creds.data ?? []).map((r) => toCredential(r, now)), pendingCheckouts: pending.count ?? 0 };
}

export async function getVaultCredential(tenantId: string, id: string, now = new Date()): Promise<VaultCredential | null> {
  if (!UUID_RE.test(id)) return null;
  const { data, error } = await (await supabaseServer()).from("vault_credentials").select(CREDENTIAL_COLUMNS).eq("tenant_id", tenantId).eq("id", id).maybeSingle<CredentialRow>();
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  return data ? toCredential(data, now) : null;
}

/** A credential's checkouts, newest first. A member without vault.read sees only their own (RLS). */
export async function listCheckouts(tenantId: string, credentialId: string, now = new Date()): Promise<VaultCheckout[]> {
  const { data, error } = await (await supabaseServer())
    .from("vault_checkouts")
    .select(CHECKOUT_COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("credential_id", credentialId)
    .order("created_at", { ascending: false })
    .limit(50)
    .returns<CheckoutRow[]>();
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  const rows = data ?? [];
  const names = await userNames(rows.flatMap((r) => [r.requested_by, r.decided_by ?? ""]));
  return rows.map((r) => toCheckout(r, names, now));
}

/** Active vault entries linked to an account, in the posture page's shape (ACCESS-P0-44). Rotated by hand until connectors rotate. */
export async function vaultedAccountCredentials(tenantId: string): Promise<(VaultedCredential & { accountId: string })[]> {
  const { data, error } = await (await supabaseServer())
    .from("vault_credentials")
    .select("id, ref, account_id, name, current_version, last_rotated_at, rotation_due, rotation_days")
    .eq("tenant_id", tenantId)
    .eq("status", "active")
    .not("account_id", "is", null)
    .gt("current_version", 0)
    .limit(5000);
  // The vault may be unreadable to this member (no vault.read): the page then counts only external vaults.
  if (error) return [];
  return (data ?? []).map((r: { id: string; account_id: string; name: string; last_rotated_at: string | null; rotation_due: boolean }) => ({
    id: r.id,
    integrationId: "wonderid-vault",
    externalId: r.id,
    accountId: r.account_id,
    username: r.name,
    application: null,
    address: null,
    platform: "WonderID vault",
    safe: "WonderID vault",
    managed: false,
    rotationStatus: r.rotation_due ? "due" : null,
    lastRotatedAt: r.last_rotated_at,
    lastVerifiedAt: null,
    lastUsedAt: null,
  }));
}

// --- Writes (service role, tenant on every statement) ------------------------

async function loadCredentialRow(tenantId: string, id: string): Promise<CredentialRow> {
  if (!UUID_RE.test(id)) throw new ApiError(404, "NOT_FOUND", "Credential not found.");
  const { data, error } = await supabaseServiceRole().from("vault_credentials").select(CREDENTIAL_COLUMNS).eq("tenant_id", tenantId).eq("id", id).maybeSingle<CredentialRow>();
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  if (!data || data.tenant_id !== tenantId) throw new ApiError(404, "NOT_FOUND", "Credential not found.");
  return data;
}

async function loadCheckoutRow(tenantId: string, id: string): Promise<CheckoutRow> {
  if (!UUID_RE.test(id)) throw new ApiError(404, "NOT_FOUND", "Checkout not found.");
  const { data, error } = await supabaseServiceRole().from("vault_checkouts").select(CHECKOUT_COLUMNS).eq("tenant_id", tenantId).eq("id", id).maybeSingle<CheckoutRow>();
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  if (!data || data.tenant_id !== tenantId) throw new ApiError(404, "NOT_FOUND", "Checkout not found.");
  return data;
}

async function storeVersion(tenantId: string, actorId: string, credentialId: string, version: number, password: string) {
  const { error } = await supabaseServiceRole()
    .from("vault_credential_versions")
    .insert({ tenant_id: tenantId, credential_id: credentialId, version, ciphertext: await encryptSecret(password), created_by: actorId });
  if (error) throw new ApiError(error.code === "23505" ? 409 : 500, error.code === "23505" ? "CONFLICT" : "INSERT_FAILED", error.code === "23505" ? "Someone else rotated this credential just now. Reload and try again." : "The password could not be stored.");
}

export async function createVaultCredential(
  tenantId: string,
  actorId: string,
  input: { name: unknown; description?: unknown; rotationDays?: unknown; checkoutMinutes?: unknown; accountId?: unknown; password: unknown },
  now = new Date(),
): Promise<{ id: string; ref: number }> {
  let parsed, password: string;
  try {
    parsed = parseCredentialInput(input);
    password = parsePassword(input.password);
  } catch (err) {
    asInput(err);
  }
  const accountId = typeof input.accountId === "string" && UUID_RE.test(input.accountId) ? input.accountId : null;
  const db = supabaseServiceRole();
  if (accountId) {
    // The account must be this organization's (the composite foreign key checks it too).
    const { data } = await db.from("accounts").select("id").eq("tenant_id", tenantId).eq("id", accountId).maybeSingle();
    if (!data) throw new ApiError(400, "INVALID_INPUT", "That account is not in this organization.");
  }
  const { data, error } = await db
    .from("vault_credentials")
    .insert({
      tenant_id: tenantId,
      name: parsed!.name,
      description: parsed!.description,
      account_id: accountId,
      rotation_days: parsed!.rotationDays,
      checkout_minutes: parsed!.checkoutMinutes,
      current_version: 0,
    })
    .select("id, ref")
    .single();
  if (error) {
    if (error.code === "23505") throw new ApiError(409, "ALREADY_VAULTED", "That account already has a credential in the vault.");
    throw new ApiError(500, "INSERT_FAILED", "The credential could not be added.");
  }
  await storeVersion(tenantId, actorId, data.id, 1, password!);
  const at = now.toISOString();
  const { error: updError } = await db.from("vault_credentials").update({ current_version: 1, last_rotated_at: at }).eq("tenant_id", tenantId).eq("id", data.id).eq("current_version", 0);
  if (updError) throw new ApiError(500, "UPDATE_FAILED", "The credential was added but its password is not active yet. Rotate it.");
  await audit(tenantId, actorId, "vault.credential_created", "vault_credential", data.id, "success", { name: parsed!.name, accountId, version: 1 });
  return data as { id: string; ref: number };
}

/** Stores a new password as the next version; the old ones stay, never shown again. */
export async function rotateVaultCredential(tenantId: string, actorId: string, credentialId: string, newPassword: unknown, now = new Date()): Promise<void> {
  let password: string;
  try {
    password = parsePassword(newPassword);
  } catch (err) {
    asInput(err);
  }
  const row = await loadCredentialRow(tenantId, credentialId);
  if (row.status !== "active") await refuse(tenantId, actorId, "vault.credential_rotated", "vault_credential", row.id, { code: "RETIRED", message: "A retired credential cannot be rotated.", status: 409 });
  const next = row.current_version + 1;
  await storeVersion(tenantId, actorId, row.id, next, password!);
  const { data, error } = await supabaseServiceRole()
    .from("vault_credentials")
    .update({ current_version: next, last_rotated_at: now.toISOString(), rotation_due: false })
    .eq("tenant_id", tenantId)
    .eq("id", row.id)
    .eq("current_version", row.current_version)
    .select("id")
    .maybeSingle();
  if (error) throw new ApiError(500, "UPDATE_FAILED", "The rotation could not be saved.");
  if (!data) throw new ApiError(409, "CONFLICT", "Someone else rotated this credential just now. Reload and try again.");
  await audit(tenantId, actorId, "vault.credential_rotated", "vault_credential", row.id, "success", { version: next });
}

export async function retireVaultCredential(tenantId: string, actorId: string, credentialId: string): Promise<void> {
  const row = await loadCredentialRow(tenantId, credentialId);
  if (row.status !== "active") throw new ApiError(409, "RETIRED", "This credential is already retired.");
  const db = supabaseServiceRole();
  const { error } = await db.from("vault_credentials").update({ status: "retired" }).eq("tenant_id", tenantId).eq("id", row.id).eq("status", "active");
  if (error) throw new ApiError(500, "UPDATE_FAILED", "The credential could not be retired.");
  // Nothing can be checked out of a retired credential.
  await db.from("vault_checkouts").update({ status: "cancelled" }).eq("tenant_id", tenantId).eq("credential_id", row.id).eq("status", "pending");
  await db.from("vault_checkouts").update({ status: "expired" }).eq("tenant_id", tenantId).eq("credential_id", row.id).eq("status", "approved");
  await audit(tenantId, actorId, "vault.credential_retired", "vault_credential", row.id, "success", {});
}

export async function requestCheckout(tenantId: string, actorId: string, credentialId: string, input: { reason: unknown; windowMinutes?: unknown }, now = new Date()): Promise<{ id: string; ref: number }> {
  const row = await loadCredentialRow(tenantId, credentialId);
  if (row.status !== "active" || row.current_version === 0)
    await refuse(tenantId, actorId, "vault.checkout_requested", "vault_credential", row.id, { code: "NOT_AVAILABLE", message: "This credential has no active password to check out.", status: 409 });
  let reason: string, windowMinutes: number;
  try {
    reason = parseReason(input.reason);
    windowMinutes = parseWindow(input.windowMinutes, row.checkout_minutes);
  } catch (err) {
    asInput(err);
  }
  const db = supabaseServiceRole();
  // An approved checkout whose window has ended no longer holds the credential.
  await db.from("vault_checkouts").update({ status: "expired" }).eq("tenant_id", tenantId).eq("credential_id", row.id).eq("status", "approved").lte("approved_until", now.toISOString());
  const { data, error } = await db
    .from("vault_checkouts")
    .insert({ tenant_id: tenantId, credential_id: row.id, requested_by: actorId, reason: reason!, window_minutes: windowMinutes!, status: "pending" })
    .select("id, ref")
    .single();
  if (error) {
    if (error.code === "23505") await refuse(tenantId, actorId, "vault.checkout_requested", "vault_credential", row.id, { code: "CHECKED_OUT", message: "Someone already has this credential, or is waiting for it.", status: 409 });
    throw new ApiError(500, "INSERT_FAILED", "The checkout could not be requested.");
  }
  await audit(tenantId, actorId, "vault.checkout_requested", "vault_checkout", data!.id, "success", { credentialId: row.id, windowMinutes: windowMinutes! });
  return data as { id: string; ref: number };
}

export async function decideCheckout(
  tenantId: string,
  actorId: string,
  checkoutId: string,
  decision: "approve" | "reject",
  opts: { canApprove: boolean; note?: unknown },
  now = new Date(),
): Promise<void> {
  const row = await loadCheckoutRow(tenantId, checkoutId);
  const refusal = decisionRefusal(actorId, facts(row), opts.canApprove);
  if (refusal) await refuse(tenantId, actorId, "vault.checkout_decided", "vault_checkout", row.id, refusal);
  const note = typeof opts.note === "string" ? opts.note.trim().slice(0, 1000) || null : null;
  const changes =
    decision === "approve"
      ? { status: "approved", decided_by: actorId, decided_at: now.toISOString(), decision_note: note, approved_until: approvedUntil(now, row.window_minutes) }
      : { status: "rejected", decided_by: actorId, decided_at: now.toISOString(), decision_note: note };
  const { data, error } = await supabaseServiceRole().from("vault_checkouts").update(changes).eq("tenant_id", tenantId).eq("id", row.id).eq("status", "pending").select("id").maybeSingle();
  if (error) throw new ApiError(500, "UPDATE_FAILED", "The decision could not be saved.");
  if (!data) throw new ApiError(409, "NOT_PENDING", "This checkout has already been decided.");
  await audit(tenantId, actorId, "vault.checkout_decided", "vault_checkout", row.id, "success", { decision, credentialId: row.credential_id, requestedBy: row.requested_by });
}

/**
 * The one place a stored password is decrypted. Marks the checkout revealed
 * first, so a second call (another tab, a replay) gets nothing; then marks
 * the credential due for rotation. Returns the password to the caller's
 * server action, which shows it once and never stores it.
 */
export async function revealCheckout(tenantId: string, actorId: string, checkoutId: string, now = new Date()): Promise<{ password: string; until: string }> {
  const row = await loadCheckoutRow(tenantId, checkoutId);
  const refusal = revealRefusal(actorId, facts(row), now);
  if (refusal) await refuse(tenantId, actorId, "vault.credential_revealed", "vault_checkout", row.id, refusal);
  const cred = await loadCredentialRow(tenantId, row.credential_id);
  if (cred.status !== "active" || cred.current_version === 0)
    await refuse(tenantId, actorId, "vault.credential_revealed", "vault_checkout", row.id, { code: "NOT_AVAILABLE", message: "This credential has no active password.", status: 409 });
  const db = supabaseServiceRole();
  const { data: claimed, error } = await db
    .from("vault_checkouts")
    .update({ revealed_at: now.toISOString(), revealed_version: cred.current_version })
    .eq("tenant_id", tenantId)
    .eq("id", row.id)
    .eq("requested_by", actorId)
    .eq("status", "approved")
    .is("revealed_at", null)
    .gt("approved_until", now.toISOString())
    .select("id")
    .maybeSingle();
  if (error) throw new ApiError(500, "UPDATE_FAILED", "The password could not be shown.");
  if (!claimed) await refuse(tenantId, actorId, "vault.credential_revealed", "vault_checkout", row.id, { code: "ALREADY_REVEALED", message: "This password was already shown once. Ask again to see it again.", status: 409 });
  await db.from("vault_credentials").update({ rotation_due: true }).eq("tenant_id", tenantId).eq("id", cred.id);
  const { data: version, error: vError } = await db
    .from("vault_credential_versions")
    .select("tenant_id, ciphertext")
    .eq("tenant_id", tenantId)
    .eq("credential_id", cred.id)
    .eq("version", cred.current_version)
    .maybeSingle<{ tenant_id: string; ciphertext: string }>();
  if (vError || !version || version.tenant_id !== tenantId) {
    await audit(tenantId, actorId, "vault.credential_revealed", "vault_checkout", row.id, "failure", { code: "UNREADABLE", credentialId: cred.id });
    throw new ApiError(500, "UNREADABLE", "The stored password could not be read. Ask a vault manager to rotate it.");
  }
  let password: string;
  try {
    password = await decryptSecret(version.ciphertext);
  } catch {
    await audit(tenantId, actorId, "vault.credential_revealed", "vault_checkout", row.id, "failure", { code: "UNREADABLE", credentialId: cred.id });
    throw new ApiError(500, "UNREADABLE", "The stored password could not be read. Ask a vault manager to rotate it.");
  }
  await audit(tenantId, actorId, "vault.credential_revealed", "vault_checkout", row.id, "success", { credentialId: cred.id, version: cred.current_version });
  return { password, until: row.approved_until! };
}

export async function checkInCheckout(tenantId: string, actorId: string, checkoutId: string, opts: { canManage: boolean }, now = new Date()): Promise<void> {
  const row = await loadCheckoutRow(tenantId, checkoutId);
  const refusal = checkInRefusal(actorId, facts(row), opts.canManage, now);
  if (refusal) await refuse(tenantId, actorId, "vault.checkout_checked_in", "vault_checkout", row.id, refusal);
  const { data, error } = await supabaseServiceRole()
    .from("vault_checkouts")
    .update({ status: "checked_in", checked_in_at: now.toISOString(), checked_in_by: actorId })
    .eq("tenant_id", tenantId)
    .eq("id", row.id)
    .eq("status", "approved")
    .select("id")
    .maybeSingle();
  if (error) throw new ApiError(500, "UPDATE_FAILED", "The checkout could not be checked in.");
  if (!data) throw new ApiError(409, "NOT_CHECKED_OUT", "This checkout is not out.");
  await audit(tenantId, actorId, "vault.checkout_checked_in", "vault_checkout", row.id, "success", { credentialId: row.credential_id, revealed: Boolean(row.revealed_at) });
}

export async function cancelCheckout(tenantId: string, actorId: string, checkoutId: string): Promise<void> {
  const row = await loadCheckoutRow(tenantId, checkoutId);
  const refusal = cancelRefusal(actorId, facts(row));
  if (refusal) await refuse(tenantId, actorId, "vault.checkout_cancelled", "vault_checkout", row.id, refusal);
  const { data, error } = await supabaseServiceRole().from("vault_checkouts").update({ status: "cancelled" }).eq("tenant_id", tenantId).eq("id", row.id).eq("status", "pending").select("id").maybeSingle();
  if (error) throw new ApiError(500, "UPDATE_FAILED", "The checkout could not be cancelled.");
  if (!data) throw new ApiError(409, "NOT_PENDING", "Only a pending checkout can be cancelled.");
  await audit(tenantId, actorId, "vault.checkout_cancelled", "vault_checkout", row.id, "success", { credentialId: row.credential_id });
}
