import { describe, expect, it } from "vitest";
import { isHelpPath, isPlatformConsolePath, isSameSitePath, safeReturnTo } from "./returnTo";

describe("isHelpPath", () => {
  it("matches the help guide only", () => {
    expect(isHelpPath("/help")).toBe(true);
    expect(isHelpPath("/help/anything")).toBe(true);
    expect(isHelpPath("/helpful")).toBe(false);
    expect(isHelpPath("/settings")).toBe(false);
  });
});

describe("safeReturnTo", () => {
  it("accepts help paths with a query or anchor", () => {
    expect(safeReturnTo("/help")).toBe("/help");
    expect(safeReturnTo("/help?q=reviews")).toBe("/help?q=reviews");
    expect(safeReturnTo("/help#access-requests")).toBe("/help#access-requests");
  });

  it("accepts vendor console paths, which still gate themselves", () => {
    expect(safeReturnTo("/platform-admin")).toBe("/platform-admin");
    expect(safeReturnTo("/platform-admin/email")).toBe("/platform-admin/email");
    expect(isPlatformConsolePath("/platform-administration")).toBe(false);
    expect(safeReturnTo("/platform-administration")).toBeNull();
    expect(safeReturnTo("//platform-admin")).toBeNull();
  });

  it("refuses other sites, other pages and odd input", () => {
    for (const bad of [null, undefined, "", "https://evil.example/help", "//evil.example/help", "/\\evil.example", "/settings", "/helpful", "help", `/help?${"x".repeat(600)}`]) {
      expect(safeReturnTo(bad)).toBeNull();
    }
  });
});

describe("isSameSitePath", () => {
  it("accepts paths on this site", () => {
    for (const ok of ["/", "/help", "/platform-admin/robot-check", "/agents?tab=active", "/x#y", "/search?q=%5Cevil"]) {
      expect(isSameSitePath(ok)).toBe(true);
    }
  });

  it("refuses anything a browser could send to another site", () => {
    for (const bad of [null, undefined, "", "evil.example", "//evil.example", "/\\evil.example", "/\\/evil.example", "/\t/evil.example", "/\n/evil.example", "https://evil.example", "javascript:alert(1)", `/${"x".repeat(2100)}`]) {
      expect(isSameSitePath(bad)).toBe(false);
    }
  });
});
