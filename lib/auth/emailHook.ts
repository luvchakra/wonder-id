import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Supabase Auth's Send Email Hook (owner request 2026-12-24: "smtp config
 * should be in platform admin page"). Instead of its own mailer, Supabase
 * Auth posts each sign-up, password-reset, invite, magic-link and
 * email-change email here, and WonderID sends it through the mail server
 * saved under Platform admin › Email. One place to enter the mailbox.
 *
 * The request is signed per Standard Webhooks (https://www.standardwebhooks.com):
 * HMAC-SHA256 over `${webhook-id}.${webhook-timestamp}.${raw body}`, keyed
 * with the base64 secret after `v1,whsec_`. Checked on the raw body, in
 * constant time, within five minutes (§17.6, §18.5).
 */

const TOLERANCE_SECONDS = 5 * 60;

export type HookHeaders = { get(name: string): string | null };

export function verifyHookSignature(rawBody: string, headers: HookHeaders, secret: string, nowMs = Date.now()): boolean {
  const id = headers.get("webhook-id");
  const timestamp = headers.get("webhook-timestamp");
  const signatures = headers.get("webhook-signature");
  if (!id || !timestamp || !signatures || !secret) return false;
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(nowMs / 1000 - ts) > TOLERANCE_SECONDS) return false;

  // Several secrets may be configured, separated by "|", to rotate without downtime.
  for (const one of secret.split("|")) {
    const key = Buffer.from(one.trim().replace(/^v1,/, "").replace(/^whsec_/, ""), "base64");
    if (key.length === 0) continue;
    const want = createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest();
    for (const part of signatures.split(" ")) {
      const [version, value] = part.split(",", 2);
      if (version !== "v1" || !value) continue;
      const got = Buffer.from(value, "base64");
      if (got.length === want.length && timingSafeEqual(got, want)) return true;
    }
  }
  return false;
}

export type EmailHookPayload = {
  user: { id?: string; email?: string | null; new_email?: string | null };
  email_data: {
    token?: string;
    token_hash?: string;
    redirect_to?: string;
    email_action_type: string;
    site_url?: string;
    token_new?: string;
    token_hash_new?: string;
  };
};

export type AuthEmail = { to: string; subject: string; text: string; action?: { label: string; url: string } };

const FOOTER = "\n\nIf you didn't ask for this, you can ignore this email.\n\nWonderID";

const NOTIFICATIONS: Record<string, string> = {
  password_changed_notification: "The password for your WonderID account was changed.",
  email_changed_notification: "The email address on your WonderID account was changed.",
  phone_changed_notification: "The phone number on your WonderID account was changed.",
  identity_linked_notification: "A new sign-in method was linked to your WonderID account.",
  identity_unlinked_notification: "A sign-in method was removed from your WonderID account.",
  mfa_factor_enrolled_notification: "A new two-step verification method was added to your WonderID account.",
  mfa_factor_unenrolled_notification: "A two-step verification method was removed from your WonderID account.",
};

/**
 * The link in the email. With a redirect address (always WonderID's own
 * /auth/callback, which Supabase checked against its allow list before
 * calling the hook), the link goes straight there with the token hash, and
 * the callback verifies it on the server, so it works on any device, not
 * only in the browser that asked (26 Dec 2026: Supabase's own verify link
 * gave a session only to that browser, and elsewhere landed on the sign-in
 * page with nothing signed in). Without one, Supabase's verify address.
 */
function verifyLink(supabaseUrl: string, tokenHash: string, type: string, redirectTo?: string): string {
  // A magic link stays on Supabase's address: /auth/callback takes a magic-link token only as the main-address hand-off.
  if (redirectTo && type !== "magiclink") {
    try {
      const target = new URL(redirectTo);
      if (target.protocol === "https:" || target.hostname === "localhost") {
        target.searchParams.set("token_hash", tokenHash);
        target.searchParams.set("type", type);
        return target.toString();
      }
    } catch {
      // Not a URL: fall back to Supabase's own link.
    }
  }
  const url = new URL("/auth/v1/verify", supabaseUrl);
  url.searchParams.set("token", tokenHash);
  url.searchParams.set("type", type);
  if (redirectTo) url.searchParams.set("redirect_to", redirectTo);
  return url.toString();
}

