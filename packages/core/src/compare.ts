/** Splits a reply into named parts, so two replies can be compared part by part. */
export type Parts = Map<string, string>;

export function partsOf(status: number, body: string): Parts {
  const parts: Parts = new Map([["status", String(status)]]);
  const walk = (v: unknown, path: string) => {
    if (v !== null && typeof v === "object") {
      const entries = Object.entries(v);
      if (Array.isArray(v)) parts.set(`${path}.length`, String(v.length));
      for (const [k, x] of entries) walk(x, path ? `${path}.${k}` : k);
    } else parts.set(path || "body", JSON.stringify(v));
  };
  try {
    walk(JSON.parse(body), "");
  } catch {
    body.split(/([<>"',;:{}[\]\s]+)/).forEach((t, i) => {
      if (t.trim()) parts.set(`text.${i}`, t);
    });
  }
  return parts;
}
/** "items.3.total" and "items.7.total" are the same place in the page. */
export const placeOf = (path: string) =>
  path
    .replace(/(^|\.)\d+(?=\.|$)/g, "$1*")
    .replace(/\.\*/g, "[]")
    .replace(/^\*/, "[]");

/** Parts that differ between any of these replies. On a quiet page this is the noise. */
export function movedParts(replies: Parts[]): Set<string> {
  const moved = new Set<string>();
  const first = replies[0];
  for (const r of replies.slice(1))
    for (const k of new Set([...first.keys(), ...r.keys()])) if (first.get(k) !== r.get(k)) moved.add(k);
  return moved;
}

/** Every part that is steady inside each group and different between them. Noise lines up like this at most once in 6,435 tries of 8 + 8. */
export function steadyDifferences(a: Parts[], b: Parts[]): { path: string; before: string; after: string }[] {
  const found: { path: string; before: string; after: string }[] = [];
  for (const k of new Set([...a[0].keys(), ...b[0].keys()])) {
    const x = a[0].get(k);
    const y = b[0].get(k);
    if (x !== y && a.every((p) => p.get(k) === x) && b.every((p) => p.get(k) === y))
      found.push({ path: k, before: x ?? "(missing)", after: y ?? "(missing)" });
  }
  return found;
}
