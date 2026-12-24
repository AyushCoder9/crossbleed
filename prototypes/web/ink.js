// Throwaway: a value that names its owner. 60 bits = 12 letters/digits.
// tag = PRF(owner, field, version);  body = payload XOR PRF'(tag)   (the "SIV" pattern)
const A = "abcdefghijklmnopqrstuvwxyz234567";
const D = new Int8Array(128).fill(-1);
for (let i = 0; i < 32; i++) { D[A.charCodeAt(i)] = i; D[A[i].toUpperCase().charCodeAt(0)] = i; }
const K0 = 0x5bd1e995 | 0, K1 = 0x1b873593 | 0;
const rotl = (x, b) => (x << b) | (x >>> (32 - b));

// HalfSipHash-1-3 on two words, 64-bit output. Returns through H0/H1 to avoid allocation.
let H0 = 0, H1 = 0;
export function prf(a, b) {
  let v0 = K0, v1 = K1 ^ 0xee, v2 = 0x6c796765 ^ K0, v3 = 0x74656462 ^ K1;
  const r = () => { v0 = (v0 + v1) | 0; v1 = rotl(v1, 5) ^ v0; v0 = rotl(v0, 16); v2 = (v2 + v3) | 0; v3 = rotl(v3, 8) ^ v2;
    v0 = (v0 + v3) | 0; v3 = rotl(v3, 7) ^ v0; v2 = (v2 + v1) | 0; v1 = rotl(v1, 13) ^ v2; v2 = rotl(v2, 16); };
  v3 ^= a; r(); v0 ^= a; v3 ^= b; r(); v0 ^= b; v3 ^= 0x08000000; r(); v0 ^= 0x08000000; v2 ^= 0xee; r(); r(); r(); H0 = v1 ^ v3; v1 ^= 0xdd; r(); r(); r(); H1 = v1 ^ v3;
}
export const FIELDS = ["name", "email", "phone", "purpose", "note", "card"];
// payload 22 bits: owner 12, field 6, version 4.  tag 38 bits: 30 + 8
export function encode(owner, field, ver = 0) {
  const p = (owner << 10) | (FIELDS.indexOf(field) << 4) | ver;
  prf(p, 1); const t0 = H0 >>> 2, t1 = H1 & 255; prf(t0, t1 | 512); const body = (p ^ H0) & 0x3fffff;
  // 12 symbols: body(22) | t0(30) | t1(8)
  let s = ""; const bits = []; for (let i = 21; i >= 0; i--) bits.push((body >>> i) & 1); for (let i = 29; i >= 0; i--) bits.push((t0 >>> i) & 1); for (let i = 7; i >= 0; i--) bits.push((t1 >>> i) & 1);
  for (let i = 0; i < 60; i += 5) s += A[(bits[i] << 4) | (bits[i + 1] << 3) | (bits[i + 2] << 2) | (bits[i + 3] << 1) | bits[i + 4]];
  return s;
}
// scan any text; calls hit(owner, field, version, position)
export function scan(text, hit) {
  let a = 0, b = 0, n = 0;                      // a = older 30 bits, b = newer 30 bits
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i), v = c < 128 ? D[c] : -1;
    if (v < 0) { n = 0; continue; }
    a = ((a << 5) | (b >>> 25)) & 0x3fffffff; b = ((b << 5) | v) & 0x3fffffff;
    if (++n < 12) continue;
    const body = a >>> 8, t0 = (((a & 255) << 22) | (b >>> 8)) & 0x3fffffff, t1 = b & 255;
    prf(t0, t1 | 512); const p = (body ^ H0) & 0x3fffff; prf(p, 1);
    if ((H0 >>> 2) === t0 && (H1 & 255) === t1) { const f = FIELDS[(p >> 4) & 63]; if (f) hit(p >> 10, f, p & 15, i - 11); }
  }
}
export function owners(text) { const s = new Set(); scan(text, (o, f) => s.add(o + ":" + f)); return s; }

// amounts: the last bits say who is inside. 2 bits per customer (0-3 copies), so any total lists its members.
export const N = 12, MOD = 4 ** N;             // 16,777,216 paise = Rs 1,67,772.16 per step
export const amount = (owner, ver = 0) => MOD * (1 + ((owner * 7 + ver * 5) % 9)) + 4 ** (owner - 1);
export function inside(total) { const out = {}; let x = ((total % MOD) + MOD) % MOD; for (let o = 1; o <= N; o++) { const c = x % 4; if (c) out[o] = c; x = Math.floor(x / 4); } return out; }
