// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/shared/types/foundation";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const requirePlatformAdmin = vi.fn();
vi.mock("@/lib/rbac/requirePlatformAdmin", () => ({ requirePlatformAdmin: () => requirePlatformAdmin() }));
const updateBranding = vi.fn(async () => ({}));
vi.mock("@/modules/platform-admin/branding", () => ({ updateBranding: (...a: unknown[]) => updateBranding(...(a as [])) }));
const saveBrandAsset = vi.fn(async () => undefined);
const removeBrandAsset = vi.fn(async () => undefined);
vi.mock("@/modules/platform-admin/brandAssets", () => ({
  saveBrandAsset: (...a: unknown[]) => saveBrandAsset(...(a as [])),
  removeBrandAsset: (...a: unknown[]) => removeBrandAsset(...(a as [])),
}));

const { updateBrandingAction, brandAssetAction } = await import("./platformBranding");
const idle = { ok: false, message: null };
const form = (entries: Record<string, string | Blob>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
};

describe("Platform Admin › Branding actions", () => {
  beforeEach(() => {
    requirePlatformAdmin.mockReset().mockResolvedValue({ userId: "admin-1" });
    updateBranding.mockClear();
    saveBrandAsset.mockClear();
    removeBrandAsset.mockClear();
  });

  it("denied: anyone who is not a two-step platform administrator changes nothing", async () => {
    requirePlatformAdmin.mockRejectedValue(new ApiError(404, "NOT_FOUND"));
    await expect(updateBrandingAction(idle, form({ productName: "Acme ID" }))).rejects.toThrow();
    await expect(brandAssetAction(idle, form({ kind: "logo", file: new File([new Uint8Array(10)], "l.png") }))).rejects.toThrow();
    await expect(brandAssetAction(idle, form({ kind: "logo", remove: "1" }))).rejects.toThrow();
    expect(updateBranding).not.toHaveBeenCalled();
    expect(saveBrandAsset).not.toHaveBeenCalled();
    expect(removeBrandAsset).not.toHaveBeenCalled();
  });

  it("allowed: a platform administrator saves the fields sent, with their user id", async () => {
    const result = await updateBrandingAction(idle, form({ productName: "Acme ID", colorPrimary: "#ff0000", tagline: "" }));
    expect(result.ok).toBe(true);
    expect(updateBranding).toHaveBeenCalledWith("admin-1", { productName: "Acme ID", colorPrimary: "#ff0000", tagline: "" });
  });

  it("allowed: uploads and removes images", async () => {
    expect((await brandAssetAction(idle, form({ kind: "icon", file: new File([new Uint8Array([1, 2, 3])], "i.png") }))).ok).toBe(true);
    expect(saveBrandAsset).toHaveBeenCalledWith("admin-1", "icon", new Uint8Array([1, 2, 3]));
    expect((await brandAssetAction(idle, form({ kind: "icon", remove: "1" }))).ok).toBe(true);
    expect(removeBrandAsset).toHaveBeenCalledWith("admin-1", "icon");
  });

  it("says why a save was refused, and asks for a file", async () => {
    updateBranding.mockRejectedValueOnce(new ApiError(400, "INVALID_BRANDING", "Primary colour: use a hex colour such as #1A2B3C."));
    expect(await updateBrandingAction(idle, form({ colorPrimary: "red" }))).toEqual({ ok: false, message: "Primary colour: use a hex colour such as #1A2B3C." });
    expect(await brandAssetAction(idle, form({ kind: "logo" }))).toEqual({ ok: false, message: "Choose an image first." });
  });
});
