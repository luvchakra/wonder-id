import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_MINUTES, splitSpecs, timingsFromLog } from "./e2e-parts.mjs";

describe("splitSpecs", () => {
  const minutes = { "a.spec.ts": 20, "b.spec.ts": 12, "c.spec.ts": 9, "d.spec.ts": 8, "e.spec.ts": 3 };
  const files = Object.keys(minutes);

  it("places every file in exactly one part", () => {
    const split = splitSpecs(files, minutes, 4);
    expect(split.flatMap((p) => p.files).sort()).toEqual([...files].sort());
  });

  it("puts the heaviest file on its own and balances the rest", () => {
    const split = splitSpecs(files, minutes, 3);
    expect(split.map((p) => p.files)).toEqual([["a.spec.ts"], ["b.spec.ts", "e.spec.ts"], ["c.spec.ts", "d.spec.ts"]]);
    expect(split.map((p) => p.minutes)).toEqual([20, 15, 17]);
  });

  it("gives the same split for the same files in any order", () => {
    expect(splitSpecs([...files].reverse(), minutes)).toEqual(splitSpecs(files, minutes));
  });

  it("weighs an unmeasured file as a typical one, and a repeated name once", () => {
    const split = splitSpecs(["new.spec.ts", "new.spec.ts", "a.spec.ts"], { "a.spec.ts": 20, "new.spec.ts": Number.NaN }, 2);
    expect(split.map((p) => p.files)).toEqual([["a.spec.ts"], ["new.spec.ts"]]);
    expect(split[1]!.minutes).toBe(DEFAULT_MINUTES);
  });

  it("leaves a part empty only when there are fewer files than parts", () => {
    expect(splitSpecs(["a.spec.ts"], minutes, 2).map((p) => p.files.length)).toEqual([1, 0]);
  });
});

describe("timingsFromLog", () => {
  it("reads the Timings lines of several parts, a later line winning", () => {
    const log = [
      "12:00:01.123 [e2e] Summary: 10 passed",
      '12:00:01.124 [e2e] Timings {"a.spec.ts":3.04,"b.spec.ts":1}',
      'something else [e2e] Timings {"a.spec.ts":4}',
    ].join("\n");
    expect(timingsFromLog(log)).toEqual({ "a.spec.ts": 4, "b.spec.ts": 1 });
  });

  it("reads the first format, printed on 24 and 25 Dec", () => {
    expect(timingsFromLog("[e2e] Minutes per file, slowest first: connector-provisioning 21.5, legal 0.3")).toEqual({
      "connector-provisioning.spec.ts": 21.5,
      "legal.spec.ts": 0.3,
    });
  });

  it("ignores broken lines, odd names and non-positive minutes", () => {
    const log = ["[e2e] Timings {not json", '[e2e] Timings {"../x.spec.ts":2,"a.spec.ts":0,"b.ts":1,"c.spec.ts":"2"}'].join("\n");
    expect(timingsFromLog(log)).toEqual({});
  });
});

describe("tests/e2e/timings.json", () => {
  it("names only spec files that exist, with positive minutes", () => {
    const dir = join(process.cwd(), "tests/e2e");
    const specs = new Set(readdirSync(dir).filter((f) => f.endsWith(".spec.ts")));
    const { minutes } = JSON.parse(readFileSync(join(dir, "timings.json"), "utf8")) as { minutes: Record<string, number> };
    for (const [f, m] of Object.entries(minutes)) {
      expect(specs.has(f), f).toBe(true);
      expect(m).toBeGreaterThan(0);
    }
  });
});
