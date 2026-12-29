import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The WonderApps dashboard reads account holders' details (migration 0235,
 * wonderapps_dashboard.users_list). The privacy policy must say so, or the
 * page says less than the product does.
 */
const root = process.cwd();
const policy = readFileSync(join(root, "app/(legal)/privacy/page.tsx"), "utf8");
const hasUsersList = readdirSync(join(root, "supabase/migrations")).some((f) => f.includes("dashboard_users_list"));

describe("privacy policy covers the internal dashboard", () => {
  it("names the staff dashboard and what it shows", () => {
    expect(hasUsersList).toBe(true);
    const line = policy.split("\n").find((l) => l.includes("private internal dashboard")) ?? "";
    for (const word of ["our own staff", "name", "email address", "organization", "plan", "sign-in method", "usage counts"]) {
      expect(line).toContain(word);
    }
  });
});
