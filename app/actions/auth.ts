"use server";

import { cookies, headers } from "next/headers";
import { supabaseServer, supabaseServiceRole, supabaseSignInClient } from "@/lib/db/supabaseServer";
import { writeAudit } from "@/lib/audit/writeAudit";
import { activeTurnstileKeys, verifyTurnstile } from "@/lib/security/turnstile";
import { MIN_PASSWORD_LENGTH, isFreshRecoverySession } from "@/lib/auth/passwordChange";
import { getHostTenant } from "@/lib/tenant/hostTenant";
import { refuseNonMemberOnTenantAddress } from "@/lib/auth/tenantAddressGate";
import { checkAndRecordAttempt, isDistinguishingClientIp, type RateLimitResult } from "@/lib/security/rateLimiter";
import { SESSION_STARTED_COOKIE, SESSION_LAST_SEEN_COOKIE } from "@/lib/tenant/sessionSecurity";
import { deleteOwnAccount } from "@/lib/auth/accountDeletion";
import { getSessionUser } from "@/lib/tenant/session";
import { mainAddressUrl } from "@/lib/tenant/host";
import { accountDeletedEmail } from "@/lib/auth/accountEmails";
import { sendPlatformEmail } from "@/modules/operations/service";
import { recordMemberSourceLater } from "@/lib/auth/memberSource";
import { isSignupHookFailure, issueSignupTicket } from "@/lib/auth/signupTicket";
import { reportCrash } from "@/modules/operations/crashAlerts";
import { addToWaitlist } from "@/lib/auth/waitlist";
import { findUsablePilotInvite, redeemPilotInvite } from "@/lib/auth/pilotInvites";
import { PILOT_INVITE_COOKIE } from "@/lib/auth/pilotInviteRules";
import { WAITLIST_JOINED, normalizeWaitlistEmail } from "@/lib/auth/waitlistRules";
import { SIGN_IN_COMING_SOON, SIGN_UP_COMING_SOON, getAccessGate, refuseClosedSignIn } from "@/lib/auth/accessGate";

type AuthActionResult = { ok: true } | { ok: false; error: string };
type SignUpResult = { ok: true; needsConfirmation: boolean } | { ok: false; error: string };

/**
 * Supabase Auth refuses to send when its email quota is spent (code
 * over_email_send_rate_limit, "email rate limit exceeded"). Say plainly
 * that the email was not sent, instead of the provider's wording.
 */
const EMAIL_NOT_SENT_MESSAGE =
  "We couldn't send the email just now because too many were sent recently. Please try again later.";

function authEmailError(error: { message: string; code?: string }): string {
  if (error.code === "over_email_send_rate_limit" || /email rate limit exceeded/i.test(error.message)) {
    return EMAIL_NOT_SENT_MESSAGE;
  }
  // Supabase's built-in mailer reaches only its own team; its wording ("Email address not authorized") reads as a problem with the person's address.
  if (error.code === "email_address_not_authorized" || /email address not authorized/i.test(error.message)) {
    return "We couldn't send the email just now. Please try again later, or contact support.";
  }
  if (error.code === "email_address_invalid" || /^Email address ".*" is invalid$/i.test(error.message)) {
    return "That email address can't receive email. Check it and try again.";
  }
  if (error.code === "signup_disabled" || /signups not allowed/i.test(error.message)) {
    return "New accounts can't be created here.";
  }
  return error.message;
}

async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}

/**
 * Server-resolved origin for building the password-reset email's redirect
 * link. Reads the platform-supplied forwarding headers (Vercel sets both)
 * rather than trusting anything client-submitted, consistent with never
 * trusting a client-supplied value for something security-relevant
 * (CLAUDE.md non-negotiable #2's spirit, applied here to a redirect target
 * rather than tenant_id).
 */
async function siteOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3100";
  const proto = h.get("x-forwarded-proto") ?? (process.env.NODE_ENV === "production" ? "https" : "http");
  return `${proto}://${host}`;
}

