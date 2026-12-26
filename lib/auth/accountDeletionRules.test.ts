import { describe, expect, it } from "vitest";
import { accountDeletionBlocker, type DeletionMembership } from "./accountDeletionRules";

const m = (over: Partial<DeletionMembership> = {}): DeletionMembership => ({ tenantId: "t1", name: "Acme", tenantStatus: "active", shared: false, hasEnvironments: false, ...over });

describe("accountDeletionBlocker", () => {
  it("allows an account with no organization, or only its own", () => {
    expect(accountDeletionBlocker([], false)).toBeNull();
    expect(accountDeletionBlocker([m()], false)).toBeNull();
  });

  it("refuses while someone else shares an organization, naming it", () => {
    const b = accountDeletionBlocker([m(), m({ tenantId: "t2", name: "Globex", shared: true })], false);
    expect(b?.code).toBe("SHARED_ORGANIZATION");
    expect(b && "organizations" in b ? b.organizations : []).toEqual(["Globex"]);
  });

  it("refuses a vendor console administrator", () => {
    expect(accountDeletionBlocker([], true)?.code).toBe("PLATFORM_ADMIN");
  });

  it("refuses an organization with environments", () => {
    expect(accountDeletionBlocker([m({ hasEnvironments: true })], false)?.code).toBe("HAS_ENVIRONMENTS");
  });

  it("ignores an organization that is already closed", () => {
    expect(accountDeletionBlocker([m({ tenantStatus: "deprovisioned", shared: true, hasEnvironments: true })], false)).toBeNull();
  });
});
