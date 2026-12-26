/**
 * ID-55 — where a new member came from (WonderApps member-source spec v1).
 * Pure rules, shared by the browser (which decides on the first page of a
 * visit) and the server (which accepts only values that pass them). No
 * person, address or id is ever part of a value.
 */

export const MEMBER_SOURCES = ["google", "search", "ai", "youtube", "instagram", "facebook", "linkedin", "whatsapp", "x", "reddit", "email", "wonderapps", "share", "other", "direct"] as const;
export type MemberSourceCode = (typeof MEMBER_SOURCES)[number];

/** WonderID's public pages: the only values `landing` takes, besides `other`. */
export const LANDING_PAGES = ["/", "/welcome", "/careers", "/terms", "/privacy", "/sign-up", "/sign-in", "/install"] as const;

export type MemberSource = { source: MemberSourceCode; medium: string; campaign: string; landing: string };

/** Lower case, a-z 0-9 and "-", at most 40 characters. */
const TAG = /^[a-z0-9-]{1,40}$/;
export const validTag = (v: unknown): v is string => typeof v === "string" && TAG.test(v);

/** Tags other places add for themselves, counted as ours. */
const TAG_ALIASES: Record<string, MemberSourceCode> = { ig: "instagram", fb: "facebook" };

const SITES: [RegExp, MemberSourceCode][] = [
  [/(^|\.)(chatgpt|openai|claude|perplexity|copilot\.microsoft|gemini\.google)\./, "ai"],
  [/^mail\.|android\.gm$|(^|\.)outlook\./, "email"],
  [/(^|\.)google\.|googlequicksearchbox/, "google"],
  [/(^|\.)(bing|duckduckgo|yahoo|ecosia|yandex|baidu)\.|^search\.brave\./, "search"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "youtube"],
  [/(^|\.)instagram\.com$/, "instagram"],
  [/(^|\.)(facebook\.com|fb\.com)$/, "facebook"],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, "linkedin"],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, "whatsapp"],
  [/(^|\.)(twitter\.com|x\.com|t\.co)$/, "x"],
  [/(^|\.)reddit\.com$/, "reddit"],
  [/(^|\.)wonderapps\.biz$/, "wonderapps"], // after the app's own address is ruled out
];

/** Sign-in, payment and robot-check pages: never a source. */
const IGNORED_REFERRERS = /^accounts\.google\.com$|(^|\.)supabase\.co$|^login\.microsoftonline\.com$|^login\.live\.com$|^appleid\.apple\.com$|^(checkout|billing)\.stripe\.com$|(^|\.)razorpay\.com$|^rzp\.io$|^challenges\.cloudflare\.com$/;

/** WonderID's own addresses: the main one, every organization's, and the page's own host. */
export function isOwnHost(host: string, pageHost: string): boolean {
  return host === pageHost || host === "id.wonderapps.biz" || host.endsWith(".id.wonderapps.biz") || host === "localhost" || host === "127.0.0.1";
}

export function siteSource(host: string): MemberSourceCode {
  for (const [re, code] of SITES) if (re.test(host)) return code;
  return "other";
}

export function landingFor(pathname: string): string {
  return (LANDING_PAGES as readonly string[]).includes(pathname) ? pathname : "other";
}

export const isPublicLanding = (pathname: string) => landingFor(pathname) !== "other";

/** Decided on the first page of a visit: a valid utm_source, else the referring site, else direct. */
export function decideMemberSource(input: { search: string; referrer: string; pathname: string; pageHost: string }): MemberSource {
  const params = new URLSearchParams(input.search);
  const tag = (k: string) => {
    const v = params.get(k);
    return validTag(v) ? v : "";
  };
  const landing = landingFor(input.pathname);
  const utmSource = tag("utm_source");
  if (utmSource) {
    const known = TAG_ALIASES[utmSource] ?? ((MEMBER_SOURCES as readonly string[]).includes(utmSource) ? (utmSource as MemberSourceCode) : "other");
    // Instagram's own "link in bio" tag is our profile link.
    if (params.get("utm_content") === "link_in_bio") return { source: known, medium: "profile", campaign: "bio", landing };
    return { source: known, medium: tag("utm_medium"), campaign: tag("utm_campaign"), landing };
  }
  let host = "";
  try {
    host = input.referrer ? new URL(input.referrer).hostname.toLowerCase() : "";
  } catch {
    host = "";
  }
  const source: MemberSourceCode = !host || isOwnHost(host, input.pageHost) || IGNORED_REFERRERS.test(host) ? "direct" : siteSource(host);
  // Spec v1.5: wonderapps.biz itself links here untagged, as an advert; the other apps are plain `wonderapps`.
  if (source === "wonderapps" && (host === "wonderapps.biz" || host === "www.wonderapps.biz")) return { source, medium: "ad", campaign: "", landing };
  return { source, medium: "", campaign: "", landing };
}

/**
 * The server's check of what a browser sent: a known source, tags that fit
 * the rules (anything else is saved empty), a landing from the list. Never
 * trusts anything beyond that.
 */
export function parseMemberSource(raw: unknown): MemberSource | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.source !== "string" || !(MEMBER_SOURCES as readonly string[]).includes(r.source)) return null;
  const landing = typeof r.landing === "string" && (r.landing === "other" || (LANDING_PAGES as readonly string[]).includes(r.landing)) ? r.landing : "";
  return { source: r.source as MemberSourceCode, medium: validTag(r.medium) ? r.medium : "", campaign: validTag(r.campaign) ? r.campaign : "", landing };
}
