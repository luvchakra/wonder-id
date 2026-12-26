import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Which version answers here, so the release pipeline (docs/releases.md) can
 * tell when a new one is live. The first 12 characters of the commit only;
 * nothing about the visitor, the session or an organization.
 */
export function GET() {
  return NextResponse.json({ version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ?? "local" }, { headers: { "Cache-Control": "no-store" } });
}
