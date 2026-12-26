import { NextRequest, NextResponse } from "next/server";
import { getHostTenant, mainAppUrl, urlForTenant } from "@/lib/tenant/hostTenant";
import { getSessionUser } from "@/lib/tenant/session";
import { getMyMemberships } from "@/lib/tenant/getTenantContext";
import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import { writeAudit } from "@/lib/audit/writeAudit";
import { HANDOFF_COOKIE, HANDOFF_MAX_AGE, isHandoffNonce, newHandoffNonce, requestBase } from "@/lib/auth/sessionHandoff";

/**
 * Carries a sign-in from the main address to an organization's own address
 * (26 Dec 2026), so signing in once is enough. The steps and the checks are
 * in lib/auth/sessionHandoff.ts. Every failure falls back to the
 * organization's sign-in page, which is what happened before.
 */

export async function GET(request: NextRequest) {
  const host = await getHostTenant();

  // Step 1, on the organization's address.
  if (host.target.kind === "subdomain") {
    const signIn = NextResponse.redirect(new URL("/sign-in", requestBase(request)));
    if (!host.tenant || host.tenant.status !== "active") return signIn;
    if (await getSessionUser()) return NextResponse.redirect(new URL("/", requestBase(request)));
    const main = await mainAppUrl();
    if (!main) return signIn;
    const nonce = newHandoffNonce();
    const to = new URL("/auth/handoff", main);
    to.searchParams.set("org", host.tenant.slug);
    to.searchParams.set("nonce", nonce);
    const response = NextResponse.redirect(to);
    response.cookies.set(HANDOFF_COOKIE, nonce, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/auth/callback",
      maxAge: HANDOFF_MAX_AGE,
    });
    return response;
  }

  // Step 2, on the main address: only for the signed-in person's own active organization.
  const org = request.nextUrl.searchParams.get("org");
  const nonce = request.nextUrl.searchParams.get("nonce");
  const user = await getSessionUser();
  if (!user) return NextResponse.redirect(new URL("/sign-in", requestBase(request)));
  const target = (await getMyMemberships()).find((m) => !m.automation && m.slug && m.slug === org);
  if (!target || !isHandoffNonce(nonce) || !user.email) return NextResponse.redirect(new URL("/organizations", requestBase(request)));
  const orgUrl = await urlForTenant(target.slug);
  if (!orgUrl) return NextResponse.redirect(new URL("/", requestBase(request)));

  // A one-time sign-in token for this same account; nothing is emailed.
  const { data, error } = await supabaseServiceRole().auth.admin.generateLink({ type: "magiclink", email: user.email });
  const tokenHash = data?.properties?.hashed_token;
  if (error || !tokenHash || data.user?.id !== user.id) {
    console.error("session handoff: token not issued", { error: error?.message ?? (tokenHash ? "account mismatch" : "no token") });
    return NextResponse.redirect(new URL("/sign-in", orgUrl));
  }
  await writeAudit({
    tenantId: target.tenantId,
    actorId: user.id,
    actorType: "user",
    action: "auth.session_handoff",
    objectType: "tenant",
    objectId: target.tenantId,
    outcome: "success",
    metadata: { from: "main address" },
  });
  const to = new URL("/auth/callback", orgUrl);
  to.searchParams.set("token_hash", tokenHash);
  to.searchParams.set("type", "magiclink");
  to.searchParams.set("handoff", nonce);
  return NextResponse.redirect(to);
}
