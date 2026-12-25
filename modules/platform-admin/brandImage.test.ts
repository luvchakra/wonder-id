import { describe, expect, it } from "vitest";
import { brandImageInfo, MAX_BRAND_IMAGE_BYTES } from "./brandImage";

function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
}

function jpeg(width: number, height: number): Uint8Array {
  // SOI, an APP0 segment, then a baseline start-of-frame.
  const app0 = [0xff, 0xe0, 0x00, 0x04, 0x00, 0x00];
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  return new Uint8Array([0xff, 0xd8, ...app0, ...sof, 0, 0, 0, 0]);
}

function webpLossless(width: number, height: number): Uint8Array {
  const b = new Uint8Array(32);
  b.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0);
  b.set([..."WEBPVP8L"].map((c) => c.charCodeAt(0)), 8);
  b[20] = 0x2f;
  const bits = (width - 1) | ((height - 1) << 14);
  new DataView(b.buffer).setUint32(21, bits, true);
  return b;
}

describe("brandImageInfo", () => {
  it("reads PNG, JPEG and WebP from their bytes", () => {
    expect(brandImageInfo(png(400, 100))).toEqual({ contentType: "image/png", width: 400, height: 100 });
    expect(brandImageInfo(jpeg(640, 480))).toEqual({ contentType: "image/jpeg", width: 640, height: 480 });
    expect(brandImageInfo(webpLossless(256, 128))).toEqual({ contentType: "image/webp", width: 256, height: 128 });
  });

  it("refuses SVG, other files, empty or huge images", () => {
    expect(brandImageInfo(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeNull();
    expect(brandImageInfo(new TextEncoder().encode("GIF89a........................"))).toBeNull();
    expect(brandImageInfo(png(0, 10))).toBeNull();
    expect(brandImageInfo(png(20000, 10))).toBeNull();
    const big = new Uint8Array(MAX_BRAND_IMAGE_BYTES + 1);
    big.set(png(10, 10));
    expect(brandImageInfo(big)).toBeNull();
  });
});
