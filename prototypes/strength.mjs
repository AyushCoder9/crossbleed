// Throwaway: how good are the checks? Take each owner rule out of the practice app's SQL, one at a time, and see if anything notices.
import { PGlite } from "@electric-sql/pglite"; import * as P from "pgsql-parser";
import { world, check } from "./web/check.js"; import { APP } from "./web/bank.js";
const OWNER = new Set(["user_id", "org"]), OWNER_USERS = new Set(["id"]);
const parse = async (s) => (P.parse ?? P.default.parse)(s), deparse = async (a) => (P.deparse ?? P.default.deparse)(a);
async function variants(sql) {                                  // every version of this query with one owner rule neutralised
  const out = []; const count = (await collect(await parse(sql))).length;
  for (let i = 0; i < count; i++) { const ast = await parse(sql), hits = await collect(ast), { holder, key, node, col } = hits[i]; holder[key] = { BoolExpr: { boolop: "OR_EXPR", args: [node, { A_Const: { boolval: { boolval: true } } }] } }; out.push([col, await deparse(ast)]); }
  return out;
}
async function collect(ast) { const hits = []; const usersOnly = (sel) => (sel.fromClause ?? []).length === 1 && sel.fromClause[0].RangeVar?.relname === "users";
  const walk = (x, holder, key, sel) => { if (!x || typeof x !== "object") return; if (x.SelectStmt) sel = x.SelectStmt; else if (x.UpdateStmt) sel = { fromClause: [{ RangeVar: x.UpdateStmt.relation }] };
    const e = x.A_Expr; if (e) { const f = e.lexpr?.ColumnRef?.fields; const col = f?.[f.length - 1]?.String?.sval; if (col && (OWNER.has(col) || (OWNER_USERS.has(col) && sel && usersOnly(sel)))) hits.push({ holder, key, node: x, col }); }
    for (const k of Object.keys(x)) walk(x[k], x, k, sel); };
  walk(ast, null, null, null); return hits; }
const make = () => PGlite.create(); const W = { base: await world(make, () => 0), twin: await world(make, (o) => (o === 1 ? 0 : 1)) };
const lock = await check({}, W); let caught = 0, total = 0;
for (const [route, code] of Object.entries(APP)) for (const m of code.matchAll(/q\("([^"]+)"/g)) for (const [col, sql] of await variants(m[1])) {
  const { facts } = await check({ [route]: code.replace(m[1], sql.replace(/\s+/g, " ").replace(/"/g, '\\"')) }, W); const more = [...facts].filter((f) => !lock.facts.has(f)), less = [...lock.facts].filter((f) => !facts.has(f)); total++; if (more.length || less.length) caught++;
  console.log(`${more.length ? "caught " : less.length ? "changed" : "MISSED "} ${route.padEnd(18)} rule on ${col.padEnd(8)} ${sql.replace(/\s+/g, " ").slice(0, 105)}`);
}
console.log(`\n${caught}/${total} removed rules noticed`); process.exit(0);
