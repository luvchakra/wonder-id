import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/supabaseServer", () => ({ supabaseServiceRole: () => ({}) }));
vi.mock("@/lib/audit/writeAudit", () => ({ writeAudit: async () => undefined }));

import { RANGE_ROWS as R, walkChain } from "./integrity";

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
    const n = 4 * R + 3;
    const inner = chain(0, n);
    const out = await walkChain(async (after) => (calls.push(after), inner(after)), 0, n);
    expect(calls.sort((a, b) => (a ?? -1) - (b ?? -1))).toEqual([null, R, 2 * R, 3 * R, 4 * R]);
    expect(out).toEqual({ checked: n, first_seq: 1, last_seq: n, broken_at_seq: null, reason: null });
  });

  it("starts after the last purge", async () => {
    const out = await walkChain(chain(700, 10), 700, 710);
    expect(out).toMatchObject({ checked: 10, first_seq: 701, last_seq: 710, broken_at_seq: null });
  });

  it("reports the first break, counting the rows checked before it", async () => {
    const out = await walkChain(chain(0, 4 * R + 3, 2 * R + 1), 0, 4 * R + 3);
    expect(out).toMatchObject({ checked: 2 * R + 1, broken_at_seq: 2 * R + 1, reason: "row content does not match its hash" });
  });

  it("a range that ends short of the next is a gap", async () => {
    const out = await walkChain(async (after) => (after === null ? row(R - 10, 1, R - 10) : row(5, R + 1, R + 5)), 0, R + 5);
    expect(out).toMatchObject({ checked: R - 10, broken_at_seq: R - 9 });
  });

  it("an empty trail is one call with nothing checked", async () => {
    const fn = vi.fn(async () => row(0, null, null));
    expect(await walkChain(fn, 0, 0)).toEqual({ checked: 0, first_seq: null, last_seq: null, broken_at_seq: null, reason: null });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  const timeout = { data: null, error: { message: "canceling statement due to statement timeout" } };

  it("a range that fails twice fails the whole verification, never reports intact", async () => {
    const inner = chain(0, 4 * R + 3);
    const call = async (after: number | null) => (after === R ? timeout : inner(after));
    await expect(walkChain(call, 0, 4 * R + 3)).rejects.toMatchObject({ code: "VERIFY_FAILED" });
  });

  it("a range that fails once is tried again", async () => {
    const inner = chain(0, 2 * R);
    let failed = false;
    const call = async (after: number | null) => (after === R && !failed ? ((failed = true), timeout) : inner(after));
    expect(await walkChain(call, 0, 2 * R)).toMatchObject({ checked: 2 * R, broken_at_seq: null });
  });
});
