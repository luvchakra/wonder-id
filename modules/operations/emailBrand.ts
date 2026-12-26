import { wonderIdBrand } from "@/modules/ui/brand";
import { withBrandName, type Brand } from "@/modules/ui/brandResolve";

/**
 * E-mails in the brand set in Platform Admin › Branding (2026-12-25).
 * Pure. Every e-mail's copy is written with the built-in name ("WonderID")
 * and stays plain text (the owner's no-"Show images" rule, so no logo
 * picture): the configured product name replaces it here, the one place
 * every e-mail passes through.
 */
export function brandEmail<T extends { subject: string; text: string }>(message: T, brand: Pick<Brand, "name" | "tagline"> & Partial<Pick<Brand, "supportEmail">>): T {
  // `{{support_email}}` names the support address from Branding (account emails, 2026-12-26).
  const withSupport = message.text.includes("{{support_email}}")
    ? brand.supportEmail
      ? message.text.split("{{support_email}}").join(brand.supportEmail)
      : message.text.split(" at {{support_email}}").join("").split("{{support_email}}").join("")
    : message.text;
  const text = withBrandName(withSupport, brand);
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

/** The one link an e-mail asks the reader to open, shown as a button in the HTML part. */
export type EmailAction = { label: string; url: string };

const linkStyle = (color: string) => `color:${color};word-break:break-all;overflow-wrap:anywhere`;

/**
 * The HTML part (owner decision 2026-12-26, ID-33: the logo in e-mails).
 * The plain text, escaped, line breaks kept and links clickable, under the
 * logo, in a column no wider than 560px. With an `action`, the line that is
 * only its link becomes a button, with the link itself underneath in small
 * type for mail apps that hide buttons. Long links wrap instead of
 * widening the message on a phone (checked 26 Dec 2026). Nothing is loaded
 * from the web: the logo is an inline attachment (`cid:`), so Gmail never
 * asks "Show images", and there are no remote fonts, styles or tracking
 * pixels.
 */
export function brandedHtml(text: string, brand: Pick<Brand, "name" | "colors">, logo: EmailLogo | null, action?: EmailAction | null): string {
  const color = brand.colors.blue;
  const actionUrl = action && /^https:\/\//.test(action.url) ? action.url : null;
  const lines = text.split("\n").map((line) => {
    if (actionUrl && line.trim() === actionUrl) {
      const href = escapeHtml(actionUrl);
      return (
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 12px"><tr><td bgcolor="${color}" style="border-radius:6px">` +
        `<a href="${href}" style="display:inline-block;padding:12px 22px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:6px;border:1px solid ${color}">${escapeHtml(action!.label)}</a></td></tr></table>` +
        `<span style="font-size:12px;color:#6b7280">If the button doesn't work, open this link: <a href="${href}" style="${linkStyle(color)}">${href}</a></span>`
      );
    }
    return escapeHtml(line).replace(/\bhttps:\/\/[^\s<>"']+/g, (u) => `<a href="${u}" style="${linkStyle(color)}">${u}</a>`);
  });
  const body = lines.join("<br>\n");
  const width = logo ? Math.max(1, Math.round((logo.width / logo.height) * LOGO_HEIGHT)) : 0;
  const header = logo
    ? `<p style="margin:0 0 24px"><img src="cid:${EMAIL_LOGO_CID}" alt="${escapeHtml(brand.name)}" width="${width}" height="${LOGO_HEIGHT}" style="display:block;border:0;height:${LOGO_HEIGHT}px;width:${width}px"></p>\n`
    : "";
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:24px 16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">\n<div style="max-width:560px;margin:0 auto">\n${header}<div>${body}</div>\n</div>\n</body></html>`;
}
