// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockRun = vi.fn();
const mockReport = vi.fn();
vi.mock("@/modules/integrations/service", () => ({ runScheduledSyncs: (...a: unknown[]) => mockRun(...a) }));
vi.mock("@/modules/operations/service", () => ({ reportJobFailures: (...a: unknown[]) => mockReport(...a) }));

import { GET } from "./route";

const request = (auth?: string) => new NextRequest("https://id.example/api/cron/connector-syncs", { headers: auth ? { authorization: auth } : {} });

describe("connector-syncs cron: failure alerts", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    mockRun.mockReset().mockResolvedValue({ due: 3, started: 3, skipped: 0, failed: 1, syncsFailed: 2, deferred: 0, filesPurged: 0 });
    mockReport.mockReset().mockResolvedValue(undefined);
  });

  it("reports the run's failed syncs", async () => {
    const res = await GET(request("Bearer s3cret"));
    expect(res.status).toBe(200);
    expect(mockReport).toHaveBeenCalledWith("connector-syncs", { "syncs that could not start": 1, "syncs that failed": 2 });
  });

  it("refuses a caller without the cron secret, and reports nothing", async () => {
    const res = await GET(request("Bearer wrong!"));
    expect(res.status).toBe(401);
    expect(mockRun).not.toHaveBeenCalled();
    expect(mockReport).not.toHaveBeenCalled();
  });
});
