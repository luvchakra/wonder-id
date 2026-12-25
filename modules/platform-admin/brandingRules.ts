/**
 * Checks for Platform Admin › Branding (2026-12-25). Pure. A blank value
 * clears the setting, so the built-in WonderID value applies again; a
 * present value must fit its limit. The limits match the database's checks
 * (migration 0228), so a bad value is refused here with a readable reason.
 */

export type BrandingField =
  | "productName"
  | "tagline"
  | "statement"
  | "descriptor"
  | "companyName"
  | "supportEmail"
  | "defaultEmailSender"
  | "colorPrimary"
  | "colorAccent"
  | "colorSecondary"
  | "colorNavy";

export const BRANDING_FIELDS: { key: BrandingField; column: string; label: string; max?: number; kind: "text" | "email" | "color" }[] = [
  { key: "productName", column: "product_name", label: "Product name", max: 40, kind: "text" },
  { key: "tagline", column: "tagline", label: "Tagline", max: 120, kind: "text" },
  { key: "statement", column: "statement", label: "Statement", max: 160, kind: "text" },
  { key: "descriptor", column: "descriptor", label: "Descriptor", max: 80, kind: "text" },
  { key: "companyName", column: "company_name", label: "Company name", max: 120, kind: "text" },
  { key: "supportEmail", column: "support_email", label: "Support email", max: 254, kind: "email" },
  { key: "defaultEmailSender", column: "default_email_sender", label: "Email sender name", max: 80, kind: "text" },
  { key: "colorPrimary", column: "color_primary", label: "Primary colour", kind: "color" },
  { key: "colorAccent", column: "color_accent", label: "Accent colour", kind: "color" },
  { key: "colorSecondary", column: "color_secondary", label: "Second accent colour", kind: "color" },
  { key: "colorNavy", column: "color_navy", label: "Dark colour", kind: "color" },
];

export type BrandingInput = Partial<Record<BrandingField, string | null>>;

/** The database columns to write, or the first problem. Fields left out (undefined) are not changed. */
export function brandingUpdate(input: BrandingInput): { ok: true; columns: Record<string, string | null> } | { ok: false; message: string } {
  const columns: Record<string, string | null> = {};
  for (const f of BRANDING_FIELDS) {
    const raw = input[f.key];
    if (raw === undefined) continue;
    if (raw !== null && typeof raw !== "string") return { ok: false, message: `${f.label}: must be text.` };
    const value = (raw ?? "").replace(/\s+/g, " ").trim();
    if (!value) {
      columns[f.column] = null;
      continue;
    }
    if (f.max && value.length > f.max) return { ok: false, message: `${f.label}: at most ${f.max} characters.` };
    if (/[<>]/.test(value)) return { ok: false, message: `${f.label}: can't contain < or >.` };
    if (f.kind === "email" && !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(value)) return { ok: false, message: `${f.label}: enter an email address.` };
    if (f.kind === "color" && !/^#[0-9a-fA-F]{6}$/.test(value)) return { ok: false, message: `${f.label}: use a hex colour such as #1A2B3C.` };
    columns[f.column] = f.kind === "color" ? value.toLowerCase() : value;
  }
  return { ok: true, columns };
}
