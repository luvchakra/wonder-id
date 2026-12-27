import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import { skipsBuild } from "../../scripts/release.mjs";

/** scripts/vercel-ignore-build.sh (vercel.json ignoreCommand) in a throwaway repository. */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), "ignore-build-"));
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  mkdirSync(join(dir, "scripts"));
  copyFileSync("scripts/vercel-ignore-build.sh", join(dir, "scripts/vercel-ignore-build.sh"));
  writeFileSync(join(dir, "app.ts"), "1");
  git("add", ".");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  const change = (file: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), String(Math.random()));
    git("add", ".");
    git("commit", "-qm", file);
  };
  const skips = (env: Record<string, string> = {}) => {
    try {
      execFileSync("bash", ["scripts/vercel-ignore-build.sh"], {
        cwd: dir,
        stdio: "ignore",
        env: { PATH: process.env.PATH, NODE_ENV: "test", VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main", VERCEL_GIT_PREVIOUS_SHA: base, ...env },
      });
      return true;
    } catch {
      return false;
    }
  };
  return { dir, base, change, skips };
}

describe("the Ignored Build Step", () => {
  test("a docs-only merge is not built", () => {
    const r = repo();
    r.change("docs/a.md");
    expect(r.skips()).toBe(true);
  });

  test.each(["app.ts", "supabase/migrations/0300_x.sql", "scripts/vercel-build.sh", "scripts/write-version.sh"])("a change to %s is built", (file) => {
    const r = repo();
    r.change(file);
    expect(r.skips()).toBe(false);
  });

  test("the same version again, or no known previous build, is built", () => {
    const r = repo();
    expect(r.skips()).toBe(false);
    r.change("docs/a.md");
    expect(r.skips({ VERCEL_GIT_PREVIOUS_SHA: "" })).toBe(false);
  });

  test("release.mjs reads the same rule, so a docs-only merge gets no release", () => {
    const r = repo();
    r.change("docs/a.md");
    const config = JSON.stringify({ ignoreCommand: "bash scripts/vercel-ignore-build.sh" });
    expect(skipsBuild(config, r.dir, r.base)).toBe(true);
    r.change("app.ts");
    expect(skipsBuild(config, r.dir, r.base)).toBe(false);
  });
});
