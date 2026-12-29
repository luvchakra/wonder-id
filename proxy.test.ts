// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";

let getUserResult: { data: { user: null }; error: unknown } = { data: { user: null }, error: null };
// FOUNDATION-P0-22 — which labels name an organization, and how often the lookup is asked.
let knownLabels = new Set<string>();
let lookupFails = false;
const rpc = vi.fn(async (_fn: string, args: { p_subdomain: string | null }) =>
  lookupFails ? { data: null, error: { message: "db down" } } : { data: knownLabels.has(args.p_subdomain ?? "") ? [{ tenant_id: "t1", name: "Acme", slug: args.p_subdomain, status: "active" }] : [], error: null },
);
// The proxy reads the session with getClaims() (performance review 2026-10-19): no session here, with the given error.
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getClaims: async () => ({ data: null, error: getUserResult.error }), signOut: vi.fn() }, rpc }) }));
vi.mock("@/lib/db/env", () => ({ getOptionalSupabaseUrl: () => "https://example.supabase.co", getOptionalSupabasePublishableKey: () => "pk" }));
vi.mock("@/lib/tenant/getTenantContext", () => ({ TENANT_COOKIE_NAME: "wa_tenant" }));

import { config, proxy } from "./proxy";

const withSession = (path: string) => new NextRequest(`http://localhost${path}`, { headers: { cookie: "sb-abc-auth-token=x" } });

beforeEach(() => {
  getUserResult = { data: { user: null }, error: null };
  knownLabels = new Set();
  lookupFails = false;
  rpc.mockClear();
  delete process.env.BASE_APP_HOST;
});

