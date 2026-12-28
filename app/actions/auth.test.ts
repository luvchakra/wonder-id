// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from "vitest";

const headersMap = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (k: string) => headersMap.get(k) ?? null }),
  cookies: async () => ({ get: () => undefined, set: vi.fn() }),
}));

const checkAndRecordAttemptMock = vi.fn();
vi.mock("@/lib/security/rateLimiter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/security/rateLimiter")>();
  return { ...actual, checkAndRecordAttempt: (...args: unknown[]) => checkAndRecordAttemptMock(...args) };
});

const resetPasswordForEmailMock = vi.fn();
const signUpMock = vi.fn();
const updateUserMock = vi.fn();
const getUserMock = vi.fn();
const getClaimsMock = vi.fn();
const signOutMock = vi.fn();
const verifySignInMock = vi.fn();
const verifySignOutMock = vi.fn();
const membershipsMock = vi.fn();
const writeAuditMock = vi.fn();
const activeKeysMock = vi.fn(async () => null as null | { siteKey: string; secret: string });
const verifyTurnstileMock = vi.fn();
vi.mock("@/lib/security/turnstile", () => ({ activeTurnstileKeys: () => activeKeysMock(), verifyTurnstile: (...a: unknown[]) => verifyTurnstileMock(...a) }));
vi.mock("@/lib/audit/writeAudit", () => ({ writeAudit: (...args: unknown[]) => writeAuditMock(...args) }));
vi.mock("@/lib/db/supabaseServer", () => ({
  supabaseSignInClient: () => ({
    auth: {
      signInWithPassword: (...args: unknown[]) => verifySignInMock(...args),
      signOut: (...args: unknown[]) => verifySignOutMock(...args),
    },
  }),
  supabaseServiceRole: () => ({
    from: () => ({ select: () => ({ eq: () => ({ eq: () => membershipsMock() }) }) }),
  }),
  supabaseServer: async () => ({
    auth: {
      getClaims: (...args: unknown[]) => getClaimsMock(...args),
      signOut: (...args: unknown[]) => signOutMock(...args),
      resetPasswordForEmail: (...args: unknown[]) => resetPasswordForEmailMock(...args),
      signUp: (...args: unknown[]) => signUpMock(...args),
      updateUser: (...args: unknown[]) => updateUserMock(...args),
      getUser: (...args: unknown[]) => getUserMock(...args),
    },
  }),
}));

const deleteOwnAccountMock = vi.fn();
const sendPlatformEmailMock = vi.fn();
const getSessionUserMock = vi.fn();
vi.mock("@/lib/tenant/session", () => ({ getSessionUser: () => getSessionUserMock() }));
vi.mock("@/lib/auth/accountDeletion", () => ({ deleteOwnAccount: (...a: unknown[]) => deleteOwnAccountMock(...a) }));
vi.mock("@/modules/operations/service", () => ({ sendPlatformEmail: (...a: unknown[]) => sendPlatformEmailMock(...a) }));
const issueSignupTicketMock = vi.fn(async () => true);
vi.mock("@/lib/auth/signupTicket", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/signupTicket")>();
  return { ...actual, issueSignupTicket: (...a: unknown[]) => issueSignupTicketMock(...(a as [])) };
});
const reportCrashMock = vi.fn();
vi.mock("@/modules/operations/crashAlerts", () => ({ reportCrash: (...a: unknown[]) => reportCrashMock(...a) }));
const recordMemberSourceLaterMock = vi.fn();
vi.mock("@/lib/auth/memberSource", () => ({ recordMemberSourceLater: (...a: unknown[]) => recordMemberSourceLaterMock(...a) }));

// "Coming soon" is open here; app/actions/authGate.test.ts covers it switched off.
vi.mock("@/lib/auth/accessGate", () => ({
  getAccessGate: async () => ({ signUpOpen: true, signInOpen: true, updatedAt: null, unavailable: false }),
  refuseClosedSignIn: async () => false,
  SIGN_IN_COMING_SOON: "closed",
  SIGN_UP_COMING_SOON: "closed",
}));

const { deleteAccountAction, requestPasswordResetAction, signUpAction, updatePasswordAction } = await import("./auth");