const SIGNIN_LIMIT = { maxAttempts: 10, windowSeconds: 5 * 60 };
const SIGNUP_LIMIT = { maxAttempts: 5, windowSeconds: 60 * 60 };
const PASSWORD_RESET_LIMIT = { maxAttempts: 5, windowSeconds: 60 * 60 };

/**
 * FOUNDATION-P0-05.3 — sign-in is now routed through this server action
 * (rather than a client component calling supabase.auth.signInWithPassword
 * directly) specifically so a rate limit can be enforced before any
 * credential is checked. Rate-limited per email AND per client IP — either
 * bucket tripping blocks the attempt, so a distributed credential-stuffing
 * attempt against one account from many IPs is still caught by the email
 * bucket, and a single-IP attempt against many accounts is caught by the IP
 * bucket.
 */
export async function signInAction(email: string, password: string): Promise<AuthActionResult> {
  const ip = await clientIp();
  const checks: Promise<RateLimitResult>[] = [checkAndRecordAttempt("signin:email", email.toLowerCase(), SIGNIN_LIMIT)];
  // Skip the IP bucket entirely when the resolved address can't distinguish
  // one visitor from another (see isDistinguishingClientIp) — otherwise a
  // burst of attempts from anyone sharing that non-distinguishing address
  // (or, on this project, an intermediary that reports the same loopback
  // address for every request) locks out every other visitor too. The
  // per-email bucket above still fully protects each individual account.
  if (isDistinguishingClientIp(ip)) checks.push(checkAndRecordAttempt("signin:ip", ip, SIGNIN_LIMIT));
  const results = await Promise.all(checks);
  if (results.some((r) => !r.allowed)) {
    return { ok: false, error: "Too many sign-in attempts. Please try again in a few minutes." };
  }

  // FOUNDATION-P0-22 — on an organization's own address: an address that
  // names no organization, or a suspended one, cannot be signed in to at
  // all; and an account that is not an active member there is signed
  // straight back out (the address never grants access).
  const host = await getHostTenant();
  const onTenantAddress = host.target.kind === "subdomain" || host.target.kind === "invalid";
  if (onTenantAddress && !host.tenant) return { ok: false, error: "No organization is at this address." };
  if (onTenantAddress && host.tenant!.status !== "active") return { ok: false, error: `${host.tenant!.name} is suspended. Sign-in is paused; contact your administrator.` };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { ok: false, error: error.message };

  // "Coming soon" (owner, 28 Dec 2026): only a platform administrator may sign in.
  if (data.user && (await refuseClosedSignIn(supabase, data.user))) return { ok: false, error: SIGN_IN_COMING_SOON };
  if (onTenantAddress && data.user) {
    const refused = await refuseNonMemberOnTenantAddress(supabase, host, data.user.id);
    if (refused) return { ok: false, error: refused };
  }
  await stampSessionCookies();
  return { ok: true };
}

/**
 * FOUNDATION-P0-09 — stamps the session-start/last-activity cookies used by
 * proxy.ts to enforce idle and absolute session expiry on top of Supabase
 * Auth's own JWT expiry/refresh. Called from every path that establishes a
 * new authenticated session (password sign-in here; the SSO callback route
 * calls the equivalent logic itself since it doesn't go through this
 * server action).
 */
async function stampSessionCookies() {
  const cookieStore = await cookies();
  const now = Date.now().toString();
  const cookieOpts = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
  };
  cookieStore.set(SESSION_STARTED_COOKIE, now, cookieOpts);
  cookieStore.set(SESSION_LAST_SEEN_COOKIE, now, cookieOpts);
}

/**
 * The confirmation link returns through the shared callback, which
 * exchanges its code for a session and sends a new account on to
 * /onboarding/start. Without emailRedirectTo the link would land on the
 * site's home page with a code nothing exchanges. When the project
 * requires confirmation, signUp returns no session: needsConfirmation
 * tells the page to say "check your email" rather than move on. An
 * address that is already registered answers the same way (no session,
 * no error), so the form still reveals nothing about who has an account.
 */
