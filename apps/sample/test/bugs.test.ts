import { judge, type LockLine, nextLock, runWagers, writeLock } from "@crossbleed/core";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, test } from "vitest";
import { BUGS, type Lab, openLab } from "../src/index.ts";

let lab: Lab;
let lock: LockLine[];
beforeAll(async () => {
  lab = await openLab((await PGlite.create()) as never);
  lock = nextLock(await lab.check(), []);
  if (process.env.SHOW) console.log(writeLock(lock));
}, 60_000);

test("the correct app has no openings", async () => {
  const v = judge(await lab.check(), lock);
  expect(v.blocking).toEqual([]);
  expect(v.lost).toEqual([]);
  expect(lock.length).toBeGreaterThan(20);
}, 60_000);

describe("every bug is judged correctly", () => {
  test.each(BUGS.map((b) => [b.title, b] as const))(
    "%s",
    async (_, bug) => {
      const r = await lab.check({ [bug.route]: bug.code });
      const v = judge(r, lock);
      const verdict = v.blocking.length ? "leak" : v.lost.length ? "lost" : "clean";
      if (process.env.SHOW)
        console.log(
          bug.id,
          r.ms,
          r.requests,
          v.blocking.map(
            (b) => `${b.viewer} ${b.can} ${b.what} ${b.where} [${b.evidence?.check}] ${b.evidence?.proof}`,
          ),
          r.nearMisses.length,
        );
      expect(verdict).toBe(bug.truth);
      if (bug.truth === "leak") expect(v.blocking.every((b) => b.where === bug.route)).toBe(true);
      if (bug.check) expect(v.blocking.some((b) => b.evidence?.check === bug.check)).toBe(true);
    },
    60_000,
  );
});

describe("own parent, somebody else's child", () => {
  const ids = { customerId: "customers.id", receiptId: "receipts.id" };
  const read = { method: "GET", path: "/customers/:customerId/receipts/:receiptId", ids };
  const remove = { ...read, method: "DELETE" };
  const mine = `const [c] = await q("select id from customers where id = $1 and shop_id = $2", [req.params.customerId, me.shop_id]);
if (!c) fail(404);`;
  const go = async (route: typeof read, code: string) =>
    (await lab.check({ [`${route.method} ${route.path}`]: code }, { routes: [route], rush: undefined })).findings
      .filter((f) => f.whose === "other company")
      .map((f) => `${f.can} ${f.what}`);
  test("a page that checks only the parent leaks the child", async () => {
    const query = "select note from receipts where id = $1";
    expect(await go(read, `${mine}\nreturn q("${query}", [req.params.receiptId]);`)).toContain("read receipts.note");
    expect(await go(read, `${mine}\nreturn q("${query} and customer_id = $2", [req.params.receiptId, c.id]);`)).toEqual(
      [],
    );
  }, 60_000);
  test("the same for a delete", async () => {
    const query = "delete from receipts where id = $1";
    expect(await go(remove, `${mine}\nreturn q("${query}", [req.params.receiptId]);`)).toContain("delete receipts");
    expect(
      await go(remove, `${mine}\nreturn q("${query} and customer_id = $2", [req.params.receiptId, c.id]);`),
    ).toEqual([]);
  }, 60_000);
});

test("a refused body is made smaller until the app accepts it", async () => {
  const route = {
    method: "PATCH",
    path: "/receipts/:id",
    ids: { id: "receipts.id" },
    body: { note: "text", mode: "text", limit: "number" },
  };
  const code = `if (req.body.mode || req.body.limit) fail(422);
return q("update receipts set note = $1 where id = $2 returning id", [req.body.note, req.params.id]);`;
  const r = await lab.check({ "PATCH /receipts/:id": code }, { routes: [route], rush: undefined });
  expect(r.findings.map((f) => `${f.whose} ${f.can} ${f.what}`)).toContain("other company edit receipts.note");
}, 60_000);

test("a body is tried with one stranger's ID at a time", async () => {
  // checks the customer and trusts the receipt: swapping both IDs together would only ever show the check
  const route = {
    method: "POST",
    path: "/move",
    ids: {},
    body: { customer_id: "customers.id", receipt_id: "receipts.id" },
  };
  const code = `const [c] = await q("select id from customers where id = $1 and shop_id = $2", [req.body.customer_id, me.shop_id]);
if (!c) fail(404);
return q("update receipts set customer_id = $1, note = note || '.' where id = $2 returning id", [c.id, req.body.receipt_id]);`;
  const r = await lab.check({ "POST /move": code }, { routes: [route], rush: undefined });
  expect(r.findings.map((f) => `${f.whose} ${f.can} ${f.what}`)).toContain("other company edit receipts.note");
}, 60_000);

test("a job that finishes late is not blamed on the next person", async () => {
  // an owner's own save also writes a second row a moment later, from the background
  const code = `const saved = await q("update receipts set note = $1 where id = $2 and shop_id = $3 returning id", [req.body.note, req.params.id, me.shop_id]);
if (!saved.length) fail(404);
const shop = me.shop_id;
setTimeout(() => q("update customers set name = name || '.' where shop_id = $1", [shop]).catch(() => {}), 25);
return { saved: true };`;
  const r = await lab.check({ "PATCH /receipts/:id": code }, { rush: undefined });
  expect(r.findings.filter((f) => f.whose === "other company")).toEqual([]);
}, 60_000);

test("the bet on answers finds the page that uses other shops' notes, and only that one", async () => {
  let seed = 5;
  const random = () => (seed = (Math.imul(seed, 48271) >>> 0) % 2147483647) / 2147483647;
  const page = (
    own: boolean,
  ) => `const notes = await q("select note from receipts${own ? " where shop_id = $1" : ""}", [${own ? "me.shop_id" : ""}]);
const all = notes.map((n) => n.note).join(" ");
const words = ["ask the team", "set a date", "label the boxes", "get two quotes"];
return { answer: words[Math.floor(Math.random() * 4)] + (/premium/.test(all) && Math.random() < 0.6 ? ", there is room for help" : "") };`;
  const go = (own: boolean) => {
    const { app } = lab.app({ "GET /me": page(own) });
    return runWagers({
      db: lab.db,
      app,
      world: lab.world,
      viewer: { id: "staff-1", role: "staff", company: 1 },
      rounds: 250,
      random,
      pages: [
        { request: { method: "GET", path: "/me" }, secret: "receipts.note", facts: ["a cheap van", "a premium mover"] },
      ],
    });
  };
  expect((await go(false))[0].alarmAt).toBeGreaterThan(0);
  expect((await go(true))[0].alarmAt).toBeFalsy();
}, 60_000);
