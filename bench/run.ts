import { writeFileSync } from "node:fs";
import { routeId } from "@crossbleed/core";
import { type Lab, openLab, viewersFor } from "@crossbleed/sample";
import { PGlite } from "@electric-sql/pglite";
import { CASES, type Case } from "./cases.ts";

/** Runs every case, broken and fixed, through Crossbleed and through two simple methods written for comparison. */
const lab: Lab = await openLab((await PGlite.create()) as never);
const me = viewersFor(5).find((v) => v.id === "staff-1")!;

async function crossbleed(c: Case, code: string) {
  const r = await lab.check({ [routeId(c.route)]: code }, { routes: [c.route], rush: { requests: 400, together: 40 } });
  const open = r.findings.filter((f) => f.whose === "other company");
  return {
    flagged: open.length > 0,
    by: open[0]?.evidence?.check ?? "",
    stuck: r.gaps.filter((g) => g.viewer === "staff").map((g) => g.reason)[0] ?? "",
  };
}
/** The two simple methods share one stranger's request: somebody else's record in the address, or in the body. */
async function simple(c: Case, code: string) {
  const { app } = lab.app({ [routeId(c.route)]: code }, undefined, [c.route]);
  const other = (ref: string) => lab.world.rowsOf(ref.split(".")[0], 2)[0].values[ref.split(".")[1]];
  const path = c.route.path.replace(":id", String(other("receipts.id")));
  const body =
    c.route.body &&
    Object.fromEntries(Object.entries(c.route.body).map(([k, v]) => [k, v.includes(".") ? other(v) : "text"]));
  await lab.db.query("begin");
  const reply = await app.call(me, { method: c.route.method, path, body });
  await lab.db.query("rollback");
  const text = String(reply.body);
  const planted = lab.world.rows
    .filter((r) => r.company > 1)
    .flatMap((r) => Object.values(r.values))
    .filter((v): v is string => typeof v === "string" && v.length >= 12);
  return {
    status:
      reply.status < 300 && (path !== c.route.path || Object.values(c.route.body ?? {}).some((k) => k.includes("."))),
    search: planted.some((v) => text.includes(v)),
  };
}

interface Row {
  group: string;
  name: string;
  broken: Awaited<ReturnType<typeof crossbleed>>;
  fixed: Awaited<ReturnType<typeof crossbleed>>;
  simpleBroken: Awaited<ReturnType<typeof simple>>;
  simpleFixed: Awaited<ReturnType<typeof simple>>;
}
const rows: Row[] = [];
for (const c of CASES) {
  const [b, f, sb, sf] = [
    await crossbleed(c, c.broken),
    await crossbleed(c, c.fixed),
    await simple(c, c.broken),
    await simple(c, c.fixed),
  ];
  rows.push({ group: c.group, name: c.name, broken: b, fixed: f, simpleBroken: sb, simpleFixed: sf });
  console.log(
    `${b.flagged ? "caught" : "MISSED"} ${f.flagged ? "FALSE ALARM" : "quiet"}  ${c.group}: ${c.name} ${b.by || b.stuck}`,
  );
}
const n = rows.length;
const score = (hit: (r: Row) => boolean, wrong: (r: Row) => boolean) => ({
  caught: rows.filter(hit).length,
  falseAlarms: rows.filter(wrong).length,
});
const totals = {
  cases: n,
  crossbleed: score(
    (r) => r.broken.flagged,
    (r) => r.fixed.flagged,
  ),
  statusCode: score(
    (r) => r.simpleBroken.status,
    (r) => r.simpleFixed.status,
  ),
  valueSearch: score(
    (r) => r.simpleBroken.search,
    (r) => r.simpleFixed.search,
  ),
};
console.log(JSON.stringify(totals, null, 2));
writeFileSync(new URL("results.json", import.meta.url), `${JSON.stringify({ totals, rows }, null, 1)}\n`);
// CI stops a change that makes the checker worse
process.exit(
  totals.crossbleed.falseAlarms > 0 || totals.crossbleed.caught < Number(process.env.BENCH_MIN ?? 0) ? 1 : 0,
);
