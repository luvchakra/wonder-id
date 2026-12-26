// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

const script = join(__dirname, "..", "..", "scripts", "write-version.sh");
const write = (...args: string[]) => {
  const dir = mkdtempSync(join(tmpdir(), "version-"));
  execFileSync("bash", [script, ...args], { cwd: dir, env: { ...process.env, VERCEL_GIT_COMMIT_SHA: "" } });
  return JSON.parse(readFileSync(join(dir, "public/.well-known/version.json"), "utf8"));
};

test("the build records the first 12 characters of its commit", () => {
  expect(write("0123456789abcdef0123456789abcdef01234567")).toEqual({ version: "0123456789ab" });
});

test("anything that is not a commit is recorded as local", () => {
  expect(write()).toEqual({ version: "local" });
  expect(write('"; echo x')).toEqual({ version: "local" });
});
