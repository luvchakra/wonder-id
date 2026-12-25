"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { requirePlatformAdmin } from "@/lib/rbac/requirePlatformAdmin";
import { disableTurnstile, enableTurnstile, getTurnstileSettings, saveTurnstileKeys } from "@/lib/security/turnstile";

/**
 * The sign-up robot check in the vendor console (owner request, 2026-12-25):
 * Platform admin › Robot check. Platform administrators only. The secret key
 * is stored encrypted and never sent back; every change is in the platform
 * audit log. Saving leaves the check off until a real token is confirmed.
 */

export type TurnstileFormState = { ok: boolean | null; message: string | null };

const PATH = "/platform-admin/robot-check";
const KEY_PATTERN = /^[A-Za-z0-9_-]{8,200}$/;

export async function saveTurnstileAction(_prev: TurnstileFormState, formData: FormData): Promise<TurnstileFormState> {
  const { userId } = await requirePlatformAdmin();
  const siteKey = formData.get("siteKey")?.toString().trim() ?? "";
  const secret = formData.get("secretKey")?.toString().trim() ?? "";
  if (!KEY_PATTERN.test(siteKey)) return { ok: false, message: "Enter the site key from Cloudflare Turnstile." };
  const existing = await getTurnstileSettings().catch(() => null);
  if (!secret && existing?.source !== "console") return { ok: false, message: "Enter the secret key from Cloudflare Turnstile." };
  if (secret && !KEY_PATTERN.test(secret)) return { ok: false, message: "That secret key doesn't look right. Copy it again from Cloudflare." };
  try {
    await saveTurnstileKeys(userId, siteKey, secret || null);
  } catch {
    return { ok: false, message: "The keys couldn't be saved. Try again." };
  }
  revalidatePath(PATH);
  return { ok: true, message: "Saved. The robot check is off until you complete the check below and turn it on." };
}

export async function enableTurnstileAction(token: string | null): Promise<TurnstileFormState> {
  const { userId } = await requirePlatformAdmin();
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim();
  let ok = false;
  try {
    ok = await enableTurnstile(userId, token ?? undefined, ip);
  } catch {
    return { ok: false, message: "The check couldn't be saved. Try again." };
  }
  revalidatePath(PATH);
  return ok
    ? { ok: true, message: "The keys work. The sign-up form now asks for the robot check." }
    : { ok: false, message: "Cloudflare didn't confirm the check, so the robot check stays off. Check that both keys come from the same Turnstile widget and that its hostname is this site." };
}

export async function disableTurnstileAction(): Promise<TurnstileFormState> {
  const { userId } = await requirePlatformAdmin();
  try {
    await disableTurnstile(userId);
  } catch {
    return { ok: false, message: "The robot check couldn't be turned off. Try again." };
  }
  revalidatePath(PATH);
  return { ok: true, message: "Turned off. Sign-up no longer asks for the robot check." };
}
