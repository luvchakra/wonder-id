import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/rbac/requirePermission";
import { listSsoConnections } from "@/lib/auth/sso";
import { fetchAuthProviderStatus } from "@/modules/ui/authProviderStatus";
import { ApiError } from "@/lib/shared/types/foundation";
import { createSsoConnectionAction, setSsoConnectionStatusAction } from "@/app/actions/sso";
import { Card, CardBody, CardHeader, TableContainer, Thead, Th, Tr, Td, EmptyState, StatusBadge, ObjectActionsMenu, CreateDialogForm } from "@/modules/ui";
import { BrandName } from "@/modules/ui/BrandContext";

// FOUNDATION-P0-03.3 — bare functional admin page, gated by `sso.manage`.
// Not styled to the full UI-UX-DESIGN-RULES standard yet — Experience Agent
// restyles domain module pages per CLAUDE.md §13's "bare functional pages"
// allowance; this page reuses modules/ui/* primitives in the meantime.
export default async function SsoSettingsPage() {
  let ctx;
  try {
    ctx = await requirePermission("sso.manage");
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) redirect("/sign-in");
    if (err instanceof ApiError && err.status === 403) redirect("/settings");
    throw err;
  }

  const [connections, providers] = await Promise.all([
    listSsoConnections(ctx.tenantId!),
    fetchAuthProviderStatus(fetch, { next: { revalidate: 300 } }),
  ]);
  // Unknown (null) is not "off": only a confirmed answer shows the notice.
  const ssoOff = providers?.sso === false;

  const createForm = (
    <CreateDialogForm action={createSsoConnectionAction} className="space-y-3">
      <label className="block text-sm text-muted-foreground">
        Email domain
        <input name="domain" required placeholder="example.com" className="mt-1 block w-full rounded border border-border bg-background px-2 py-1 text-foreground" />
      </label>
      <label className="block text-sm text-muted-foreground">
        Protocol
        <select name="protocol" required defaultValue="saml" className="mt-1 block w-full rounded border border-border bg-background px-2 py-1 text-foreground">
          <option value="saml">SAML 2.0</option>
          <option value="oidc">OIDC</option>
        </select>
      </label>
      <label className="block text-sm text-muted-foreground">
        Entity ID / Issuer
        <input name="entityIdOrIssuer" required className="mt-1 block w-full rounded border border-border bg-background px-2 py-1 text-foreground" />
      </label>
      <label className="block text-sm text-muted-foreground">
        SSO URL (SAML only)
        <input name="ssoUrl" className="mt-1 block w-full rounded border border-border bg-background px-2 py-1 text-foreground" />
      </label>
      <label className="block text-sm text-muted-foreground">
        Certificate (SAML only)
        <textarea name="certificate" rows={3} className="mt-1 block w-full rounded border border-border bg-background px-2 py-1 text-foreground" />
      </label>
      <label className="block text-sm text-muted-foreground">
        Default role for new SSO users
        <input name="defaultRole" defaultValue="READ_ONLY" required className="mt-1 block w-full rounded border border-border bg-background px-2 py-1 text-foreground" />
      </label>
      <button type="submit" className="rounded bg-primary px-3 py-1.5 text-sm text-primary-foreground">
        Add connection
      </button>
    </CreateDialogForm>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-foreground">Single Sign-On</h1>
        <ObjectActionsMenu create={{ label: "Add connection…", title: "Add a connection", content: createForm }} />
      </div>
      <p className="text-sm text-muted-foreground">
        Configure a SAML or OIDC connection for your organization&apos;s email domain.
        Users signing in from a matching domain are offered SSO instead of a password.
        A new connection does not grant access by itself — the domain is only used to
        route the sign-in flow; tenant membership is still explicit (just-in-time on
        first successful SSO sign-in, using the role mapping below).
      </p>

      {ssoOff ? (
        <p role="status" data-testid="sso-off-notice" className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-foreground">
          SSO sign-in is turned off for <BrandName />, so connections saved here are not used yet and the sign-in page does not offer SSO.
        </p>
      ) : null}
      <Card>
        <CardHeader title="Connections" />
        <CardBody>
          {connections.length === 0 ? (
            <EmptyState title="No SSO connections configured" />
          ) : (
            <TableContainer>
              <Thead>
                <tr>
                  <Th>Domain</Th>
                  <Th>Protocol</Th>
                  <Th>Default role</Th>
                  <Th>Status</Th>
                  <Th>Actions</Th>
                </tr>
              </Thead>
              <tbody>
                {connections.map((c) => (
                  <Tr key={c.id}>
                    <Td>{c.domain}</Td>
                    <Td>{c.protocol.toUpperCase()}</Td>
                    <Td>{c.defaultRole}</Td>
                    <Td>
                      <StatusBadge tone={c.status === "active" ? "success" : "neutral"}>{c.status}</StatusBadge>
                    </Td>
                    <Td>
                      <form action={setSsoConnectionStatusAction}>
                        <input type="hidden" name="id" value={c.id} />
                        <input
                          type="hidden"
                          name="status"
                          value={c.status === "active" ? "disabled" : "active"}
                        />
                        <button type="submit" className="text-primary hover:underline">
                          {c.status === "active" ? "Disable" : "Enable"}
                        </button>
                      </form>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </TableContainer>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
