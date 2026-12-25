import { describe, expect, it } from "vitest";
import { wonderIdBrand } from "./brand";
import { brandAssetPath, brandStyle, defaultBrand, readableOn, resolveBrand, titleFor, withBrandName } from "./brandResolve";

describe("resolveBrand (Platform Admin › Branding)", () => {
  it("is the built-in WonderID brand when nothing is set", () => {
    expect(defaultBrand.name).toBe("WonderID");
    expect(defaultBrand.colors).toEqual(wonderIdBrand.colors);
    expect(defaultBrand.assets.logo).toEqual(wonderIdBrand.assets.logo);
    expect(defaultBrand.customLogo).toBe(false);
    expect(brandStyle(defaultBrand)).toBe("");
  });

  it("uses what a platform administrator saved", () => {
    const b = resolveBrand({ productName: "Acme ID", tagline: "Trust", colorPrimary: "#FF0000", supportEmail: "help@acme.test", companyName: "Acme Ltd" });
    expect(b.name).toBe("Acme ID");
    expect(b.tagline).toBe("Trust");
    expect(b.colors.blue).toBe("#ff0000");
    expect(b.supportEmail).toBe("help@acme.test");
    expect(b.companyName).toBe("Acme Ltd");
    expect(b.chartSequence[0]).toBe("#ff0000");
  });

  it("falls back on blank, overlong or malformed values, so a bad row never breaks a page", () => {
    const b = resolveBrand({ productName: "   ", colorPrimary: "red;}body{display:none", colorAccent: "#12345", supportEmail: "not-an-email", tagline: "x".repeat(200) });
    expect(b.name).toBe("WonderID");
    expect(b.colors.blue).toBe(wonderIdBrand.colors.blue);
    expect(b.colors.sky).toBe(wonderIdBrand.colors.sky);
    expect(b.supportEmail).toBe("connect@wonderapps.biz");
    expect(b.tagline).toBe(wonderIdBrand.tagline);
    expect(b.customColors.primary).toBe(false);
  });

  it("an uploaded logo replaces every logo; without an icon it stands in for the mark, and icons stay built in", () => {
    const b = resolveBrand(null, [{ kind: "logo", width: 400, height: 100, updatedAt: "2026-12-25T10:00:00Z" }]);
    const src = `/brand/custom/logo?v=${Date.parse("2026-12-25T10:00:00Z")}`;
    expect(b.customLogo).toBe(true);
    for (const key of ["logo", "logoDark", "logoTagline", "logoTaglineDark", "monochrome", "mark", "markDark", "social"] as const) expect(b.assets[key].src).toBe(src);
    expect(b.customIcon).toBe(false);
    expect(b.assets.favicon).toEqual(wonderIdBrand.assets.favicon);
  });

  it("an uploaded icon is the mark, favicon and app icon; the dark logo is used on dark surfaces", () => {
    const b = resolveBrand(null, [
      { kind: "logo", width: 400, height: 100, updatedAt: "2026-12-25T10:00:00Z" },
      { kind: "logo_dark", width: 400, height: 100, updatedAt: "2026-12-25T11:00:00Z" },
      { kind: "icon", width: 256, height: 256, updatedAt: "2026-12-25T12:00:00Z" },
    ]);
    expect(b.assets.logoDark.src).toContain("/brand/custom/logo_dark");
    expect(b.assets.mark.src).toContain("/brand/custom/icon");
    expect(b.assets.favicon.src).toContain("/brand/custom/icon");
    expect(b.assets.icon512).toMatchObject({ width: 256, height: 256 });
  });

  it("the asset path changes with every upload, so caches never show the old image", () => {
    expect(brandAssetPath({ kind: "icon", width: 1, height: 1, updatedAt: "2026-12-25T10:00:00Z" })).not.toBe(brandAssetPath({ kind: "icon", width: 1, height: 1, updatedAt: "2026-12-25T10:00:01Z" }));
  });
});

describe("brandStyle", () => {
  it("overrides only the colours that were set, in both themes for the primary colour", () => {
    const css = brandStyle(resolveBrand({ colorPrimary: "#ff0000" }));
    expect(css).toContain("--primary:#ff0000");
    expect(css).toContain("--brand-blue:#ff0000");
    expect(css).toContain('html:root[data-theme="dark"]');
    expect(css).not.toContain("--brand-sky");
    expect(brandStyle(resolveBrand({ colorNavy: "#000000" }))).toBe("html:root{--brand-navy:#000000}");
  });

  it("picks readable text on the primary colour", () => {
    expect(readableOn("#2030ee")).toBe("#ffffff");
    expect(readableOn("#ffee00")).toBe("#0b1020");
  });
});

describe("names in text", () => {
  it("replaces the whole word only, and never treats the new name as a pattern", () => {
    const brand = { name: "Acme $& ID" };
    expect(withBrandName("Sign in to WonderID. WonderID's address", brand)).toBe("Sign in to Acme $& ID. Acme $& ID's address");
    expect(withBrandName("https://wonderid.example/WonderIDX", brand)).toBe("https://wonderid.example/WonderIDX");
    expect(withBrandName("WonderID", defaultBrand)).toBe("WonderID");
  });

  it("titles follow the configured name", () => {
    const brand = resolveBrand({ productName: "Acme ID", descriptor: "Access" });
    expect(titleFor(brand)).toBe("Acme ID · Access");
    expect(titleFor(brand, "Sign in", "Northwind")).toBe("Northwind · Sign in · Acme ID");
  });
});
