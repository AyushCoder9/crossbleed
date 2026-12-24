// Throwaway: can plain JavaScript find marks fast enough, or does the scanner need Rust/WASM?
// Mark = 50 bits (owner 16, column 8, tag 26) as 10 base32 characters. The window is kept as two 25-bit halves.
const ALPHA = "abcdefghijklmnopqrstuvwxyz234567", M = (1 << 25) - 1, KEYS = [0x1f3a9c71, 0x7b24e6d5, 0x5c8d02ab, 0x39e1f467];
const T = new Uint8Array(256).fill(255);
for (let i = 0; i < 32; i++) { T[ALPHA.charCodeAt(i)] = i; T[ALPHA[i].toUpperCase().charCodeAt(0)] = i; }
const f = (x, k) => { x = Math.imul(x ^ k, 0x9e3779b1); x ^= x >>> 15; x = Math.imul(x, 0x85ebca77); return (x ^ (x >>> 13)) & M; };
const tagOf = (o, c) => { let x = Math.imul((o << 8 | c) ^ KEYS[0], 0xc2b2ae3d); x ^= x >>> 16; x = Math.imul(x, 0x27d4eb2f); return (x ^ (x >>> 15)) & ((1 << 26) - 1); };
export function encode(o, c) {
  const t = tagOf(o, c); let L = ((o << 9) | (c << 1) | (t >>> 25)) & M, R = t & M;
  for (const k of KEYS) [L, R] = [R, L ^ f(R, k)];
  let s = ""; for (const h of [L, R]) for (let i = 4; i >= 0; i--) s += ALPHA[(h >>> (5 * i)) & 31];
  return s;
}
export function scan(buf, hit) {
  let hi = 0, lo = 0, n = 0, windows = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = T[buf[i]];
    if (v === 255) { n = 0; continue; }
    hi = ((hi << 5) | (lo >>> 20)) & M; lo = ((lo << 5) | v) & M;
    if (++n < 10) continue;
    windows++;
    let L = hi, R = lo;
    for (let r = 3; r >= 0; r--) { const p = R ^ f(L, KEYS[r]); R = L; L = p; }
    const o = L >>> 9, c = (L >>> 1) & 255, t = ((L & 1) << 25) | R;
    if (t === tagOf(o, c)) hit(o, c, i - 9);
  }
  return windows;
}
if (process.argv[1].endsWith("scan.mjs")) {
  for (let o = 0; o < 65536; o += 257) for (let c = 0; c < 256; c += 5) { let ok = 0; scan(Buffer.from(encode(o, c)), (a, b) => { ok = a === o && b === c; }); if (!ok) throw new Error("round trip failed"); }
  const set = new Set(); for (let o = 0; o < 4000; o++) for (let c = 0; c < 50; c++) set.add(encode(o, c)); console.log("200,000 marks, distinct:", set.size);
  // realistic JSON, plus a worst case made only of base32 letters
  const words = "invoice customer paid pending created updated status amount currency internal reference description notification preferences".split(" ");
  let rnd = 12345; const r = n => (rnd = (Math.imul(rnd, 1103515245) + 12345) >>> 0) % n;
  const rows = []; let planted = 0;
  for (let i = 0; i < 400000; i++) { const mark = i % 1000 === 0; planted += mark; rows.push(`{"id":"${(r(2 ** 31)).toString(16)}-${r(65535).toString(16)}","status":"${words[r(16)]}","note":"${words[r(16)]} ${words[r(16)]} ${words[r(16)]}","email":"${mark ? encode(r(65536), r(256)) : words[r(16)] + r(9999)}@example.com","amount":${r(1e6)}}`); }
  const json = Buffer.from("[" + rows.join(",") + "]"), worst = Buffer.alloc(100e6); for (let i = 0; i < worst.length; i++) worst[i] = ALPHA.charCodeAt((Math.random() * 32) | 0);
  for (const [name, b] of [["realistic JSON", json], ["worst case (all mark letters)", worst]]) {
    let h = 0; scan(b.subarray(0, 5e6), () => {}); const t0 = performance.now(), w = scan(b, () => h++), ms = performance.now() - t0;
    console.log(`${name}: ${(b.length / 1e6).toFixed(0)} MB in ${ms.toFixed(0)} ms = ${(b.length / 1e3 / ms).toFixed(0)} MB/s, ${w.toLocaleString()} windows, ${h} hits${b === json ? ` (${planted} planted)` : ` (chance expects ${(w / 2 ** 26).toFixed(1)} before checking the issued list)`}`);
  }
}
