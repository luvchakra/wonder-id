import { describe, expect, it } from "vitest";
import { brandingUpdate } from "./brandingRules";

describe("brandingUpdate", () => {
  it("maps fields to columns, trims, lower-cases colours, and clears a blank field", () => {
    const r = brandingUpdate({ productName: "  Acme   ID ", colorPrimary: "#AABBCC", tagline: "" });
    expect(r).toEqual({ ok: true, columns: { product_name: "Acme ID", color_primary: "#aabbcc", tagline: null } });
  });

  it("leaves out fields that were not sent", () => {
    expect(brandingUpdate({})).toEqual({ ok: true, columns: {} });
  });

  it("refuses values the database would refuse, with a readable reason", () => {
    expect(brandingUpdate({ productName: "x".repeat(41) })).toMatchObject({ ok: false, message: expect.stringContaining("40") });
    expect(brandingUpdate({ colorAccent: "blue" })).toMatchObject({ ok: false, message: expect.stringContaining("hex") });
    expect(brandingUpdate({ supportEmail: "nobody" })).toMatchObject({ ok: false });
    expect(brandingUpdate({ tagline: "<script>" })).toMatchObject({ ok: false });
    expect(brandingUpdate({ productName: 5 as unknown as string })).toMatchObject({ ok: false });
  });
});
