import { wonderIdBrand } from "@/modules/ui/brand";
import { withBrandName, type Brand } from "@/modules/ui/brandResolve";

/**
 * E-mails in the brand set in Platform Admin › Branding (2026-12-25).
 * Pure. Every e-mail's copy is written with the built-in name ("WonderID")
 * and stays plain text (the owner's no-"Show images" rule, so no logo
 * picture): the configured product name replaces it here, the one place
 * every e-mail passes through.
 */
export function brandEmail<T extends { subject: string; text: string }>(message: T, brand: Pick<Brand, "name" | "tagline">): T {
  const text = withBrandName(message.text, brand);
  return {
    ...message,
    subject: withBrandName(message.subject, brand),
    text: brand.tagline === wonderIdBrand.tagline ? text : text.split(wonderIdBrand.tagline).join(brand.tagline),
  };
}

/**
 * The From header with the configured sender name, for WonderID's own
 * mail (not an organization's mail server, whose sender is theirs). The
 * address never changes; a header-breaking character in the name is
 * dropped.
 */
export function brandedFrom(from: string, senderName: string | null): string {
  const name = senderName?.replace(/["\\\r\n<>]/g, "").trim();
  if (!name) return from;
  const address = /<([^<>\s]+@[^<>\s]+)>\s*$/.exec(from)?.[1] ?? (/^[^\s<>"]+@[^\s<>"]+$/.test(from.trim()) ? from.trim() : null);
  return address ? `"${name}" <${address}>` : from;
}

/** The logo carried inside an e-mail: its bytes go as an inline attachment, referenced by `cid:`. */
export type EmailLogo = { content: Buffer; contentType: string; width: number; height: number };

export const EMAIL_LOGO_CID = "brand-logo";
const LOGO_HEIGHT = 32;

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The HTML part (owner decision 2026-12-26, ID-33: the logo in e-mails).
 * The plain text, escaped, line breaks kept and links clickable, under the
 * logo. Nothing is loaded from the web: the logo is an inline attachment
 * (`cid:`), so Gmail never asks "Show images", and there are no remote
 * fonts, styles or tracking pixels.
 */
export function brandedHtml(text: string, brand: Pick<Brand, "name" | "colors">, logo: EmailLogo | null): string {
  const body = escapeHtml(text)
    .replace(/\bhttps:\/\/[^\s<>"']+/g, (u) => `<a href="${u}" style="color:${brand.colors.blue}">${u}</a>`)
    .replace(/\n/g, "<br>\n");
  const width = logo ? Math.max(1, Math.round((logo.width / logo.height) * LOGO_HEIGHT)) : 0;
  const header = logo
    ? `<p style="margin:0 0 24px"><img src="cid:${EMAIL_LOGO_CID}" alt="${escapeHtml(brand.name)}" width="${width}" height="${LOGO_HEIGHT}" style="display:block;border:0;height:${LOGO_HEIGHT}px;width:${width}px"></p>\n`
    : "";
  return `<!DOCTYPE html><html><body style="margin:0;padding:24px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">\n${header}<div>${body}</div>\n</body></html>`;
}
