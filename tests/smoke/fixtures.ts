import { test as base, expect } from "@playwright/test";

/**
 * Gets the release checks past Vercel's sign-in, which every build address has
 * except the live one (docs/releases.md). Vercel lets this repository's release
 * workflow in by the identity GitHub signs for the run (Deployment Protection,
 * Trusted Sources), so no key is stored anywhere. The pass lasts minutes, is
 * masked in the log, and is sent only to the checked build's own address:
 * never to the live site, a redirect target elsewhere, or any other host.
 */
const ASK = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
const WITH = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
const site = new URL(process.env.SMOKE_URL ?? "http://localhost").origin;
export const closed = /\.vercel\.app$/.test(new URL(site).hostname) && Boolean(ASK);

let pass = "";
let until = 0;
async function entry(): Promise<Record<string, string>> {
  if (!closed) return {};
  if (Date.now() > until) {
    const res = await fetch(`${ASK}&audience=${encodeURIComponent("https://github.com/luvchakra")}`, { headers: { Authorization: `Bearer ${WITH}` } });
    if (!res.ok) throw new Error(`GitHub gave no identity token (${res.status})`);
    pass = ((await res.json()) as { value: string }).value;
    until = Date.now() + 120_000;
    console.log(`::add-mask::${pass}`);
  }
  return { "x-vercel-trusted-oidc-idp-token": pass };
}

export const test = base.extend({
  context: async ({ context }, provide) => {
    // Fetched here without following redirects and handed back as is: the browser follows a redirect
    // itself, so a request to another address (a sign-in page, say) goes out without the pass.
    if (closed)
      await context.route(
        (u) => u.origin === site,
        async (r) => {
          const headers = { ...r.request().headers(), ...(await entry()) };
          // The page has moved on or closed, or the address didn't answer: then the page's own check fails.
          try {
            await r.fulfill({ response: await r.fetch({ headers, maxRedirects: 0 }) });
          } catch {
            await r.abort().catch(() => undefined);
          }
        },
      );
    // Added last, so it is asked first. Pictures, video, fonts and pages fetched ahead in case
    // someone clicks only use up hosting here; everything else goes on as above.
    await context.route("**/*", (r) => {
      const q = r.request();
      const ahead = q.headers()["next-router-prefetch"] || q.headers()["purpose"] === "prefetch";
      return ahead || ["image", "media", "font"].includes(q.resourceType()) ? r.abort() : r.fallback();
    });
    await provide(context);
    // Pictures and fonts may still be on their way when a check is done.
    await context.unrouteAll({ behavior: "ignoreErrors" });
  },
  // Requests to the checked site by path; redirects are not followed, so the pass never leaves it.
  request: async ({ playwright }, provide) => {
    const c = await playwright.request.newContext({ baseURL: site });
    const wrap = (method: "get" | "post") => async (path: string, o: Parameters<typeof c.get>[1] = {}) => c[method](path, { maxRedirects: 0, ...o, headers: { ...o.headers, ...(await entry()) } });
    await provide({ get: wrap("get"), post: wrap("post") } as unknown as typeof c);
    await c.dispose();
  },
});
export { expect };
