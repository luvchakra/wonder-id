// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrivacy = vi.fn();
const mockPurge = vi.fn();
const mockReport = vi.fn();
vi.mock("@/modules/privacy/service", () => ({ runPrivacyJobs: () => mockPrivacy() }));
vi.mock("@/modules/integrations/service", () => ({ purgeConnectorTraffic: () => mockPurge() }));
vi.mock("@/modules/operations/service", () => ({ reportJobFailures: (...a: unknown[]) => mockReport(...a) }));

import { GET } from "./route";

const request = () => new NextRequest("https://id.example/api/cron/privacy", { headers: { authorization: "Bearer s3cret" } });

describe("privacy cron: failure alerts", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    mockReport.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("counts organizations that failed and a failed traffic purge, without naming them", async () => {
    mockPrivacy.mockResolvedValue({ tenants: 3, retention: {}, reminders: { t1: { requestReminders: 0 }, t2: { failed: "boom" }, t3: { failed: "x" } } });
    mockPurge.mockRejectedValue(new Error("down"));
    await GET(request());
    expect(mockReport).toHaveBeenCalledWith("privacy", { "organizations not processed": 2, "connector traffic purges": 1 });
  });

  it("reports zero failures on a clean run", async () => {
    mockPrivacy.mockResolvedValue({ tenants: 1, retention: {}, reminders: { t1: { requestReminders: 1 } } });
    mockPurge.mockResolvedValue(4);
    await GET(request());
    expect(mockReport).toHaveBeenCalledWith("privacy", { "organizations not processed": 0, "connector traffic purges": 0 });
  });
});
