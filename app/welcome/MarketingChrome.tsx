import { LinkButton, ThemeToggle, WonderIDLogo } from "@/modules/ui";
import { BrandHomeLink } from "@/modules/ui/BrandContext";
import { getAccessGate } from "@/lib/auth/accessGate";
import { SignUpLink } from "./SignUpLink";

/** `wide`: shown only from xl up, so the header never overflows at 1024px. */
const NAV = [
  { href: "#benefits", label: "What you get", wide: true },
  { href: "#identities", label: "Identities" },
  { href: "#agents", label: "AI agents" },
  { href: "#trust", label: "Security" },
  { href: "#how-it-works", label: "How it works", wide: true },
  { href: "#pricing", label: "Pricing" },
  { href: "/careers", label: "Careers", wide: true },
] as const;

/**
 * The marketing header and frame, shared by the landing page, the careers
 * pages (`app/careers`) and the Terms and Privacy pages (`app/(legal)`). Off
 * the landing page the section links point back to it (`/#…`); Careers is
 * always `/careers`, since the landing page lists jobs only when some are open. It renders for
 * signed-out visitors, so it must never call getTenantContext() or anything
 * that assumes a user.
 */
export async function MarketingChrome({
  children,
  page = "landing",
}: {
  children: React.ReactNode;
  page?: "landing" | "careers" | "legal";
}) {
  const offLanding = page !== "landing";
  const gate = await getAccessGate();
  return (
    <div className="min-h-screen bg-background">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:text-sm focus:text-foreground focus:outline focus:outline-2 focus:outline-ring"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
          <BrandHomeLink className="flex items-center">
            <WonderIDLogo size={30} priority alt="" />
          </BrandHomeLink>

          <nav aria-label="Primary" className="ml-6 hidden items-center gap-6 lg:flex">
            {NAV.map((item) => (
              <a
                key={item.href}
                href={offLanding && item.href.startsWith("#") ? `/${item.href}` : item.href}
                aria-current={page === "careers" && item.href === "/careers" ? "page" : undefined}
                className={`whitespace-nowrap text-sm text-muted-foreground transition-colors hover:text-foreground ${"wide" in item && item.wide ? "hidden xl:inline" : ""}`}
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="ml-auto flex min-w-0 items-center gap-2">
            {/* The toggle is a three-option segmented control; below `sm` the
                header cannot hold it alongside the wordmark and the primary
                CTA without overflowing, and the page still follows the OS
                colour scheme there. */}
            <span className="hidden sm:inline-flex">
              <ThemeToggle />
            </span>
            <LinkButton href="/sign-in" variant="ghost" size="sm" className="hidden whitespace-nowrap sm:inline-flex">
              Log in
            </LinkButton>
            <SignUpLink comingSoon={!gate.signUpOpen} size="sm" className="shrink-0 rounded-full px-4">
              Get started
            </SignUpLink>
          </div>
        </div>
      </header>

      <main id="main">{children}</main>
    </div>
  );
}
