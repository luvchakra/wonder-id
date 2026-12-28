// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Platform admin › Sign-up and sign-in: only platform administrators may change anything (owner, 28 Dec 2026). */
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => ({ get: (k: string) => (k === "host" ? "id.example.test" : null) }) }));
const requireMock = vi.fn();
vi.mock("@/lib/rbac/requirePlatformAdmin", () => ({ requirePlatformAdmin: () => requireMock() }));
const saveGateMock = vi.fn();
vi.mock("@/lib/auth/accessGate", () => ({ saveAccessGate: (...a: unknown[]) => saveGateMock(...a) }));
const createMock = vi.fn();
const disableMock = vi.fn();
vi.mock("@/lib/auth/pilotInvites", () => ({ createPilotInvite: (...a: unknown[]) => createMock(...a), disablePilotInvite: (...a: unknown[]) => disableMock(...a) }));
const removeMock = vi.fn();
vi.mock("@/lib/auth/waitlist", () => ({ removeFromWaitlist: (...a: unknown[]) => removeMock(...a) }));
vi.mock("@/modules/platform-admin/auditLog", () => ({ writePlatformAudit: vi.fn() }));

const { saveAccessGateAction, createPilotInviteAction, disablePilotInviteAction, removeWaitlistEntryAction } = await import("./platformAccess");
const idle = { ok: null, message: null };
const form = (entries: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
};
const ID = "11111111-2222-4333-8444-555555555555";

beforeEach(() => {
  requireMock.mockReset().mockResolvedValue({ userId: "admin-1" });
  saveGateMock.mockReset().mockResolvedValue(undefined);
  createMock.mockReset().mockResolvedValue("T".repeat(43));
  disableMock.mockReset().mockResolvedValue(undefined);
  removeMock.mockReset().mockResolvedValue(undefined);
});

describe("refused for anyone who isn't a platform administrator", () => {
  beforeEach(() => {
    requireMock.mockRejectedValue(Object.assign(new Error("Platform admin access required"), { status: 403 }));
  });

  it("can't change the switches, make or switch off links, or touch the waitlist", async () => {
    await expect(saveAccessGateAction(idle, form({ signUpOpen: "on" }))).rejects.toThrow();
    await expect(createPilotInviteAction({ ...idle, link: null }, form({ label: "x" }))).rejects.toThrow();
    await expect(disablePilotInviteAction(form({ id: ID }))).rejects.toThrow();
    await expect(removeWaitlistEntryAction(form({ email: "ada@example.test" }))).rejects.toThrow();
    expect(saveGateMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
    expect(disableMock).not.toHaveBeenCalled();
    expect(removeMock).not.toHaveBeenCalled();
  });
});

describe("allowed for a platform administrator", () => {
  it("saves the switches: unticked means Coming soon", async () => {
    expect((await saveAccessGateAction(idle, form({ signInOpen: "on" }))).ok).toBe(true);
    expect(saveGateMock).toHaveBeenCalledWith("admin-1", { signUpOpen: false, signInOpen: true });
  });

  it("makes a link and shows it once", async () => {
    const state = await createPilotInviteAction({ ...idle, link: null }, form({ label: "Acme pilot", maxUses: "5", endsOn: "2099-01-31" }));
    expect(state.link).toBe(`https://id.example.test/sign-up/pilot/${"T".repeat(43)}`);
    expect(createMock).toHaveBeenCalledWith("admin-1", { label: "Acme pilot", maxUses: 5, expiresAt: "2099-01-31T18:29:59.000Z" });
  });

  it("refuses a missing name, a bad use limit or a past end date", async () => {
    const bad: Record<string, string>[] = [{ label: "" }, { label: "x", maxUses: "0" }, { label: "x", maxUses: "2.5" }, { label: "x", endsOn: "2020-01-01" }];
    for (const entries of bad) {
      expect((await createPilotInviteAction({ ...idle, link: null }, form(entries))).ok).toBe(false);
    }
    expect(createMock).not.toHaveBeenCalled();
  });

  it("switches a link off and removes a waitlist address", async () => {
    await disablePilotInviteAction(form({ id: ID }));
    expect(disableMock).toHaveBeenCalledWith("admin-1", ID);
    await removeWaitlistEntryAction(form({ email: "Ada@Example.test" }));
    expect(removeMock).toHaveBeenCalledWith("ada@example.test");
  });
});
