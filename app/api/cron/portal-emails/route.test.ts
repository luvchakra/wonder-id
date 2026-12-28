// @vitest-environment node
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const publish = vi.fn();
vi.mock("@/modules/operations/service", () => ({ platformAdminEmails: vi.fn(), publishEmailCatalogue: (...a: unknown[]) => publish(...a) }));

import { GET } from "./route";

const call = (auth?: string) => GET(new NextRequest("https://id.wonderapps.biz/api/cron/portal-emails", { headers: auth ? { authorization: auth } : {} }));

describe("daily email list for the WonderApps portal", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    publish.mockReset().mockResolvedValue("published");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("refuses a call without the cron secret", async () => {
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong!")).status).toBe(401);
    expect(publish).not.toHaveBeenCalled();
  });

  it("publishes with the cron secret, and reports a refused publish", async () => {
    expect((await call("Bearer s3cret")).status).toBe(200);
    publish.mockResolvedValue("failed");
    expect((await call("Bearer s3cret")).status).toBe(502);
  });
});
