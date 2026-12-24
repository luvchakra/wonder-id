import { requirePlatformAdmin } from "@/lib/rbac/requirePlatformAdmin";
import { exportOrganization } from "@/modules/platform-admin/organizationData";
import { exportFileName } from "@/modules/platform-admin/organizationDataRules";
import { errorResponse } from "@/modules/platform-admin/http";

/** ID-26: a closed organization's data as one JSON file, for handing back to the customer. Vendor only, audited. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { userId } = await requirePlatformAdmin();
    const { id } = await params;
    const { slug, stream } = await exportOrganization(userId, id);
    return new Response(stream, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${exportFileName(slug, new Date())}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
