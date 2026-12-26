import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/rbac/requirePagePermission";
import { ApiError } from "@/lib/shared/types/foundation";
import { getPrivilegedCredentialReport, parsePostureView, type CredentialPosture, type PostureView } from "@/modules/access-governance/service";
import { Badge, Card, EmptyState, KpiCard, LinkButton, TableContainer, Td, Th, Thead, Tr } from "@/modules/ui";
import { cn } from "@/lib/utils";
import { ACCOUNT_TYPE_LABEL, when } from "../accounts/labels";
import { BrandName } from "@/modules/ui/BrandContext";

// ACCESS-P0-44 — privileged credential governance: every privileged, shared
// and service account against what the organization's PAM vault reports.
// WonderID never holds or shows a password; the vault stays the system of record.

const PAGE_SIZE = 50;

const POSTURE: Record<CredentialPosture, { label: string; tone: "danger" | "warning" | "neutral" | "success" }> = {
  unvaulted: { label: "Not vaulted", tone: "danger" },
  rotation_failed: { label: "Rotation failed", tone: "danger" },
  rotation_overdue: { label: "Rotation overdue", tone: "warning" },
  manual_rotation: { label: "Rotated by hand", tone: "neutral" },
  healthy: { label: "Vaulted and rotated", tone: "success" },
};

const VIEW_LABEL: Record<PostureView, string> = {
  all: "All",
  unvaulted: "Not vaulted",
  rotation_failed: "Rotation failed",
  rotation_overdue: "Overdue",
  manual_rotation: "Rotated by hand",
  healthy: "Healthy",
  unmatched: "Not in inventory",
};

