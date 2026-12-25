import "server-only";

import { cache } from "react";
import { supabaseServiceRole } from "@/lib/db/supabaseServer";
import { safeErrorMessage } from "@/lib/security/redact";
import { resolveBrand, defaultBrand, type Brand, type StoredBrandAsset, type StoredBranding, type BrandAssetKind } from "@/modules/ui/brandResolve";

/**
 * The brand as set in the vendor console (Platform Admin › Branding), for
 * server code: pages, metadata, e-mails. One small read of two vendor
 * tables, shared within a request (React cache) and across requests for
 * at most a minute (§15.1 rule 5: not permission data, not tenant data,
 * one entry). A save clears this instance's copy at once; others catch up
 * within the minute. Any failure (the table not migrated yet, the database
 * unreachable) shows the built-in WonderID brand and is logged: branding
 * never blocks a page.
 */

const TTL_MS = 60_000;
let memo: { at: number; brand: Brand } | null = null;

export const BRANDING_COLUMNS =
  "product_name, tagline, statement, descriptor, company_name, support_email, default_email_sender, color_primary, color_accent, color_secondary, color_navy";

type BrandingRow = {
  product_name: string | null;
  tagline: string | null;
  statement: string | null;
  descriptor: string | null;
  company_name: string | null;
  support_email: string | null;
  default_email_sender: string | null;
  color_primary: string | null;
  color_accent: string | null;
  color_secondary: string | null;
  color_navy: string | null;
};

export function toStoredBranding(row: BrandingRow): StoredBranding {
  return {
    productName: row.product_name,
    tagline: row.tagline,
    statement: row.statement,
    descriptor: row.descriptor,
    companyName: row.company_name,
    supportEmail: row.support_email,
    emailSenderName: row.default_email_sender,
    colorPrimary: row.color_primary,
    colorAccent: row.color_accent,
    colorSecondary: row.color_secondary,
    colorNavy: row.color_navy,
  };
}

/** The stored settings and uploads; throws when either cannot be read. */
export async function readStoredBrand(): Promise<{ stored: StoredBranding; uploads: StoredBrandAsset[] }> {
  const supabase = supabaseServiceRole({ actor: false });
  const [branding, assets] = await Promise.all([
    supabase.from("platform_branding").select(BRANDING_COLUMNS).eq("id", true).maybeSingle(),
    supabase.from("platform_brand_assets").select("kind, width, height, updated_at").limit(3),
  ]);
  if (branding.error) throw new Error(branding.error.message);
  if (assets.error) throw new Error(assets.error.message);
  const row = (branding.data ?? null) as BrandingRow | null;
  return {
    stored: row ? toStoredBranding(row) : toStoredBranding({} as BrandingRow),
    uploads: ((assets.data ?? []) as { kind: BrandAssetKind; width: number; height: number; updated_at: string }[]).map((a) => ({
      kind: a.kind,
      width: a.width,
      height: a.height,
      updatedAt: a.updated_at,
    })),
  };
}

async function load(): Promise<Brand> {
  const now = Date.now();
  if (memo && now - memo.at < TTL_MS) return memo.brand;
  try {
    const { stored, uploads } = await readStoredBrand();
    const brand = resolveBrand(stored, uploads);
    memo = { at: now, brand };
    return brand;
  } catch (err) {
    console.error("branding unreadable; showing the built-in brand", { err: safeErrorMessage(err) });
    // Remember the fallback briefly too, so an outage is not a read per render.
    memo = { at: now, brand: defaultBrand };
    return defaultBrand;
  }
}

export const getBrand = cache(load);

/** After a save: this instance shows the new brand on its next read. */
export function forgetBrand(): void {
  memo = null;
}
