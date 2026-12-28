import { NextRequest, NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getHostTenant } from "@/lib/tenant/hostTenant";
import { refuseNonMemberOnTenantAddress } from "@/lib/auth/tenantAddressGate";
import { supabaseServer } from "@/lib/db/supabaseServer";
import { getFullActiveSsoConnectionByDomain, provisionSsoMembership } from "@/lib/auth/sso";
import { TENANT_COOKIE_NAME, getTenantContext } from "@/lib/tenant/getTenantContext";
import { SESSION_LAST_SEEN_COOKIE, SESSION_STARTED_COOKIE } from "@/lib/tenant/sessionSecurity";
import { HANDOFF_COOKIE, handoffMatches, requestBase } from "@/lib/auth/sessionHandoff";
import { recordMemberSourceLater } from "@/lib/auth/memberSource";
import { isSameSitePath } from "@/lib/auth/returnTo";
import { refuseClosedSignIn, refuseClosedSignUp } from "@/lib/auth/accessGate";
import { redeemPilotInvite } from "@/lib/auth/pilotInvites";
import { PILOT_INVITE_COOKIE } from "@/lib/auth/pilotInviteRules";

/**
 * True only for a same-origin relative path — rejects a protocol-relative
 * URL ("//evil.example.com") and anything else that isn't a bare "/..."
 * path, so `next` can never turn this callback into an open redirect.
 * Exported (rather than kept private) so it has direct unit-test coverage
 * without needing a Next.js request/response round trip.
 */
export function isSafeRelativeNextPath(next: string | null): next is string {
  // Weekly audit, 28 Dec 2026: "/\\evil.example" passed the old prefix check
  // and browsers follow it to evil.example. The shared check refuses it.
  return isSameSitePath(next);
}

/**
 * Why a sign-in that reached this callback without producing a session
 * failed, as a fixed code for /sign-in's `reason` parameter. The provider's
 * own `error_description` is deliberately never forwarded: it is external
 * text, and reflecting it onto the sign-in page would let anyone craft a
 * link that displays arbitrary wording there (CLAUDE.md §17.2).
 * `access_denied` is what Google, Microsoft and LinkedIn (and the OAuth
 * spec) return when the user cancels on the consent screen.
 */
export function signInFailureReason(providerError: string | null, exchangeFailed: boolean): string | null {
  if (providerError === "access_denied") return "oauth_cancelled";
  if (providerError || exchangeFailed) return "oauth_failed";
  return null;
}

/**
 * True only when this account signed in through Supabase SSO (SAML/OIDC
 * enterprise SSO), whose identities carry a provider of `sso:<id>`.
 *
 * SSO just-in-time provisioning grants membership of the organization that
 * owns the email domain, so it must only ever follow an SSO sign-in. A
 * Google, Microsoft or LinkedIn account can carry an address on any domain
 * (a Microsoft work account's email claim is not even verified — the
 * "nOAuth" class of attack), so treating a social sign-in as proof of
 * membership would let anyone join an organization by naming its domain
 * (non-negotiables #2 and #4). Supabase never links SSO identities to other
 * accounts, so an `sso:` identity on the user means SSO authenticated it.
 */
export function isSsoAuthenticated(user: Pick<User, "app_metadata" | "identities">): boolean {
  const provider = user.app_metadata?.provider;
  if (typeof provider === "string" && provider.startsWith("sso:")) return true;
  return (user.identities ?? []).some((identity) => identity.provider.startsWith("sso:"));
}

/**
 * FOUNDATION-P0-03.3 — completes an SSO (or any Supabase Auth PKCE) redirect
 * and performs SSO just-in-time tenant provisioning.
 *
 * Verified in this environment: the code-exchange → session → JIT-membership
 * logic below, using synthetic claims (see the unit tests in
 * lib/auth/sso.test.ts). NOT verified: an actual end-to-end SAML/OIDC
 * redirect against a real IdP — that requires a real identity provider and a
 * Supabase-project-level SSO configuration (an Enterprise/Pro-tier,
 * dashboard/CLI-level setup step, not application code) that does not exist
 * on this environment's connected project. Flagged per the backlog's own
 * stop-and-report allowance rather than fabricated/claimed as tested.
 */
/**
 * The emailed link types /auth/callback verifies by token hash
 * (lib/auth/emailHook.ts and the invitation build the links). Not
 * `magiclink`: that is only the main-address hand-off, which must match its
 * browser's nonce (below).
 */
