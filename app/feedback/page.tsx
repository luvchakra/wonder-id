import Link from "next/link";
import { getSessionUser } from "@/lib/tenant/session";
import { activeTurnstileKeys } from "@/lib/security/turnstile";
import { isFeedbackKind, normalizeFeedbackPage } from "@/lib/feedback/rules";
import { AuthShell } from "@/modules/ui";
import { FeedbackForm } from "./FeedbackForm";

// Signed in or not, and the robot check, are read per request.
export const dynamic = "force-dynamic";

export const metadata = { title: "Feedback / complaints" };

/**
 * Feedback / complaints (owner request, 29 Dec 2026). Open to everyone,
 * also while sign-up and sign-in are "Coming soon". `?kind=complaint`
 * preselects the choice; `?from=/path` records the page it was opened from.
 */
export default async function FeedbackPage({ searchParams }: { searchParams: Promise<{ kind?: string; from?: string }> }) {
  const [user, params] = await Promise.all([getSessionUser(), searchParams]);
  const turnstile = user ? null : await activeTurnstileKeys();
  return (
    <AuthShell
      title="Feedback / complaints"
      subtitle="Tell the WonderID team what works, what doesn't, or what went wrong."
      footer={
        user ? (
          <Link href="/" className="font-medium text-primary hover:underline">
            Back to WonderID
          </Link>
        ) : (
          <Link href="/welcome" className="font-medium text-primary hover:underline">
            Back to the home page
          </Link>
        )
      }
    >
      <FeedbackForm
        signedIn={Boolean(user)}
        initialKind={isFeedbackKind(params.kind) ? params.kind : "feedback"}
        page={normalizeFeedbackPage(params.from)}
        turnstileSiteKey={turnstile?.siteKey ?? null}
      />
    </AuthShell>
  );
}
