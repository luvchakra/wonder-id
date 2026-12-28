"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformAdmin } from "@/lib/rbac/requirePlatformAdmin";
import { getSessionUser } from "@/lib/tenant/session";
import { writePlatformAudit } from "@/modules/platform-admin/service";
import { sendTestAlert, checkSmtpSettings, smtpTestRecipient, getPlatformSmtpSettings, removePlatformSmtpSettings, savePlatformSmtpSettings, sendPlatformSmtpTest } from "@/modules/operations/service";
import type { SmtpFormState } from "./smtp";

/**
 * WonderID's own mail server in the vendor console (owner request,
 * 2026-12-24): Platform admin › Email. Platform administrators only. The
 * password is stored encrypted and never sent back to the browser; every
 * change is in the platform audit log.
 */

const PATH = "/platform-admin/email";

export async function savePlatformSmtpAction(_prev: SmtpFormState, formData: FormData): Promise<SmtpFormState> {
  const { userId } = await requirePlatformAdmin();
  const existing = await getPlatformSmtpSettings().catch(() => null);
  const form = Object.fromEntries(["host", "port", "security", "username", "password", "fromEmail", "fromName"].map((k) => [k, formData.get(k)?.toString()]));
  const checked = checkSmtpSettings(form, existing?.source === "console" && existing.hasPassword);
  if (!checked.ok) return { ok: false, message: "Check the highlighted fields.", errors: checked.errors };
  try {
    await savePlatformSmtpSettings(userId, checked.value);
  } catch {
    return { ok: false, message: "The settings couldn't be saved. Try again." };
  }
  revalidatePath(PATH);
  return { ok: true, message: "Saved. Send a test e-mail to check the settings." };
}

export async function testPlatformSmtpAction(_prev: SmtpFormState, formData: FormData): Promise<SmtpFormState> {
  const { userId } = await requirePlatformAdmin();
  const user = await getSessionUser();
  const to = smtpTestRecipient(formData.get("to")?.toString(), user?.email ?? null);
  if (!to.ok) return { ok: false, message: to.message };
  const result = await sendPlatformSmtpTest(userId, to.address);
  revalidatePath(PATH);
  return result.ok ? { ok: true, message: `Test e-mail sent to ${to.address}. Check that it arrived.` } : { ok: false, message: `The test failed: ${result.error}` };
}

export async function removePlatformSmtpAction(): Promise<SmtpFormState> {
  const { userId } = await requirePlatformAdmin();
  try {
    await removePlatformSmtpSettings(userId);
  } catch {
    return { ok: false, message: "The server couldn't be removed. Try again." };
  }
  revalidatePath(PATH);
  return { ok: true, message: "Removed." };
}

/** Sends one test of the job-failure alert, through the portal's recipients and this mail server. */
export async function sendTestAlertAction(): Promise<SmtpFormState> {
  const { userId } = await requirePlatformAdmin();
  const result = await sendTestAlert();
  await writePlatformAudit({ actorId: userId, action: "platform_alert.tested", result: result.ok ? "success" : "failure", newValue: result.ok ? { recipients: result.to.length } : { reason: result.reason } });
  if (result.ok) return { ok: true, message: `Test alert sent to ${result.to.join(", ")}. Check that it arrived.` };
  const why = { not_configured: "Save a mail server first.", no_recipient: "No one is set to receive alerts.", failed: "The mail server refused it. Send a test e-mail to see why." }[result.reason];
  return { ok: false, message: `The test alert wasn't sent. ${why}` };
}
