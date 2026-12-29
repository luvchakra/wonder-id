import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getOptionalSupabasePublishableKey, getOptionalSupabaseUrl } from "@/lib/db/env";
import {
  SESSION_LAST_SEEN_COOKIE,
  SESSION_STARTED_COOKIE,
  GLOBAL_SESSION_LIMITS,
  checkSessionExpiry,
  isAuthServiceUnavailable,
  sessionLimitsFrom,
  type SessionLimits,
} from "@/lib/tenant/sessionSecurity";
import { TENANT_COOKIE_NAME } from "@/lib/tenant/getTenantContext";
import { baseAppHost, mainAddressRedirect, orgAddressRequired, parseTenantHost } from "@/lib/tenant/host";
import { isCrossSiteApiWrite } from "@/lib/security/origin";
import { isReturnPath } from "@/lib/auth/returnTo";

/**
 * Session limits per user, from their organizations' Global Configuration
 * (my_session_policy(), migration 0116: the strictest, never looser than
 * the global limits). Held for a minute per user so a page costs no extra
 * round trip; bounded, and keyed by user id, never shared between users
 * (§14). A failed read applies the global limits, which are the ceiling
 * anyway, so a failure never lengthens a session.
 */
const SESSION_POLICY_TTL_MS = 60_000;
const SESSION_POLICY_MAX = 5_000;
const sessionPolicyCache = new Map<string, { limits: SessionLimits; at: number }>();

async function sessionLimitsFor(supabase: ReturnType<typeof createServerClient>, userId: string): Promise<SessionLimits> {
  const now = Date.now();
  const hit = sessionPolicyCache.get(userId);
  if (hit && now - hit.at < SESSION_POLICY_TTL_MS) return hit.limits;
  const { data, error } = await supabase.rpc("my_session_policy");
  if (error) return GLOBAL_SESSION_LIMITS;
  const row = (Array.isArray(data) ? data[0] : data) as { idle_minutes?: number; max_hours?: number } | null;
  const limits = sessionLimitsFrom({ idleMinutes: row?.idle_minutes, maxHours: row?.max_hours });
  if (sessionPolicyCache.size >= SESSION_POLICY_MAX) sessionPolicyCache.clear();
  sessionPolicyCache.set(userId, { limits, at: now });
  return limits;
}

/**
 * Reachable without a session. Everything else under the matcher needs one.
 * /forgot-password and /update-password join this list alongside
 * /sign-in/up: a visitor resetting a password is by definition
 * unauthenticated when they land on /forgot-password, and /update-password
 * shows its own "Link expired" state for a missing/expired/already-used
 * recovery session (app/update-password/page.tsx) — that UX only ever runs
 * if the proxy lets the unauthenticated request through to it instead of
 * redirecting to /sign-in first.
 *
 * /help needs a session (owner request, 2026-10-16; it was public from
 * 2026-09-18). A signed-out visitor goes to sign-in and comes back to the
 * help page asked for (`next`, accepted only for /help and /platform-admin by the sign-in form).
 *
 * /careers is WonderID's public careers page (owner request, 2026-10-21):
 * open positions, the application form and an applicant's status page.
 *
 * /terms and /privacy are the Terms of Service and Privacy Policy (owner
 * request, 2026-12-24): anyone must be able to read them before signing up.
 *
 * /feedback is the Feedback / complaints form (owner request, 2026-12-29):
 * anyone can send one, signed in or not, also while sign-in is Coming soon.
 */
const PUBLIC_PATHS = ["/sign-in", "/sign-up", "/auth/", "/welcome", "/careers", "/terms", "/privacy", "/feedback", "/forgot-password", "/update-password", "/install", "/service-unavailable", "/tenant-not-found"];
/** Paths the idle/absolute session-expiry clock does not run on. */
const UNENFORCED_PATHS = [
  "/sign-in",
  "/sign-up",
  "/auth/callback",
  "/welcome",
  "/careers",
  "/terms",
  "/privacy",
  "/forgot-password",
  "/update-password",
];

/**
 * Refreshes the Supabase session cookie on every request (required by
 * @supabase/ssr), acts as a defense-in-depth check for the platform-admin
 * authorization boundary (CLAUDE.md non-negotiable #3 — the per-route
 * requirePlatformAdmin() check is the actual enforcement, this is
 * additional), and enforces idle/absolute session expiry
 * (FOUNDATION-P0-09) on top of Supabase Auth's own JWT expiry/refresh.
 */
