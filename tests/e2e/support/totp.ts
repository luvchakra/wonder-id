import { createHmac } from "node:crypto";

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s), as authenticator apps compute it. */
export function totp(base32: string, at = Date.now()): { code: string; step: number } {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of base32.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const step = Math.floor(at / 30_000);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  const n = ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
  return { code: n, step };
}

/** A code from a time step not used before (a code is accepted once). */
const used = new Set<number>();
export async function freshCode(secret: string): Promise<string> {
  for (;;) {
    const { code, step } = totp(secret);
    if (!used.has(step)) {
      used.add(step);
      return code;
    }
    await new Promise((r) => setTimeout(r, 1_000));
  }
}
