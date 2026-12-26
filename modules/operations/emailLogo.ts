import "server-only";

import type { Brand } from "@/modules/ui/brandResolve";
import { readBrandAsset } from "@/modules/platform-admin/brandAssets";
import { safeErrorMessage } from "@/lib/security/redact";
import { BUILT_IN_EMAIL_LOGO } from "./emailLogo.generated";
import type { EmailLogo } from "./emailBrand";

/**
 * The logo every e-mail carries: the one uploaded in Platform Admin ›
 * Branding, else the built-in WonderID logo. Never throws; an unreadable
 * upload falls back to no logo rather than another product's.
 */
export async function emailLogo(brand: Pick<Brand, "customLogo" | "assets">): Promise<EmailLogo | null> {
  if (!brand.customLogo) {
    const b = BUILT_IN_EMAIL_LOGO;
    return { content: Buffer.from(b.base64, "base64"), contentType: b.contentType, width: b.width, height: b.height };
  }
  try {
    const asset = (await readBrandAsset("logo")) ?? (await readBrandAsset("logo_dark"));
    if (!asset) return null;
    const { width, height } = brand.assets.logo;
    return { content: asset.data, contentType: asset.contentType, width, height };
  } catch (err) {
    console.error("e-mail logo unreadable", { err: safeErrorMessage(err) });
    return null;
  }
}
