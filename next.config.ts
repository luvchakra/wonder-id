import type { NextConfig } from "next";

// FOUNDATION-P0-05.3 — baseline HTTP security headers. A CSP baseline that
// still allows Supabase Auth's SSO redirects and Next.js's own inline
// runtime bootstrap script; frame-ancestors 'none' blocks this app from
// ever being iframed (no legitimate reason to embed WonderAgent).
// The end-to-end suite runs against a throwaway local Supabase
// (scripts/e2e-local-db.sh, http://127.0.0.1:54321). Its origin joins
// connect-src only when the configured URL is a loopback address, so a
// production build's policy is unchanged.
function localSupabaseOrigin(): string {
  try {
    const url = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
    return url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname) ? ` ${url.origin}` : "";
  } catch {
    return "";
  }
}

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // FOUNDATION-P0-30 — IT security hardening (2026-10-01): HTTPS only for
  // two years including tenant subdomains (preload-eligible); the window
  // is isolated from cross-origin openers; this app's responses are not
  // embeddable by other sites; no DNS prefetch leakage; and powerful
  // browser features are off. Payment needs no Payment Request API since
  // checkout is on the provider's hosted page.
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), interest-cohort=(), browsing-topics=()" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      // ID-27: Cloudflare Turnstile, the robot check on the sign-up form,
      // loads its script and runs its challenge in a frame from this host.
      "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      `connect-src 'self' https://*.supabase.co${localSupabaseOrigin()}`,
      "frame-ancestors 'none'",
      "frame-src https://challenges.cloudflare.com",
      "object-src 'none'",
      "base-uri 'self'",
      // PLATFORM-P1-04: a checkout form's redirect lands on the provider's
      // hosted page (Stripe Checkout / Billing Portal, Razorpay's link).
      "form-action 'self' https://checkout.stripe.com https://billing.stripe.com https://rzp.io https://api.razorpay.com",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  // Do not advertise the framework in every response.
  poweredByHeader: false,
  // Vercel builds skip `next build`'s own TypeScript pass (34s of a ~90s
  // deploy, 2026-10-09). The same `tsc --noEmit` is CI's "typecheck" job,
  // which must be green before a pull request merges (CLAUDE.md §19.6).
  // Local and E2E builds still type-check.
  typescript: { ignoreBuildErrors: process.env.VERCEL === "1" },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  // Owner request 2026-10-14: the opt-in that lets the one installed app
  // (main address) open this organization address in its window. Public,
  // like the manifest; proxy.ts never runs on /.well-known/.
  async rewrites() {
    return [{ source: "/.well-known/web-app-origin-association", destination: "/web-app-origin-association" }];
  },
  experimental: {
    // Keep a visited dynamic route's payload in the client router cache
    // for 30s, so Back/Forward and re-clicking a nav item paint instantly
    // from memory instead of re-rendering on the server. Thirty seconds is
    // short enough that governance data — findings, lifecycle states —
    // never reads stale for long; every mutation goes through a server
    // action that revalidates anyway.
    staleTimes: { dynamic: 30, static: 180 },
    // Tree-shake these at the import site instead of pulling their whole
    // barrel into every chunk that touches one icon or one chart type.
    optimizePackageImports: ["lucide-react", "recharts"],
  },
};

export default nextConfig;
