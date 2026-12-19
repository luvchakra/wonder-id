import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/supabaseServer", () => ({ supabaseServiceRole: () => ({}) }));
vi.mock("@/lib/audit/writeAudit", () => ({ writeAudit: async () => undefined }));

import { walkChain } from "./integrity";

const R = 5_000;
const row = (checked: number, first: number | null, last: number | null, broken: number | null = null, reason: string | null = null) => ({
  data: [{ checked, first_seq: first, last_seq: last, broken_at_seq: broken, reason }],
  error: null,
});
/** A fake chain of `n` intact rows after `start`; `breakAt` marks one changed row. */
const chain = (start: number, n: number, breakAt?: number) => async (after: number | null) => {
  const from = (after ?? start) + 1;
  const to = Math.min(start + n, from + R - 1);
  if (from > start + n) return row(0, null, null);
  if (breakAt !== undefined && breakAt >= from && breakAt <= to) return row(breakAt - from + 1, from, breakAt, breakAt, "row content does not match its hash");
  return row(to - from + 1, from, to);
};

describe("walkChain (audit chain verified in ranges, migration 0212)", () => {
  it("checks every range, starting each from the row before it, and adds them up in order", async () => {
    const calls: (number | null)[] = [];
    const inner = chain(0, 12_003);
    const out = await walkChain(async (after) => (calls.push(after), inner(after)), 0, 12_003);
    expect(calls.sort((a, b) => (a ?? -1) - (b ?? -1))).toEqual([null, 5_000, 10_000]);
    expect(out).toEqual({ checked: 12_003, first_seq: 1, last_seq: 12_003, broken_at_seq: null, reason: null });
  });

  it("starts after the last purge", async () => {
    const out = await walkChain(chain(700, 10), 700, 710);
    expect(out).toMatchObject({ checked: 10, first_seq: 701, last_seq: 710, broken_at_seq: null });
  });

  it("reports the first break, counting the rows checked before it", async () => {
    const out = await walkChain(chain(0, 12_003, 7_001), 0, 12_003);
    expect(out).toMatchObject({ checked: 7_001, broken_at_seq: 7_001, reason: "row content does not match its hash" });
  });

  it("a range that ends short of the next is a gap", async () => {
    const out = await walkChain(async (after) => (after === null ? row(4_990, 1, 4_990) : row(5, 5_001, 5_005)), 0, 5_005);
    expect(out).toMatchObject({ checked: 4_990, broken_at_seq: 4_991 });
  });

  it("an empty trail is one call with nothing checked", async () => {
    const fn = vi.fn(async () => row(0, null, null));
    expect(await walkChain(fn, 0, 0)).toEqual({ checked: 0, first_seq: null, last_seq: null, broken_at_seq: null, reason: null });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("a failed range fails the whole verification, never reports intact", async () => {
    const inner = chain(0, 12_003);
    const call = async (after: number | null) => (after === 5_000 ? { data: null, error: { message: "canceling statement due to statement timeout" } } : inner(after));
    await expect(walkChain(call, 0, 12_003)).rejects.toMatchObject({ code: "VERIFY_FAILED" });
  });
});
