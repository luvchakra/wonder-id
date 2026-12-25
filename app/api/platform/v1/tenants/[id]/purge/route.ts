import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/rbac/requirePlatformAdmin";
import {
  approvePurge,
  cancelPurge,
  getOpenPurgeRequest,
  getPurgePlan,
  getPurgeSettings,
  requestPurge,
} from "@/modules/platform-admin/organizationData";
import { errorResponse } from "@/modules/platform-admin/http";

/** ID-26: one closed organization's deletion plan and open request. Reads only. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requirePlatformAdmin();
    const { id } = await params;
    const [plan, request, settings] = await Promise.all([
      getPurgePlan(id),
      getOpenPurgeRequest(id),
      getPurgeSettings(),
    ]);
    return NextResponse.json({
      ok: true,
      data: {
        enabled: settings.enabled,
        graceDays: settings.graceDays,
        plan: plan[0] ?? null,
        request,
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}

/** `{ action: "request", reason }`, `{ action: "cancel" }` or `{ action: "approve" }` (a second administrator; refused while switched off). */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId } = await requirePlatformAdmin();
    const { id } = await params;
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      reason?: string;
    };
    if (body.action === "request")
      return NextResponse.json(
        {
          ok: true,
          data: await requestPurge(userId, id, String(body.reason ?? "")),
        },
        { status: 201 },
      );
    if (body.action === "cancel") {
      await cancelPurge(userId, id);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "approve")
      return NextResponse.json({
        ok: true,
        data: await approvePurge(userId, id),
      });
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "INVALID_INPUT",
          message: "action must be one of request, cancel, approve",
        },
      },
      { status: 400 },
    );
  } catch (err) {
    return errorResponse(err);
  }
}
