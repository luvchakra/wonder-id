import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/tenant/session";
import { getMyMemberships, getTenantContext } from "@/lib/tenant/getTenantContext";
import { mfaStepUpNeeded } from "@/lib/tenant/mfaRequired";
import { selectTenantAction, signOutAction } from "@/app/actions/tenant";
import { AuthShell, Button } from "@/modules/ui";
import { MfaStepUp } from "./MfaStepUp";

// FOUNDATION-P0-27 — the organization requires multi-factor authentication
// and this session has not passed it. Nothing of the organization is shown
// or readable until it has (getTenantContext() and, in the database,
// current_tenant_ids()). A member verifies an authenticator app they have,
// or sets one up here. A member whose organization does not require it can
// verify here too (an administrator does, before turning the requirement on).
export const metadata = { title: "Verify it's you" };

// ID-24: `?for=platform` is the vendor console's step: it needs two-step
// sign-in, and a platform administrator without an authenticator app sets
// one up here. Only a fixed path is ever redirected to, never one from the URL.
export default async function VerifyMfaPage({ searchParams }: { searchParams: Promise<{ for?: string }> }) {
  const forPlatform = (await searchParams).for === "platform";
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  const next = forPlatform ? "/platform-admin" : "/";
  const [ctx, memberships] = await Promise.all([getTenantContext(), getMyMemberships()]);
  if (user.aal === "aal2" || (!forPlatform && !ctx.mfaStepUp && !ctx.tenantId)) redirect(next);
  const required = forPlatform ? null : (ctx.mfaStepUp ?? null);
  const others = required ? memberships.filter((m) => m.tenantId !== required.tenantId && !mfaStepUpNeeded(m, user.aal)) : [];
  return (
    <AuthShell
      title="Verify it's you"
      subtitle={
        forPlatform
          ? "The vendor console requires two-step sign-in. Enter a code from your authenticator app, or set one up now."
          : required
            ? `${required.name} requires multi-factor authentication. Enter a code from your authenticator app.`
            : "Enter a code from your authenticator app to verify this session."
      }
      footer={<>Signed in as {user.email ?? "your account"}.</>}
    >
      <div className="space-y-4">
        <MfaStepUp next={next} />
        <div className="flex flex-wrap gap-2 border-t border-border pt-4">
          {others.map((m) => (
            <form key={m.tenantId} action={selectTenantAction}>
              <input type="hidden" name="tenantId" value={m.tenantId} />
              <Button type="submit" variant="outline" size="sm">
                Go to {m.name}
              </Button>
            </form>
          ))}
          <form action={signOutAction}>
            <Button type="submit" variant="outline" size="sm">
              Sign out
            </Button>
          </form>
        </div>
      </div>
    </AuthShell>
  );
}