export async function signUpAction(email: string, password: string, captchaToken?: string, source?: unknown): Promise<SignUpResult> {
  // The form asks for 8 characters; the server holds the same line (Supabase's own minimum is lower).
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `Use at least ${MIN_PASSWORD_LENGTH} characters.` };
  }
  // "Coming soon" (owner, 28 Dec 2026): only with a pilot invitation opened in
  // this browser. Refused here, no ticket is left, so Supabase's hook refuses it too.
  const signUpOpen = (await getAccessGate()).signUpOpen;
  const inviteToken = signUpOpen ? undefined : (await cookies()).get(PILOT_INVITE_COOKIE)?.value;
  if (!signUpOpen && !(await findUsablePilotInvite(inviteToken))) return { ok: false, error: SIGN_UP_COMING_SOON };
  const ip = await clientIp();
  const checks: Promise<RateLimitResult>[] = [checkAndRecordAttempt("signup:email", email.toLowerCase(), SIGNUP_LIMIT)];
  if (isDistinguishingClientIp(ip)) checks.push(checkAndRecordAttempt("signup:ip", ip, SIGNUP_LIMIT));
  const results = await Promise.all(checks);
  if (results.some((r) => !r.allowed)) {
    return { ok: false, error: "Too many sign-up attempts from this location. Please try again later." };
  }
  // ID-27: robot check (Cloudflare Turnstile), once it is turned on in the vendor console.
  const turnstile = await activeTurnstileKeys();
  if (turnstile && !(await verifyTurnstile(turnstile.secret, captchaToken, ip))) {
    return { ok: false, error: "We couldn't confirm you're not a robot. Complete the check and try again." };
  }

  // Lets this sign-up past Supabase's "before user created" hook (0231), which refuses sign-ups made directly against Supabase.
  const [origin] = await Promise.all([siteOrigin(), issueSignupTicket(email)]);
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: `${origin}/auth/callback` },
  });
  if (error) {
    if (isSignupHookFailure(error)) {
      // The hook itself failed (not a refusal): every sign-up fails until it is fixed or switched off, so alert.
      console.error("sign-up hook failed", { code: error.code, status: error.status });
      await reportCrash(new Error("Sign-up hook failed: no new account can be created"), { routePath: "/sign-up", routeType: "action" });
      return { ok: false, error: "We couldn't create your account just now. Please try again in a few minutes." };
    }
    return { ok: false, error: authEmailError(error) };
  }
  // ID-55: where they came from, kept with the unconfirmed account (counted once confirmed). An
  // address that is already registered comes back with no sign-in methods: nothing is written for it.
  if (data.user?.id && (data.user.identities?.length ?? 0) > 0) {
    recordMemberSourceLater(data.user.id, source);
    // A pilot invitation: the account is a pilot user before its confirmation link is opened.
    if (inviteToken && !(await redeemPilotInvite(inviteToken, data.user.id))) console.warn("pilot invitation used up during sign-up");
  }
  return { ok: true, needsConfirmation: !data.session };
}

const WAITLIST_LIMIT = { maxAttempts: 5, windowSeconds: 60 * 60 };

/**
 * The waitlist on the "Coming soon" pages (owner, 28 Dec 2026). Open only
 * while sign-up is switched off. Rate-limited per address and per client
 * IP, and behind the sign-up robot check once that is on. The same answer
 * whether or not the address was already on the list.
 */
