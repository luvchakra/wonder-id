// @vitest-environment node
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildManifest, originAssociation, requestOrigin, siteOf } from "./manifest";

/** EXPERIENCE-P0-26 — the web app manifest has what installing needs. */
const root = join(__dirname, "..", "..", "..");

function pngSize(file: string): [number, number] {
  const png = readFileSync(file);
  expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

describe("web app manifest", () => {
  const m = buildManifest("https://id.wonderapps.biz");

  it("names the app and opens it standalone at the home page", () => {
    expect(m.name).toBe("WonderID");
    expect(m.short_name).toBe("WonderID");
    expect(m.description).toBeTruthy();
    expect(m).toMatchObject({ id: "/", start_url: "/", scope: "/", display: "standalone" });
    expect(m.theme_color).toMatch(/^#[0-9a-f]{6}$/);
    expect(m.background_color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("has 192 and 512 icons and a maskable 512, each a real PNG of that size", () => {
    const icons = m.icons ?? [];
    const find = (sizes: string, purpose: string) => icons.find((i) => i.sizes === sizes && i.purpose === purpose);
    for (const [sizes, purpose] of [["192x192", "any"], ["512x512", "any"], ["512x512", "maskable"]] as const) {
      const icon = find(sizes, purpose);
      expect(icon, `${sizes} ${purpose}`).toBeDefined();
      expect(icon!.type).toBe("image/png");
      const file = join(root, "public", icon!.src);
      expect(existsSync(file), icon!.src).toBe(true);
      const n = Number(sizes.split("x")[0]);
      expect(pngSize(file)).toEqual([n, n]);
    }
    // The Apple touch icon the root layout names (public/brand/app/apple-icon.png).
    expect(pngSize(join(root, "public", "brand", "app", "apple-icon.png"))).toEqual([180, 180]);
  });

  it("lists itself in related_applications by absolute URL, and does not prefer a store app", () => {
    expect(m.related_applications).toEqual([{ platform: "webapp", url: "https://id.wonderapps.biz/manifest.webmanifest" }]);
    expect(m.prefer_related_applications).not.toBe(true);
  });

  it("omits the self-reference when the request origin is unknown", () => {
    expect(buildManifest(null).related_applications).toBeUndefined();
  });
});

describe("requestOrigin", () => {
  it("builds the origin from the host and forwarded protocol", () => {
    expect(requestOrigin("id.wonderapps.biz", "https")).toBe("https://id.wonderapps.biz");
    expect(requestOrigin("acme.id.wonderapps.biz", "https,http")).toBe("https://acme.id.wonderapps.biz");
    expect(requestOrigin("localhost:3000", null)).toBe("http://localhost:3000");
    expect(requestOrigin("id.wonderapps.biz", null)).toBe("https://id.wonderapps.biz");
  });

  it("refuses a host that is not a plain hostname", () => {
    for (const h of [null, "", "evil.com/path", "a b", "x\"y", "host:abc", "-bad.example"]) expect(requestOrigin(h, "https"), String(h)).toBeNull();
  });
});

describe("one installed app for every organization (owner request, 2026-10-14)", () => {
  const base = "id.wonderapps.biz";
  it("the main address is the app: opens at /organizations and extends to every organization address", () => {
    const m = buildManifest("https://id.wonderapps.biz", base) as Record<string, unknown>;
    expect(m).toMatchObject({ id: "/", start_url: "/organizations", display: "standalone" });
    expect(m.scope_extensions).toEqual([{ type: "origin", origin: "https://*.id.wonderapps.biz" }]);
  });
  it("an organization address is not installable on its own and extends nothing", () => {
    const m = buildManifest("https://acme-dev.id.wonderapps.biz", base) as Record<string, unknown>;
    expect(m.display).toBe("browser");
    expect(m.scope_extensions).toBeUndefined();
  });
  it("without organization addresses nothing changes", () => {
    const m = buildManifest("http://localhost:3000", null) as Record<string, unknown>;
    expect(m).toMatchObject({ start_url: "/", display: "standalone" });
    expect(m.scope_extensions).toBeUndefined();
  });
  it("each organization address opts in only the main address's app, naming no organization", () => {
    expect(originAssociation("https://acme.id.wonderapps.biz", base)).toEqual({ "https://id.wonderapps.biz/": { scope: "/" } });
    expect(originAssociation("https://evil.example", base)).toEqual({});
    expect(originAssociation("https://id.wonderapps.biz.evil.example", base)).toEqual({});
    expect(siteOf("https://notid.wonderapps.biz", base)).toBeNull();
    // Locally the port is part of every origin.
    expect(originAssociation("http://acme.localhost:3100", "localhost")).toEqual({ "http://localhost:3100/": { scope: "/" } });
  });

  it("uses the icon uploaded in Platform Admin › Branding, and its name", async () => {
    const { resolveBrand } = await import("../brandResolve");
    const brand = resolveBrand({ productName: "Acme ID" }, [{ kind: "icon", width: 256, height: 256, updatedAt: "2026-12-25T10:00:00Z" }]);
    const custom = buildManifest(null, null, brand);
    expect(custom.name).toBe("Acme ID");
    expect(custom.icons?.map((i) => i.src)).toEqual([brand.assets.icon512.src, brand.assets.icon512.src]);
    expect(custom.icons?.map((i) => i.sizes)).toEqual(["256x256", "256x256"]);
  });
});
