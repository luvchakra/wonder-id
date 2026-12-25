"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformAdmin } from "@/lib/rbac/requirePlatformAdmin";
import { ApiError } from "@/lib/shared/types/foundation";
import { updateBranding } from "@/modules/platform-admin/branding";
import { removeBrandAsset, saveBrandAsset } from "@/modules/platform-admin/brandAssets";
import { BRANDING_FIELDS } from "@/modules/platform-admin/brandingRules";
import { MAX_BRAND_IMAGE_BYTES } from "@/modules/platform-admin/brandImage";

/**
 * Platform Admin › Branding (owner request 2026-12-25). Platform
 * administrators only (two-step, requirePlatformAdmin). Every page reads
 * the brand, so a change refreshes them all, cached or not.
 */

export type BrandingState = { ok: boolean; message: string | null };

const failed = (err: unknown): BrandingState => ({ ok: false, message: err instanceof ApiError ? err.message : "Something went wrong. Try again." });

/** The words, contact details and colours. A blank field goes back to the built-in value. */
export async function updateBrandingAction(_prev: BrandingState, formData: FormData): Promise<BrandingState> {
  const { userId } = await requirePlatformAdmin();
  const input = Object.fromEntries(BRANDING_FIELDS.filter((f) => formData.has(f.key)).map((f) => [f.key, String(formData.get(f.key) ?? "")]));
  try {
    await updateBranding(userId, input);
    revalidatePath("/", "layout");
    return { ok: true, message: "Saved. Every page and email now uses it." };
  } catch (err) {
    return failed(err);
  }
}

/** Upload (a chosen file) or remove (`remove` set) the logo, dark logo or icon. */
export async function brandAssetAction(_prev: BrandingState, formData: FormData): Promise<BrandingState> {
  const { userId } = await requirePlatformAdmin();
  const kind = String(formData.get("kind") ?? "");
  try {
    if (formData.get("remove") === "1") {
      await removeBrandAsset(userId, kind);
      revalidatePath("/", "layout");
      return { ok: true, message: "Removed. The built-in image is back." };
    }
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose an image first." };
    if (file.size > MAX_BRAND_IMAGE_BYTES) return { ok: false, message: "Images can be at most 512 KB." };
    await saveBrandAsset(userId, kind, new Uint8Array(await file.arrayBuffer()));
    revalidatePath("/", "layout");
    return { ok: true, message: "Uploaded." };
  } catch (err) {
    return failed(err);
  }
}
