// Makes the sample project's history by really running the checks on the sample app, one run per made-up commit.
import { writeFileSync } from "node:fs";
import { judge, nextLock, ownerColumns, weaken, writeLock } from "@crossbleed/core";
import { BUGS, HANDLERS, openLab } from "@crossbleed/sample";
import { PGlite } from "@electric-sql/pglite";

const lab = await openLab(await PGlite.create());
const code = (id) => {
  const b = BUGS.find((x) => x.id === id);
  return { [b.route]: b.code };
};
const commits = [
  { days: 21, branch: "main", changes: {} },
  { days: 16, branch: "faster-receipts", pr: 12, changes: code("receipt") },
  { days: 15, branch: "faster-receipts", pr: 12, changes: code("tidy") },
  { days: 15, branch: "main", changes: code("tidy") },
  { days: 9, branch: "main", changes: code("total") },
  { days: 8, branch: "main", changes: {} },
  { days: 3, branch: "edit-notes", pr: 15, changes: code("forbidden") },
  { days: 1, branch: "main", changes: {} },
];
let lock = [];
const out = [];
for (const [i, c] of commits.entries()) {
  const r = await lab.check(c.changes);
  const v = judge(r, lock);
  if (i === 0) lock = nextLock(r, []);
  out.push({
    days: c.days,
    branch: c.branch,
    pr: c.pr ?? null,
    sha: [...`till-${i}`]
      .reduce((h, x) => (Math.imul(h, 33) ^ x.charCodeAt(0)) >>> 0, 5381)
      .toString(16)
      .padStart(8, "0")
      .repeat(5),
    result: {
      at: new Date(0).toISOString(),
      pass: v.pass,
      closed: r.closed,
      requests: r.requests,
      rush: r.rush,
      ms: r.ms,
      lock: writeLock(nextLock(r, lock)),
      gaps: r.gaps.map(({ viewer, where, check, reason }) => ({ viewer, where, check, reason })),
      nearMisses: r.nearMisses.map(({ where, viewer, columns }) => ({ where, viewer, columns })),
      lost: v.lost,
      findings: v.all.map((f) => ({
        id: f.id,
        viewer: f.viewer,
        whose: f.whose,
        can: f.can,
        what: f.what,
        where: f.where,
        state: f.state,
        outsider: f.outsider,
        check: f.evidence?.check ?? null,
        note: f.note ?? null,
      })),
    },
  });
  console.log(c.branch, v.pass, v.blocking.length);
}
writeFileSync(new URL("src/server/sample-runs.json", import.meta.url), JSON.stringify(out));

// the strength test on the same app: one owner rule off at a time
const columns = ownerColumns(lab.world.owners, lab.world.tables);
const rows = [];
for (const [route, handler] of Object.entries(HANDLERS))
  for (const [, sql] of handler.matchAll(/"((?:select|update|insert|delete) [^"]*)"/g))
    for (const w of weaken(sql, columns)) {
      const r = await lab.check({ [route]: handler.replace(sql, w.weakened) }, { rush: undefined });
      const f = judge(r, lock).blocking[0];
      rows.push({ rule: w.rule, noticed: Boolean(f), by: f ? `${f.evidence.check} on ${f.where}` : "" });
    }
writeFileSync(new URL("src/server/sample-strength.json", import.meta.url), JSON.stringify({ rows }));
console.log("strength", rows.filter((r) => r.noticed).length, "of", rows.length);

// what the demo shows on a phone that cannot run it
const recorded = {};
for (const b of BUGS) {
  const r = await lab.check({ [b.route]: b.code });
  recorded[b.id] = { result: r, verdict: judge(r, lock) };
}
writeFileSync(new URL("public/recorded.json", import.meta.url), JSON.stringify(recorded));
process.exit(0);
