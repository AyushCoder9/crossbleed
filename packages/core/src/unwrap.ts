/** Opens the wrappers a value may travel in: base64, URL encoding, JWTs, gzip and zip (so Excel and Word files too). */
const LIMIT = 20_000_000;

async function inflate(data: Uint8Array, format: "gzip" | "deflate-raw", budget: number): Promise<Uint8Array | null> {
  try {
    const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream(format)).getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > budget) {
        await reader.cancel();
        return null;
      }
      parts.push(value);
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  } catch {
    return null;
  }
}

function fromBase64(text: string): Uint8Array | null {
  try {
    const raw = atob(text.replaceAll("-", "+").replaceAll("_", "/").replace(/=+$/, ""));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

const printable = (b: Uint8Array) =>
  b.length > 0 && b.subarray(0, 64).every((c) => (c >= 32 && c < 127) || c === 9 || c === 10 || c === 13 || c >= 0xc2);

/** Every layer that could be opened, the outermost first. Stops at three layers or 20 MB. */
export async function unwrap(body: string | Uint8Array, depth = 3): Promise<(string | Uint8Array)[]> {
  const layers: (string | Uint8Array)[] = [body];
  if (depth === 0 || body.length > LIMIT) return layers;
  const inner: (string | Uint8Array)[] = [];
  // decoded bytes that turn out to be text may hold another layer of encoding
  const text = typeof body === "string" ? body : printable(body) ? new TextDecoder("latin1").decode(body) : null;
  if (text !== null) {
    if (text.includes("%")) {
      const plain = text.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(Number.parseInt(h, 16)));
      if (plain !== text) inner.push(plain);
    }
    let run = -1;
    for (let i = 0; i <= text.length; i++) {
      const c = i < text.length ? text.charCodeAt(i) : 0;
      const ok =
        (c >= 48 && c <= 57) ||
        (c >= 65 && c <= 90) ||
        (c >= 97 && c <= 122) ||
        c === 43 ||
        c === 47 ||
        c === 45 ||
        c === 95;
      if (ok && run < 0) run = i;
      if (!ok && run >= 0) {
        // a mark is 12 letters, so anything holding one is at least 16 long in base64
        if (i - run >= 16) {
          const bytes = fromBase64(text.slice(run, i));
          if (bytes) inner.push(bytes);
        }
        run = -1;
      }
    }
  } else if (typeof body === "string") {
    return layers;
  } else if (body[0] === 0x1f && body[1] === 0x8b) {
    const out = await inflate(body, "gzip", LIMIT);
    if (out) inner.push(out);
  } else if (body[0] === 0x50 && body[1] === 0x4b) {
    const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
    let end = body.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    let at = end >= 0 ? view.getUint32(end + 16, true) : body.length;
    let left = LIMIT;
    for (let n = end >= 0 ? view.getUint16(end + 10, true) : 0; n > 0 && at + 46 <= body.length && left > 0; n--) {
      const method = view.getUint16(at + 10, true);
      const size = view.getUint32(at + 20, true);
      const start = view.getUint32(at + 42, true);
      if (start + 30 > body.length) break;
      const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
      const raw = body.subarray(from, from + size);
      const out = method === 8 ? await inflate(raw, "deflate-raw", left) : raw;
      if (out) {
        inner.push(out);
        left -= out.length;
      }
      at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
  }
  for (const i of inner) layers.push(...(await unwrap(i, depth - 1)));
  return layers;
}
