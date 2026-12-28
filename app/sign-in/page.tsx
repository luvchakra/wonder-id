import type { Metadata } from "next";
import { getHostTenant } from "@/lib/tenant/hostTenant";
import { titleFor } from "@/modules/ui/brandResolve";
import { getBrand } from "@/modules/platform-admin/brandSettings";
import { fetchAuthProviderStatus } from "@/modules/ui/authProviderStatus";
import { getAccessGate } from "@/lib/auth/accessGate";
import { activeTurnstileKeys } from "@/lib/security/turnstile";
import { SignInFormBoundary } from "./SignInForm";

// FOUNDATION-P0-22 — on an organization's own address
// (`<slug>.<BASE_APP_HOST>`) the sign-in page is that organization's:
// its name, no organization picker, no sign-up, and a clear message when it
// is suspended. Elsewhere it is the general WonderID sign-in. The address
// only names the organization; signInAction() still refuses a suspended
// organization, and access still needs an active membership.
// §16: "ACME · Sign in · WonderID" on an organization's address.
export async function generateMetadata(): Promise<Metadata> {
  const [host, brand] = await Promise.all([getHostTenant(), getBrand()]);
  return { title: { absolute: titleFor(brand, "Sign in", host.tenant?.name) } };
}

export default async function SignInPage() {
  // Which sign-in methods are turned on, so the rest show disabled (re-read every 5 minutes).
  const [host, providers, gate] = await Promise.all([getHostTenant(), fetchAuthProviderStatus(fetch, { next: { revalidate: 300 } }), getAccessGate()]);
  // The waitlist shows only while both are "Coming soon"; only then is the robot check's key read.
  const showWaitlist = !gate.signInOpen && !gate.signUpOpen && !host.tenant;
  const turnstile = showWaitlist ? await activeTurnstileKeys() : null;
  const tenant = host.tenant ? { name: host.tenant.name, suspended: host.tenant.status !== "active" } : null;
  return <SignInFormBoundary tenant={tenant} providers={providers} comingSoon={!gate.signInOpen} waitlist={showWaitlist ? { siteKey: turnstile?.siteKey ?? null } : null} />;
}
