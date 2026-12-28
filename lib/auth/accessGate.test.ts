// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/modules/platform-admin/auditLog", () => ({ writePlatformAudit: vi.fn() }));

/** One fake service-role client: each table answers what the test sets. */
const rows: Record<string, unknown> = {};
const errors: Record<string, unknown> = {};
let membershipCount = 0;
const deleteUserMock = vi.fn(async () => ({ error: null }));
function query(table: string) {
  const q = {
    select: () => q,
    eq: () => q,
    maybeSingle: async () => ({ data: rows[table] ?? null, error: errors[table] ?? null }),
    then: (resolve: (v: unknown) => void) => resolve({ count: membershipCount, error: null }),
  };
  return q;
}
vi.mock("@/lib/db/supabaseServer", () => ({ supabaseServiceRole: () => ({ from: (t: string) => query(t), auth: { admin: { deleteUser: (...a: unknown[]) => deleteUserMock(...(a as [])) } } }) }));

const { refuseClosedSignIn, refuseClosedSignUp, getAccessGate } = await import("./accessGate");
const { resolveAccessGate } = await import("./accessGateRules");

const signOut = vi.fn();
const supabase = { auth: { signOut } } as never;
const person = { id: "u1", email: "person@example.test", email_confirmed_at: "2026-12-01T00:00:00Z", confirmation_sent_at: "2026-11-30T00:00:00Z", identities: [], is_sso_user: false } as never;
let clock = Date.parse("2026-12-28T15:00:00Z");

beforeEach(() => {
  for (const k of Object.keys(rows)) delete rows[k];
  for (const k of Object.keys(errors)) delete errors[k];
  membershipCount = 0;
  signOut.mockReset();
  deleteUserMock.mockClear();
  delete process.env.PLATFORM_ADMIN_EMAILS;
  // Past the one-minute copy, so each test reads its own switches.
  clock += 120_000;
  vi.spyOn(Date, "now").mockReturnValue(clock);
});

const closed = (over: Partial<{ sign_up_open: boolean; sign_in_open: boolean }> = {}) => {
  rows.platform_access_settings = { sign_up_open: false, sign_in_open: false, updated_at: null, ...over };
};

describe("resolveAccessGate", () => {
  it("is open with no saved row, or when the store can't be read", () => {
    expect(resolveAccessGate(null)).toMatchObject({ signUpOpen: true, signInOpen: true });
    expect(resolveAccessGate(null, true)).toMatchObject({ signUpOpen: true, signInOpen: true, unavailable: true });
  });
  it("follows the saved switches", () => {
    expect(resolveAccessGate({ sign_up_open: false, sign_in_open: true, updated_at: null })).toMatchObject({ signUpOpen: false, signInOpen: true });
  });
});

describe("getAccessGate", () => {
  it("falls back to open when the table can't be read (not migrated yet)", async () => {
    errors.platform_access_settings = { message: "relation does not exist" };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await getAccessGate()).toMatchObject({ signUpOpen: true, signInOpen: true, unavailable: true });
  });
});

describe("refuseClosedSignIn", () => {
  it("lets everyone in while sign-in is open", async () => {
    expect(await refuseClosedSignIn(supabase, person)).toBe(false);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("signs out someone who is neither a pilot user nor a platform administrator", async () => {
    closed();
    expect(await refuseClosedSignIn(supabase, person)).toBe(true);
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("lets a platform administrator in", async () => {
    closed();
    rows.platform_admins = { user_id: "u1" };
    expect(await refuseClosedSignIn(supabase, person)).toBe(false);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("lets a pilot user in", async () => {
    closed();
    rows.pilot_users = { user_id: "u1" };
    expect(await refuseClosedSignIn(supabase, person)).toBe(false);
  });

  it("lets the PLATFORM_ADMIN_EMAILS address in only with a proven mailbox", async () => {
    closed();
    process.env.PLATFORM_ADMIN_EMAILS = "person@example.test";
    const google = { ...(person as object), identities: [{ provider: "google" }] } as never;
    expect(await refuseClosedSignIn(supabase, google)).toBe(false);
    const sso = { ...(person as object), identities: [{ provider: "sso:abc" }], is_sso_user: true } as never;
    expect(await refuseClosedSignIn(supabase, sso)).toBe(true);
  });

  it("fails closed when the admin and pilot lists can't be read", async () => {
    closed();
    errors.platform_admins = { message: "down" };
    errors.pilot_users = { message: "down" };
    rows.platform_admins = { user_id: "u1" };
    expect(await refuseClosedSignIn(supabase, person)).toBe(true);
  });
});

describe("refuseClosedSignUp (a new Google or SSO account without an invitation)", () => {
  const fresh = (over: object = {}) => ({ ...(person as object), created_at: new Date(clock - 60_000).toISOString(), ...over }) as never;

  it("removes a brand-new account that belongs nowhere", async () => {
    closed({ sign_in_open: true });
    expect(await refuseClosedSignUp(supabase, fresh())).toBe(true);
    expect(deleteUserMock).toHaveBeenCalledWith("u1");
  });

  it("keeps a pilot user, a platform administrator, and anyone invited to an organization", async () => {
    closed();
    rows.pilot_users = { user_id: "u1" };
    expect(await refuseClosedSignUp(supabase, fresh())).toBe(false);
    delete rows.pilot_users;
    rows.platform_admins = { user_id: "u1" };
    expect(await refuseClosedSignUp(supabase, fresh())).toBe(false);
    delete rows.platform_admins;
    membershipCount = 1;
    expect(await refuseClosedSignUp(supabase, fresh())).toBe(false);
    expect(deleteUserMock).not.toHaveBeenCalled();
  });

  it("keeps an account older than a few minutes, and everything while sign-up is open", async () => {
    closed();
    expect(await refuseClosedSignUp(supabase, fresh({ created_at: new Date(clock - 3_600_000).toISOString() }))).toBe(false);
    delete rows.platform_access_settings;
    clock += 120_000;
    vi.spyOn(Date, "now").mockReturnValue(clock);
    expect(await refuseClosedSignUp(supabase, fresh())).toBe(false);
    expect(deleteUserMock).not.toHaveBeenCalled();
  });
});
