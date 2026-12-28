import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { platformAdminEmails, publishEmailCatalogue } from "@/modules/operations/service";

/**
 * Daily: sends the list of WonderID's emails to the WonderApps portal's
 * Emails menu (modules/operations/portalEmails.ts), behind the same
 * bearer-secret boundary as the other cron routes. Not set up
 * (no PORTAL_EMAIL_KEY) is not a failure.
 */
function isAuthorized(request: NextRequest): boolean {
  const configuredSecret = process.env.CRON_SECRET;
  if (!configuredSecret) return false;
  const expectedBuf = Buffer.from(`Bearer ${configuredSecret}`);
  const actualBuf = Buffer.from(request.headers.get("authorization") ?? "");
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ ok: false, error: { code: "UNAUTHORIZED" } }, { status: 401 });
  }
  const result = await publishEmailCatalogue(platformAdminEmails);
  return NextResponse.json({ ok: result !== "failed", data: { result } }, { status: result === "failed" ? 502 : 200 });
}
