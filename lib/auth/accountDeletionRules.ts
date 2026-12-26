/** Pure rules for self-service account deletion (see accountDeletion.ts). */

export type DeletionMembership = {
  tenantId: string;
  name: string;
  tenantStatus: string;
  /** Someone else is still a (not removed) member. */
  shared: boolean;
  hasEnvironments: boolean;
};

export type DeletionBlocker =
  | { code: "PLATFORM_ADMIN"; message: string }
  | { code: "SHARED_ORGANIZATION"; message: string; organizations: string[] }
  | { code: "HAS_ENVIRONMENTS"; message: string; organizations: string[] };

/** Why this account cannot delete itself yet, or null when it can. A closed organization never blocks. */
export function accountDeletionBlocker(memberships: DeletionMembership[], platformAdmin: boolean): DeletionBlocker | null {
  if (platformAdmin) {
    return { code: "PLATFORM_ADMIN", message: "This is a vendor console administrator account. Another administrator must remove your console access first." };
  }
  const open = memberships.filter((m) => m.tenantStatus !== "deprovisioned");
  const shared = open.filter((m) => m.shared).map((m) => m.name);
  if (shared.length) {
    return {
      code: "SHARED_ORGANIZATION",
      message: `Other people are members of ${shared.join(", ")}. Ask an administrator there to remove you first, then delete your account.`,
      organizations: shared,
    };
  }
  const envs = open.filter((m) => m.hasEnvironments).map((m) => m.name);
  if (envs.length) {
    return {
      code: "HAS_ENVIRONMENTS",
      message: `${envs.join(", ")} has development, test or staging environments. Contact support to close it, then delete your account.`,
      organizations: envs,
    };
  }
  return null;
}