export async function joinWaitlistAction(rawEmail: string, captchaToken?: string): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const email = normalizeWaitlistEmail(rawEmail);
  if (!email) return { ok: false, error: "Enter a valid email address." };
  if ((await getAccessGate()).signUpOpen) return { ok: false, error: "Sign-up is open. Create your account instead." };
  const ip = await clientIp();
  const checks: Promise<RateLimitResult>[] = [checkAndRecordAttempt("waitlist:email", email, WAITLIST_LIMIT)];
  if (isDistinguishingClientIp(ip)) checks.push(checkAndRecordAttempt("waitlist:ip", ip, WAITLIST_LIMIT));
  if ((await Promise.all(checks)).some((r) => !r.allowed)) return { ok: false, error: "Too many tries from this location. Please try again later." };
  const turnstile = await activeTurnstileKeys();
  if (turnstile && !(await verifyTurnstile(turnstile.secret, captchaToken, ip))) {
    return { ok: false, error: "We couldn't confirm you're not a robot. Complete the check and try again." };
  }
  try {
    await addToWaitlist(email);
  } catch (err) {
    console.error("waitlist: not saved", { err: err instanceof Error ? err.message : "unknown" });
    return { ok: false, error: "We couldn't add you just now. Please try again in a few minutes." };
  }
  return { ok: true, message: WAITLIST_JOINED };
}

/**
 * FOUNDATION — forgot-password. Rate-limited the same way as sign-in/
 * sign-up (per-email and, when the client IP is distinguishing, per-IP —
 * see isDistinguishingClientIp), and deliberately returns the same `ok:
 * true` shape whether or not the address has an account: Supabase Auth
 * itself does not reveal account existence through this call (same
 * email-enumeration protection already relied on for sign-up — see
 * auth.spec.ts), and the UI always shows one generic "if an account
 * exists…" message regardless.
 *
 * `redirectTo` carries `next=/update-password` through the existing SSO
 * callback route (app/auth/callback/route.ts) rather than a dedicated
 * callback, so the recovery code-exchange reuses that route's session-
 * cookie stamping instead of duplicating it.
 */
