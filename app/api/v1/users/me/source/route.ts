import { NextResponse } from "next/server";
import { getTenantContext } from "@/lib/tenant/getTenantContext";
import { recordMemberSourceLater } from "@/lib/auth/memberSource";

/**
 * ID-55 — the browser sends, once, where a new member came from, right after
 * their first sign-in (a Google or other social sign-up). Only the caller's
 * own account (a new one has no organization yet, so only the user id of the
 * session is used); the service checks every value, the 24 hours and "once".
 * Always 204, so it reveals nothing and a failure never shows.
 */
export async function POST(request: Request) {
  const ctx = await getTenantContext().catch(() => null);
  if (ctx?.userId) {
    const body = await request.json().catch(() => null);
    recordMemberSourceLater(ctx.userId, body);
  }
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
