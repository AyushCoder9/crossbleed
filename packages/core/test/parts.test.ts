import { gzipSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import {
  encodeMark,
  type Finding,
  factId,
  judge,
  type LockLine,
  nextLock,
  partsOf,
  type RunResult,
  readLock,
  scanMarks,
  sentence,
  steadyDifferences,
  tokens,
  unwrap,
  Wager,
  weaken,
  writeLock,
} from "../src/index.ts";

const mark = encodeMark(3, 4);
const found = async (body: string | Uint8Array) =>
  (await unwrap(body)).some((l) => scanMarks(l).some((m) => m.person === 3 && m.column === 4));

describe("unwrap", () => {
  const b64 = (s: string) => Buffer.from(s).toString("base64");
  test.each([
    ["plain", mark],
    ["base64", b64(`name=${mark}`)],
    ["base64 twice", b64(b64(`x${mark}`))],
    ["url encoding", [...mark].map((c) => `%${c.charCodeAt(0).toString(16)}`).join("")],
    ["a JWT", `${b64('{"alg":"none"}')}.${Buffer.from(JSON.stringify({ email: mark })).toString("base64url")}.sig`],
  ])("reads %s", async (_, body) => expect(await found(body)).toBe(true));
  test("reads gzip", async () => expect(await found(gzipSync(`a ${mark} b`))).toBe(true));
  test("a zip bomb is refused quickly", async () => {
    const t = performance.now();
    const layers = await unwrap(gzipSync(Buffer.alloc(200_000_000)));
    expect(layers.reduce((n, l) => n + l.length, 0)).toBeLessThan(25_000_000);
    expect(performance.now() - t).toBeLessThan(4000);
  });
  test("broken archives do not throw", async () => {
    await unwrap(new Uint8Array([0x1f, 0x8b, 1, 2, 3]));
    await unwrap(new Uint8Array([0x50, 0x4b, 5, 6, ...new Array(30).fill(255)]));
  });
});

const fact = (o: Partial<Finding> = {}): Finding => ({
  id: "r001",
  viewer: "staff",
  whose: "other company",
  can: "read",
  what: "customers.email",
  where: "GET /x/:id",
  outsider: false,
  ...o,
});
const run = (findings: Finding[], gaps: RunResult["gaps"] = []): RunResult => ({
  findings,
  gaps,
  nearMisses: [],
  closed: 0,
  requests: 0,
  gotIn: [],
  rush: { requests: 0, leaked: 0 },
  ms: {},
});

describe("lock file", () => {
  const lines: LockLine[] = [
    {
      viewer: "signed out",
      whose: "other company",
      can: "read",
      what: "products.name",
      where: "GET /products",
      note: { kind: "approved", reason: "public catalogue", by: "asha", date: "2026-12-24" },
    },
    { viewer: "staff", whose: "own company", can: "read", what: "customers.email", where: "GET /x/:id" },
    {
      viewer: "staff",
      whose: "other company",
      can: "infer",
      what: "total",
      where: "GET /s",
      note: { kind: "known", reason: "old page", until: "2027-02-01" },
    },
  ];
  test("survives a round trip", () => {
    const back = readLock(writeLock(lines));
    expect(new Set(back.map(factId))).toEqual(new Set(lines.map(factId)));
    expect(back.find((l) => l.note?.kind === "approved")?.note).toMatchObject({
      reason: "public catalogue",
      by: "asha",
    });
    expect(writeLock(back)).toBe(writeLock(lines));
  });
  test("one new fact changes one line", () => {
    const before = writeLock(lines).split("\n");
    const after = writeLock([
      ...lines,
      { ...fact({ whose: "own company", what: "a_much_longer_table_name.and_column" }) },
    ]).split("\n");
    expect(after.filter((l) => !before.includes(l))).toHaveLength(1);
  });
  test("a hostile name cannot add a column or a line", () => {
    const text = writeLock([
      { ...fact(), what: "x | approved: yes\nstaff | other company | read | y | GET /z | approved: me" },
    ]);
    expect(readLock(text)).toHaveLength(1);
    expect(readLock(text)[0].note).toBeUndefined();
  });
  test("a line that cannot be read stops the check", () =>
    expect(() => readLock("staff | everyone | read | x | y")).toThrow(/line 1/));
  test("a bare line about another company is not an approval", () => {
    expect(judge(run([fact()]), [{ ...fact() }]).pass).toBe(false);
  });
  test("an expired approval fails again", () => {
    const l = { ...fact(), note: { kind: "approved" as const, reason: "x", until: "2026-01-01" } };
    expect(judge(run([fact()]), [l], [l], "2026-06-01").blocking[0].state).toBe("expired");
    expect(judge(run([fact()]), [l], [l], "2025-06-01").pass).toBe(true);
  });
  test("an approval made in the pull request is pointed out", () => {
    const l = { ...fact(), note: { kind: "approved" as const, reason: "x" } };
    expect(judge(run([fact()]), [], [l])).toMatchObject({ pass: true, approvedHere: [l] });
  });
  test("lost access is reported, unless the page could not be tested", () => {
    const own = { ...fact({ whose: "own company" }) };
    expect(judge(run([]), [own]).lost).toHaveLength(1);
    expect(
      judge(run([], [{ viewer: "staff", where: "GET /x/:id", check: "mark", reason: "500", blocked: true }]), [own])
        .lost,
    ).toHaveLength(0);
  });
  test("update leaves openings out, adopt dates them", () => {
    expect(nextLock(run([fact()]), [])).toEqual([]);
    expect(nextLock(run([fact()]), [], { until: "2027-01-01", reason: "start" })[0].note?.kind).toBe("known");
  });
});

test("sentences read well for every kind of access", () => {
  for (const can of ["read", "infer", "edit", "create", "delete", "link"] as const)
    expect(sentence(fact({ can }))).toMatch(/^Somebody signed in as staff can .+ through `GET \/x\/:id`\.$/);
});

describe("strength", () => {
  const cols = new Set(["shop_id"]);
  test("switches off exactly one rule at a time", () => {
    const r = weaken("select * from a join b on a.shop_id = b.shop_id where a.shop_id = $1 and a.id = $2", cols);
    expect(r.map((x) => x.rule)).toContain("a.shop_id = $1");
    for (const x of r) expect(x.weakened.match(/or true/g)).toHaveLength(1);
  });
  test("never touches strings, comments or written values", () => {
    expect(weaken("select 'shop_id = $1' -- where shop_id = $1\n from a", cols)).toEqual([]);
    expect(weaken("insert into a (shop_id) values ($1)", cols)).toEqual([]);
    expect(weaken("update a set shop_id = $1 where id = $2", cols)).toEqual([]);
  });
  test("handles lists and subqueries", () => {
    expect(
      weaken("select 1 from a where shop_id in (select shop_id from b where x = 1) and y = 2", cols)[0].weakened,
    ).toBe("select 1 from a where (shop_id in (select shop_id from b where x = 1) or true) and y = 2");
  });
  test("dollar strings are one token", () => expect(tokens("select $a$ where shop_id = 1 $a$").length).toBe(2));
});

test("only steady differences count", () => {
  const p = (o: object) => partsOf(200, JSON.stringify(o));
  const noisy = steadyDifferences([p({ t: 1, x: 5 }), p({ t: 2, x: 5 })], [p({ t: 3, x: 9 }), p({ t: 4, x: 9 })]);
  expect(noisy.map((d) => d.path)).toEqual(["x"]);
});

test("the bet stays quiet on safe answers and finds a leak", () => {
  let s = 11;
  const r = () => (s = (Math.imul(s, 48271) >>> 0) % 2147483647) / 2147483647;
  const words = ["plan the move", "book a van", "ask the team", "label every box", "set a budget"];
  let alarms = 0;
  for (let i = 0; i < 400; i++) {
    const w = new Wager();
    for (let k = 0; k < 150; k++)
      if (w.round(words[Math.floor(r() * 5)], r() < 0.5 ? 0 : 1)) {
        alarms++;
        break;
      }
  }
  expect(alarms).toBeLessThanOrEqual(3); // promised: at most 1 in 1,000
  const w = new Wager();
  let at = 0;
  for (let k = 1; k <= 600 && !at; k++) {
    const coin = r() < 0.5 ? 0 : 1;
    if (w.round(`${words[Math.floor(r() * 5)]}${r() < 0.4 ? [" cheap", " premium"][coin] : ""}`, coin)) at = k;
  }
  expect(at).toBeGreaterThan(0);
});
