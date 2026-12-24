import { judge, type LockLine, nextLock, writeLock } from "@crossbleed/core";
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
