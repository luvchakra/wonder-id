/**
 * ACCESS-P0-44 — pure rules (no I/O) for privileged credential governance.
 *
 * A PAM vault (CyberArk, Delinea, BeyondTrust…) holds the passwords and
 * keys of privileged accounts and rotates them. WonderID never holds or
 * reveals one (CLAUDE.md §10 #2, #7). It checks, from the vault's own
 * metadata, that every privileged, shared and service account in the
 * inventory is vaulted, that the vault rotates it, and that the last
 * rotation succeeded and is recent.
 *
 * Matching is exact, never closest (§17.6): a credential belongs to an
 * account when its login equals the account's name or identifier and its
 * application or address equals the account's application name, ignoring
 * case. A credential that matches no account, or more than one, is listed
 * as not in the inventory rather than guessed.
 */

export type CredentialPosture = "unvaulted" | "rotation_failed" | "rotation_overdue" | "manual_rotation" | "healthy";

export const POSTURE_VIEWS = ["all", "unvaulted", "rotation_failed", "rotation_overdue", "manual_rotation", "healthy", "unmatched"] as const;
export type PostureView = (typeof POSTURE_VIEWS)[number];

/** Worst first: the order the list and the reasons use. */
export const POSTURE_ORDER: CredentialPosture[] = ["unvaulted", "rotation_failed", "rotation_overdue", "manual_rotation", "healthy"];

export type PrivilegedAccount = {
  id: string;
  ref: number | null;
  accountName: string | null;
  externalAccountRef: string;
  accountType: "privileged" | "shared" | "service";
  applicationId: string;
  applicationRef: number | null;
  applicationNames: string[];
  identityId: string | null;
};

/** A vaulted credential, from a PAM connection's integration objects. Never a secret. */
export type VaultedCredential = {
  id: string;
  integrationId: string;
  externalId: string;
  username: string;
  application: string | null;
  address: string | null;
  platform: string | null;
  safe: string | null;
  /** True when the vault rotates it itself; null when the vault did not say. */
  managed: boolean | null;
  /** The vault's own word for the last rotation (success, failure…), lower case. */
  rotationStatus: string | null;
  lastRotatedAt: string | null;
  lastVerifiedAt: string | null;
  lastUsedAt: string | null;
  /** Set for WonderID's own vault entries (ACCESS-P0-45), which name their account directly. */
  accountId?: string;
};

export type AccountPosture = {
  account: PrivilegedAccount;
  posture: CredentialPosture;
  credential: VaultedCredential | null;
  /** Days since the last rotation, when known. */
  rotationAgeDays: number | null;
};

const DAY_MS = 86_400_000;
const FAILED_STATUSES = new Set(["failure", "failed", "error", "fail"]);

const key = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

function text(v: unknown): string | null {
  if (typeof v === "string") return v.trim() === "" ? null : v.trim();
  if (typeof v === "number") return String(v);
  return null;
}

/** A stored credential object's normalized fields, read defensively: imported data is untrusted (§17.2). */
export function toVaultedCredential(o: { id: string; integrationId: string; externalId: string; normalized: Record<string, unknown> }): VaultedCredential | null {
  const n = o.normalized ?? {};
  const username = text(n.username);
  if (!username) return null;
  return {
    id: o.id,
    integrationId: o.integrationId,
    externalId: o.externalId,
    username,
    application: text(n.application),
    address: text(n.address),
    platform: text(n.platform),
    safe: text(n.safe),
    managed: typeof n.managed === "boolean" ? n.managed : null,
    rotationStatus: text(n.rotationStatus)?.toLowerCase() ?? null,
    lastRotatedAt: text(n.lastRotatedAt),
    lastVerifiedAt: text(n.lastVerifiedAt),
    lastUsedAt: text(n.lastUsedAt),
  };
}

export function rotationAgeDays(lastRotatedAt: string | null, now: Date): number | null {
  if (!lastRotatedAt) return null;
  const t = Date.parse(lastRotatedAt);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((now.getTime() - t) / DAY_MS));
}