const EMAIL_NOT_SENT = /couldn't send the email just now/;

describe("signUpAction keeps where the member came from (ID-55)", () => {
  const source = { source: "youtube", medium: "video", campaign: "ww-p1", landing: "/welcome" };
  beforeEach(() => {
    headersMap.clear();
    checkAndRecordAttemptMock.mockReset().mockResolvedValue({ allowed: true });
    activeKeysMock.mockReset().mockResolvedValue(null);
    recordMemberSourceLaterMock.mockReset();
  });

  it("hands the values to the service with the new, unconfirmed account", async () => {
    signUpMock.mockReset().mockResolvedValue({ data: { session: null, user: { id: "u-new", identities: [{ provider: "email" }] } }, error: null });
    expect(await signUpAction("new@example.com", "long-enough-pw", undefined, source)).toEqual({ ok: true, needsConfirmation: true });
    expect(recordMemberSourceLaterMock).toHaveBeenCalledWith("u-new", source);
  });

  it("writes nothing for an address that is already registered (no sign-in methods come back)", async () => {
    signUpMock.mockReset().mockResolvedValue({ data: { session: null, user: { id: "fake", identities: [] } }, error: null });
    await signUpAction("taken@example.com", "long-enough-pw", undefined, source);
    expect(recordMemberSourceLaterMock).not.toHaveBeenCalled();
  });
});

describe("signUpAction robot check (ID-27)", () => {
  beforeEach(() => {
    headersMap.clear();
    headersMap.set("x-forwarded-for", "203.0.113.9");
    checkAndRecordAttemptMock.mockReset().mockResolvedValue({ allowed: true });
    signUpMock.mockReset().mockResolvedValue({ data: { session: null, user: { id: "u1" } }, error: null });
    verifyTurnstileMock.mockReset();
    activeKeysMock.mockReset().mockResolvedValue({ siteKey: "site", secret: "sec" });
  });

  it("refuses a sign-up Cloudflare does not confirm, before Supabase is called", async () => {
    verifyTurnstileMock.mockResolvedValue(false);
    const result = await signUpAction("new@example.com", "long-enough-pw", "bad-token");
    expect(result.ok).toBe(false);
    expect(verifyTurnstileMock).toHaveBeenCalledWith("sec", "bad-token", "203.0.113.9");
    expect(signUpMock).not.toHaveBeenCalled();
  });

  it("goes ahead with a confirmed token", async () => {
    verifyTurnstileMock.mockResolvedValue(true);
    const result = await signUpAction("new@example.com", "long-enough-pw", "good-token");
    expect(result).toEqual({ ok: true, needsConfirmation: true });
  });

  it("is not asked while the check is off", async () => {
    activeKeysMock.mockResolvedValue(null);
    const result = await signUpAction("new@example.com", "long-enough-pw");
    expect(result.ok).toBe(true);
    expect(verifyTurnstileMock).not.toHaveBeenCalled();
  });
});

describe("signUpAction", () => {
  beforeEach(() => {
    headersMap.clear();
    checkAndRecordAttemptMock.mockReset().mockResolvedValue({ allowed: true });
    signUpMock.mockReset().mockResolvedValue({ data: { session: null, user: { id: "u1" } }, error: null });
  });

  it("is rate-limited before Supabase is ever called", async () => {
    checkAndRecordAttemptMock.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 3600 });
    const result = await signUpAction("new@example.com", "long-enough-pw");
    expect(result.ok).toBe(false);
    expect(signUpMock).not.toHaveBeenCalled();
  });

  it("sends the confirmation link back through the shared callback on the address the person used", async () => {
    headersMap.set("host", "acme.id.wonderapps.biz");
    headersMap.set("x-forwarded-proto", "https");
    await signUpAction("new@example.com", "long-enough-pw");
    expect(signUpMock).toHaveBeenCalledWith({
      email: "new@example.com",
      password: "long-enough-pw",
      options: { emailRedirectTo: "https://acme.id.wonderapps.biz/auth/callback" },
    });
  });

  it("reports that confirmation is needed when Supabase returns no session", async () => {
    expect(await signUpAction("new@example.com", "long-enough-pw")).toEqual({ ok: true, needsConfirmation: true });
  });

  it("reports no confirmation needed when Supabase returns a session", async () => {
    signUpMock.mockResolvedValueOnce({ data: { session: { access_token: "x" }, user: { id: "u1" } }, error: null });
    expect(await signUpAction("new@example.com", "long-enough-pw")).toEqual({ ok: true, needsConfirmation: false });
  });

  it("says plainly that the email was not sent when the email quota is spent", async () => {
    signUpMock.mockResolvedValueOnce({
      data: { session: null, user: null },
      error: { message: "email rate limit exceeded", code: "over_email_send_rate_limit" },
    });
    const result = await signUpAction("new@example.com", "long-enough-pw");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(EMAIL_NOT_SENT);
  });

  it("passes any other Supabase error through unchanged", async () => {
    signUpMock.mockResolvedValueOnce({ data: { session: null, user: null }, error: { message: "Password is too weak" } });
    expect(await signUpAction("new@example.com", "long-enough-pw")).toEqual({ ok: false, error: "Password is too weak" });
  });
});

