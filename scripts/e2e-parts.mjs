#!/usr/bin/env node
/**
 * Splits the end-to-end spec files into the nightly's parts by measured time.
 *
 * Each nightly part (e2e/nightly-1 to -4) runs inside one Vercel build with a
 * 35-minute limit for the suite. Files used to be split by hand (slow files
 * pinned to a part, the rest dealt out in turn), and each new spec file moved
 * its neighbours, so a part went over the limit every few weeks. Here every
 * file weighs its minutes from the last measured nightly
 * (tests/e2e/timings.json, from the "[e2e] Timings" line each part prints)
 * and the heaviest file goes to the lightest part, until all are placed.
 * A file with no measurement yet weighs DEFAULT_MINUTES.
 *
 *   node scripts/e2e-parts.mjs 2      the spec files of part 2, one per line
 *   node scripts/e2e-parts.mjs        every part with its estimated minutes
 *   node scripts/e2e-parts.mjs --update < logs
 *                                     takes every "[e2e] Timings" line from the
 *                                     parts' build logs into timings.json
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const PARTS = 4;
/** Minutes for a file the nightly has not measured yet: about a typical file. */
export const DEFAULT_MINUTES = 2;

/**
 * @param {string[]} files spec file names, e.g. "users.spec.ts"
 * @param {Record<string, number>} minutes measured minutes per file name
 * @param {number} parts
 * @returns {{ files: string[], minutes: number }[]} one entry per part
 */
export function splitSpecs(files, minutes, parts = PARTS) {
  const weight = (f) => (Number.isFinite(minutes[f]) && minutes[f] > 0 ? minutes[f] : DEFAULT_MINUTES);
  const result = Array.from({ length: parts }, () => ({ files: [], minutes: 0 }));
  // Heaviest first; the name breaks ties, so the same input always gives the same split.
  const order = [...new Set(files)].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b));
  for (const f of order) {
    let lightest = result[0];
    for (const p of result) if (p.minutes < lightest.minutes) lightest = p;
    lightest.files.push(f);
    lightest.minutes += weight(f);
  }
  for (const p of result) p.files.sort();
  return result;
}

/**
 * The measured minutes in build-log text: every "[e2e] Timings {...}" line,
 * or the older "Minutes per file" line,
 * later lines winning for the same file.
 * @param {string} text
 * @returns {Record<string, number>}
 */
export function timingsFromLog(text) {
  const found = {};
  for (const line of text.split("\n")) {
    // The first format, printed by the nightlies of 24 and 25 Dec only.
    const older = line.indexOf("[e2e] Minutes per file, slowest first: ");
    if (older >= 0) {
      for (const entry of line.slice(older + "[e2e] Minutes per file, slowest first: ".length).split(", ")) {
        const m = /^([\w.-]+) (\d+(?:\.\d+)?)$/.exec(entry.trim());
        if (m && Number(m[2]) > 0) found[`${m[1]}.spec.ts`] = Number(m[2]);
      }
      continue;
    }
    const at = line.indexOf("[e2e] Timings ");
    if (at < 0) continue;
    let parsed;
    try {
      parsed = JSON.parse(line.slice(at + "[e2e] Timings ".length));
    } catch {
      continue;
    }
    for (const [f, m] of Object.entries(parsed)) if (/^[\w.-]+\.spec\.ts$/.test(f) && Number.isFinite(m) && m > 0) found[f] = Math.round(m * 10) / 10;
  }
  return found;
}

function main() {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const dir = `${root}tests/e2e`;
  const files = readdirSync(dir).filter((f) => f.endsWith(".spec.ts"));
  const timings = JSON.parse(readFileSync(`${dir}/timings.json`, "utf8"));
  if (process.argv[2] === "--update") {
    const found = timingsFromLog(readFileSync(0, "utf8"));
    if (Object.keys(found).length === 0) {
      console.error("No [e2e] Timings line in the input; timings.json is unchanged.");
      process.exit(1);
    }
    // Files that no longer exist drop out; files not in these logs keep their last measurement.
    const minutes = Object.fromEntries(files.sort().map((f) => [f, found[f] ?? timings.minutes[f]]).filter(([, m]) => m !== undefined));
    writeFileSync(`${dir}/timings.json`, `${JSON.stringify({ updated: new Date().toISOString().slice(0, 10), minutes }, null, 2)}\n`);
    console.log(`Updated ${Object.keys(found).length} files' minutes in tests/e2e/timings.json`);
    return;
  }
  const { minutes } = timings;
  const split = splitSpecs(files, minutes);
  const arg = process.argv[2];
  if (arg) {
    const part = split[Number(arg) - 1];
    if (!part) {
      console.error(`Part must be 1 to ${PARTS}`);
      process.exit(1);
    }
    for (const f of part.files) console.log(`tests/e2e/${f}`);
    return;
  }
  split.forEach((p, i) => console.log(`Part ${i + 1}: ${p.minutes.toFixed(1)} min of test time, ${p.files.length} files`));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
