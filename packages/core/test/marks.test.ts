import { expect, test } from "vitest";
import {
  DEFAULT_KEY,
  encodeAmount,
  encodeMark,
  keyFrom,
  MAX_COLUMN,
  MAX_PERSON,
  ownersInside,
  scanMarks,
} from "../src/index.ts";
import vectors from "./vectors.json" with { type: "json" };

/** A small seeded generator, so a failure can be repeated. */
const seeded = (s: number) => () => {
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

test("every mark names its owner, in any case and inside any text", () => {
  const r = seeded(1);
  for (let i = 0; i < 20_000; i++) {
    const person = Math.floor(r() * (MAX_PERSON + 1));
    const column = Math.floor(r() * (MAX_COLUMN + 1));
    const mark = encodeMark(person, column);
    const text = `${"xyz".slice(0, i % 4)}${i % 2 ? mark.toUpperCase() : mark}-tail`;
    expect(scanMarks(text)).toContainEqual({ person, column, at: i % 4 });
  }
});
test("text and bytes give the same answer", () => {
  const text = `{"email":"${encodeMark(9, 3)}@example.com"}`;
  expect(scanMarks(new TextEncoder().encode(text))).toEqual(scanMarks(text));
});
test("random letters almost never look like a mark", () => {
  const r = seeded(7);
  let s = "";
  for (let i = 0; i < 2_000_000; i++) s += "abcdefghijklmnopqrstuvwxyz234567"[Math.floor(r() * 32)];
  expect(scanMarks(s).length).toBeLessThanOrEqual(1); // chance expects 0.002
});
test("another project's key does not read our marks", () => {
  expect(scanMarks(encodeMark(5, 5, keyFrom("a")), keyFrom("b"))).toEqual([]);
});
test("a cut mark is not reported", () => expect(scanMarks(encodeMark(5, 5).slice(0, 11))).toEqual([]));
test("out-of-range owners are refused", () => {
  expect(() => encodeMark(MAX_PERSON + 1, 0)).toThrow(RangeError);
  expect(() => encodeAmount(13)).toThrow(RangeError);
});
test("a total lists exactly the companies inside it, for every combination of 12", () => {
  for (let set = 1; set < 4096; set++) {
    let total = 0;
    const want: number[] = [];
    for (let c = 1; c <= 12; c++)
      if (set & (1 << (c - 1))) {
        total += encodeAmount(c, set % 7);
        want.push(c);
      }
    expect([...ownersInside(total).keys()]).toEqual(want);
  }
});
test("the shared vectors, which the Python plugin must reproduce", () => {
  for (const v of vectors) expect(encodeMark(v.person, v.column, v.key ? keyFrom(v.key) : DEFAULT_KEY)).toBe(v.mark);
});
