import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/tenant/session";
import { getHostTenant, urlForTenant } from "@/lib/tenant/hostTenant";
import { TENANT_COOKIE_NAME, getMyMemberships } from "@/lib/tenant/getTenantContext";
import { platformConsoleAccess } from "@/lib/rbac/requirePlatformAdmin";

export const dynamic = "force-dynamic";

/**
 * Owner request (2026-10-13): no list of organizations on the main address.
 * A signed-in person is sent straight to their organization's own address,
 * through the session hand-off (app/auth/handoff, 26 Dec 2026) so they need
 * not sign in again there: the one they last used,
 * else their first. A new account gets its first organization automatically; a platform
 * administrator with none goes to the vendor console. Only the person's own
 * active memberships are considered (my_memberships).
 */
export default async function OrganizationsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  // On an organization's own address there is nothing to choose.
  const host = await getHostTenant();
  if (host.target.kind === "subdomain") redirect("/");

  const [memberships, admin, cookieStore] = await Promise.all([getMyMemberships(), platformConsoleAccess().then((access) => access !== null), cookies()]);
  const mine = memberships.filter((m) => !m.automation && m.slug);
  // A brand-new account gets its first organization (/onboarding/start, which falls back to /onboarding for invitations).
  // Live check 26 Dec 2026: sending it to /onboarding left a new password account on the manual form.
  if (!mine.length) redirect(admin ? "/platform-admin" : "/onboarding/start");

  const last = cookieStore.get(TENANT_COOKIE_NAME)?.value;
  const target = mine.find((m) => m.tenantId === last) ?? mine[0];
  const url = await urlForTenant(target.slug);
  // Without organization addresses (local runs), the product is served here.
  redirect(url ? `${url}/auth/handoff` : "/");
}
