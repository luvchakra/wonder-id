import "server-only";

import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import { ApiError } from "@/lib/shared/types/foundation";
import type { PlatformBranding } from "@/lib/shared/types/platform";
import { forgetBrand } from "./brandSettings";
import { toPlatformBranding } from "./mappers";
import { writePlatformAudit } from "./auditLog";
import { recordConfigVersion } from "./configVersions";
import { brandingUpdate, type BrandingInput } from "./brandingRules";

/**
 * Platform Admin › Branding (PLATFORM-P0-03.1; widened 2026-12-25 at the
 * owner's request): the product name, words, contact details and colours
 * every page and e-mail uses. Each save is versioned (rollback) and
 * audited. The uploaded logo and icon are in ./brandAssets.ts.
 */

export type UpdateBrandingInput = BrandingInput &
  Partial<{
    logoUrl: string;
    faviconUrl: string;
    supportUrl: string;
    docsUrl: string;
    defaultTheme: "light" | "dark" | "system";
  }>;

export async function getBranding(): Promise<PlatformBranding> {
  const supabase = supabaseServiceRole();
  const { data, error } = await supabase.from("platform_branding").select().eq("id", true).single();
  if (error || !data) throw new ApiError(500, "QUERY_FAILED", error?.message ?? "Branding row missing");
  return toPlatformBranding(data);
}

export async function updateBranding(actorId: string, input: UpdateBrandingInput): Promise<PlatformBranding> {
  const checked = brandingUpdate(input);
  if (!checked.ok) throw new ApiError(400, "INVALID_BRANDING", checked.message);
  if (input.defaultTheme !== undefined && !["light", "dark", "system"].includes(input.defaultTheme)) throw new ApiError(400, "INVALID_BRANDING", "defaultTheme: light, dark or system");

  const supabase = supabaseServiceRole();
  const { data: previous } = await supabase.from("platform_branding").select().eq("id", true).single();

  const { data, error } = await supabase
    .from("platform_branding")
    .update({
      ...checked.columns,
      ...(input.logoUrl !== undefined ? { logo_url: input.logoUrl } : {}),
      ...(input.faviconUrl !== undefined ? { favicon_url: input.faviconUrl } : {}),
      ...(input.supportUrl !== undefined ? { support_url: input.supportUrl } : {}),
      ...(input.docsUrl !== undefined ? { docs_url: input.docsUrl } : {}),
      ...(input.defaultTheme !== undefined ? { default_theme: input.defaultTheme } : {}),
      updated_at: new Date().toISOString(),
      updated_by: actorId,
    })
    .eq("id", true)
    .select()
    .single();
  if (error || !data) {
    await writePlatformAudit({ actorId, action: "platform.branding_updated", newValue: checked.columns, result: "failure" });
    throw new ApiError(500, "UPDATE_FAILED", error?.message ?? "Failed to update branding");
  }
  forgetBrand();

  // PLATFORM-P0-05.3 — structured, diffable version history, distinct
  // from (and in addition to) the general platform_audit_logs entry below.
  await recordConfigVersion(actorId, "branding", null, previous ? toPlatformBranding(previous) : null, toPlatformBranding(data));
  await writePlatformAudit({ actorId, action: "platform.branding_updated", oldValue: previous, newValue: checked.columns, result: "success" });
  return toPlatformBranding(data);
}
