import { Card, CardBody, CardHeader } from "@/modules/ui";
import { PageHeading } from "@/app/platform-admin/PageHeading";
import { getPurgeSettings } from "@/modules/platform-admin/organizationData";
import { PurgeSettingsForm } from "./PurgeSettingsForm";

// See app/platform-admin/page.tsx for why this is forced.
export const dynamic = "force-dynamic";

/** Product-wide settings that are not branding (Branding has its own page since 2026-12-25). */
export default async function PlatformConfigurationPage() {
  const purge = await getPurgeSettings();
  return (
    <>
      <PageHeading title="Global Configuration" description="Product-wide settings for every organization." />
      <Card>
        <CardHeader title="Closed organizations" description="When a decommissioned organization's data may be deleted. Each deletion still needs two platform administrators." />
        <CardBody>
          <PurgeSettingsForm settings={purge} />
        </CardBody>
      </Card>
    </>
  );
}
