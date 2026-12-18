import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/supabaseServer", () => ({ supabaseServiceRole: () => ({}) }));
vi.mock("@/lib/audit/writeAudit", () => ({ writeAudit: async () => undefined }));

import { walkChain } from "./integrity";

const row = (checked: number, first: number | null, last: number | null, broken: number | null = null, reason: string | null = null) => ({
  data: [{ checked, first_seq: first, last_seq: last, broken_at_seq: broken, reason }],
  error: null,
});

describe("walkChain (audit chain verified in ranges, migration 0212)", () => {
  it("continues each range from the last row checked and adds them up", async () => {
    const calls: (number | null)[] = [];
    const parts = [row(5_000, 1, 5_000), row(5_000, 5_001, 10_000), row(5, 10_001, 10_005)];
    const out = await walkChain(async (after) => (calls.push(after), parts.shift()!));
    expect(calls).toEqual([null, 5_000, 10_000]);
    expect(out).toEqual({ checked: 10_005, first_seq: 1, last_seq: 10_005, broken_at_seq: null, reason: null });
  });

  it("stops at the first break and reports it", async () => {
    const parts = [row(5_000, 1, 5_000), row(7, 5_001, 5_007, 5_007, "row content does not match its hash")];
    const out = await walkChain(async () => parts.shift()!);
    expect(out).toMatchObject({ checked: 5_007, broken_at_seq: 5_007, reason: "row content does not match its hash" });
  });

  it("an empty trail is one call with nothing checked", async () => {
    const fn = vi.fn(async () => row(0, null, null));
    expect(await walkChain(fn)).toEqual({ checked: 0, first_seq: null, last_seq: null, broken_at_seq: null, reason: null });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("a failed range fails the whole verification, never reports intact", async () => {
    const parts = [row(5_000, 1, 5_000), { data: null, error: { message: "canceling statement due to statement timeout" } }];
    await expect(walkChain(async () => parts.shift()!)).rejects.toMatchObject({ code: "VERIFY_FAILED" });
  });
});
