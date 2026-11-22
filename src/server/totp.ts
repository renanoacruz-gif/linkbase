import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// TOTP (RFC 6238, HMAC-SHA1, 30 s, 6 dígitos) com node:crypto, sem dependência externa.
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_MS = 30_000;

export function b32encode(buf: Buffer) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function b32decode(s: string) {
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of s.toUpperCase().replace(/[^A-Z2-7]/g, "")) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}

export const newSecret = () => b32encode(randomBytes(20));
export const stepAt = (ms = Date.now()) => Math.floor(ms / STEP_MS);

export function totpAt(secretB32: string, step: number, digits = 6) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", b32decode(secretB32)).update(msg).digest();
  const o = h[h.length - 1] & 0xf;
  const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(bin % 10 ** digits).padStart(digits, "0");
}

// Devolve o passo de tempo em que o código vale (tolerância de ±1 passo) ou null.
export function matchStep(secretB32: string, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const given = Buffer.from(code);
  const cur = stepAt(now);
  let found: number | null = null;
  for (const s of [cur - 1, cur, cur + 1]) if (timingSafeEqual(Buffer.from(totpAt(secretB32, s)), given)) found ??= s;
  return found;
}

export const otpauthUri = (secretB32: string, account: string) =>
  `otpauth://totp/${encodeURIComponent("LinkBase Office:" + account)}?secret=${secretB32}&issuer=${encodeURIComponent("LinkBase Office")}&algorithm=SHA1&digits=6&period=30`;
