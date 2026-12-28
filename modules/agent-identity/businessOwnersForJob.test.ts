// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/audit/writeAudit", () => ({ writeAudit: vi.fn() }));
vi.mock("@/modules/operations/service", () => ({ notify: vi.fn() }));

const calls: Array<[string, ...unknown[]]> = [];
let rows: Record<string, unknown>[] = [];
let failWith: string | null = null;
function query() {
  const q: Record<string, (...a: unknown[]) => unknown> = {};
  for (const m of ["select", "eq", "in", "is"]) q[m] = (...a: unknown[]) => (calls.push([m, ...a]), q);
  q.order = async (...a: unknown[]) => (calls.push(["order", ...a]), failWith ? { data: null, error: { message: failWith } } : { data: rows, error: null });
  return q;
}
vi.mock("@/lib/db/supabaseServer", () => ({
  supabaseServer: () => {
    throw new Error("a job has no session");
  },
  supabaseServiceRole: () => ({ from: (t: string) => (calls.push(["from", t]), query()) }),
}));

import { businessOwnersForJob } from "./owners";

beforeEach(() => {
  calls.length = 0;
  rows = [];
  failWith = null;
});

describe("businessOwnersForJob — owners for a session-less job", () => {
  it("reads the agents' business owners in the caller's tenant only, in one query", async () => {
    rows = [
      { tenant_id: "tenant-a", agent_id: "agent-1", user_id: "u1" },
      { tenant_id: "tenant-a", agent_id: "agent-1", user_id: "u-later" },
      { tenant_id: "tenant-b", agent_id: "agent-2", user_id: "intruder" },
    ];
    const owners = await businessOwnersForJob("tenant-a", ["agent-1", "agent-2", "agent-1"]);
    expect([...owners]).toEqual([["agent-1", "u1"]]);
    expect(calls).toContainEqual(["eq", "tenant_id", "tenant-a"]);
    expect(calls).toContainEqual(["in", "agent_id", ["agent-1", "agent-2"]]);
    expect(calls).toContainEqual(["eq", "owner_type", "business_owner"]);
    expect(calls).toContainEqual(["is", "removed_at", null]);
    expect(calls.filter((c) => c[0] === "from")).toHaveLength(1);
  });

  it("makes no query for no agents, and reports a failed read", async () => {
    expect((await businessOwnersForJob("tenant-a", [])).size).toBe(0);
    expect(calls).toHaveLength(0);
    failWith = "down";
    await expect(businessOwnersForJob("tenant-a", ["agent-1"])).rejects.toMatchObject({ code: "QUERY_FAILED" });
  });
});
