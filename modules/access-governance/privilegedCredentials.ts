import "server-only";

import { getTenantConfig } from "@/lib/config/tenantConfig";
import { supabaseServer } from "@/lib/db/supabaseServer";
import { ApiError } from "@/lib/shared/types/foundation";
import { getNormalizedObjectsForTenant } from "@/modules/integrations/service";
import { vaultedAccountCredentials } from "./vault";
import {
  assessPrivilegedCredentials,
  summarize,
  toVaultedCredential,
  type AccountPosture,
  type PostureSummary,
  type PostureView,
  type PrivilegedAccount,
  type VaultedCredential,
} from "./privilegedCredentialRules";

/**
 * ACCESS-P0-44 — privileged credential governance: each privileged, shared
 * and service account in the inventory against what the organization's PAM
 * vault reports about it. Reads only; never a secret.
 *
 * Both reads run as the user under RLS with the tenant filtered explicitly
 * (CLAUDE.md §14), in parallel (§15.1). The match needs both sets whole, so
 * each is capped like the discovery inbox's (TENANT_OBJECTS_CAP); the page
 * says when the cap was reached.
 */

export const PRIVILEGED_ACCOUNTS_CAP = 5000;
/** getNormalizedObjectsForTenant()'s own cap (Integration's TENANT_OBJECTS_CAP). */
const VAULT_OBJECTS_CAP = 5000;

type AccountRow = {
  id: string;
  ref: number | null;
  account_name: string | null;
  external_account_ref: string;
  account_type: "privileged" | "shared" | "service";
  application_id: string;
  identity_id: string | null;
  applications: { name: string; display_name: string | null; ref: number | null } | null;
};

export async function listPrivilegedAccounts(tenantId: string): Promise<PrivilegedAccount[]> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase
    .from("accounts")
    .select("id, ref, account_name, external_account_ref, account_type, application_id, identity_id, applications(name, display_name, ref)")
    .eq("tenant_id", tenantId)
    .in("account_type", ["privileged", "shared", "service"])
    .eq("status", "active")
    .order("id", { ascending: true })
    .limit(PRIVILEGED_ACCOUNTS_CAP)
    .returns<AccountRow[]>();
  if (error) throw new ApiError(500, "QUERY_FAILED", error.message);
  return (data ?? []).map((r) => ({
    id: r.id,
    ref: r.ref,
    accountName: r.account_name,
    externalAccountRef: r.external_account_ref,
    accountType: r.account_type,
    applicationId: r.application_id,
    applicationRef: r.applications?.ref ?? null,
    applicationNames: [r.applications?.name, r.applications?.display_name].filter((n): n is string => Boolean(n)),
    identityId: r.identity_id,
  }));
}

export type PrivilegedCredentialReport = {
  summary: PostureSummary;
  rows: AccountPosture[];
  unmatched: VaultedCredential[];
  total: number;
  maxDays: number;
  /** True when a cap cut either read short: counts cover what was read. */
  capped: boolean;
  /** True when no PAM connection has reported any credential yet. */
  noVault: boolean;
};

export async function getPrivilegedCredentialReport(
  tenantId: string,
  opts: { view?: PostureView; page?: number; pageSize?: number } = {},
): Promise<PrivilegedCredentialReport> {
  const [config, accounts, objects, own] = await Promise.all([
    getTenantConfig(tenantId),
    listPrivilegedAccounts(tenantId),
    getNormalizedObjectsForTenant(tenantId, "credential"),
    vaultedAccountCredentials(tenantId),
  ]);
  const maxDays = config["access.privilegedRotationDays"];
  // Defence in depth: only this tenant's objects, whatever the read returned (§14).
  const credentials = objects
    .filter((o) => o.tenantId === tenantId)
    .map(toVaultedCredential)
    .filter((c): c is VaultedCredential => c !== null)
    .concat(own);
  const { postures, unmatched } = assessPrivilegedCredentials(accounts, credentials, new Date(), maxDays);
  const view = opts.view ?? "all";
  const pageSize = Math.min(Math.max(opts.pageSize ?? 50, 1), 200);
  const page = Math.max(opts.page ?? 1, 1);
  const filtered = view === "all" ? postures : view === "unmatched" ? [] : postures.filter((p) => p.posture === view);
  const list = view === "unmatched" ? unmatched : filtered;
  const start = (page - 1) * pageSize;
  return {
    summary: summarize(postures, unmatched.length),
    rows: view === "unmatched" ? [] : filtered.slice(start, start + pageSize),
    unmatched: view === "unmatched" ? unmatched.slice(start, start + pageSize) : [],
    total: list.length,
    maxDays,
    capped: accounts.length >= PRIVILEGED_ACCOUNTS_CAP || objects.length >= VAULT_OBJECTS_CAP,
    noVault: objects.length === 0 && own.length === 0,
  };
}
