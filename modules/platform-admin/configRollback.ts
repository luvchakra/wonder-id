import "server-only";

import { ApiError } from "@/lib/shared/types/foundation";
import { getConfigVersion } from "./configVersions";
import { updateBranding } from "./branding";
import { updateFeatureFlagDefault } from "./featureFlags";
import type { PlatformBranding } from "@/lib/shared/types/platform";

export { listConfigVersions, type ConfigType, type ConfigVersion } from "./configVersions";

/**
 * PLATFORM-P0-05.3's rollback path. Reapplies a prior version's
 * `oldValue` through the same update function (and therefore the same
 * validation/versioning/audit path) the original change went through —
 * never a raw table write — so the rollback itself is versioned and
 * audited exactly like any other config change, never erasing the
 * history it's rolling back from. Lives above `branding.ts`/
 * `featureFlags.ts` in the import graph specifically to avoid the
 * circular import that would result from `configVersions.ts` calling
 * back into the files that call it.
 */
export async function rollbackConfigVersion(actorId: string, versionId: string): Promise<void> {
  const version = await getConfigVersion(versionId);
  if (!version) throw new ApiError(404, "VERSION_NOT_FOUND");

  if (version.configType === "branding") {
    const old = (version.oldValue ?? {}) as Partial<PlatformBranding>;
    // A brand field missing from an older version did not exist then: it
    // goes back to the built-in value. 'WonderAgent' was 0038's unused
    // placeholder, never a name anyone chose (cleared by 0228).
    await updateBranding(actorId, {
      productName: old.productName === "WonderAgent" ? null : (old.productName ?? null),
      tagline: old.tagline ?? null,
      statement: old.statement ?? null,
      descriptor: old.descriptor ?? null,
      companyName: old.companyName ?? null,
      supportEmail: old.supportEmail ?? null,
      defaultEmailSender: old.defaultEmailSender ?? null,
      colorPrimary: old.colorPrimary ?? null,
      colorAccent: old.colorAccent ?? null,
      colorSecondary: old.colorSecondary ?? null,
      colorNavy: old.colorNavy ?? null,
      logoUrl: old.logoUrl ?? undefined,
      faviconUrl: old.faviconUrl ?? undefined,
      supportUrl: old.supportUrl ?? undefined,
      docsUrl: old.docsUrl ?? undefined,
      defaultTheme: old.defaultTheme,
    });
    return;
  }

  if (version.configType === "feature_flag_default") {
    if (!version.configKey) throw new ApiError(500, "INVALID_VERSION", "feature_flag_default version is missing its configKey");
    const old = version.oldValue as { defaultEnabled: boolean };
    await updateFeatureFlagDefault(actorId, version.configKey, old.defaultEnabled);
    return;
  }

  throw new ApiError(500, "UNKNOWN_CONFIG_TYPE", `No rollback handler for config type: ${version.configType}`);
}
