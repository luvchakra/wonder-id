import { describe, expect, it } from "vitest";
import robots from "./robots";

describe("robots.txt", () => {
  it("lets search engines index the landing, Terms and Privacy pages and nothing else", () => {
    const rules = robots().rules;
    const all = (Array.isArray(rules) ? rules : [rules]).find((r) => r.userAgent === "*");
    expect(all?.allow).toEqual(["/$", "/welcome", "/terms", "/privacy"]);
    expect(all?.disallow).toBe("/");
  });
});
