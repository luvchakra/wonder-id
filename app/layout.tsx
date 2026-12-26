import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ThemeFlashGuard, wonderIdBrand } from "@/modules/ui";
import { BrandProvider } from "@/modules/ui/BrandContext";
import { brandStyle, titleFor } from "@/modules/ui/brandResolve";
import { getBrand } from "@/modules/platform-admin/brandSettings";
import { InstallAppBanner } from "@/modules/ui/install/InstallAppBanner";
import { InstallPromptCapture } from "@/modules/ui/install/InstallPromptCapture";
import { MemberSourceCapture } from "@/modules/ui/MemberSourceCapture";
import { memberSourceSavingOn } from "@/lib/auth/memberSource";

/**
 * globals.css has always mapped --font-sans/--font-mono onto
 * --font-geist-sans/--font-geist-mono, but nothing ever defined those
 * variables, so every screen silently fell back to -apple-system. These
 * two declarations supply them. No token names or values change.
 */
const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"], display: "swap" });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"], display: "swap" });

// BRAND-005/§16–§18: "<name> · <page>" by default; the customer shell
// switches to the organization-first form. The name, icons and social
// image come from Platform Admin › Branding (2026-12-25), over the built-in
// artwork in public/brand/ (cut from the brand sheet by
// scripts/brand/extract-assets.py). public/favicon.ico answers browsers
// that ask for /favicon.ico directly; it is not linked, so an uploaded icon
// is the only icon a page names.
export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBrand();
  const social = brand.assets.social;
  return {
    title: { default: titleFor(brand), template: `${brand.name} · %s` },
    description: "Identity governance and security for human, machine and AI-agent identities",
    icons: brand.customIcon
      ? { icon: [{ url: brand.assets.favicon.src }], apple: [{ url: brand.assets.appleTouchIcon.src }] }
      : {
          icon: [
            { url: "/favicon.ico", sizes: "48x48", type: "image/x-icon" },
            { url: "/brand/app/icon.png", sizes: "32x32", type: "image/png" },
          ],
          apple: [{ url: "/brand/app/apple-icon.png", sizes: "180x180" }],
        },
    openGraph: {
      siteName: brand.name,
      images: [{ url: social.src, width: social.width, height: social.height, alt: brand.name }],
    },
    // EXPERIENCE-P0-26 — installed on iOS: full screen, named after the
    // product, the light status bar. Next emits `mobile-web-app-capable`;
    // older iOS reads only the apple- form. The manifest link comes from
    // app/manifest.ts.
    appleWebApp: { capable: true, title: brand.name, statusBarStyle: "default" },
    // Not indexed or used for AI training by default (owner request
    // 2026-10-21); the marketing page opts back in to indexing.
    robots: { index: false, follow: false, noimageindex: true, nocache: true },
    other: { "apple-mobile-web-app-capable": "yes" },
  };
}

// The browser and installed-app chrome take the header's colour in each theme.
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: wonderIdBrand.app.themeColor },
    { media: "(prefers-color-scheme: dark)", color: wonderIdBrand.app.themeColorDark },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const brand = await getBrand();
  const style = brandStyle(brand);
  return (
    <html lang="en" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable}`}>
      <head>
        <ThemeFlashGuard />
        <InstallPromptCapture />
        {/* Colours from Platform Admin › Branding: validated hex values only (brandStyle). */}
        {style ? <style id="brand-colors" dangerouslySetInnerHTML={{ __html: style }} /> : null}
      </head>
      <body>
        <BrandProvider brand={brand}>
          {/* EXPERIENCE-P0-26 — phones and tablets only, when the browser can install the app. */}
          <InstallAppBanner />
          {/* ID-55: where a new member came from, held in this tab until they join (off until switched on). */}
          <MemberSourceCapture on={memberSourceSavingOn()} />
          {children}
        </BrandProvider>
      </body>
    </html>
  );
}
