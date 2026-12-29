import "server-only";

import { safeErrorMessage } from "@/lib/security/redact";
import { CUSTOMER_TICKETS_TIMEOUT_MS, CUSTOMER_TICKETS_URL } from "@/lib/feedback/rules";

/**
 * The WonderApps portal's Emails menu (owner request 2026-12-27): the owner
 * sees every kind of email WonderID sends him and can change where it goes.
 *
 * Only emails to the owner as platform administrator ask the portal for their
 * recipients: the crash and job-failure alerts. Emails to an account's own
 * address, or to an organization's members, never do; they are listed as
 * "fixed". The portal only changes where an alert is delivered, never who is a
 * platform administrator: that stays the platform_admins table.
 *
 * Fixed host, 4-second timeout, no retry (§18.5). Without PORTAL_EMAIL_KEY, or
 * when the portal fails or answers badly, WonderID's own recipients are used.
 * Never throws.
 */
export const PORTAL_EMAILS_URL = "https://wonderapps.biz/api/app-emails";
export const PORTAL_TIMEOUT_MS = 4_000;

export type PortalEmailId = "crash-alert" | "job-failure";

type CatalogueEntry = {
  id: string;
  category: "tickets" | "accounts" | "reports" | "alerts" | "messages" | "signin" | "copies";
  name: string;
  subject: string;
  about: string;
  often: string;
  fixed?: string;
};

/** Every kind of email WonderID sends. Rows with `fixed` never ask the portal. */
export const EMAIL_CATALOGUE: CatalogueEntry[] = [
  {
    id: "crash-alert",
    category: "alerts",
    name: "Crash alert",
    subject: "WonderID error: <error type> on <page>",
    about: "A page or API call crashed in production; carries no customer data.",
    often: "Once per distinct crash per day",
  },
  {
    id: "job-failure",
    category: "alerts",
    name: "Scheduled job failed",
    subject: "WonderID job failed: <job>",
    about: "A nightly or hourly job finished with failures; counts only, no customer data.",
    often: "Once per job per day while it keeps failing",
  },
  {
    id: "account-emails",
    category: "accounts",
    name: "Account emails",
    subject: "Confirm your email address, Reset your password, Your account has been deleted, …",
    about: "Sign-up confirmation, password reset, sign-in links and codes, email change and account deletion.",
    often: "Each time someone signs up, resets a password or changes their account",
    fixed: "Goes to the address of the account",
  },
  {
    id: "organization-notifications",
    category: "messages",
    name: "Organization notifications",
    subject: "The notification's title, e.g. a critical finding or a review due",
    about: "An organization's findings, reviews, approvals and deadlines, and invitations to join it.",
    often: "As events happen in each organization",
    fixed: "Goes to the members of the organization",
  },
  {
    id: "test-email",
    category: "copies",
    name: "Mail server test",
    subject: "WonderID test e-mail",
    about: "Checks a saved mail server, from Platform admin › Email or an organization's Settings › Email.",
    often: "Only when someone presses Send test",
    fixed: "Goes to the address typed on the form, or the signed-in person's own",
  },
];

function portalKey(): string | null {
  const key = process.env.PORTAL_EMAIL_KEY?.trim();
  return key ? key : null;
}

async function postToPortal(key: string, body: unknown): Promise<unknown> {
  const response = await fetch(PORTAL_EMAILS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(PORTAL_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`portal answered ${response.status}`);
  return response.json();
}

const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

/**
 * Where to send one alert. Asks the portal (each call counts one email there);
 * an empty answer means the owner switched it off. Falls back to `fallback()`
 * (WonderID's own recipients) without a key, on an error, a timeout or a
 * malformed answer.
 */
export async function portalRecipients(id: PortalEmailId, fallback: () => Promise<string[]>): Promise<string[]> {
  const key = portalKey();
  if (!key) return fallback();
  try {
    const answer = (await postToPortal(key, { send: id })) as { ok?: unknown; to?: unknown } | null;
    const to = answer?.ok === true && Array.isArray(answer.to) ? answer.to : null;
    if (to && to.every((a) => typeof a === "string" && EMAIL.test(a.trim()))) {
      return [...new Set((to as string[]).map((a) => a.trim()))].slice(0, 20);
    }
    console.error("portal recipients unusable; using WonderID's own", { id });
  } catch (err) {
    console.error("portal recipients unavailable; using WonderID's own", { id, err: safeErrorMessage(err) });
  }
  return fallback();
}

/**
 * Publishes the catalogue, with each alert's present recipients as the
 * portal's starting value (the daily job). Returns whether it was accepted.
 */
export async function publishEmailCatalogue(currentAlertRecipients: () => Promise<string[]>): Promise<"published" | "not_configured" | "failed"> {
  const key = portalKey();
  if (!key) return "not_configured";
  try {
    const to = await currentAlertRecipients();
    const emails = EMAIL_CATALOGUE.map((e) => (e.fixed ? e : { ...e, to }));
    await postToPortal(key, { emails });
    return "published";
  } catch (err) {
    console.error("email catalogue not published", { err: safeErrorMessage(err) });
    return "failed";
  }
}

/**
 * Customer tickets (owner request 2026-12-29; WonderApps spec v1): hands one
 * Feedback / complaints message, or a "forget", to the same portal with the
 * same key. Fixed host, 8-second timeout, no retry here: lib/feedback/handover.ts
 * tries again from the daily job. Returns the status and body; a timeout or
 * network failure is status 0. Never throws, and never logs the body.
 */
export async function postCustomerTicket(body: unknown): Promise<{ status: number; json: unknown }> {
  const key = portalKey();
  if (!key) return { status: 0, json: null };
  try {
    const response = await fetch(CUSTOMER_TICKETS_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(CUSTOMER_TICKETS_TIMEOUT_MS),
      cache: "no-store",
    });
    const json = await response.json().catch(() => null);
    return { status: response.status, json };
  } catch (err) {
    console.error("customer ticket: portal unreachable", { err: safeErrorMessage(err) });
    return { status: 0, json: null };
  }
}
