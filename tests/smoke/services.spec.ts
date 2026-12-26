import { expect, test } from "@playwright/test";

/** The parts behind the pages, as a signed-out visitor sees them. Nothing here signs in, sends or saves. */
test("it is the version being released", async ({ request }) => {
  test.skip(!process.env.RELEASE_SHA, "No version to compare with.");
  const { version } = await (await request.get("/.well-known/version.json")).json();
  expect(process.env.RELEASE_SHA!.slice(0, version.length)).toBe(version);
});

test("the vendor console sends a signed-out visitor to sign in", async ({ request }) => {
  const res = await request.get("/platform-admin", { maxRedirects: 0 });
  expect([307, 308]).toContain(res.status());
  expect(res.headers().location).toMatch(/\/sign-in/);
});

test("the customer API refuses a request without a session", async ({ request }) => {
  expect((await request.get("/api/v1/identities")).status()).toBe(401);
  expect((await request.get("/api/v1/agents")).status()).toBe(401);
});

test("the security contact is published", async ({ request }) => {
  const res = await request.get("/.well-known/security.txt");
  expect(res.status()).toBe(200);
  expect(await res.text()).toMatch(/^Contact:/m);
});