// FOUNDATION-P0-22 — which tenant addresses exist, per host label, for a
// short time. Bounded (oldest entries dropped) and keyed by the address
// alone: it holds only "is there a tenant here", never tenant data.
const HOST_CACHE_TTL_MS = 30_000;
const HOST_CACHE_MAX = 500;
const hostCache = new Map<string, { found: boolean; at: number }>();

async function lookUpTenantHost(supabase: ReturnType<typeof createServerClient>, label: string): Promise<"found" | "missing" | "error"> {
  const hit = hostCache.get(label);
  if (hit && Date.now() - hit.at < HOST_CACHE_TTL_MS) return hit.found ? "found" : "missing";
  const { data, error } = await supabase.rpc("resolve_tenant_host", { p_subdomain: label, p_hostname: null });
  if (error) return "error";
  const found = Array.isArray(data) ? data.length > 0 : Boolean(data);
  if (hostCache.size >= HOST_CACHE_MAX) hostCache.delete(hostCache.keys().next().value as string);
  hostCache.set(label, { found, at: Date.now() });
  return found ? "found" : "missing";
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // The connector framework's receiving side (non-negotiable #20), which
  // includes the Runtime Gateway, is a separate boundary: senders
  // authenticate every call with their connection secret or agent API key
  // inside the route, and the runtime path must not depend on dashboard
  // request handling (master stories §25). So it skips the session refresh
  // and its GoTrue round trip entirely; no cookie is read or written.
  if (pathname.startsWith("/api/connect/")) {
    return NextResponse.next();
  }

  // FOUNDATION-P0-30 — a browser write to the JSON API from another origin
  // is refused before any session work (defence in depth on SameSite=Lax).
  if (isCrossSiteApiWrite({ method: request.method, pathname, origin: request.headers.get("origin"), host: request.headers.get("x-forwarded-host") ?? request.headers.get("host") })) {
    return NextResponse.json({ ok: false, error: { code: "CROSS_SITE_REQUEST", message: "Cross-site requests are not allowed" } }, { status: 403 });
  }

  // FOUNDATION-P0-31 — an automation credential (`Bearer wa_ac_…`) is
  // accepted only by the administration API, /api/v1/*, and is verified in
  // the route (lib/security/automationCredentials.ts), never here: no
  // cookie session is read or refreshed for it. The proxy only stamps the
  // method and path for the call's audit entry and a fresh request id (the
  // route checks the credential once per id), overwriting anything the
  // caller sent under those names.
  if (/^Bearer\s+wa_ac_/i.test(request.headers.get("authorization")?.trim() ?? "")) {
    if (!pathname.startsWith("/api/v1/")) {
      return NextResponse.json({ ok: false, error: { code: "UNAUTHENTICATED", message: "Automation credentials are accepted only on /api/v1/*" } }, { status: 401 });
    }
    const forwarded = new Headers(request.headers);
    forwarded.set("x-wonderid-request", `${request.method} ${pathname}`);
    forwarded.set("x-wonderid-request-id", crypto.randomUUID());
    return NextResponse.next({ request: { headers: forwarded } });
  }

  const response = NextResponse.next({ request });

  // The proxy runs ahead of EVERY route, so anything it throws becomes a
  // 500 on every URL in the deployment — including /welcome, which is a
  // static marketing page that touches no database. Read the two public
  // Supabase variables without throwing and, when the deployment has not
  // been given them, skip the session work entirely: there can be no
  // session to read or refresh, so every visitor is signed out and the
  // landing page is what "/" should serve. Routes that genuinely need the
  // database still fail loudly, in their own handlers, via the throwing
  // getters in lib/db/env.ts — this makes a misconfigured deployment
  // legible instead of uniformly broken, it does not paper over one.
  const supabaseUrl = getOptionalSupabaseUrl();
  const supabaseKey = getOptionalSupabasePublishableKey();
  if (!supabaseUrl || !supabaseKey) {
    if (pathname === "/") {
      return NextResponse.rewrite(new URL("/welcome", request.url), { request });
    }
    return response;
  }

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  // The session is read here with getClaims(): the access token's ES256
  // signature is verified locally against the project's JWKS (cached), and
  // the network is used only when the token has expired and @supabase/ssr
  // refreshes it (the new cookies are written here, before the route runs).
  //
  // Performance review (2026-10-19): this proxy runs at Vercel's edge, near
  // the visitor, not beside the database in sin1, so an auth-server round
  // trip from here cost about 450 ms per signed-in request. The check that
  // a session has not been revoked (logout is global and immediate, user
  // decision 2026-09-17) now happens in the route instead, in sin1 beside
  // Supabase: getSessionUser() (lib/tenant/session.ts) asks the auth server
  // once per request, in parallel with work it already does. Every route
  // that reads data goes through it (requirePermission, getTenantContext,
  // the layouts), so a revoked session still reads nothing.
  //
  // FOUNDATION-P0-22 — on a tenant address (`<slug>.<BASE_APP_HOST>`), the
  // tenant it names is looked up (cached briefly per host). An address that
  // names no tenant is a 404 on every path; a failed lookup fails closed as
  // "unavailable". The address never authorizes anything: that is still the
  // membership check. The session limits (cached per user) are read in the
  // same wave, so the proxy waits for at most one round trip.
  const hostTarget = parseTenantHost(request.headers.get("host"), baseAppHost());
  // Server-Timing (performance review 2026-10-19): how long the proxy's own
  // steps took, in milliseconds, so production shows where its time goes.
  // Durations only; nothing about the session or the organization.
  const t0 = performance.now();
  const { data: claimsData, error: authError } = await supabase.auth.getClaims();
  const tClaims = performance.now() - t0;
  const claims = claimsData?.claims;
  const user = claims?.sub ? { id: claims.sub, app_metadata: (claims.app_metadata ?? {}) as { automation?: unknown } } : null;
  const enforced = Boolean(user) && !UNENFORCED_PATHS.some((p) => pathname.startsWith(p));
  const timed = async <T,>(p: Promise<T>): Promise<[T, number]> => {
    const start = performance.now();
    const value = await p;
    return [value, performance.now() - start];
  };
  const [[hostLookup, tHost], [sessionLimits, tLimits]] = await Promise.all([
    timed(hostTarget.kind === "subdomain" ? lookUpTenantHost(supabase, hostTarget.label) : Promise.resolve(null)),
    timed(enforced && user ? sessionLimitsFor(supabase, user.id) : Promise.resolve(GLOBAL_SESSION_LIMITS)),
  ]);
  response.headers.set("Server-Timing", `claims;dur=${tClaims.toFixed(1)}, host;dur=${tHost.toFixed(1)}, limits;dur=${tLimits.toFixed(1)}`);

  // FOUNDATION-P0-31 — an automation credential's backing member never
  // holds a browser session: its password is never shown, and should a
  // session exist anyway it is ended and refused here.
  if (user?.app_metadata?.automation === true) {
    await supabase.auth.signOut({ scope: "local" });
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ ok: false, error: { code: "UNAUTHENTICATED", message: "Automation accounts cannot sign in" } }, { status: 401 });
    }
    return NextResponse.redirect(new URL("/sign-in", request.url));
  }

  if (hostTarget.kind === "invalid" || (hostTarget.kind === "subdomain" && hostLookup !== "found")) {
    const unavailable = hostLookup === "error";
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        unavailable
          ? { ok: false, error: { code: "TENANT_LOOKUP_UNAVAILABLE", message: "The organization could not be looked up; try again shortly" } }
          : { ok: false, error: { code: "TENANT_NOT_FOUND", message: "No organization is at this address" } },
        { status: unavailable ? 503 : 404 },
      );
    }
    if (!pathname.startsWith("/tenant-not-found") && !pathname.startsWith("/service-unavailable")) {
      return NextResponse.rewrite(new URL(unavailable ? "/service-unavailable" : "/tenant-not-found", request.url), { status: unavailable ? 503 : 404 });
    }
  }

  // Owner request (2026-10-13), with ORG_ADDRESS_REQUIRED: the main address
  // is the landing page and the product opens only on an organization's own
  // address. Signed-in people on the main address go to their organization
  // list (/organizations); the landing page, signing in, the vendor console
  // and the API stay here. The address still never authorizes anything.
  if (hostTarget.kind === "base" && orgAddressRequired()) {
    const to = mainAddressRedirect(pathname, Boolean(user));
    if (to && to !== pathname) {
      return NextResponse.redirect(new URL(to, request.url));
    }
  }

  // Enforcement moved here from the customer layout so a session the auth
  // server has rejected never reaches a route whose local check would
  // still pass. "Presented a session cookie but the server rejected it"
  // is distinguished from "no session at all": the former is refused on
  // every path, the latter is refused on protected pages and passed
  // through on the API, whose routes without a session (the cron job, the
  // billing webhooks, the SSO domain lookup) hold their own credentials and
  // gate themselves.
  if (!user) {
    const presentedSession = request.cookies
      .getAll()
      .some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
    const isApi = pathname.startsWith("/api/");
    const isPublicPage = pathname === "/" || PUBLIC_PATHS.some((p) => pathname.startsWith(p));

    // The auth server could not be reached: still no access (fail closed),
    // but say so truthfully rather than "your session expired" (§17.5).
    if (presentedSession && isAuthServiceUnavailable(authError) && !isPublicPage) {
      if (isApi) {
        return NextResponse.json(
          { ok: false, error: { code: "AUTH_UNAVAILABLE", message: "The sign-in service is unavailable; try again shortly" } },
          { status: 503, headers: { "Retry-After": "30" } },
        );
      }
      return NextResponse.rewrite(new URL("/service-unavailable", request.url), { status: 503, headers: { "Retry-After": "30" } });
    }

    if (isApi && presentedSession) {
      return NextResponse.json(
        { ok: false, error: { code: "UNAUTHENTICATED", message: "Session is no longer valid" } },
        { status: 401 },
      );
    }
    if (!isApi && !isPublicPage) {
      const signIn = new URL("/sign-in", request.url);
      if (presentedSession) signIn.searchParams.set("reason", "expired");
      // A signed-out admin opening a console link comes back to it after signing in (25 Dec 2026).
      if (isReturnPath(pathname)) signIn.searchParams.set("next", pathname + request.nextUrl.search);
      return NextResponse.redirect(signIn);
    }
  }

  // EXPERIENCE-P0-14 — the public landing page lives at /welcome but is
  // SERVED at "/" for signed-out visitors. A rewrite (not a redirect) keeps
  // the URL at "/" while rendering the marketing tree, which lets the
  // landing page and the authenticated Overview share the root path without
  // two route groups both declaring a `page.tsx` for it.
  // FOUNDATION-P0-22 — an organization's own address opens its sign-in
  // page, never the marketing page (spec §28: no picker, no detour).
  const onTenantAddress = hostTarget.kind === "subdomain";
  if (!user && onTenantAddress && (pathname === "/" || pathname.startsWith("/welcome") || pathname.startsWith("/sign-up"))) {
    return NextResponse.redirect(new URL("/sign-in", request.url));
  }
  if (!user && pathname === "/") {
    return NextResponse.rewrite(new URL("/welcome", request.url), { request });
  }
  // A signed-in user has no use for the marketing page; send them to the app.
  if (user && pathname === "/welcome") {
    return NextResponse.redirect(new URL("/", request.url));
  }

  if (user && enforced) {
    const startedAt = request.cookies.get(SESSION_STARTED_COOKIE)?.value;
    const lastSeen = request.cookies.get(SESSION_LAST_SEEN_COOKIE)?.value;
    const { expired } = checkSessionExpiry(
      startedAt ? Number(startedAt) : null,
      lastSeen ? Number(lastSeen) : null,
      Date.now(),
      sessionLimits,
    );

    if (expired) {
      // Same global scope as signOutAction(), stated explicitly so the two
      // sign-out paths cannot drift apart on a supabase-js upgrade. Note
      // this is the IDLE/ABSOLUTE-EXPIRY path, not a user-initiated logout:
      // it means timing out on one device also ends the user's sessions
      // elsewhere. That is the current behaviour (it was always the
      // library default) and is consistent with the product's global
      // posture, but it was not separately decided — flagged here rather
      // than changed.
      await supabase.auth.signOut({ scope: "global" });
      const redirectResponse = NextResponse.redirect(new URL("/sign-in?reason=expired", request.url));
      redirectResponse.cookies.delete(SESSION_STARTED_COOKIE);
      redirectResponse.cookies.delete(SESSION_LAST_SEEN_COOKIE);
      redirectResponse.cookies.delete(TENANT_COOKIE_NAME);
      return redirectResponse;
    }

    response.cookies.set(SESSION_LAST_SEEN_COOKIE, Date.now().toString(), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
    });
    if (!startedAt) {
      // A session established before this story shipped (or the SSO
      // callback path, which stamps its own cookies) — backfill so the
      // absolute-timeout clock starts now rather than never triggering.
      response.cookies.set(SESSION_STARTED_COOKIE, Date.now().toString(), {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
      });
    }
  }

  return response;
}

// Public static files skip the proxy: the build's assets, the site icons,
// the brand artwork (public/brand/), which the sign-in page shows before
// anyone has a session, the RFC 9116 security.txt (public/.well-known/),
// which must be public, and the web app manifest (app/manifest.ts,
// EXPERIENCE-P0-26), which browsers fetch without cookies, so behind the
// session check it would be a redirect to /sign-in and the app could never
// be installed. None of it is tenant data.
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|manifest.webmanifest|robots.txt|brand/|\.well-known/).*)"],
};