/** No code line: WonderID has no page to type one into (checked 26 Dec 2026), so the link is the only way. */
function linkEmail(to: string, subject: string, intro: string, link: string, label: string): AuthEmail {
  return { to, subject, text: `${intro}\n\n${link}${FOOTER}`, action: { label, url: link } };
}

/**
 * HUB-35 (26 Dec 2026): Gmail groups emails with the same subject and opened
 * a repeated sign-up or reset email as an empty "•••", hiding the button. So
 * every repeatable account email names the product and carries the time it
 * was sent, down to the second: no two share a subject.
 */
export function stampedSubject(subject: string, now: Date): string {
  const day = now.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const time = now.toISOString().slice(11, 19);
  return `${subject} · ${day}, ${time} UTC`;
}

/**
 * The emails one hook call asks for. Returns null for an action type this
 * code does not know, so the route refuses it rather than report a send
 * that never happened (§17.5).
 */
export function buildAuthEmails(payload: EmailHookPayload, supabaseUrl: string, now: Date = new Date()): AuthEmail[] | null {
  const { user, email_data: d } = payload;
  const st = (subject: string) => stampedSubject(subject, now);
  const type = d.email_action_type;
  const to = user.email ?? "";
  const link = (hash: string | undefined, linkType = type) => verifyLink(supabaseUrl, hash ?? "", linkType, d.redirect_to);

  switch (type) {
    case "signup":
      return [linkEmail(to, st("Confirm your WonderID email address"), "Open this link to confirm your email address and finish creating your WonderID account:", link(d.token_hash), "Confirm email address")];
    case "recovery":
      return [linkEmail(to, st("Reset your WonderID password"), "Open this link to set a new password for your WonderID account. It works once, for one hour:", link(d.token_hash), "Set a new password")];
    case "invite":
      return [linkEmail(to, st("You've been invited to WonderID"), "You've been invited to WonderID. Open this link to accept and set up your account:", link(d.token_hash), "Accept invitation")];
    case "magiclink":
      return [linkEmail(to, st("Your WonderID sign-in link"), "Open this link to sign in to WonderID:", link(d.token_hash), "Sign in")];
    case "email":
      return [{ to, subject: st("Your WonderID sign-in code"), text: `Your sign-in code is ${d.token ?? ""}.${FOOTER}` }];
    case "reauthentication":
      return [{ to, subject: st("Your WonderID verification code"), text: `Your verification code is ${d.token ?? ""}.${FOOTER}` }];
    case "email_change": {
      // Supabase's field names are reversed for backward compatibility:
      // token_hash_new goes with the CURRENT address, token_hash with the NEW one.
      const emails: AuthEmail[] = [];
      const newAddress = user.new_email ?? "";
      if (d.token_hash_new && to) {
        emails.push(linkEmail(to, st("Confirm your WonderID email change"), `Open this link to confirm changing your WonderID email address to ${newAddress}:`, link(d.token_hash_new), "Confirm email change"));
      }
      if (d.token_hash && newAddress) {
        emails.push(linkEmail(newAddress, st("Confirm your new WonderID email address"), "Open this link to confirm this as your WonderID email address:", link(d.token_hash), "Confirm new address"));
      }
      return emails.length ? emails : null;
    }
    default:
      if (type in NOTIFICATIONS) {
        return [{ to, subject: st("A change to your WonderID account"), text: `${NOTIFICATIONS[type]}\n\nIf this wasn't you, contact your administrator straight away.\n\nWonderID` }];
      }
      return null;
  }
}
