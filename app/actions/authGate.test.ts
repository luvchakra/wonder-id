// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/** "Coming soon", pilot invitations and the waitlist at the server actions (owner, 28 Dec 2026). */
const cookieValues = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (k: string) => (k === "x-forwarded-for" ? "203.0.113.9" : null) }),
  cookies: async () => ({ get: (k: string) => (cookieValues.has(k) ? { value: cookieValues.get(k) } : undefined), set: vi.fn() }),
}));

const rateMock = vi.fn();
vi.mock("@/lib/security/rateLimiter", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/security/rateLimiter")>()), checkAndRecordAttempt: (...a: unknown[]) => rateMock(...a) }));
const keysMock = vi.fn();
const verifyMock = vi.fn();
vi.mock("@/lib/security/turnstile", () => ({ activeTurnstileKeys: () => keysMock(), verifyTurnstile: (...a: unknown[]) => verifyMock(...a) }));

const signInMock = vi.fn();
const signUpMock = vi.fn();
const signOutMock = vi.fn();
vi.mock("@/lib/db/supabaseServer", () => ({
  supabaseSignInClient: () => ({}),
  supabaseServiceRole: () => ({}),
  supabaseServer: async () => ({ auth: { signInWithPassword: (...a: unknown[]) => signInMock(...a), signUp: (...a: unknown[]) => signUpMock(...a), signOut: (...a: unknown[]) => signOutMock(...a) } }),
}));
vi.mock("@/lib/tenant/hostTenant", () => ({ getHostTenant: async () => ({ target: { kind: "main" }, tenant: null }) }));
vi.mock("@/lib/auth/signupTicket", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/auth/signupTicket")>()), issueSignupTicket: vi.fn(async () => true) }));
vi.mock("@/lib/auth/memberSource", () => ({ recordMemberSourceLater: vi.fn() }));
vi.mock("@/modules/operations/crashAlerts", () => ({ reportCrash: vi.fn() }));
vi.mock("@/modules/operations/service", () => ({ sendPlatformEmail: vi.fn() }));

const gate = { signUpOpen: true, signInOpen: true };
const refuseSignInMock = vi.fn();
vi.mock("@/lib/auth/accessGate", async () => {
  const rules = await import("@/lib/auth/accessGateRules");
  return {
    getAccessGate: async () => ({ ...gate, updatedAt: null, unavailable: false }),
    refuseClosedSignIn: (...a: unknown[]) => refuseSignInMock(...a),
    SIGN_IN_COMING_SOON: rules.SIGN_IN_COMING_SOON,
    SIGN_UP_COMING_SOON: rules.SIGN_UP_COMING_SOON,
  };
});
const findInviteMock = vi.fn();
const redeemMock = vi.fn();
vi.mock("@/lib/auth/pilotInvites", () => ({ findUsablePilotInvite: (...a: unknown[]) => findInviteMock(...a), redeemPilotInvite: (...a: unknown[]) => redeemMock(...a) }));
const addWaitlistMock = vi.fn();
vi.mock("@/lib/auth/waitlist", () => ({ addToWaitlist: (...a: unknown[]) => addWaitlistMock(...a) }));

const { signInAction, signUpAction, joinWaitlistAction } = await import("./auth");
const { SIGN_IN_COMING_SOON, SIGN_UP_COMING_SOON } = await import("@/lib/auth/accessGateRules");
const { WAITLIST_JOINED } = await import("@/lib/auth/waitlistRules");
const TOKEN = "a".repeat(43);

beforeEach(() => {
  cookieValues.clear();
  gate.signUpOpen = true;
  gate.signInOpen = true;
  rateMock.mockReset().mockResolvedValue({ allowed: true });
  keysMock.mockReset().mockResolvedValue(null);
  verifyMock.mockReset();
  signInMock.mockReset().mockResolvedValue({ data: { user: { id: "u1", email: "x@example.test" } }, error: null });
  signUpMock.mockReset().mockResolvedValue({ data: { session: null, user: { id: "u-new", identities: [{ provider: "email" }] } }, error: null });
  refuseSignInMock.mockReset().mockResolvedValue(false);
  findInviteMock.mockReset().mockResolvedValue(null);
  redeemMock.mockReset().mockResolvedValue(true);
  addWaitlistMock.mockReset().mockResolvedValue(undefined);
});

describe("signInAction while sign-in is Coming soon", () => {
  it("refuses someone who is neither a pilot user nor a platform administrator", async () => {
    refuseSignInMock.mockResolvedValue(true);
    expect(await signInAction("x@example.test", "pw")).toEqual({ ok: false, error: SIGN_IN_COMING_SOON });
  });

  it("lets a pilot user or platform administrator in", async () => {
    refuseSignInMock.mockResolvedValue(false);
    expect(await signInAction("x@example.test", "pw")).toEqual({ ok: true });
    expect(refuseSignInMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: "u1" }));
  });
});

