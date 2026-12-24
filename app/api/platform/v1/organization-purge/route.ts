import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/rbac/requirePlatformAdmin";
import { getPurgePlan } from "@/modules/platform-admin/organizationData";
import { purgeEnabled } from "@/modules/platform-admin/organizationDataRules";
import { errorResponse } from "@/modules/platform-admin/http";

/** ID-26: the dry run. Every closed organization, what it holds, and whether and when it may be deleted. Deletes nothing. */
export async function GET() {
  try {
    await requirePlatformAdmin();
    const plan = await getPurgePlan();
    const deletableNow = plan.filter((p) => !p.blocker);
    return NextResponse.json({
      ok: true,
      data: {
        enabled: purgeEnabled(),
        closed: plan.length,
        deletableNow: deletableNow.length,
        rowsDeletableNow: deletableNow.reduce((n, p) => n + p.dataRows, 0),
        organizations: plan,
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
