import { NextRequest, NextResponse } from "next/server";
import { buildAuthEmails, verifyHookSignature, type EmailHookPayload } from "@/lib/auth/emailHook";
import { getSupabaseUrl } from "@/lib/db/env";
import { sendPlatformEmail } from "@/modules/operations/service";

/**
 * Supabase Auth's Send Email Hook: sign-up, password-reset, invite and
 * email-change emails, sent through WonderID's mail server (Platform admin ›
 * Email). Sessionless by design; authenticated by the Standard Webhooks
 * signature with SEND_EMAIL_HOOK_SECRET. Supabase turns an error answer
 * into a failed sign-up or reset, which the page shows, so nothing reports
 * an email as sent when it was not (§17.5). Never logs the token or link.
 */
function refuse(status: number, message: string) {
  return NextResponse.json({ error: { http_code: status, message } }, { status });
}

export async function POST(request: NextRequest) {
  const secret = process.env.SEND_EMAIL_HOOK_SECRET ?? "";
  if (!secret) return refuse(503, "The email hook is not set up.");

  const raw = await request.text();
  if (!verifyHookSignature(raw, request.headers, secret)) return refuse(401, "Invalid signature.");

  let payload: EmailHookPayload;
  try {
    payload = JSON.parse(raw) as EmailHookPayload;
  } catch {
    return refuse(400, "Invalid payload.");
  }
  const type = payload?.email_data?.email_action_type;
  const emails = payload?.user && type ? buildAuthEmails(payload, getSupabaseUrl()) : null;
  if (!emails) return refuse(400, "Unsupported email type.");

  for (const email of emails) {
    const sent = await sendPlatformEmail(email);
    if (!sent.ok) {
      console.warn("auth email not sent", { type, reason: sent.reason });
      return refuse(sent.reason === "not_configured" ? 503 : 502, "We couldn't send the email just now. Please try again later.");
    }
  }
  return NextResponse.json({});
}
