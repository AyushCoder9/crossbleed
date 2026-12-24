/**
 * Marks: 12 random-looking characters that name their owner.
 *
 *   14 bits person | 16 bits column | 30 bits check
 *
 * A keyed six-round Feistel network mixes the two 30-bit halves, so marks look unrelated to each other
 * and sort randomly. The key stops two projects from reading each other's marks by accident.
 * It is not a security boundary.
 */
const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const M30 = 2 ** 30 - 1;
export const MARK_LENGTH = 12;
export const MAX_PERSON = 2 ** 14 - 1;
export const MAX_COLUMN = 2 ** 16 - 1;

const VALUE = new Uint8Array(65536).fill(255);
for (let i = 0; i < 32; i++) {
  VALUE[ALPHABET.charCodeAt(i)] = i;
  VALUE[ALPHABET[i].toUpperCase().charCodeAt(0)] = i;
}

const round = (x: number, k: number) => {
  x = Math.imul(x ^ k, 0x9e3779b1);
  x ^= x >>> 15;
  x = Math.imul(x, 0x85ebca77);
  return (x ^ (x >>> 13)) & M30;
};
const checksum = (left: number) => {
  let x = Math.imul(left ^ 0x6a09e667, 0xc2b2ae3d);
  x ^= x >>> 16;
  x = Math.imul(x, 0x27d4eb2f);
  return (x ^ (x >>> 15)) & M30;
};

export type Key = readonly number[];
export const DEFAULT_KEY: Key = [0x1f3a9c71, 0x7b24e6d5, 0x5c8d02ab, 0x39e1f467, 0x2b7e1516, 0x4cf5ad43];

/** Six round keys from any text, such as the project's name. */
export function keyFrom(text: string): Key {
  let h = 0x811c9dc5;
  const next = (c: number) => {
    h = Math.imul(h ^ c, 0x01000193);
    return h;
  };
  for (let i = 0; i < text.length; i++) next(text.charCodeAt(i));
  return Array.from({ length: 6 }, (_, i) => {
    let x = next(i + 1);
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
    return (x ^ (x >>> 16)) >>> 0;
  });
}

export function encodeMark(person: number, column: number, key: Key = DEFAULT_KEY): string {
  if (!(person >= 0 && person <= MAX_PERSON)) throw new RangeError(`person ${person} does not fit in a mark`);
  if (!(column >= 0 && column <= MAX_COLUMN)) throw new RangeError(`column ${column} does not fit in a mark`);
  let left = ((person << 16) | column) & M30;
  let right = checksum(left);
  for (const k of key) [left, right] = [right, left ^ round(right, k)];
  let out = "";
  for (const half of [left, right]) for (let i = 5; i >= 0; i--) out += ALPHABET[(half >>> (5 * i)) & 31];
  return out;
}

export interface MarkHit {
  person: number;
  column: number;
  /** Position of the first character. */
  at: number;
}

/** Slides over every position. A random 12-character window passes about once in a billion. */
export function scanMarks(text: string | Uint8Array, key: Key = DEFAULT_KEY): MarkHit[] {
  const hits: MarkHit[] = [];
  const isText = typeof text === "string";
  let hi = 0;
  let lo = 0;
  let run = 0;
  for (let i = 0; i < text.length; i++) {
    const v = VALUE[isText ? text.charCodeAt(i) : text[i]];
    if (v === 255) {
      run = 0;
      continue;
    }
    hi = ((hi << 5) | (lo >>> 25)) & M30;
    lo = ((lo << 5) | v) & M30;
    if (++run < MARK_LENGTH) continue;
    let left = hi;
    let right = lo;
    for (let r = 5; r >= 0; r--) {
      const previous = right ^ round(left, key[r]);
      right = left;
      left = previous;
    }
    if (right === checksum(left)) hits.push({ person: left >>> 16, column: left & 65535, at: i - MARK_LENGTH + 1 });
  }
  return hits;
}

/**
 * Amounts that carry owners: each customer adds its own base-4 digit, so a total lists who is inside it.
 * Works for up to 12 customers with at most three rows each.
 */
export const MAX_AMOUNT_OWNERS = 12;
const STEP = 4 ** MAX_AMOUNT_OWNERS;
export const encodeAmount = (owner: number, spread = 0) => {
  if (!(owner >= 1 && owner <= MAX_AMOUNT_OWNERS)) throw new RangeError(`owner ${owner} cannot be held in an amount`);
  return STEP * (1 + ((((owner * 7 + spread * 5) % 8) + 8) % 8)) + 4 ** (owner - 1);
};
/** owner -> number of their rows inside the total */
export function ownersInside(total: number): Map<number, number> {
  const found = new Map<number, number>();
  let x = ((Math.round(total) % STEP) + STEP) % STEP;
  for (let owner = 1; owner <= MAX_AMOUNT_OWNERS; owner++) {
    if (x % 4) found.set(owner, x % 4);
    x = Math.floor(x / 4);
  }
  return found;
}