describe("signUpAction while sign-up is Coming soon", () => {
  it("refuses without a pilot invitation, before Supabase is called", async () => {
    gate.signUpOpen = false;
    expect(await signUpAction("new@example.test", "long-enough-pw")).toEqual({ ok: false, error: SIGN_UP_COMING_SOON });
    expect(signUpMock).not.toHaveBeenCalled();
  });

  it("refuses an invitation that is switched off, ended or used up", async () => {
    gate.signUpOpen = false;
    cookieValues.set("wid_pilot_invite", TOKEN);
    findInviteMock.mockResolvedValue(null);
    expect((await signUpAction("new@example.test", "long-enough-pw")).ok).toBe(false);
    expect(findInviteMock).toHaveBeenCalledWith(TOKEN);
    expect(signUpMock).not.toHaveBeenCalled();
  });

  it("signs up normally with a usable invitation, and marks the new account a pilot user", async () => {
    gate.signUpOpen = false;
    cookieValues.set("wid_pilot_invite", TOKEN);
    findInviteMock.mockResolvedValue({ id: "inv", label: "Acme" });
    expect(await signUpAction("new@example.test", "long-enough-pw")).toEqual({ ok: true, needsConfirmation: true });
    expect(redeemMock).toHaveBeenCalledWith(TOKEN, "u-new");
  });

  it("is unchanged while sign-up is open", async () => {
    expect(await signUpAction("new@example.test", "long-enough-pw")).toEqual({ ok: true, needsConfirmation: true });
    expect(findInviteMock).not.toHaveBeenCalled();
    expect(redeemMock).not.toHaveBeenCalled();
  });
});

describe("joinWaitlistAction", () => {
  beforeEach(() => {
    gate.signUpOpen = false;
  });

  it("adds a lower-cased address and gives the same answer every time", async () => {
    expect(await joinWaitlistAction("  Ada@Example.TEST ")).toEqual({ ok: true, message: WAITLIST_JOINED });
    expect(addWaitlistMock).toHaveBeenCalledWith("ada@example.test");
    expect(await joinWaitlistAction("ada@example.test")).toEqual({ ok: true, message: WAITLIST_JOINED });
  });

  it("refuses what isn't an email address", async () => {
    expect((await joinWaitlistAction("not an address")).ok).toBe(false);
    expect(addWaitlistMock).not.toHaveBeenCalled();
  });

  it("is closed while sign-up is open", async () => {
    gate.signUpOpen = true;
    expect((await joinWaitlistAction("ada@example.test")).ok).toBe(false);
    expect(addWaitlistMock).not.toHaveBeenCalled();
  });

  it("is rate-limited per address and per location", async () => {
    rateMock.mockResolvedValue({ allowed: false });
    expect((await joinWaitlistAction("ada@example.test")).ok).toBe(false);
    expect(rateMock).toHaveBeenCalledWith("waitlist:email", "ada@example.test", expect.anything());
    expect(rateMock).toHaveBeenCalledWith("waitlist:ip", "203.0.113.9", expect.anything());
    expect(addWaitlistMock).not.toHaveBeenCalled();
  });

  it("asks for the robot check once it is on", async () => {
    keysMock.mockResolvedValue({ siteKey: "site", secret: "sec" });
    verifyMock.mockResolvedValue(false);
    expect((await joinWaitlistAction("ada@example.test", "bad")).ok).toBe(false);
    expect(addWaitlistMock).not.toHaveBeenCalled();
    verifyMock.mockResolvedValue(true);
    expect((await joinWaitlistAction("ada@example.test", "good")).ok).toBe(true);
  });

  it("says plainly when the address couldn't be saved", async () => {
    addWaitlistMock.mockRejectedValue(new Error("down"));
    expect((await joinWaitlistAction("ada@example.test")).ok).toBe(false);
  });
});
