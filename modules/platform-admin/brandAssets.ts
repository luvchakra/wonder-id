import "server-only";

import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import { ApiError } from "@/lib/shared/types/foundation";
import type { BrandAssetKind } from "@/modules/ui/brandResolve";
import { forgetBrand } from "./brandSettings";
import { writePlatformAudit } from "./auditLog";
import { brandImageInfo, MAX_BRAND_IMAGE_BYTES } from "./brandImage";

/**
 * The logo, dark-background logo and icon uploaded in Platform Admin ›
 * Branding (2026-12-25), kept in platform_brand_assets (migration 0228)
 * and served by /brand/custom/<kind>. The bytes decide the type: PNG, JPEG
 * or WebP only. Each change is audited (without the image itself).
 */

export const BRAND_ASSET_KINDS: readonly BrandAssetKind[] = ["logo", "logo_dark", "icon"];

export function isBrandAssetKind(value: unknown): value is BrandAssetKind {
  return typeof value === "string" && (BRAND_ASSET_KINDS as readonly string[]).includes(value);
}

const toHex = (bytes: Uint8Array) => `\\x${Buffer.from(bytes).toString("hex")}`;

function fromBytea(value: unknown): Buffer | null {
  if (typeof value !== "string") return null;
  if (value.startsWith("\\x")) return Buffer.from(value.slice(2), "hex");
  return null;
}

/** One stored asset for the public route, or null (unknown kind, none uploaded, unreadable). */
export async function readBrandAsset(kind: string): Promise<{ contentType: string; data: Buffer } | null> {
  if (!isBrandAssetKind(kind)) return null;
  try {
    const { data, error } = await supabaseServiceRole({ actor: false }).from("platform_brand_assets").select("content_type, data").eq("kind", kind).maybeSingle();
    if (error || !data) return null;
    const bytes = fromBytea((data as { data: unknown }).data);
    const contentType = (data as { content_type: string }).content_type;
    // Re-check on the way out: only an image we would accept is ever served.
    if (!bytes || brandImageInfo(bytes)?.contentType !== contentType) return null;
    return { contentType, data: bytes };
  } catch {
    return null;
  }
}

export async function saveBrandAsset(actorId: string, kind: string, bytes: Uint8Array): Promise<void> {
  if (!isBrandAssetKind(kind)) throw new ApiError(400, "INVALID_KIND", "Unknown image.");
  if (bytes.length > MAX_BRAND_IMAGE_BYTES) throw new ApiError(400, "TOO_LARGE", "Images can be at most 512 KB.");
  const info = brandImageInfo(bytes);
  if (!info) throw new ApiError(400, "INVALID_IMAGE", "Use a PNG, JPEG or WebP image.");
  const { error } = await supabaseServiceRole()
    .from("platform_brand_assets")
    .upsert({ kind, content_type: info.contentType, data: toHex(bytes), width: info.width, height: info.height, updated_at: new Date().toISOString(), updated_by: actorId });
  const detail = { kind, contentType: info.contentType, width: info.width, height: info.height, bytes: bytes.length };
  if (error) {
    await writePlatformAudit({ actorId, action: "platform.brand_asset_uploaded", newValue: detail, result: "failure" });
    throw new ApiError(500, "UPDATE_FAILED", error.message);
  }
  forgetBrand();
  await writePlatformAudit({ actorId, action: "platform.brand_asset_uploaded", newValue: detail, result: "success" });
}

export async function removeBrandAsset(actorId: string, kind: string): Promise<void> {
  if (!isBrandAssetKind(kind)) throw new ApiError(400, "INVALID_KIND", "Unknown image.");
  const { error } = await supabaseServiceRole().from("platform_brand_assets").delete().eq("kind", kind);
  if (error) {
    await writePlatformAudit({ actorId, action: "platform.brand_asset_removed", newValue: { kind }, result: "failure" });
    throw new ApiError(500, "UPDATE_FAILED", error.message);
  }
  forgetBrand();
  await writePlatformAudit({ actorId, action: "platform.brand_asset_removed", newValue: { kind }, result: "success" });
}
