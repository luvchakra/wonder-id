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
