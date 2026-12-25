import { activeTurnstileKeys } from "@/lib/security/turnstile";
import { SignUpForm } from "./SignUpForm";

// The robot check is turned on or off in the vendor console, so read it per request.
export const dynamic = "force-dynamic";

export default async function SignUpPage() {
  const keys = await activeTurnstileKeys();
  return <SignUpForm turnstileSiteKey={keys?.siteKey ?? null} />;
}