export async function requestPasswordResetAction(email: string): Promise<AuthActionResult> {
  const ip = await clientIp();
  const checks: Promise<RateLimitResult>[] = [
    checkAndRecordAttempt("password-reset:email", email.toLowerCase(), PASSWORD_RESET_LIMIT),
  ];
  if (isDistinguishingClientIp(ip)) checks.push(checkAndRecordAttempt("password-reset:ip", ip, PASSWORD_RESET_LIMIT));
  const results = await Promise.all(checks);
  if (results.some((r) => !r.allowed)) {
    return { ok: false, error: "Too many password reset requests. Please try again later." };
  }

  const origin = await siteOrigin();
  const supabase = await supabaseServer();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${origin}/auth/callback?next=/update-password`,
  });
  if (error) return { ok: false, error: authEmailError(error) };
  return { ok: true };
}

const PASSWORD_CHANGE_LIMIT = { maxAttempts: 5, windowSeconds: 15 * 60 };

/**
 * Checks the current password on a separate, in-memory client, so the
 * browser's session is untouched, then ends the session that check opened.
 */
async function currentPasswordMatches(email: string, password: string): Promise<boolean> {
  const client = supabaseSignInClient();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) return false;
  await client.auth.signOut({ scope: "local" });
  return true;
}

/** One audit event in each organization the person is an active member of (#11). */
async function auditPasswordChange(userId: string, via: "recovery_link" | "current_password", otherSessionsEnded: boolean): Promise<void> {
  const { data } = await supabaseServiceRole().from("tenant_memberships").select("tenant_id").eq("user_id", userId).eq("status", "active");
  const tenantIds = [...new Set(((data ?? []) as { tenant_id: string }[]).map((m) => m.tenant_id))];
  await Promise.all(
    tenantIds.map((tenantId) =>
      writeAudit({
        tenantId,
        actorId: userId,
        actorType: "user",
        action: "auth.password_changed",
        objectType: "user",
        objectId: userId,
        outcome: "success",
        metadata: { via, other_sessions_signed_out: otherSessionsEnded },
      }),
    ),
  );
}

/**
 * Sets a new password (ID-25). Allowed with a fresh recovery session (the
 * forgot-password link, exchanged in app/auth/callback/route.ts) or, for
 * any other session, only with the correct current password. The new
 * password must be at least MIN_PASSWORD_LENGTH characters. On success
 * every other session of the account is signed out and the change is
 * audited; this browser stays signed in.
 */
export async function updatePasswordAction(newPassword: string, currentPassword?: string): Promise<AuthActionResult> {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, error: "This password reset link has expired or already been used. Request a new one." };
  }
  if (typeof newPassword !== "string" || newPassword.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `Use at least ${MIN_PASSWORD_LENGTH} characters.` };
  }

  const { data: claimsData } = await supabase.auth.getClaims();
  const recovery = isFreshRecoverySession(claimsData?.claims?.amr);
  if (!recovery) {
    if (!currentPassword || !user.email) return { ok: false, error: "Enter your current password." };
    const limit = await checkAndRecordAttempt("password-change:user", user.id, PASSWORD_CHANGE_LIMIT);
    if (!limit.allowed) return { ok: false, error: "Too many attempts. Please try again later." };
    if (!(await currentPasswordMatches(user.email, currentPassword))) {
      return { ok: false, error: "Your current password is not correct." };
    }
  }

  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) return { ok: false, error: error.message };

  const { error: signOutError } = await supabase.auth.signOut({ scope: "others" });
  if (signOutError) console.error("updatePasswordAction: other sessions not signed out", { error: signOutError.message });
  await auditPasswordChange(user.id, recovery ? "recovery_link" : "current_password", !signOutError);
  return { ok: true };
}

const DELETE_ACCOUNT_LIMIT = { maxAttempts: 5, windowSeconds: 15 * 60 };

type DeleteAccountResult = { ok: true; emailed: boolean; signInUrl: string } | { ok: false; error: string };

/**
 * Deletes the signed-in person's own account (owner request 2026-12-26).
 * Needs the word DELETE and, for an account with a password, that
 * password; an account that signs in only with Google or Microsoft types
 * its email address instead. The rules on organizations are in
 * lib/auth/accountDeletion.ts. A confirmation email goes to the address
 * the account had; the result says truthfully whether it was sent (§17.5).
 */
export async function deleteAccountAction(input: { confirm: string; password?: string; email?: string }): Promise<DeleteAccountResult> {
  const session = await getSessionUser();
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  // A person's own browser session only (never an automation credential's token).
  if (!session || !user?.email || user.id !== session.id) return { ok: false, error: "Sign in again to delete your account." };
  if ((input?.confirm ?? "").trim() !== "DELETE") return { ok: false, error: "Type DELETE to confirm." };

  const limit = await checkAndRecordAttempt("delete-account:user", user.id, DELETE_ACCOUNT_LIMIT);
  if (!limit.allowed) return { ok: false, error: "Too many attempts. Please try again later." };

  const hasPassword = (user.identities ?? []).some((i) => i.provider === "email");
  if (hasPassword) {
    if (!input.password || !(await currentPasswordMatches(user.email, input.password))) return { ok: false, error: "Your password is not correct." };
  } else if ((input.email ?? "").trim().toLowerCase() !== user.email.toLowerCase()) {
    return { ok: false, error: "Type your email address exactly as it appears above." };
  }

  const address = user.email;
  const result = await deleteOwnAccount(user.id);
  if (!result.ok) return { ok: false, error: "blocker" in result ? result.blocker.message : result.error };

  // The session is already ended in Supabase; clear this browser's cookies too.
  await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  const sent = await sendPlatformEmail(accountDeletedEmail(address, result.closed));
  // The main address's sign-in page: the organization's own one now says the closed organization is paused (live check, 26 Dec 2026).
  const path = `/sign-in?reason=${sent.ok ? "account_deleted" : "account_deleted_unmailed"}`;
  return { ok: true, emailed: sent.ok, signInUrl: mainAddressUrl(await headers(), path) };
}