describe("signUpAction password length", () => {
  it("refuses a password shorter than 8 characters before calling Supabase", async () => {
    signUpMock.mockClear();
    expect(await signUpAction("new@example.com", "short7c")).toEqual({ ok: false, error: "Use at least 8 characters." });
    expect(signUpMock).not.toHaveBeenCalled();
  });
});

describe("requestPasswordResetAction", () => {
  beforeEach(() => {
    headersMap.clear();
    checkAndRecordAttemptMock.mockReset().mockResolvedValue({ allowed: true });
    resetPasswordForEmailMock.mockReset().mockResolvedValue({ error: null });
  });

  it("is rate-limited before Supabase is ever called", async () => {
    checkAndRecordAttemptMock.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 3600 });
    const result = await requestPasswordResetAction("user@example.com");
    expect(result).toEqual({ ok: false, error: "Too many password reset requests. Please try again later." });
    expect(resetPasswordForEmailMock).not.toHaveBeenCalled();
  });

  it("calls resetPasswordForEmail with a redirectTo carrying next=/update-password through the shared callback", async () => {
    headersMap.set("host", "example.com");
    headersMap.set("x-forwarded-proto", "https");
    const result = await requestPasswordResetAction("user@example.com");
    expect(result).toEqual({ ok: true });
    expect(resetPasswordForEmailMock).toHaveBeenCalledWith("user@example.com", {
      redirectTo: "https://example.com/auth/callback?next=/update-password",
    });
  });

  it("falls back to http/localhost:3100 when no forwarding headers are present (local dev)", async () => {
    await requestPasswordResetAction("user@example.com");
    expect(resetPasswordForEmailMock).toHaveBeenCalledWith("user@example.com", {
      redirectTo: "http://localhost:3100/auth/callback?next=/update-password",
    });
  });

  it("surfaces a real Supabase error rather than swallowing it", async () => {
    resetPasswordForEmailMock.mockResolvedValueOnce({ error: { message: "Unable to validate email address" } });
    const result = await requestPasswordResetAction("user@example.com");
    expect(result).toEqual({ ok: false, error: "Unable to validate email address" });
  });

  it("says plainly that the reset email was not sent when the email quota is spent", async () => {
    resetPasswordForEmailMock.mockResolvedValueOnce({ error: { message: "email rate limit exceeded" } });
    const result = await requestPasswordResetAction("user@example.com");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(EMAIL_NOT_SENT);
  });
});

