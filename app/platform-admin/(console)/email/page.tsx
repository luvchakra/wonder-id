import { getPlatformSmtpSettings, presetForHost, SMTP_PRESETS } from "@/modules/operations/service";
import { Card, CardBody, CardHeader, StatusBadge } from "@/modules/ui";
import { PageHeading } from "@/app/platform-admin/PageHeading";
import { SmtpSettingsForm } from "@/app/(customer)/settings/email/SmtpSettingsForm";
import { TestAlertForm } from "./TestAlertForm";
import { removePlatformSmtpAction, savePlatformSmtpAction, testPlatformSmtpAction } from "@/app/actions/platformSmtp";

// See app/platform-admin/page.tsx for why this is forced.
export const dynamic = "force-dynamic";

/**
 * WonderID's own mail server (owner request, 2026-12-24: GoDaddy email, set
 * here rather than in Vercel). Organizations without their own mail server
 * send notifications and invitations through it, and WonderID sends its own
 * messages through it. The console layout gates this page to platform
 * administrators; every action re-checks.
 */
export default async function PlatformEmailPage() {
  const current = await getPlatformSmtpSettings().catch(() => null);
  const saved = current?.source === "console" ? current : null;
  const badge =
    current === null ? (
      <StatusBadge tone="danger">Unavailable</StatusBadge>
    ) : current.source === "none" ? (
      <StatusBadge tone="warning">Not set up: no e-mail is sent</StatusBadge>
    ) : saved?.lastTestAt ? (
      saved.lastTestOk ? <StatusBadge tone="success">In use · last test sent</StatusBadge> : <StatusBadge tone="danger">In use · last test failed</StatusBadge>
    ) : (
      <StatusBadge tone="success">In use</StatusBadge>
    );
  const description =
    current === null
      ? "The saved settings couldn't be read."
      : current.source === "environment"
        ? `${current.host}:${current.port}, from the PLATFORM_SMTP_* environment variables. Settings saved here replace them.`
        : "Used by every organization that has not set up its own mail server.";
  return (
    <>
      <PageHeading title="Email" description="WonderID's own mail server for notifications, invitations and sign-in e-mails." />
      <Card>
        <CardHeader title="Mail server" description={description} actions={badge} />
        <CardBody className="space-y-3">
          {saved && saved.lastTestOk === false && saved.lastTestError ? <p className="text-sm text-destructive">{saved.lastTestError}</p> : null}
          <SmtpSettingsForm
            presets={SMTP_PRESETS}
            initialPreset={saved?.host ? (presetForHost(saved.host)?.id ?? "") : "godaddy"}
            switchLabel={null}
            actions={{ save: savePlatformSmtpAction, test: testPlatformSmtpAction, remove: removePlatformSmtpAction }}
            saved={
              saved
                ? {
                    enabled: true,
                    host: saved.host!,
                    port: saved.port!,
                    security: saved.security!,
                    username: saved.username,
                    hasPassword: saved.hasPassword,
                    fromEmail: saved.fromEmail!,
                    fromName: saved.fromName,
                  }
                : null
            }
          />
        </CardBody>
      </Card>
      {saved ? (
        <details className="mt-4 rounded-lg border border-border p-4">
          <summary className="cursor-pointer text-sm font-medium">Alerts</summary>
          <div className="mt-3 space-y-2">
            <p className="text-sm text-muted-foreground">Crash and failed-job alerts go where the WonderApps portal says, else to the platform administrators.</p>
            <TestAlertForm />
          </div>
        </details>
      ) : null}
    </>
  );
}