/** One credential's posture, worst first. Unknown rotation dates count as overdue: nothing is assumed rotated. */
export function postureOf(credential: VaultedCredential | null, now: Date, maxDays: number): CredentialPosture {
  if (!credential) return "unvaulted";
  if (credential.rotationStatus && FAILED_STATUSES.has(credential.rotationStatus)) return "rotation_failed";
  // WonderID's vault: revealed since its last rotation.
  if (credential.rotationStatus === "due") return "rotation_overdue";
  const age = rotationAgeDays(credential.lastRotatedAt, now);
  if (age === null || age > maxDays) return "rotation_overdue";
  if (credential.managed !== true) return "manual_rotation";
  return "healthy";
}

/**
 * Matches credentials to accounts and computes each account's posture.
 * Returns the accounts' postures and the credentials that match no
 * account, or more than one.
 */
export function assessPrivilegedCredentials(
  accounts: PrivilegedAccount[],
  credentials: VaultedCredential[],
  now: Date,
  maxDays: number,
): { postures: AccountPosture[]; unmatched: VaultedCredential[] } {
  // (application, login) → accounts. An account is reachable by its name and by its identifier.
  const index = new Map<string, PrivilegedAccount[]>();
  for (const a of accounts) {
    const logins = new Set([key(a.accountName), key(a.externalAccountRef)].filter(Boolean));
    const apps = new Set(a.applicationNames.map(key).filter(Boolean));
    for (const app of apps)
      for (const login of logins) {
        const k = `${app}\u0000${login}`;
        const list = index.get(k) ?? [];
        if (!list.includes(a)) list.push(a);
        index.set(k, list);
      }
  }

  const byAccount = new Map<string, VaultedCredential[]>();
  const unmatched: VaultedCredential[] = [];
  const byId = new Map(accounts.map((a) => [a.id, a]));
  for (const c of credentials) {
    if (c.accountId) {
      // WonderID's own vault: the entry names its account. Not a privileged account in the inventory: not listed.
      if (byId.has(c.accountId)) byAccount.set(c.accountId, [...(byAccount.get(c.accountId) ?? []), c]);
      continue;
    }
    const login = key(c.username);
    const found = new Set<PrivilegedAccount>();
    for (const app of new Set([key(c.application), key(c.address)].filter(Boolean)))
      for (const a of index.get(`${app}\u0000${login}`) ?? []) found.add(a);
    if (found.size !== 1) {
      unmatched.push(c);
      continue;
    }
    const [a] = [...found];
    byAccount.set(a.id, [...(byAccount.get(a.id) ?? []), c]);
  }

  const postures = accounts.map((account) => {
    // Vaulted more than once: the best-kept copy speaks for the account; the others still show in the vault.
    const options = byAccount.get(account.id) ?? [];
    let best: VaultedCredential | null = null;
    let bestRank = POSTURE_ORDER.indexOf("unvaulted");
    for (const c of options) {
      const rank = POSTURE_ORDER.indexOf(postureOf(c, now, maxDays));
      if (best === null || rank > bestRank) {
        best = c;
        bestRank = rank;
      }
    }
    return { account, credential: best, posture: postureOf(best, now, maxDays), rotationAgeDays: rotationAgeDays(best?.lastRotatedAt ?? null, now) };
  });
  postures.sort((x, y) => POSTURE_ORDER.indexOf(x.posture) - POSTURE_ORDER.indexOf(y.posture));
  return { postures, unmatched };
}

export type PostureSummary = Record<CredentialPosture, number> & { total: number; unmatched: number };

export function summarize(postures: AccountPosture[], unmatched: number): PostureSummary {
  const s: PostureSummary = { total: postures.length, unmatched, unvaulted: 0, rotation_failed: 0, rotation_overdue: 0, manual_rotation: 0, healthy: 0 };
  for (const p of postures) s[p.posture] += 1;
  return s;
}

export function parsePostureView(v: string | undefined): PostureView {
  return (POSTURE_VIEWS as readonly string[]).includes(v ?? "") ? (v as PostureView) : "all";
}
