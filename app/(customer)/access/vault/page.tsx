import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/rbac/requirePagePermission";
import { ApiError } from "@/lib/shared/types/foundation";
import { listPrivilegedAccounts, listVaultCredentials } from "@/modules/access-governance/service";
import { Badge, Card, EmptyState, KpiCard, ObjectActionsMenu, TableContainer, Td, Th, Thead, Tr } from "@/modules/ui";
import { when } from "../accounts/labels";
import { AddCredentialForm } from "./VaultForms";

// ACCESS-P0-45 — the vault: privileged credentials WonderID stores
// encrypted. A password is shown only to someone whose checkout another
// person approved, once (owner decision, 2026-12-24).

export default async function VaultPage() {
  let ctx;
  try {
    ctx = await requirePagePermission("vault.read");
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) redirect("/sign-in");
    throw err;
  }
  const tenantId = ctx.tenantId!;
  const canManage = ctx.permissions.includes("vault.manage");
  const [{ credentials, pendingCheckouts }, accounts] = await Promise.all([
    listVaultCredentials(tenantId),
    canManage ? listPrivilegedAccounts(tenantId) : Promise.resolve([]),
  ]);
  const active = credentials.filter((c) => c.status === "active");
  const due = active.filter((c) => c.rotationDue).length;
  const options = accounts.map((a) => ({ id: a.id, label: `${a.accountName ?? a.externalAccountRef} · ${a.applicationNames.at(-1) ?? "Unknown application"}` }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold tracking-[-0.015em] text-foreground">Vault</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Privileged passwords, stored encrypted. Each checkout needs a second person&apos;s approval and shows the password once.</p>
        </div>
        <ObjectActionsMenu create={canManage ? { label: "Add credential…", title: "Add a credential to the vault", content: <AddCredentialForm accounts={options} /> } : undefined} />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <KpiCard size="sm" icon="KeyRound" tone="primary" label="Credentials" value={active.length} />
        <KpiCard size="sm" icon="Clock" tone={due ? "warning" : "neutral"} label="Due for rotation" value={due} />
        <KpiCard size="sm" icon="ClipboardCheck" tone={pendingCheckouts ? "warning" : "neutral"} label="Checkouts waiting" value={pendingCheckouts} />
      </div>

      <Card className="p-4">
        {credentials.length === 0 ? (
          <EmptyState title="The vault is empty" description={canManage ? "Add a privileged account's password from Actions." : "A vault manager adds credentials."} />
        ) : (
          <TableContainer label="Vault credentials" bare>
            <Thead>
              <tr>
                <Th>Credential</Th>
                <Th hideBelow="lg">Account</Th>
                <Th>Rotation</Th>
              </tr>
            </Thead>
            <tbody>
              {credentials.map((c) => (
                <Tr key={c.id}>
                  <Td>
                    <Link href={`/access/vault/${c.ref}`} className="font-medium text-primary hover:underline">
                      {c.name}
                    </Link>
                    {c.status === "retired" ? (
                      <span className="ml-2">
                        <Badge tone="neutral">Retired</Badge>
                      </span>
                    ) : null}
                  </Td>
                  <Td hideBelow="lg">
                    {c.accountName ? (
                      <span className="text-sm">
                        {c.accountName}
                        <span className="block text-xs text-muted-foreground">{c.applicationName}</span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">None</span>
                    )}
                  </Td>
                  <Td>
                    {c.status === "retired" ? (
                      <span className="text-muted-foreground">-</span>
                    ) : c.rotationDue ? (
                      <Badge tone="warning">Due</Badge>
                    ) : (
                      <span className="text-sm">{when(c.lastRotatedAt) ?? "Never"}</span>
                    )}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </TableContainer>
        )}
      </Card>
    </div>
  );
}
