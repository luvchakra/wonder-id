"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAnyPermission, requirePermission } from "@/lib/rbac/requirePermission";
import { refOf } from "@/lib/refs/objectRef";
import {
  cancelCheckout,
  checkInCheckout,
  createVaultCredential,
  decideCheckout,
  requestCheckout,
  retireVaultCredential,
  revealCheckout,
  rotateVaultCredential,
} from "@/modules/access-governance/service";

// ACCESS-P0-45 — the vault's server actions. Each checks its permission,
// then the service checks the tenant, the state and four-eyes on every row.
// Only revealCheckoutAction returns a password, to its caller, once.

export type VaultActionState = { status: "idle" } | { status: "saved"; message: string } | { status: "error"; message: string };
export type RevealState = { status: "idle" } | { status: "revealed"; password: string; until: string } | { status: "error"; message: string };

const failed = (err: unknown, fallback: string) => {
  const e = err as { message?: string };
  return { status: "error" as const, message: e?.message || fallback };
};

const id = (formData: FormData, key: string) => String(formData.get(key) ?? "");

async function credentialPath(tenantId: string, credentialId: string) {
  return `/access/vault/${await refOf(tenantId, "vault_credentials", credentialId)}`;
}

export async function createVaultCredentialAction(_prev: VaultActionState, formData: FormData): Promise<VaultActionState> {
  const ctx = await requirePermission("vault.manage");
  let ref: number;
  try {
    ({ ref } = await createVaultCredential(ctx.tenantId!, ctx.userId, {
      name: formData.get("name"),
      description: formData.get("description"),
      accountId: formData.get("accountId"),
      rotationDays: formData.get("rotationDays"),
      checkoutMinutes: formData.get("checkoutMinutes"),
      password: formData.get("password"),
    }));
  } catch (err) {
    return failed(err, "The credential could not be added.");
  }
  revalidatePath("/access/vault");
  redirect(`/access/vault/${ref}`);
}

export async function rotateVaultCredentialAction(_prev: VaultActionState, formData: FormData): Promise<VaultActionState> {
  const ctx = await requirePermission("vault.manage");
  const credentialId = id(formData, "credentialId");
  try {
    await rotateVaultCredential(ctx.tenantId!, ctx.userId, credentialId, formData.get("password"));
  } catch (err) {
    return failed(err, "The credential could not be rotated.");
  }
  revalidatePath(await credentialPath(ctx.tenantId!, credentialId));
  return { status: "saved", message: "New password stored. Earlier ones are kept and never shown." };
}

export async function retireVaultCredentialAction(formData: FormData) {
  const ctx = await requirePermission("vault.manage");
  const credentialId = id(formData, "credentialId");
  await retireVaultCredential(ctx.tenantId!, ctx.userId, credentialId);
  revalidatePath(await credentialPath(ctx.tenantId!, credentialId));
}

export async function requestCheckoutAction(_prev: VaultActionState, formData: FormData): Promise<VaultActionState> {
  const ctx = await requirePermission("vault.checkout");
  const credentialId = id(formData, "credentialId");
  try {
    await requestCheckout(ctx.tenantId!, ctx.userId, credentialId, { reason: formData.get("reason"), windowMinutes: formData.get("windowMinutes") });
  } catch (err) {
    return failed(err, "The checkout could not be requested.");
  }
  revalidatePath(await credentialPath(ctx.tenantId!, credentialId));
  return { status: "saved", message: "Requested. Someone else with Approve checkouts decides it." };
}

export async function decideCheckoutAction(_prev: VaultActionState, formData: FormData): Promise<VaultActionState> {
  const ctx = await requirePermission("vault.approve");
  const decision = formData.get("decision") === "approve" ? "approve" : "reject";
  try {
    await decideCheckout(ctx.tenantId!, ctx.userId, id(formData, "checkoutId"), decision, { canApprove: ctx.permissions.includes("vault.approve"), note: formData.get("note") });
  } catch (err) {
    return failed(err, "The decision could not be saved.");
  }
  revalidatePath(await credentialPath(ctx.tenantId!, id(formData, "credentialId")));
  return { status: "saved", message: decision === "approve" ? "Approved. The requester can now see the password once." : "Rejected." };
}

export async function revealCheckoutAction(_prev: RevealState, formData: FormData): Promise<RevealState> {
  const ctx = await requirePermission("vault.checkout");
  try {
    const { password, until } = await revealCheckout(ctx.tenantId!, ctx.userId, id(formData, "checkoutId"));
    return { status: "revealed", password, until };
  } catch (err) {
    return failed(err, "The password could not be shown.");
  }
}

export async function checkInAction(formData: FormData) {
  const ctx = await requireAnyPermission(["vault.checkout", "vault.manage"]);
  await checkInCheckout(ctx.tenantId!, ctx.userId, id(formData, "checkoutId"), { canManage: ctx.permissions.includes("vault.manage") });
  revalidatePath(await credentialPath(ctx.tenantId!, id(formData, "credentialId")));
}

export async function cancelCheckoutAction(formData: FormData) {
  const ctx = await requirePermission("vault.checkout");
  await cancelCheckout(ctx.tenantId!, ctx.userId, id(formData, "checkoutId"));
  revalidatePath(await credentialPath(ctx.tenantId!, id(formData, "credentialId")));
}