const EMAIL_LINK_TYPES = ["signup", "recovery", "invite", "email_change", "email"] as const;
export type EmailLinkType = (typeof EMAIL_LINK_TYPES)[number];
export function emailLinkType(value: string | null): EmailLinkType | null {
  return (EMAIL_LINK_TYPES as readonly string[]).includes(value ?? "") ? (value as EmailLinkType) : null;
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const providerError = request.nextUrl.searchParams.get("error");
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  const linkType = emailLinkType(request.nextUrl.searchParams.get("type"));
  const supabase = await supabaseServer();

  let exchangeFailed = false;
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    exchangeFailed = !!error;
  } else if (tokenHash && linkType) {
    // An emailed link (confirmation, reset, invitation): verified here, on the server, so it works on any device.
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: linkType });
    exchangeFailed = !!error;
  } else if (tokenHash) {
    // A hand-off from the main address (app/auth/handoff): the token is
    // used only by the browser that started it, whose nonce cookie matches.
    const started = handoffMatches(request.cookies.get(HANDOFF_COOKIE)?.value, request.nextUrl.searchParams.get("handoff"));
    (await cookies()).delete({ name: HANDOFF_COOKIE, path: "/auth/callback" });
    if (started && request.nextUrl.searchParams.get("type") === "magiclink") {
      const { error } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash });
      exchangeFailed = !!error;
    } else {
      exchangeFailed = true;
    }
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user?.email) {
    // An expired or used reset link goes back to the reset page, which says so.
    if (tokenHash && linkType === "recovery") return NextResponse.redirect(new URL("/update-password", requestBase(request)));
    // A failed or cancelled social/SSO round trip lands here with no
    // session; say so on /sign-in rather than silently showing the form.
    const signIn = new URL("/sign-in", requestBase(request));
    const reason = tokenHash && linkType ? "link_invalid" : signInFailureReason(providerError, exchangeFailed);
    if (reason) signIn.searchParams.set("reason", reason);
    return NextResponse.redirect(signIn);
  }

  // "Coming soon" (owner, 28 Dec 2026): a new session from Google, SSO or an
  // emailed link (confirmation, invitation, reset) is ended at once for
  // anyone but a platform administrator or pilot user, and a new account
  // made without an invitation is removed again. The main-address hand-off
  // only moves a session that already exists, so it is left alone.
  // A pilot invitation opened in this browser (/sign-up/pilot/<token>) is
  // redeemed first, so a pilot user's Google or SSO sign-up gets through.
  const handoff = !code && Boolean(tokenHash) && !linkType;
  if (!handoff) {
    const inviteCookie = request.cookies.get(PILOT_INVITE_COOKIE)?.value;
    if (inviteCookie && (await redeemPilotInvite(inviteCookie, user.id))) (await cookies()).delete(PILOT_INVITE_COOKIE);
    if ((await refuseClosedSignUp(supabase, user)) || (await refuseClosedSignIn(supabase, user))) {
      const signIn = new URL("/sign-in", requestBase(request));
      signIn.searchParams.set("reason", "coming_soon");
      return NextResponse.redirect(signIn);
    }
  }

  // FOUNDATION-P0-22 (owner request 2026-10-13: social sign-in on an
  // organization's own address) — the same refusal as the password path: a
  // non-member's new session ends at once and they are told why.
  const host = await getHostTenant();
  const refused = await refuseNonMemberOnTenantAddress(supabase, host, user.id);
  if (refused) {
    const signIn = new URL("/sign-in", requestBase(request));
    signIn.searchParams.set("reason", host.tenant && host.tenant.status === "active" ? "not_member" : "unavailable");
    return NextResponse.redirect(signIn);
  }

  const domain = user.email.split("@")[1]?.toLowerCase();
  const cookieStore = await cookies();

  // FOUNDATION-P0-09 — stamp session-start/last-seen cookies for this new
  // session regardless of which branch below is taken.
  const sessionCookieOpts = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
  };
  const nowStamp = Date.now().toString();
  cookieStore.set(SESSION_STARTED_COOKIE, nowStamp, sessionCookieOpts);
  cookieStore.set(SESSION_LAST_SEEN_COOKIE, nowStamp, sessionCookieOpts);

  // Forgot-password (requestPasswordResetAction in app/actions/auth.ts)
  // routes its emailed link through this same callback with
  // ?next=/update-password rather than a dedicated callback route, so the
  // recovery code-exchange above reuses this route's session-cookie
  // stamping.
  const next = request.nextUrl.searchParams.get("next");
  if (isSafeRelativeNextPath(next)) {
    return NextResponse.redirect(new URL(next, requestBase(request)));
  }

  // Only an SSO sign-in can join the organization that owns the domain;
  // a social sign-in falls through to the ordinary paths below.
  if (domain && isSsoAuthenticated(user)) {
    const connection = await getFullActiveSsoConnectionByDomain(domain);
    if (connection) {
      // IdP-asserted attributes land in user_metadata for OIDC and in the
      // linked identity's identity_data for SAML/OIDC alike, depending on
      // provider — merge both so resolveJitRole can find a configured
      // role/group claim key regardless of which shape the real IdP used.
      const identityData = user.identities?.[0]?.identity_data ?? {};
      const claims = { ...identityData, ...user.user_metadata };

      await provisionSsoMembership(user.id, connection, claims);
      // ID-55: added by a company (a new account only; the service checks the 24 hours).
      recordMemberSourceLater(user.id, null, { addedByOrganization: true });
      cookieStore.set(TENANT_COOKIE_NAME, connection.tenantId, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
      });
      return NextResponse.redirect(new URL("/", requestBase(request)));
    }
  }

  // Not an SSO-provisioned domain (or no match). A user who already has a
  // tenant goes straight to the app — /onboarding deliberately does NOT
  // auto-forward someone with memberships (it doubles as the "create
  // another organization" screen), so sending everyone there would make
  // every returning Google/email user pick their organization on each
  // sign-in. That is the same friction FOUNDATION already removed from the
  // password path ("sign-in lands on the app, not the organization
  // picker"); this brings the OAuth/callback path in line with it. Only a
  // genuinely new user with no membership yet goes through
  // /onboarding/start, which gives a brand-new account its first
  // organization (or falls back to /onboarding for invitations).
  const ctx = await getTenantContext();
  return NextResponse.redirect(new URL(ctx.tenantId ? "/" : "/onboarding/start", requestBase(request)));
}
