import { getTurnstileSettings } from "@/lib/security/turnstile";
import { Card, CardBody, CardHeader, StatusBadge } from "@/modules/ui";
import { PageHeading } from "@/app/platform-admin/PageHeading";
import { TurnstileSettingsForm } from "./TurnstileSettingsForm";

// See app/platform-admin/page.tsx for why this is forced.
export const dynamic = "force-dynamic";

/**
 * The sign-up robot check (Cloudflare Turnstile; owner request, 2026-12-25:
 * set here rather than in Vercel). The console layout gates this page to
 * platform administrators; every action re-checks.
 */
export default async function PlatformRobotCheckPage() {
  const current = await getTurnstileSettings().catch(() => null);
  const badge =
    current === null ? (
      <StatusBadge tone="danger">Unavailable</StatusBadge>
    ) : current.enabled ? (
      <StatusBadge tone="success">On</StatusBadge>
    ) : current.source === "console" ? (
      <StatusBadge tone="warning">Off: keys saved, not checked</StatusBadge>
    ) : (
      <StatusBadge tone="warning">Off</StatusBadge>
    );
  const description =
    current === null
      ? "The saved settings couldn't be read."
      : current.source === "environment"
        ? "On, from the TURNSTILE environment variables. Keys saved here replace them."
        : "Cloudflare Turnstile keys from a widget whose hostname is id.wonderapps.biz.";
  return (
    <>
      <PageHeading title="Robot check" description="Asks people signing up to pass Cloudflare Turnstile. Signing in is not affected." />
      <Card>
        <CardHeader title="Cloudflare Turnstile" description={description} actions={badge} />
        <CardBody>
          <TurnstileSettingsForm savedSiteKey={current?.siteKey ?? null} enabled={current?.enabled ?? false} fromConsole={current?.source === "console"} />
        </CardBody>
      </Card>
    </>
  );
}
