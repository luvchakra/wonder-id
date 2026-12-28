"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { requirePlatformAdmin } from "@/lib/rbac/requirePlatformAdmin";
import { saveAccessGate } from "@/lib/auth/accessGate";
import { removeFromWaitlist } from "@/lib/auth/waitlist";
import { createPilotInvite, disablePilotInvite } from "@/lib/auth/pilotInvites";
import { normalizeWaitlistEmail } from "@/lib/auth/waitlistRules";
import { writePlatformAudit } from "@/modules/platform-admin/auditLog";

/**
 * Platform admin › Sign-up and sign-in (owner request, 28 Dec 2026): the two
 * "Coming soon" switches. Platform administrators only (two-step session);
 * every save is in the platform audit log.
 */
const PAGE = "/platform-admin/sign-in-access";

export type AccessFormState = { ok: boolean | null; message: string | null };

export async function saveAccessGateAction(_prev: AccessFormState, formData: FormData): Promise<AccessFormState> {
  const { userId } = await requirePlatformAdmin();
  const signUpOpen = formData.get("signUpOpen") === "on";
  const signInOpen = formData.get("signInOpen") === "on";
  try {
    await saveAccessGate(userId, { signUpOpen, signInOpen });
  } catch {
    return { ok: false, message: "The switches couldn't be saved. Try again." };
  }
  // The landing, careers and legal pages are cached; their "Get started" buttons follow the switch.
  revalidatePath("/", "layout");
  return { ok: true, message: `Saved. Sign-up: ${signUpOpen ? "open" : "Coming soon"}. Sign-in: ${signInOpen ? "open" : "Coming soon, platform administrators only"}.` };
}

/** Takes one address off the waitlist (someone asked by email). Platform administrators only, audited. */
export async function removeWaitlistEntryAction(formData: FormData): Promise<void> {
  const { userId } = await requirePlatformAdmin();
  const email = normalizeWaitlistEmail(formData.get("email"));
  if (!email) return;
  let ok = true;
  try {
    await removeFromWaitlist(email);
  } catch {
    ok = false;
  }
  // The address itself stays out of the audit record.
  await writePlatformAudit({ actorId: userId, action: "platform_waitlist.entry_removed", result: ok ? "success" : "failure" });
  revalidatePath(PAGE);
}

export type PilotInviteFormState = { ok: boolean | null; message: string | null; link: string | null };

/** Makes a pilot invitation link; the link is shown once (owner, 28 Dec 2026). */
export async function createPilotInviteAction(_prev: PilotInviteFormState, formData: FormData): Promise<PilotInviteFormState> {
  const { userId } = await requirePlatformAdmin();
  const label = formData.get("label")?.toString().trim() ?? "";
  if (!label || label.length > 80) return { ok: false, message: "Give the link a name, up to 80 characters, so you know who it's for.", link: null };
  const usesRaw = formData.get("maxUses")?.toString().trim() ?? "";
  const maxUses = usesRaw === "" ? null : Number(usesRaw);
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10000)) return { ok: false, message: "Uses must be a whole number from 1 to 10000, or blank for no limit.", link: null };
  const endsRaw = formData.get("endsOn")?.toString().trim() ?? "";
  let expiresAt: string | null = null;
  if (endsRaw) {
    // The end of that day in India (IST), so "ends on 31 Jan" includes 31 Jan.
    const at = Date.parse(`${endsRaw}T23:59:59+05:30`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endsRaw) || !Number.isFinite(at) || at <= Date.now()) return { ok: false, message: "The end date must be today or later.", link: null };
    expiresAt = new Date(at).toISOString();
  }
  let token: string;
  try {
    token = await createPilotInvite(userId, { label, maxUses, expiresAt });
  } catch {
    return { ok: false, message: "The link couldn't be made. Try again.", link: null };
  }
  const h = await headers();
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0].trim();
  const proto = h.get("x-forwarded-proto")?.split(",")[0].trim() === "http" ? "http" : "https";
  revalidatePath(PAGE);
  return { ok: true, message: "Copy this link now. It won't be shown again.", link: `${proto}://${host}/sign-up/pilot/${token}` };
}

/** Switches a pilot invitation link off for good. */
export async function disablePilotInviteAction(formData: FormData): Promise<void> {
  const { userId } = await requirePlatformAdmin();
  const id = formData.get("id")?.toString() ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  await disablePilotInvite(userId, id).catch(() => undefined);
  revalidatePath(PAGE);
}