export default async function PrivilegedCredentialsPage({ searchParams }: { searchParams: Promise<{ view?: string; page?: string }> }) {
  let ctx;
  try {
    ctx = await requirePagePermission("access.read");
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) redirect("/sign-in");
    throw err;
  }
  const tenantId = ctx.tenantId!;
  const sp = await searchParams;
  const view = parsePostureView(sp.view);
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const report = await getPrivilegedCredentialReport(tenantId, { view, page, pageSize: PAGE_SIZE });
  const { summary } = report;
  const pageCount = Math.max(1, Math.ceil(report.total / PAGE_SIZE));
  const href = (over: { view?: PostureView; page?: number }) => {
    const u = new URLSearchParams();
    const v = over.view ?? view;
    if (v !== "all") u.set("view", v);
    if ((over.page ?? 1) > 1) u.set("page", String(over.page));
    const s = u.toString();
    return `/access/privileged-credentials${s ? `?${s}` : ""}`;
  };
  const views: { key: PostureView; count: number }[] = [
    { key: "all", count: summary.total },
    { key: "unvaulted", count: summary.unvaulted },
    { key: "rotation_failed", count: summary.rotation_failed },
    { key: "rotation_overdue", count: summary.rotation_overdue },
    { key: "manual_rotation", count: summary.manual_rotation },
    { key: "healthy", count: summary.healthy },
    { key: "unmatched", count: summary.unmatched },
  ];

  return (
    <div className="space-y-5">
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold tracking-[-0.015em] text-foreground">Privileged Credentials</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Whether your vault holds and rotates each privileged, shared and service account. Overdue after {report.maxDays} days. <BrandName /> never sees a password.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard size="sm" icon="KeyRound" tone="primary" label="Privileged accounts" value={summary.total} href={href({ view: "all" })} />
        <KpiCard size="sm" icon="ShieldAlert" tone={summary.unvaulted ? "danger" : "neutral"} label="Not vaulted" value={summary.unvaulted} href={href({ view: "unvaulted" })} />
        <KpiCard
          size="sm"
          icon="Clock"
          tone={summary.rotation_failed + summary.rotation_overdue ? "warning" : "neutral"}
          label="Failed or overdue"
          value={summary.rotation_failed + summary.rotation_overdue}
          href={href({ view: summary.rotation_failed ? "rotation_failed" : "rotation_overdue" })}
        />
        <KpiCard size="sm" icon="ShieldCheck" tone="success" label="Healthy" value={summary.healthy} href={href({ view: "healthy" })} />
      </div>

      <Card className="p-4">
        <nav aria-label="Credential views" className="-mx-1 flex gap-1 overflow-x-auto pb-1">
          {views.map((v) => (
            <Link
              key={v.key}
              href={href({ view: v.key })}
              aria-current={v.key === view ? "page" : undefined}
              className={cn(
                "shrink-0 rounded-md px-2.5 py-1.5 text-sm",
                v.key === view ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              {VIEW_LABEL[v.key]} <span className="tabular-nums text-xs">{v.count}</span>
            </Link>
          ))}
        </nav>

        {report.noVault ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Nothing is vaulted yet, so every privileged account shows as not vaulted. Add credentials to the <Link href="/access/vault" className="text-primary hover:underline">Vault</Link>, or{" "}
            <Link href="/integrations" className="text-primary hover:underline">
              connect CyberArk or a CSV export from another vault
            </Link>
            .
          </p>
        ) : null}
        {report.capped ? <p className="mt-3 text-sm text-warning">Showing the first 5,000 accounts and credentials; counts cover those.</p> : null}

        <div className="mt-4">
          {view === "unmatched" ? (
            report.unmatched.length === 0 ? (
              <EmptyState title="Every vaulted credential matches an account" description="A credential is matched by its login and its application or address." />
            ) : (
              <TableContainer label="Vaulted credentials not in the inventory" bare>
                <Thead>
                  <tr>
                    <Th>Login</Th>
                    <Th hideBelow="lg">Application or address</Th>
                    <Th hideBelow="lg">Safe</Th>
                    <Th hideBelow="lg">Last rotated</Th>
                  </tr>
                </Thead>
                <tbody>
                  {report.unmatched.map((c) => (
                    <Tr key={c.id}>
                      <Td>
                        <span className="font-medium">{c.username}</span>
                        <span className="block max-w-[16rem] truncate font-mono text-xs text-muted-foreground">{c.externalId}</span>
                      </Td>
                      <Td hideBelow="lg">{c.application ?? c.address ?? <span className="text-muted-foreground">None given</span>}</Td>
                      <Td hideBelow="lg">{c.safe ?? <span className="text-muted-foreground">-</span>}</Td>
                      <Td hideBelow="lg">{when(c.lastRotatedAt) ?? "Unknown"}</Td>
                    </Tr>
                  ))}
                </tbody>
              </TableContainer>
            )
          ) : report.rows.length === 0 ? (
            <EmptyState
              title={view === "all" ? "No privileged accounts yet" : "No accounts in this view"}
              description={view === "all" ? "Accounts marked privileged, shared or service in the account inventory appear here." : "Try another view."}
            />
          ) : (
            <TableContainer label="Privileged accounts" bare>
              <Thead>
                <tr>
                  <Th>Account</Th>
                  <Th>Credential</Th>
                  <Th hideBelow="lg">Last rotated</Th>
                  <Th hideBelow="xl">Vault</Th>
                </tr>
              </Thead>
              <tbody>
                {report.rows.map((p) => (
                  <Tr key={p.account.id}>
                    <Td>
                      <Link href={`/access/accounts/${p.account.ref ?? p.account.id}`} className="font-medium text-primary hover:underline">
                        {p.account.accountName ?? p.account.externalAccountRef}
                      </Link>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {p.account.applicationNames.at(-1) ?? "Unknown application"} · {ACCOUNT_TYPE_LABEL[p.account.accountType]}
                      </span>
                    </Td>
                    <Td>
                      <Badge tone={POSTURE[p.posture].tone}>{POSTURE[p.posture].label}</Badge>
                    </Td>
                    <Td hideBelow="lg">
                      {p.credential ? (
                        <span className={cn("text-sm", p.posture === "rotation_overdue" && "text-warning")}>
                          {when(p.credential.lastRotatedAt) ?? "Unknown"}
                          {p.rotationAgeDays !== null ? <span className="block text-xs text-muted-foreground">{p.rotationAgeDays} days ago</span> : null}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </Td>
                    <Td hideBelow="xl">{p.credential ? (p.credential.safe ?? p.credential.platform ?? "Vaulted") : <span className="text-muted-foreground">-</span>}</Td>
                  </Tr>
                ))}
              </tbody>
            </TableContainer>
          )}
        </div>

        <nav className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm" aria-label="Pages">
          <span className="text-muted-foreground">
            {report.total} {view === "unmatched" ? (report.total === 1 ? "credential" : "credentials") : report.total === 1 ? "account" : "accounts"}
            {pageCount > 1 ? ` · page ${Math.min(page, pageCount)} of ${pageCount}` : ""}
          </span>
          {pageCount > 1 ? (
            <span className="flex gap-2">
              {page > 1 ? (
                <LinkButton href={href({ page: page - 1 })} variant="outline" size="sm">
                  Previous
                </LinkButton>
              ) : null}
              {page < pageCount ? (
                <LinkButton href={href({ page: page + 1 })} variant="outline" size="sm">
                  Next
                </LinkButton>
              ) : null}
            </span>
          ) : null}
        </nav>
      </Card>
    </div>
  );
}
