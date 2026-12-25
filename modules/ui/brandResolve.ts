import { wonderIdBrand, type BrandAsset } from "./brand";

/**
 * Branding set in the vendor console (Platform Admin › Branding, owner
 * request 2026-12-25), resolved over the built-in WonderID brand. Pure, so
 * the browser, e-mails and tests share one rule: a value that is missing,
 * blank or malformed falls back to the built-in one. Read it on the server
 * with getBrand() (./brandSettings.ts), in client components with
 * useBrand() (./BrandContext.tsx).
 */

export type BrandAssetKind = "logo" | "logo_dark" | "icon";

/** One uploaded asset as stored: its version (updated_at) and size. */
export type StoredBrandAsset = { kind: BrandAssetKind; width: number; height: number; updatedAt: string };

/** The platform_branding row's brand columns, as read. */
export type StoredBranding = {
  productName: string | null;
  tagline: string | null;
  statement: string | null;
  descriptor: string | null;
  companyName: string | null;
  supportEmail: string | null;
  emailSenderName: string | null;
  colorPrimary: string | null;
  colorAccent: string | null;
  colorSecondary: string | null;
  colorNavy: string | null;
};

export type Brand = {
  name: string;
  tagline: string;
  statement: string;
  descriptor: string;
  /** Who provides the service, for the legal pages. Defaults to WonderApps, the operator. */
  companyName: string;
  supportEmail: string;
  /** The display name e-mails are sent as; null keeps the mail server's own. */
  emailSenderName: string | null;
  colors: { navy: string; blue: string; sky: string; violet: string; slate: string; mist: string };
  /** Which colours a platform administrator set, so CSS overrides only those. */
  customColors: { primary: boolean; accent: boolean; secondary: boolean; navy: boolean };
  chartSequence: string[];
  /** Whether an uploaded logo or icon replaces the built-in artwork. */
  customLogo: boolean;
  customIcon: boolean;
  assets: {
    logo: BrandAsset;
    logoDark: BrandAsset;
    logoTagline: BrandAsset;
    logoTaglineDark: BrandAsset;
    monochrome: BrandAsset;
    monochromeLight: BrandAsset;
    mark: BrandAsset;
    markDark: BrandAsset;
    favicon: BrandAsset;
    appleTouchIcon: BrandAsset;
    icon192: BrandAsset;
    icon512: BrandAsset;
    maskable512: BrandAsset;
    social: BrandAsset;
  };
};

export const DEFAULT_SUPPORT_EMAIL = "connect@wonderapps.biz";
export const DEFAULT_COMPANY_NAME = "WonderApps";
export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function text(value: string | null | undefined, max: number): string | null {
  const v = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return v && v.length <= max ? v : null;
}

function color(value: string | null | undefined): string | null {
  return typeof value === "string" && HEX_COLOR.test(value) ? value.toLowerCase() : null;
}

function email(value: string | null | undefined): string | null {
  const v = text(value, 254);
  return v && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v) ? v : null;
}

/** The served path of an uploaded asset; the version busts browser and CDN caches after a change. */
export function brandAssetPath(asset: StoredBrandAsset): string {
  const v = Date.parse(asset.updatedAt);
  return `/brand/custom/${asset.kind}?v=${Number.isFinite(v) ? v : 0}`;
}

function served(asset: StoredBrandAsset): BrandAsset {
  return { src: brandAssetPath(asset), width: asset.width, height: asset.height };
}

export function resolveBrand(stored: Partial<StoredBranding> | null, uploads: StoredBrandAsset[] = []): Brand {
  const s = stored ?? {};
  const name = text(s.productName, 40) ?? wonderIdBrand.name;
  const primary = color(s.colorPrimary);
  const accent = color(s.colorAccent);
  const secondary = color(s.colorSecondary);
  const navy = color(s.colorNavy);
  const colors = {
    ...wonderIdBrand.colors,
    ...(navy ? { navy } : {}),
    ...(primary ? { blue: primary } : {}),
    ...(accent ? { sky: accent } : {}),
    ...(secondary ? { violet: secondary } : {}),
  };

  const byKind = new Map(uploads.map((u) => [u.kind, u]));
  const up = byKind.get("logo");
  const upDark = byKind.get("logo_dark");
  const upIcon = byKind.get("icon");
  const a = wonderIdBrand.assets;
  const app = wonderIdBrand.app;
  const logo = up ? served(up) : upDark ? served(upDark) : null;
  const logoDark = upDark ? served(upDark) : logo;
  // Without an uploaded icon, a custom logo stands in for the mark: a wide
  // logo in a square slot still beats another product's mark.
  const mark = upIcon ? served(upIcon) : logo;
  const icon = upIcon ? served(upIcon) : null;

  return {
    name,
    tagline: text(s.tagline, 120) ?? wonderIdBrand.tagline,
    statement: text(s.statement, 160) ?? wonderIdBrand.statement,
    descriptor: text(s.descriptor, 80) ?? wonderIdBrand.descriptor,
    companyName: text(s.companyName, 120) ?? DEFAULT_COMPANY_NAME,
    supportEmail: email(s.supportEmail) ?? DEFAULT_SUPPORT_EMAIL,
    emailSenderName: text(s.emailSenderName, 80),
    colors,
    customColors: { primary: !!primary, accent: !!accent, secondary: !!secondary, navy: !!navy },
    chartSequence: [colors.blue, colors.sky, colors.violet, colors.navy, colors.slate],
    customLogo: !!logo,
    customIcon: !!icon,
    assets: {
      logo: logo ?? a.logo,
      logoDark: logoDark ?? a.logoDark,
      // An uploaded logo has no tagline lockup: <WonderIDLogo showTagline> sets the tagline as text under it.
      logoTagline: logo ?? a.logoTagline,
      logoTaglineDark: logoDark ?? a.logoTaglineDark,
      monochrome: logo ?? a.monochrome,
      monochromeLight: logoDark ?? a.monochromeLight,
      mark: mark ?? a.mark,
      markDark: (upIcon ? served(upIcon) : logoDark) ?? a.markDark,
      favicon: icon ?? a.favicon,
      appleTouchIcon: icon ?? a.appleTouchIcon,
      icon192: icon ?? app.icon192,
      icon512: icon ?? app.icon512,
      maskable512: icon ?? app.maskable512,
      social: logo ?? a.social,
    },
  };
}