describe("updatePasswordAction (ID-25)", () => {
  const now = () => Math.floor(Date.now() / 1000);
  const recoveryClaims = (ageSeconds: number) => ({ data: { claims: { amr: [{ method: "recovery", timestamp: now() - ageSeconds }] } } });
  const passwordClaims = { data: { claims: { amr: [{ method: "password", timestamp: now() - 60 }] } } };

  beforeEach(() => {
    updateUserMock.mockReset().mockResolvedValue({ error: null });
    getUserMock.mockReset().mockResolvedValue({ data: { user: { id: "u1", email: "u1@example.com" } } });
    getClaimsMock.mockReset().mockResolvedValue(passwordClaims);
    signOutMock.mockReset().mockResolvedValue({ error: null });
    verifySignInMock.mockReset().mockResolvedValue({ data: { session: { access_token: "t" } }, error: null });
    verifySignOutMock.mockReset().mockResolvedValue({ error: null });
    membershipsMock.mockReset().mockResolvedValue({ data: [{ tenant_id: "t1" }, { tenant_id: "t2" }] });
    writeAuditMock.mockReset();
    checkAndRecordAttemptMock.mockReset().mockResolvedValue({ allowed: true });
  });

  it("refuses when there is no session", async () => {
    getUserMock.mockResolvedValueOnce({ data: { user: null } });
    const result = await updatePasswordAction("a-new-password-123");
    expect(result.ok).toBe(false);
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it("enforces the 8-character minimum on the server", async () => {
    getClaimsMock.mockResolvedValueOnce(recoveryClaims(30));
    const result = await updatePasswordAction("short12");
    expect(result).toEqual({ ok: false, error: "Use at least 8 characters." });
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it("a fresh reset-link session sets the password without the current one, signs out other sessions and audits", async () => {
    getClaimsMock.mockResolvedValueOnce(recoveryClaims(60));
    const result = await updatePasswordAction("a-new-password-123");
    expect(result).toEqual({ ok: true });
    expect(verifySignInMock).not.toHaveBeenCalled();
    expect(updateUserMock).toHaveBeenCalledWith({ password: "a-new-password-123" });
    expect(signOutMock).toHaveBeenCalledWith({ scope: "others" });
    expect(writeAuditMock).toHaveBeenCalledTimes(2);
    expect(writeAuditMock.mock.calls.map((c) => (c[0] as { tenantId: string }).tenantId)).toEqual(["t1", "t2"]);
    expect(writeAuditMock.mock.calls[0][0]).toMatchObject({ action: "auth.password_changed", actorId: "u1", objectId: "u1", metadata: { via: "recovery_link", other_sessions_signed_out: true } });
  });

  it("an ordinary session without the current password is refused", async () => {
    const result = await updatePasswordAction("a-new-password-123");
    expect(result).toEqual({ ok: false, error: "Enter your current password." });
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it("an old reset-link session counts as ordinary", async () => {
    getClaimsMock.mockResolvedValueOnce(recoveryClaims(16 * 60));
    const result = await updatePasswordAction("a-new-password-123");
    expect(result.ok).toBe(false);
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it("a wrong current password is refused and nothing changes", async () => {
    verifySignInMock.mockResolvedValueOnce({ data: { session: null }, error: { message: "Invalid login credentials" } });
    const result = await updatePasswordAction("a-new-password-123", "wrong");
    expect(result).toEqual({ ok: false, error: "Your current password is not correct." });
    expect(updateUserMock).not.toHaveBeenCalled();
    expect(writeAuditMock).not.toHaveBeenCalled();
  });

  it("current-password attempts are rate-limited per user", async () => {
    checkAndRecordAttemptMock.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 900 });
    const result = await updatePasswordAction("a-new-password-123", "whatever");
    expect(result.ok).toBe(false);
    expect(verifySignInMock).not.toHaveBeenCalled();
  });

  it("the correct current password changes it, ends the checking session and audits", async () => {
    const result = await updatePasswordAction("a-new-password-123", "old-password");
    expect(result).toEqual({ ok: true });
    expect(verifySignInMock).toHaveBeenCalledWith({ email: "u1@example.com", password: "old-password" });
    expect(verifySignOutMock).toHaveBeenCalledWith({ scope: "local" });
    expect(signOutMock).toHaveBeenCalledWith({ scope: "others" });
    expect(writeAuditMock.mock.calls[0][0]).toMatchObject({ metadata: { via: "current_password" } });
  });

  it("surfaces a Supabase validation error and audits nothing", async () => {
    getClaimsMock.mockResolvedValueOnce(recoveryClaims(30));
    updateUserMock.mockResolvedValueOnce({ error: { message: "Password is known to be weak" } });
    const result = await updatePasswordAction("a-new-password-123");
    expect(result).toEqual({ ok: false, error: "Password is known to be weak" });
    expect(signOutMock).not.toHaveBeenCalled();
    expect(writeAuditMock).not.toHaveBeenCalled();
  });
});

describe("signUpAction: Supabase's mailer wording becomes plain words", () => {
  beforeEach(() => {
    checkAndRecordAttemptMock.mockReset().mockResolvedValue({ allowed: true });
    activeKeysMock.mockResolvedValue(null);
  });
  it.each([
    [{ message: "Email address not authorized", code: "email_address_not_authorized" }, /couldn't send the email just now/],
    [{ message: 'Email address "x@example.com" is invalid', code: "email_address_invalid" }, /can't receive email/],
    [{ message: "Signups not allowed for this instance", code: "signup_disabled" }, /New accounts can't be created here/],
  ])("%o", async (error, wanted) => {
    signUpMock.mockReset().mockResolvedValue({ data: { session: null, user: null }, error });
    const result = await signUpAction("x@example.com", "long-enough-pw");
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(wanted);
  });
});

describe("deleteAccountAction (delete my account, 26 Dec 2026)", () => {
  const passwordUser = { id: "u1", email: "a@example.com", identities: [{ provider: "email" }] };
  beforeEach(() => {
    checkAndRecordAttemptMock.mockReset().mockResolvedValue({ allowed: true });
    getUserMock.mockReset().mockResolvedValue({ data: { user: passwordUser } });
    getSessionUserMock.mockReset().mockResolvedValue({ id: "u1" });
    verifySignInMock.mockReset().mockResolvedValue({ data: { session: { access_token: "x" } }, error: null });
    verifySignOutMock.mockReset().mockResolvedValue({ error: null });
    signOutMock.mockReset().mockResolvedValue({ error: null });
    deleteOwnAccountMock.mockReset().mockResolvedValue({ ok: true, closed: 1 });
    sendPlatformEmailMock.mockReset().mockResolvedValue({ ok: true });
  });

  it("allowed: the right password and DELETE delete the account, sign this browser out and email the old address", async () => {
    expect(await deleteAccountAction({ confirm: "DELETE", password: "pw" })).toEqual({ ok: true, emailed: true, signInUrl: "/sign-in?reason=account_deleted" });
    expect(verifySignInMock).toHaveBeenCalledWith({ email: "a@example.com", password: "pw" });
    expect(deleteOwnAccountMock).toHaveBeenCalledWith("u1");
    expect(signOutMock).toHaveBeenCalledWith({ scope: "local" });
    const [mail] = sendPlatformEmailMock.mock.calls[0] as [{ to: string; subject: string; text: string }];
    expect(mail.to).toBe("a@example.com");
    expect(mail.subject).toMatch(/account has been deleted/);
    expect(mail.text).toContain("closed at the same time");
  });

  it("says truthfully when the confirmation email could not be sent", async () => {
    sendPlatformEmailMock.mockResolvedValue({ ok: false, reason: "not_configured" });
    expect(await deleteAccountAction({ confirm: "DELETE", password: "pw" })).toEqual({ ok: true, emailed: false, signInUrl: "/sign-in?reason=account_deleted_unmailed" });
  });

  it("denied: signed out, or a session that isn't the browser's own", async () => {
    getSessionUserMock.mockResolvedValue({ id: "someone-else" });
    expect((await deleteAccountAction({ confirm: "DELETE", password: "pw" })).ok).toBe(false);
    getSessionUserMock.mockResolvedValue(null);
    getUserMock.mockResolvedValue({ data: { user: null } });
    expect((await deleteAccountAction({ confirm: "DELETE", password: "pw" })).ok).toBe(false);
    expect(deleteOwnAccountMock).not.toHaveBeenCalled();
  });

  it("denied: without DELETE, or with the wrong password", async () => {
    expect(await deleteAccountAction({ confirm: "delete", password: "pw" })).toEqual({ ok: false, error: "Type DELETE to confirm." });
    verifySignInMock.mockResolvedValue({ data: { session: null }, error: { message: "Invalid login credentials" } });
    expect(await deleteAccountAction({ confirm: "DELETE", password: "wrong" })).toEqual({ ok: false, error: "Your password is not correct." });
    expect(deleteOwnAccountMock).not.toHaveBeenCalled();
    expect(sendPlatformEmailMock).not.toHaveBeenCalled();
  });

  it("denied: too many attempts", async () => {
    checkAndRecordAttemptMock.mockResolvedValue({ allowed: false });
    expect((await deleteAccountAction({ confirm: "DELETE", password: "pw" })).ok).toBe(false);
    expect(verifySignInMock).not.toHaveBeenCalled();
  });

  it("a Google-only account types its email address instead of a password", async () => {
    getUserMock.mockResolvedValue({ data: { user: { ...passwordUser, identities: [{ provider: "google" }] } } });
    expect((await deleteAccountAction({ confirm: "DELETE", email: "other@example.com" })).ok).toBe(false);
    expect(await deleteAccountAction({ confirm: "DELETE", email: "A@Example.com" })).toEqual({ ok: true, emailed: true, signInUrl: "/sign-in?reason=account_deleted" });
    expect(verifySignInMock).not.toHaveBeenCalled();
  });

  it("denied: a rule refuses (shared organization), and nothing is emailed", async () => {
    deleteOwnAccountMock.mockResolvedValue({ ok: false, blocker: { code: "SHARED_ORGANIZATION", message: "Other people are members of Globex.", organizations: ["Globex"] } });
    expect(await deleteAccountAction({ confirm: "DELETE", password: "pw" })).toEqual({ ok: false, error: "Other people are members of Globex." });
    expect(sendPlatformEmailMock).not.toHaveBeenCalled();
    expect(signOutMock).not.toHaveBeenCalled();
  });
});

describe("signUpAction leaves a sign-up ticket and reports a failing hook (ID-27 follow-up)", () => {
  beforeEach(() => {
    checkAndRecordAttemptMock.mockReset().mockResolvedValue({ allowed: true });
    activeKeysMock.mockReset().mockResolvedValue(null);
    issueSignupTicketMock.mockClear();
    reportCrashMock.mockReset();
    headersMap.clear();
    headersMap.set("host", "id.wonderapps.biz");
  });

  it("leaves a ticket for the address before Supabase creates the account", async () => {
    signUpMock.mockReset().mockResolvedValue({ data: { session: null, user: { id: "u1", identities: [{ provider: "email" }] } }, error: null });
    const r = await signUpAction("new@example.com", "long-enough-pw");
    expect(r).toEqual({ ok: true, needsConfirmation: true });
    expect(issueSignupTicketMock).toHaveBeenCalledWith("new@example.com");
  });

  it("leaves no ticket when the robot check fails", async () => {
    activeKeysMock.mockResolvedValue({ siteKey: "s", secret: "k" });
    verifyTurnstileMock.mockReset().mockResolvedValue(false);
    signUpMock.mockReset();
    const r = await signUpAction("new@example.com", "long-enough-pw", "bad-token");
    expect(r.ok).toBe(false);
    expect(issueSignupTicketMock).not.toHaveBeenCalled();
    expect(signUpMock).not.toHaveBeenCalled();
  });

  it("shows the hook's refusal as it is and raises no alert", async () => {
    signUpMock.mockReset().mockResolvedValue({ data: { session: null, user: null }, error: { message: "Create your account on the WonderID sign-up page.", status: 403 } });
    const r = await signUpAction("new@example.com", "long-enough-pw");
    expect(r).toEqual({ ok: false, error: "Create your account on the WonderID sign-up page." });
    expect(reportCrashMock).not.toHaveBeenCalled();
  });

  it("alerts the vendor team when the hook itself fails, and says so plainly", async () => {
    signUpMock.mockReset().mockResolvedValue({ data: { session: null, user: null }, error: { message: "Error running hook: before-user-created", status: 500 } });
    const r = await signUpAction("new@example.com", "long-enough-pw");
    expect(r).toEqual({ ok: false, error: "We couldn't create your account just now. Please try again in a few minutes." });
    expect(reportCrashMock).toHaveBeenCalledTimes(1);
  });
});

