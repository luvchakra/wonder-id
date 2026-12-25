import { getSessionUser } from "@/lib/tenant/session";
import { getOpenPurgeRequest, getPurgePlan, getPurgeSettings } from "@/modules/platform-admin/organizationData";
import { blockerText } from "@/modules/platform-admin/organizationDataRules";
import { Card, CardBody, CardHeader } from "@/modules/ui";
import { DecidePurgeForms, RequestPurgeForm } from "./OrganizationDataForms";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

/**
 * ID-26: a closed organization's data. Download it to hand back, or delete
 * it once nothing requires keeping it: one platform administrator asks, a
 * second approves. Deletion stays switched off until the owner turns it on.
 */
export async function OrganizationDataCard({ tenantId }: { tenantId: string }) {
  // Unavailable (e.g. before migration 0219 is applied) shows as such and never breaks the page (§19.2).
  const loaded = await Promise.all([getPurgePlan(tenantId), getOpenPurgeRequest(tenantId), getSessionUser(), getPurgeSettings()]).catch(() => null);
  if (!loaded) {
    return (
      <Card>
        <CardHeader title="Data" description="Unavailable: the export and deletion plan could not be read." />
      </Card>
    );
  }
  const [plans, request, user, { enabled }] = loaded;
  const plan = plans[0];
  if (!plan) return null;
  const why = blockerText(plan.blocker);
  return (
    <Card>
      <CardHeader title="Data" description={`${plan.dataRows.toLocaleString("en-US")} rows kept since it was closed on ${day(plan.closedSince)}.`} />
      <CardBody className="space-y-3 text-sm">
        <a href={`/api/platform/v1/tenants/${tenantId}/export`} download className="font-medium text-primary hover:underline">
          Download all data (JSON)
        </a>
        <p className="text-muted-foreground">
          {why ? `Can't be deleted yet: ${why}${plan.deletableFrom ? ` Earliest ${day(plan.deletableFrom)}.` : ""}` : "Nothing requires keeping it; it can be deleted."}
          {plan.testOrganization ? " Test organization: its audit records don't have to be kept a year." : ""}
          {enabled ? "" : " Deleting is switched off (Global Configuration)."}
        </p>
        {request ? (
          <div className="space-y-2">
            <p>
              Deletion asked for on {day(request.requestedAt)}: “{request.reason}”
            </p>
            <DecidePurgeForms tenantId={tenantId} mine={request.requestedBy === user?.id} enabled={enabled && !plan.blocker} />
          </div>
        ) : (
          <RequestPurgeForm tenantId={tenantId} />
        )}
      </CardBody>
    </Card>
  );
}
