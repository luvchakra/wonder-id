import { afterEach, describe, expect, it, vi } from "vitest";

// next.config.ts adds the configured Supabase origin to connect-src only for a
// loopback address (the throwaway E2E database, scripts/e2e-local-db.sh).
async function connectSrc(url: string | undefined): Promise<string> {
  vi.resetModules();
  if (url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = url;
  const config = (await import("../../next.config")).default;
  const rules = await config.headers!();
  const csp = rules[0].headers.find((h) => h.key === "Content-Security-Policy")!.value;
  return csp.split("; ").find((d) => d.startsWith("connect-src"))!;
}

const original = process.env.NEXT_PUBLIC_SUPABASE_URL;
afterEach(() => {
  if (original === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = original;
});

describe("CSP connect-src", () => {
  it("is unchanged for a hosted Supabase project", async () => {
    expect(await connectSrc("https://ekgyjwoenteadaaqakmd.supabase.co")).toBe("connect-src 'self' https://*.supabase.co");
  });

  it("allows a local Supabase on a loopback address", async () => {
    expect(await connectSrc("http://127.0.0.1:54321")).toBe("connect-src 'self' https://*.supabase.co http://127.0.0.1:54321");
    expect(await connectSrc("http://localhost:54321")).toBe("connect-src 'self' https://*.supabase.co http://localhost:54321");
  });

  it("never allows any other origin, or a missing or malformed URL", async () => {
    for (const url of ["http://evil.example", "https://127.0.0.1.evil.example", "http://10.0.0.5:54321", "not a url", "", undefined]) {
      expect(await connectSrc(url)).toBe("connect-src 'self' https://*.supabase.co");
    }
  });
});
