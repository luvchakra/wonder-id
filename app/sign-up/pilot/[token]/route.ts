import { NextRequest, NextResponse } from "next/server";
import { findUsablePilotInvite } from "@/lib/auth/pilotInvites";
import { PILOT_INVITE_COOKIE, PILOT_INVITE_COOKIE_SECONDS } from "@/lib/auth/pilotInviteRules";
import { requestBase } from "@/lib/auth/sessionHandoff";

/**
 * A pilot invitation link (owner, 28 Dec 2026). A usable link is kept in an
 * httpOnly cookie for an hour, so sign-up by email, Google or SSO can use
 * it, then the visitor goes to /sign-up. The token is never put back in a
 * page or a log. A link that is switched off, ended or used up goes to
 * /sign-up, which says so.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const usable = await findUsablePilotInvite(token);
  const target = new URL("/sign-up", requestBase(request));
  if (!usable) {
    target.searchParams.set("invite", "invalid");
    return NextResponse.redirect(target);
  }
  const response = NextResponse.redirect(target);
  response.cookies.set(PILOT_INVITE_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: PILOT_INVITE_COOKIE_SECONDS });
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Cache-Control", "no-store");
  return response;
}
