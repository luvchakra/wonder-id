import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/rbac/requirePagePermission";
import { getRecordProvenance } from "@/lib/provenance/recordProvenance";
import { pageRef } from "@/lib/refs/objectRef";
import { ApiError } from "@/lib/shared/types/foundation";
import { getVaultCredential, listCheckouts, type VaultCheckout } from "@/modules/access-governance/service";
import { Badge, Button, Card, CardBody, CardHeader, RecordProvenance } from "@/modules/ui";
import { cancelCheckoutAction, checkInAction, retireVaultCredentialAction } from "@/app/actions/vault";
import { when } from "../../accounts/labels";
import { DecideForm, RequestCheckoutForm, RevealForm, RotateForm } from "../VaultForms";

// ACCESS-P0-45 — one vault credential: its rotation, and its checkouts.
// The password is never on this page, except in the requester's one-time
// reveal after someone else approved.

const STATUS: Record<VaultCheckout["status"], { label: string; tone: "warning" | "success" | "neutral" | "danger" }> = {
  pending: { label: "Waiting for approval", tone: "warning" },
  approved: { label: "Checked out", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  checked_in: { label: "Checked in", tone: "neutral" },
  expired: { label: "Expired", tone: "neutral" },
};

const at = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null);

export default async function VaultCredentialPage({ params }: { params: Promise<{ id: string }> }) {
  let ctx;
  try {
    ctx = await requirePagePermission("vault.read");
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) redirect("/sign-in");
    throw err;
  }
  const tenantId = ctx.tenantId!;
  const id = await pageRef(tenantId, "vault_credentials", (await params).id, (ref) => `/access/vault/${ref}`);
  const [credential, checkouts, provenance] = await Promise.all([getVaultCredential(tenantId, id), listCheckouts(tenantId, id), getRecordProvenance(tenantId, "vault_credentials", id)]);
  if (!credential) notFound();
  const can = (p: string) => ctx.permissions.includes(p);
  const open = checkouts.find((c) => c.status === "pending" || c.status === "approved");
  const active = credential.status === "active" && credential.currentVersion > 0;

  return (
    <div className="space-y-5">
      <div>
        <nav aria-label="Breadcrumb" className="mb-1 text-xs text-muted-foreground">
          <Link href="/access/vault" className="hover:text-foreground hover:underline">
            Vault
          </Link>
        </nav>
        <h1 className="flex flex-wrap items-center gap-2 text-[22px] font-semibold tracking-[-0.015em] text-foreground">
          {credential.name}
          {credential.status === "retired" ? <Badge tone="neutral">Retired</Badge> : credential.rotationDue ? <Badge tone="warning">Due for rotation</Badge> : null}
        </h1>
        <RecordProvenance record={provenance} className="mt-1" />
      </div>

      <Card>
        <CardBody className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <div>
            <p className="text-xs text-muted-foreground">Account</p>
            {credential.accountName ? (
              <Link href={`/access/accounts/${credential.accountRef ?? credential.accountId}`} className="text-primary hover:underline">
                {credential.accountName}
              </Link>
            ) : (
              <p>None</p>
            )}
            {credential.applicationName ? <p className="text-xs text-muted-foreground">{credential.applicationName}</p> : null}
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Last rotated</p>
            <p>{when(credential.lastRotatedAt) ?? "Never"}</p>
            <p className="text-xs text-muted-foreground">Every {credential.rotationDays} days · version {credential.currentVersion}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Longest checkout</p>
            <p>{credential.checkoutMinutes} minutes</p>
          </div>
        </CardBody>
      </Card>

      {active && can("vault.checkout") && !open ? (
        <Card>
          <CardHeader title="Check out" />
          <CardBody>
            <RequestCheckoutForm credentialId={credential.id} maxMinutes={credential.checkoutMinutes} />
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader title="Checkouts" />
        <CardBody className="space-y-3">
          {checkouts.length === 0 ? <p className="text-sm text-muted-foreground">No checkouts yet.</p> : null}
          {checkouts.map((c) => {
            const mine = c.requestedBy === ctx.userId;
            return (
              <div key={c.id} className="rounded-md border border-border p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-medium">{mine ? "You" : (c.requesterName ?? "A member")}</span>
                    <span className="text-muted-foreground"> · {at(c.createdAt)} · {c.windowMinutes} min</span>
                  </span>
                  <Badge tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Badge>
                </div>
                <p className="mt-1 text-muted-foreground">{c.reason}</p>
                {c.decidedBy ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {c.status === "rejected" ? "Rejected" : "Approved"} by {c.deciderName ?? "a member"} {at(c.decidedAt)}
                    {c.status === "approved" && c.approvedUntil ? `, until ${at(c.approvedUntil)}` : ""}
                    {c.revealedAt ? ` · shown ${at(c.revealedAt)}` : ""}
                    {c.decisionNote ? ` · ${c.decisionNote}` : ""}
                  </p>
                ) : null}
                <div className="mt-2 space-y-2">
                  {c.status === "pending" && !mine && can("vault.approve") ? <DecideForm checkoutId={c.id} credentialId={credential.id} /> : null}
                  {c.status === "pending" && mine ? (
                    <form action={cancelCheckoutAction}>
                      <input type="hidden" name="checkoutId" value={c.id} />
                      <input type="hidden" name="credentialId" value={credential.id} />
                      <Button type="submit" size="sm" variant="outline">
                        Cancel
                      </Button>
                    </form>
                  ) : null}
                  {/* Stays mounted once shown: the reveal refreshes this page (revealedAt is then set), and unmounting would drop the password before it is read. */}
                  {c.status === "approved" && mine ? <RevealForm checkoutId={c.id} shown={Boolean(c.revealedAt)} /> : null}
                  {c.status === "approved" && (mine || can("vault.manage")) ? (
                    <form action={checkInAction}>
                      <input type="hidden" name="checkoutId" value={c.id} />
                      <input type="hidden" name="credentialId" value={credential.id} />
                      <Button type="submit" size="sm" variant="outline">
                        Check in
                      </Button>
                    </form>
                  ) : null}
                </div>
              </div>
            );
          })}
        </CardBody>
      </Card>

      {credential.status === "active" && can("vault.manage") ? (
        <details className="rounded-lg border border-border p-4">
          <summary className="cursor-pointer text-sm font-medium">Rotate or retire</summary>
          <div className="mt-3 space-y-4">
            <RotateForm credentialId={credential.id} />
            <form action={retireVaultCredentialAction}>
              <input type="hidden" name="credentialId" value={credential.id} />
              <Button type="submit" size="sm" variant="destructive">
                Retire credential
              </Button>
            </form>
          </div>
        </details>
      ) : null}
    </div>
  );
}