describe("proxy when the auth server cannot be reached (fail closed, truthfully)", () => {
  beforeEach(() => {
    getUserResult = { data: { user: null }, error: { name: "AuthRetryableFetchError", status: 0, message: "fetch failed" } };
  });

  it("an API call gets 503 AUTH_UNAVAILABLE, not 401", async () => {
    const res = await proxy(withSession("/api/v1/access/accounts"));
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("30");
    expect((await res.json()).error.code).toBe("AUTH_UNAVAILABLE");
  });

  it("a page is answered by the service-unavailable page with 503, and never by the app", async () => {
    const res = await proxy(withSession("/access"));
    expect(res.status).toBe(503);
    expect(res.headers.get("x-middleware-rewrite")).toMatch(/\/service-unavailable$/);
    expect(res.headers.get("location")).toBeNull();
  });

  it("a public page still passes through", async () => {
    const res = await proxy(withSession("/sign-in"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });
});

describe("proxy when the auth server rejects the session (unchanged)", () => {
  it("a page redirects to sign-in with the expired reason; an API call gets 401", async () => {
    getUserResult = { data: { user: null }, error: { name: "AuthApiError", status: 403, message: "Session not found" } };
    const page = await proxy(withSession("/access"));
    expect(page.status).toBe(307);
    expect(page.headers.get("location")).toMatch(/\/sign-in\?reason=expired$/);
    const api = await proxy(withSession("/api/v1/access/accounts"));
    expect(api.status).toBe(401);
  });
});

describe("the help guide needs a session (owner request, 2026-10-16)", () => {
  it("signed out, a help page goes to sign-in and names the page to come back to", async () => {
    const plain = await proxy(new NextRequest("http://localhost/help"));
    expect(plain.status).toBe(307);
    expect(plain.headers.get("location")).toMatch(/\/sign-in\?next=%2Fhelp$/);
    const withQuery = await proxy(new NextRequest("http://localhost/help?q=reviews"));
    expect(withQuery.headers.get("location")).toMatch(/\/sign-in\?next=%2Fhelp%3Fq%3Dreviews$/);
  });

  it("signed out, a vendor console link goes to sign-in and comes back to it (25 Dec 2026)", async () => {
    const res = await proxy(new NextRequest("http://localhost/platform-admin/email"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toMatch(/\/sign-in\?next=%2Fplatform-admin%2Femail$/);
  });

  it("other protected pages do not carry a return address", async () => {
    const res = await proxy(new NextRequest("http://localhost/access"));
    expect(res.headers.get("location")).toMatch(/\/sign-in$/);
  });
});

describe("the careers page is public (owner request, 2026-10-21)", () => {
  it("signed out, the careers list, a job and the status page pass through without a session", async () => {
    for (const path of ["/careers", "/careers/ejob_123", "/careers/status?t=wjst_x"]) {
      const res = await proxy(new NextRequest(`http://localhost${path}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    }
  });
});

describe("the Feedback / complaints form is public (owner request, 2026-12-29)", () => {
  it("signed out, /feedback passes through without a session", async () => {
    for (const path of ["/feedback", "/feedback?kind=complaint&from=/help"]) {
      const res = await proxy(new NextRequest(`http://localhost${path}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    }
  });
});

describe("the Terms and Privacy pages are public (owner request, 2026-12-24)", () => {
  it("signed out, /terms and /privacy pass through without a session", async () => {
    for (const path of ["/terms", "/privacy", "/privacy#cookies"]) {
      const res = await proxy(new NextRequest(`http://localhost${path}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("a protected page beside them still needs a session", async () => {
    const res = await proxy(new NextRequest("http://localhost/my-privacy"));
    expect(res.headers.get("location")).toMatch(/\/sign-in$/);
  });
});

describe("proxy on tenant addresses (FOUNDATION-P0-22)", () => {
  const at = (host: string, path: string) => new NextRequest(`http://${host}${path}`, { headers: { host } });
  beforeEach(() => {
    process.env.BASE_APP_HOST = "wonderid.example";
  });

  it("an address that names no organization is a 404 on pages and on the API", async () => {
    const page = await proxy(at("nobody.wonderid.example", "/sign-in"));
    expect(page.status).toBe(404);
    expect(page.headers.get("x-middleware-rewrite")).toMatch(/\/tenant-not-found$/);
    const api = await proxy(at("nobody.wonderid.example", "/api/v1/agents"));
    expect(api.status).toBe(404);
    expect((await api.json()).error.code).toBe("TENANT_NOT_FOUND");
  });

  it("a malformed or reserved address is a 404 without asking the database", async () => {
    expect((await proxy(at("www.wonderid.example", "/"))).status).toBe(404);
    expect((await proxy(at("a.b.wonderid.example", "/"))).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("an organization's address passes to the app (sign-in is public), and the lookup is cached", async () => {
    knownLabels.add("acme-corp");
    const first = await proxy(at("acme-corp.wonderid.example", "/sign-in"));
    expect(first.status).toBe(200);
    expect(first.headers.get("x-middleware-rewrite")).toBeNull();
    await proxy(at("acme-corp.wonderid.example", "/forgot-password"));
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("signed out, the organization's address opens its sign-in page, not the marketing page or sign-up", async () => {
    knownLabels.add("acme-corp");
    for (const path of ["/", "/welcome", "/sign-up"]) {
      const res = await proxy(at("acme-corp.wonderid.example", path));
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toMatch(/\/sign-in$/);
    }
  });

  it("a failed lookup fails closed as unavailable, never as another organization", async () => {
    lookupFails = true;
    const page = await proxy(at("beta-corp.wonderid.example", "/"));
    expect(page.status).toBe(503);
    expect(page.headers.get("x-middleware-rewrite")).toMatch(/\/service-unavailable$/);
  });

  it("the bare host and hosts outside the scheme are unchanged", async () => {
    expect((await proxy(at("wonderid.example", "/sign-in"))).status).toBe(200);
    expect((await proxy(at("preview.vercel.app", "/sign-in"))).status).toBe(200);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("proxy matcher (which paths skip the session check)", () => {
  const matches = (url: string) => unstable_doesMiddlewareMatch({ config, url });

  it("lets the web app manifest and the app icons through without a session (EXPERIENCE-P0-26)", () => {
    // Browsers fetch the manifest without cookies; behind the proxy it would redirect to /sign-in.
    expect(matches("/manifest.webmanifest")).toBe(false);
    expect(matches("/brand/app/icon-512.png")).toBe(false);
    expect(matches("/apple-icon.png")).toBe(false);
  });

  it("serves robots.txt to crawlers without a session", () => {
    // Behind the proxy it redirected (307) instead of serving the file.
    expect(matches("/robots.txt")).toBe(false);
  });

  it("still runs on every page and API route", () => {
    for (const path of ["/", "/sign-in", "/agents", "/platform-admin", "/api/v1/search", "/manifest"]) expect(matches(path), path).toBe(true);
  });
});
