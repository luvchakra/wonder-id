import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/rbac/requirePagePermission";
import { emailDeliveryConfigured, listNotificationPreferences } from "@/modules/operations/service";
import { ApiError } from "@/lib/shared/types/foundation";
import { MANDATORY_NOTIFICATION_TYPES } from "@/lib/shared/types/operations";
import { Card, CardHeader, CardBody, Badge, TableContainer, Thead, Th, Td, Tr } from "@/modules/ui";

// OPERATIONS-P0-05.1. All seven P0 notification types are mandatory in
// this build (no optional P0 type exists yet), so every row here is shown
// as locked-on rather than a togglable preference — setNotificationPreference()
// already rejects an attempt to disable one; the toggle UI itself has
// nothing to wire to until an optional notification type exists (P1).
// Email (OPERATIONS-P0-02.1) goes out only when the organization has its own
// mail server or WonderID's provider is set up; without either the Email
// column says "Not set up" rather than claiming delivery (§17.5).
export default async function NotificationPreferencesPage() {
  let ctx;
  try {
    ctx = await requirePagePermission("notification.manage");
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) redirect("/sign-in");
    throw err;
  }

  const [preferences, emailReady] = await Promise.all([
    listNotificationPreferences(ctx.tenantId!, ctx.userId),
    emailDeliveryConfigured(ctx.tenantId!),
  ]);
  const byType = new Map(preferences.map((p) => [p.type, p]));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Notification Preferences</h1>
        <p className="mt-1 text-sm text-muted-foreground">Certification, risk and security notifications are mandatory and cannot be turned off.</p>
        {emailReady ? null : (
          <p className="mt-1 text-sm text-muted-foreground">
            Email isn&rsquo;t set up yet, so notifications appear only in the app. To send them by email, add your mail server in{" "}
            <Link href="/settings/email" className="underline underline-offset-2">Email (SMTP)</Link>.
          </p>
        )}
      </div>

      <Card>
        <CardHeader title="Notification types" />
        <CardBody>
          <TableContainer>
            <Thead>
              <tr>
                <Th>Type</Th>
                <Th>In-app</Th>
                <Th>Email</Th>
              </tr>
            </Thead>
            <tbody>
              {MANDATORY_NOTIFICATION_TYPES.map((type) => {
                const pref = byType.get(type);
                return (
                  <Tr key={type}>
                    <Td>{type.replace(/_/g, " ")}</Td>
                    <Td>
                      <Badge tone={pref?.inAppEnabled ?? true ? "success" : "neutral"}>{pref?.inAppEnabled ?? true ? "On" : "Off"} (mandatory)</Badge>
                    </Td>
                    <Td>
                      {emailReady ? (
                        <Badge tone={pref?.emailEnabled ?? true ? "success" : "neutral"}>{pref?.emailEnabled ?? true ? "On" : "Off"} (mandatory)</Badge>
                      ) : (
                        <Badge tone="neutral">Not set up</Badge>
                      )}
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </TableContainer>
        </CardBody>
      </Card>
    </div>
  );
}
