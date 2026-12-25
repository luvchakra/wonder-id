import { getMyTenantEnvironments } from "@/lib/tenant/environments";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import { CircleHelp } from "lucide-react";
import { getProfile, getSessionUser } from "@/lib/tenant/session";
import { getMyMemberships, getTenantContext } from "@/lib/tenant/getTenantContext";
import { platformConsoleAccess } from "@/lib/rbac/requirePlatformAdmin";
import { selectTenantAction, signOutAction } from "@/app/actions/tenant";
import { getHostTenant, mainAppUrl, urlForTenant } from "@/lib/tenant/hostTenant";
import { countOpenAccessFindings, countOpenAgentFindings } from "@/modules/risk/service";
import { AppSidebar, MobileNavDrawer, MobileNavTrigger } from "@/modules/ui/AppSidebar";
import { MobileTabBar } from "@/modules/ui/MobileTabBar";
import { AccountPanel } from "@/modules/ui/AccountPanel";
import { ShellGlobalSearch, ShellNotifications } from "@/modules/ui/ShellSearchAndNotifications";
import { AnnouncementsBanner } from "@/modules/ui/AnnouncementsBanner";
import { getActiveAnnouncements } from "@/modules/platform-admin/service";
import { getIdentityForUser } from "@/modules/agent-identity/service";
import { NAV_COOKIE, SHELL_NAV, navFor, type ShellBadgeCounts } from "@/modules/ui/shell-nav";
import pkg from "@/package.json";
import { titleFor } from "@/modules/ui/brandResolve";
import { getBrand } from "@/modules/platform-admin/brandSettings";
import { roleLabel } from "@/lib/users/userRules";
import { WonderIDLogo } from "@/modules/ui/Logo";
import { AuthShell } from "@/modules/ui";
import { after } from "next/server";
import { logRequestTimings, requestTimings } from "@/lib/db/requestTimings";
import { BrandHomeLink } from "@/modules/ui/BrandContext";

// EXPERIENCE-P0-01.1. The one shared customer-facing shell every domain
// module's pages mount into (app/(customer)/* — a Next.js route group, so
// URLs are unaffected). The customer layout never grants or checks
// Platform Administration access itself — CLAUDE.md non-negotiable #3 —
// it only asks the separate, service-role-backed isPlatformAdmin() gate
// (lib/rbac/requirePlatformAdmin.ts) whether to *show* the account menu's
// "Admin console" link (UX-004), matching the same never-a-customer-role
// check /platform-admin's own routes already enforce.
//
// Layout (WonderID, EXPERIENCE-P0-18, 2026-09-26): a dark navy sidebar
// from `lg` up (expanded accordion or collapsed icon rail with flyouts),
// and a slim page header beside it (search, notifications, help, then the
// account menu with name and role). Below `lg` a bottom tab bar whose
// "More" slot opens the same navigation as a drawer. See
// modules/ui/AppSidebar.tsx.
// Organization switching lives only at the foot of the rail (user
// decision, 2026-09-18: a header chip duplicated it).
//
// Data: the session check is local (lib/tenant/session.ts) and the tenant
// context, membership list and platform-admin check are all request-cached,
// so the page rendering beside this layout reuses them instead of
// repeating them. Everything below is one parallel wave of queries.
// BRAND-005/§18 — organization-first tab titles inside the product:
// "ACME · Agents · WonderID". Reuses the request-cached tenant context and
// membership list, so it costs no extra query.
export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getTenantContext();
  const name = ctx.tenantId ? (await getMyMemberships()).find((m) => m.tenantId === ctx.tenantId)?.name : null;
  if (!name) return {};
  const brand = await getBrand();
  // `absolute`: the root layout's "<product> · %s" template must not wrap it.
  return { title: { absolute: titleFor(brand, null, name), template: `${name} · %s · ${brand.name}` } };
}

