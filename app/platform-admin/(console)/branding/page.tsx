import { getBranding, listConfigVersions } from "@/modules/platform-admin/service";
import { readStoredBrand } from "@/modules/platform-admin/brandSettings";
import { rollbackConfigVersionAction } from "@/app/actions/platform";
import { Button, Card, CardBody, CardHeader } from "@/modules/ui";
import { resolveBrand } from "@/modules/ui/brandResolve";
import { PageHeading } from "@/app/platform-admin/PageHeading";
import { BrandingForm } from "./BrandingForm";
import { BrandAssetForm } from "./BrandAssetForm";

// See app/platform-admin/page.tsx for why this is forced.
export const dynamic = "force-dynamic";

/**
 * Platform Admin › Branding (owner request 2026-12-25): the product name,
 * logo, icon, colours and words that every page, the installed app and
 * every email use. Reads the settings fresh (not the minute-long cache),
 * so a save shows at once.
 */
export default async function PlatformBrandingPage() {
  const [branding, versions, stored] = await Promise.all([
    getBranding(),
    listConfigVersions("branding", null),
    readStoredBrand().catch(() => null),
  ]);
  const brand = resolveBrand(stored?.stored ?? null, stored?.uploads ?? []);
  const rollbackWithPath = rollbackConfigVersionAction.bind(null, "/platform-admin/branding");

  return (
    <>
      <PageHeading title="Branding" description="The name, logo, colours and words used across the product and its emails." />
      {stored ? null : (
        <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
          Needs setup: the database update for branding (migration 0228) isn&apos;t applied yet, so the built-in brand shows and saving won&apos;t work.
        </p>
      )}
      <Card>
        <CardHeader title="Logo and icon" description="PNG, JPEG or WebP, up to 512 KB. Without an icon, the logo stands in for it." />
        <CardBody className="grid gap-5">
          <BrandAssetForm kind="logo" label="Logo" help="light backgrounds" current={brand.assets.logo} custom={!!stored?.uploads.some((u) => u.kind === "logo")} />
          <BrandAssetForm kind="logo_dark" label="Logo on dark" help="dark mode; optional" current={brand.assets.logoDark} custom={!!stored?.uploads.some((u) => u.kind === "logo_dark")} dark />
          <BrandAssetForm kind="icon" label="Icon" help="square; browser tab and app icon" current={brand.assets.mark} custom={brand.customIcon} />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Name, words and colours" />
        <CardBody>
          <BrandingForm branding={branding} />
        </CardBody>
      </Card>

      {/* PLATFORM-P0-05.3 — versioned, with rollback (images are audited, not versioned). */}
      <details className="group rounded-xl border border-border/60 bg-card">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-card-foreground">Version history ({versions.length})</summary>
        {versions.length === 0 ? (
          <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground">No changes recorded yet.</p>
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">{new Date(v.createdAt).toLocaleString()}</p>
                  <code className="block truncate text-xs text-foreground">{JSON.stringify(v.newValue)}</code>
                </div>
                <form action={rollbackWithPath}>
                  <input type="hidden" name="versionId" value={v.id} />
                  <Button type="submit" size="sm" variant="outline">
                    Roll back to before this change
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </details>
    </>
  );
}
