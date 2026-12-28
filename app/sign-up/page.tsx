import { cookies } from "next/headers";
import { activeTurnstileKeys } from "@/lib/security/turnstile";
import { getAccessGate } from "@/lib/auth/accessGate";
import { findUsablePilotInvite } from "@/lib/auth/pilotInvites";
import { PILOT_INVITE_COOKIE } from "@/lib/auth/pilotInviteRules";
import { SignUpForm } from "./SignUpForm";

// The robot check and "Coming soon" are set in the vendor console, so read them per request.
export const dynamic = "force-dynamic";

export default async function SignUpPage({ searchParams }: { searchParams: Promise<{ invite?: string }> }) {
  const [keys, gate, cookieStore, params] = await Promise.all([activeTurnstileKeys(), getAccessGate(), cookies(), searchParams]);
  // While sign-up is "Coming soon", a pilot invitation opened in this browser opens the form as usual.
  const pilot = gate.signUpOpen ? null : await findUsablePilotInvite(cookieStore.get(PILOT_INVITE_COOKIE)?.value);
  return <SignUpForm turnstileSiteKey={keys?.siteKey ?? null} comingSoon={!gate.signUpOpen && !pilot} pilot={Boolean(pilot)} inviteInvalid={params.invite === "invalid"} />;
}