export default async function CustomerLayout({ children }: { children: React.ReactNode }) {
  // Performance review (2026-10-19): the request's Supabase calls (layout and
  // page share the store), logged after the response when they were slow.
  const timings = requestTimings();
  after(() => logRequestTimings(timings, "customer page"));
  // Performance review (2026-10-19): the reads that need only the person
  // start now, alongside the tenant context, instead of after it.
  // Each falls back to its "not shown" value, so an early failure is never unhandled.
  const profileRead = getProfile().catch(() => null);
  const adminRead = platformConsoleAccess().then((access) => access !== null, () => false);
  const environmentsRead = getMyTenantEnvironments().catch(() => new Map<string, { environment: string; parentTenantId: string | null }>());
  const [user, ctx] = await Promise.all([getSessionUser(), getTenantContext()]);
  if (!user) redirect("/sign-in");
  // FOUNDATION-P0-27 — the organization requires MFA and this session has not passed it.
  if (ctx.mfaStepUp) redirect("/verify-mfa");
  // Owner decision 2026-10-17: a failed access read is said as such, never
  // sent to onboarding or shown as "no access". Nothing is shown meanwhile.
  if (ctx.unavailable) return <AccessUnavailable />;
  if (!ctx.tenantId) {
    // FOUNDATION-P0-22 — on an organization's own address there is nothing
    // to create or pick: the user either belongs there or has no access.
    const host = await getHostTenant();
    redirect(host.target.kind === "subdomain" || host.target.kind === "invalid" ? "/no-access" : "/onboarding/start");
  }

  const [profile, memberships, isAdmin, announcements, openFindings, cookieStore, openAccessFindings, environments, identity] = await Promise.all([
    profileRead,
    // Already resolved by getTenantContext() above — the cache hands back
    // the same promise, so this costs nothing.
    getMyMemberships(),
    adminRead,
    // PLATFORM-P0-05.4 — Experience Agent's half of Platform's already-
    // published getActiveAnnouncements(): every customer page sees any
    // active global/tenant-scoped maintenance/notice banner.
    getActiveAnnouncements(ctx.tenantId),
    // Nav badge for "Risks & Alerts" — Risk Agent's own published
    // contract, one indexed query. The matching "Discovery" badge is
    // deliberately NOT wired up: the only published source for it,
    // buildDiscoveryInbox(), scans every agent and identity on each call,
    // and paying that on every page render would break CLAUDE.md §15. It
    // needs a cheap count contract from the Identity Agent first —
    // recorded in the Experience audit log rather than worked around.
    // §15: a head count, not every open finding (it runs on every page).
    countOpenAgentFindings(ctx.tenantId),
    // EXPERIENCE-P0-18: the sidebar's collapsed/expanded choice, so the
    // server renders the width the user left it at.
    cookies(),
    // ACCESS-P0-25: rogue access is listed in Risk Overview too, so the badge counts it (one count query).
    countOpenAccessFindings(ctx.tenantId),
    // Owner request 2026-10-13: each organization's environment, for its colour.
    environmentsRead,
    // Owner feedback (20 Oct): a person without a display name is shown by their name in this organization, not their email.
    getIdentityForUser(ctx.tenantId, user.id).catch(() => null),
  ]);

  // FOUNDATION-P0-22 — each organization's own address, so the rail always shows where you are.
  const tenantUrls = await Promise.all(memberships.map((m) => (m.slug ? urlForTenant(m.slug) : Promise.resolve(null))));
  const tenantOptions = memberships.map((m, i) => ({
    id: m.tenantId,
    name: m.name,
    slug: m.slug,
    current: m.tenantId === ctx.tenantId,
    url: tenantUrls[i],
    environment: environments.get(m.tenantId)?.environment ?? null,
    parentTenantId: environments.get(m.tenantId)?.parentTenantId ?? null,
  }));

  const badges: ShellBadgeCounts = { risk: openFindings + openAccessFindings };
  // Owner request 2026-10-14: the one installable app is on the main address.
  const main = await mainAppUrl();
  const sidebarUser = {
    email: user.email ?? "",
    displayName: profile?.displayName || identity?.displayName || null,
    roleLabel: ctx.roles[0] ? roleLabel(ctx.roles[0]) : null,
    isPlatformAdmin: isAdmin,
  };
  // The sidebar lists only the areas and pages this member may open (owner decision, 2026-10-10).
  const commit = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7);
  const shellProps = {
    nav: navFor(SHELL_NAV, ctx.permissions),
    version: commit ? `v${pkg.version} · ${commit}` : `v${pkg.version}`,
    badges,
    tenants: tenantOptions,
    onSelectTenant: selectTenantAction,
  };

  return (
    <div className="flex min-h-screen bg-background">
      {/* EXPERIENCE-P0-05 — skip-link for keyboard/screen-reader users to
          bypass the nav and jump straight to page content. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:text-primary-foreground"
      >
        Skip to content
      </a>

      <AppSidebar {...shellProps} initialCollapsed={cookieStore.get(NAV_COOKIE)?.value === "collapsed"} />
      <MobileNavDrawer {...shellProps} />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-2 border-b border-border bg-card/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-card/80 sm:gap-3 lg:px-6">
          <MobileNavTrigger />
          {/* BRAND-004/§54 — below lg the rail is hidden, so the header carries the W mark. */}
          <BrandHomeLink home className="flex shrink-0 items-center rounded-md lg:hidden">
            <WonderIDLogo showWordmark={false} size={26} alt="" />
          </BrandHomeLink>
          <div className="min-w-0 max-w-xl flex-1">
            <ShellGlobalSearch />
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
            <ShellNotifications />
            <Link
              href="/help"
              aria-label="Get Help"
              className="hidden size-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring sm:flex"
            >
              <CircleHelp className="size-5" aria-hidden="true" />
            </Link>
            <span aria-hidden="true" className="mx-1 hidden h-6 w-px bg-border sm:block" />
            <AccountPanel
              email={sidebarUser.email}
              displayName={sidebarUser.displayName}
              subtitle={sidebarUser.roleLabel}
              isPlatformAdmin={sidebarUser.isPlatformAdmin}
              installUrl={main ? `${main}/install` : null}
              onSignOut={signOutAction}
            />
          </div>
        </header>

        <AnnouncementsBanner announcements={announcements} />

        {/* The bottom tab bar is fixed, so the page reserves room under its
            content (plus the home indicator) rather than letting the last
            row sit behind it. */}
        <main id="main-content" className="flex-1 px-4 py-6 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-8 lg:pb-10">
          <div className="mx-auto w-full max-w-[1560px]">{children}</div>
        </main>
      </div>

      <MobileTabBar />
    </div>
  );
}

/** Shown when WonderID could not check the person's access (a database read failed). */
function AccessUnavailable() {
  return (
    <AuthShell
      title="We couldn't check your access"
      subtitle="WonderID could not read your organization or roles just now, so nothing is shown until it can."
      footer={<>Your session was not ended, and nothing was changed.</>}
    >
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">This is usually brief. Try again in a moment.</p>
        {/* A plain link to the same URL: a full reload checks again. */}
        <a href="" className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90">
          Try again
        </a>
      </div>
    </AuthShell>
  );
}
