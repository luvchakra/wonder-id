import { NextRequest, NextResponse, after } from "next/server";
import { buildAuthEmails, verifyHookSignature, type EmailHookPayload } from "@/lib/auth/emailHook";
import { getSupabaseUrl } from "@/lib/db/env";
import { sendPlatformEmail } from "@/modules/operations/service";
import { writePlatformAudit } from "@/modules/platform-admin/service";

/**
 * Supabase Auth's Send Email Hook: sign-up, password-reset, invite and
 * email-change emails, sent through WonderID's mail server (Platform admin ›
 * Email). Sessionless by design; authenticated by the Standard Webhooks
 * signature with SEND_EMAIL_HOOK_SECRET. Supabase turns an error answer
 * into a failed sign-up or reset, which the page shows, so nothing reports
 * an email as sent when it was not (§17.5). Never logs the token or link.
 *
 * Supabase waits at most 5 seconds for an answer, counted from its call, so
 * a cold start (measured up to about 2.5 s on 26 Dec) counts too. The route
 * waits SEND_BUDGET_MS for the real result, enough to report a missing mail
 * server or a quick refusal; if the send is still running then, it answers
 * 200 (accepted) and lets the send finish in after(), logging a late failure.
 * Worst case: cold start + settings read + 1 s, about 4 s.
 */
const SEND_BUDGET_MS = 1_000;

type SendResult = Awaited<ReturnType<typeof sendPlatformEmail>>;

/**
 * A failed auth email is recorded in the vendor audit log as well as the
 * runtime log, so a missing sign-up or reset email can be traced later. The
 * actor is the account the email was for; no address or link is stored.
 */
async function recordFailure(userId: string | undefined, type: string, reason: string, late: boolean) {
  console.warn(late ? "auth email not sent (after answering)" : "auth email not sent", { type, reason });
  if (userId) await writePlatformAudit({ actorId: userId, action: "auth_email.not_sent", newValue: { type, reason, late }, result: "failure" });
}

async function sendAll(emails: Parameters<typeof sendPlatformEmail>[0][]): Promise<SendResult> {
  for (const email of emails) {
    const sent = await sendPlatformEmail(email);
    if (!sent.ok) return sent;
  }
  return { ok: true };
}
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

  const sending = sendAll(emails);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const sent = await Promise.race([
    sending,
    new Promise<"pending">((resolve) => {
      timer = setTimeout(() => resolve("pending"), SEND_BUDGET_MS);
    }),
  ]);
  clearTimeout(timer);

  if (sent === "pending") {
    after(async () => {
      const late = await sending;
      if (!late.ok) await recordFailure(payload.user.id, type, late.reason, true);
    });
    return NextResponse.json({});
  }
  if (!sent.ok) {
    await recordFailure(payload.user.id, type, sent.reason, false);
    return refuse(sent.reason === "not_configured" ? 503 : 502, "We couldn't send the email just now. Please try again later.");
  }
  return NextResponse.json({});
}