/** The built-in brand, for code that runs before (or without) the stored settings. */
export const defaultBrand: Brand = resolveBrand(null);

/** Black or white text, whichever reads better on `hex` (WCAG relative luminance). */
export function readableOn(hex: string): "#ffffff" | "#0b1020" {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  // Contrast against white vs. near-black; pick the larger.
  return (1.05 / (l + 0.05)) >= ((l + 0.05) / 0.06) ? "#ffffff" : "#0b1020";
}

/**
 * CSS that applies the colours a platform administrator set, over
 * app/globals.css: the brand tokens, and with a primary colour the
 * semantic primary, focus ring and active navigation in both themes (dark
 * mode lightens it so it stays readable). `html:root` outranks the
 * stylesheet's `:root`. Only validated hex values reach it, so a stored
 * value can never inject CSS. Empty when nothing is set.
 */
export function brandStyle(brand: Brand): string {
  const c = brand.colors;
  const set = brand.customColors;
  const base: string[] = [];
  if (set.navy) base.push(`--brand-navy:${c.navy}`);
  if (set.primary) base.push(`--brand-blue:${c.blue}`);
  if (set.accent) base.push(`--brand-sky:${c.sky}`);
  if (set.secondary) base.push(`--brand-violet:${c.violet}`);
  if (!set.primary) return base.length ? `html:root{${base.join(";")}}` : "";
  const p = c.blue;
  const light = [
    ...base,
    `--primary:${p}`,
    `--primary-foreground:${readableOn(p)}`,
    `--ring:color-mix(in oklch,${p} 50%,transparent)`,
    `--accent:color-mix(in oklch,${p} 8%,white)`,
    `--accent-foreground:color-mix(in oklch,${p} 85%,black)`,
    `--sidebar-primary:color-mix(in oklch,${p} 10%,white)`,
    `--sidebar-primary-foreground:color-mix(in oklch,${p} 90%,black)`,
    `--sidebar-ring:${p}`,
  ].join(";");
  const dark = [
    `--primary:color-mix(in oklch,${p} 70%,white)`,
    `--primary-foreground:#0b1020`,
    `--ring:color-mix(in oklch,${p} 70%,white)`,
    `--accent:color-mix(in oklch,${p} 22%,#171b26)`,
    `--accent-foreground:color-mix(in oklch,${p} 45%,white)`,
    `--sidebar-primary:color-mix(in oklch,${p} 30%,#171b26)`,
    `--sidebar-primary-foreground:color-mix(in oklch,${p} 45%,white)`,
    `--sidebar-ring:color-mix(in oklch,${p} 70%,white)`,
  ].join(";");
  return `html:root{${light}}@media (prefers-color-scheme: dark){html:root:not([data-theme="light"]){${dark}}}html:root[data-theme="dark"]{${dark}}`;
}

/** Browser tab titles, as brandTitle() in ./brand.ts, with the configured name. */
export function titleFor(brand: Pick<Brand, "name" | "descriptor">, page?: string | null, tenantName?: string | null): string {
  if (tenantName) return page ? `${tenantName} · ${page} · ${brand.name}` : `${tenantName} · ${brand.name}`;
  return page ? `${brand.name} · ${page}` : `${brand.name} · ${brand.descriptor}`;
}

/**
 * Text written once with the built-in name ("WonderID") — the help guide,
 * the legal pages, e-mail copy — shown with the configured one. Only the
 * whole word is replaced, so identifiers such as "wonderid" in a URL stay.
 */
export function withBrandName(value: string, brand: Pick<Brand, "name">): string {
  if (brand.name === wonderIdBrand.name) return value;
  return value.replace(/\bWonderID\b/g, () => brand.name);
}
