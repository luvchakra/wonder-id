import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

describe("GET /api/version", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("answers the first 12 characters of the commit, never cached", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "0123456789abcdef0123456789abcdef01234567");
    const res = GET();
    expect(await res.json()).toEqual({ version: "0123456789ab" });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("says local when no commit is known", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", undefined as unknown as string);
    expect(await GET().json()).toEqual({ version: "local" });
  });
});
