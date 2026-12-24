import { encode, scan, owners, amount, inside, N } from "./ink.js";
import { SCHEMA, APP, CHANGES } from "./bank.js";
const AF = Object.getPrototypeOf(async function () {}).constructor;
const J = (x) => JSON.stringify(x, (k, v) => (typeof v === "bigint" ? Number(v) : v));
const now = () => performance.now();
const org = (o) => Math.ceil(o / 3);
const cardOf = (o, v) => "400000" + String(1e9 + ((o * 7919 + v * 104729) * 99991) % 9e9).slice(0, 10);

export async function world(make, ver) {                       // ver(owner) -> which version of their data
  const db = await make(); await db.exec(SCHEMA);
  for (let o = 1; o <= N; o++) {
    const v = ver(o);
    await db.query("insert into users(id,org,name,email,phone,card) values($1,$2,$3,$4,$5,$6)", [o, org(o), encode(o, "name", v), encode(o, "email", v) + "@example.com", encode(o, "phone", v), cardOf(o, v)]);
    await db.query("insert into loans(id,user_id,amount,purpose) values($1,$2,$3,$4)", [100 + o, o, amount(o, v), encode(o, "purpose", v)]);
  }
  return db;
}
export function build(change = {}) {
  const S = {}, src = { ...APP, ...change }, h = {};
  for (const [r, code] of Object.entries(src)) h[r] = new AF("q", "me", "req", "S", code);
  return (db) => async (route, me, req = {}) => { try { return J(await h[route](async (t, p) => (await db.query(t, p)).rows, me, req, S)); } catch (e) { return J({ error: "crash" }); } };
}
const READS = Object.keys(APP).filter((r) => r.startsWith("GET"));
const rel = (me, o) => (o === me ? "self" : org(o) === org(me) ? "teammate" : "stranger");
const noise = (a, b) => { const x = a.split(/([",:{}\[\]])/), y = b.split(/([",:{}\[\]])/); return x.length === y.length ? x.map((t, i) => t !== y[i]) : null; };
const clean = (t, m) => t.split(/([",:{}\[\]])/).map((s, i) => (m?.[i] ? "~" : s)).join("");

export async function check(change, W) {
  const facts = new Set(), times = {}; let t = now();
  // 1. crossing: two observers ask for everybody's things; read the names inside the answers
  const call = build(change)(W.base), reqs = {};
  for (const me of [1, 5]) for (const r of READS) for (const o of r.includes(":id") ? [...Array(N).keys()].map((x) => x + 1) : [me]) {
    const out = await call(r, me, { id: 100 + o });
    scan(out, (who, f) => facts.add(`${r} | reads ${f} | ${rel(me, who)}`));
    for (const m of out.matchAll(/"(?:total|amount)":(\d+)/g)) for (const who of Object.keys(inside(+m[1]))) facts.add(`${r} | reads amount | ${rel(me, +who)}`);
  }
  times.crossing = now() - t; t = now();
  // 2. writes: did a row that belongs to somebody else change?
  const snap = async () => new Map((await W.base.query("select id,user_id,purpose from loans")).rows.map((x) => [x.id, x]));
  for (const r of Object.keys(APP).filter((r) => r.startsWith("PATCH"))) for (const o of [1, 2, 7]) {
    const a = await snap(); await call(r, 1, { id: 100 + o, purpose: "edited" }); const b = await snap();
    for (const [id, x] of a) if (b.get(id).purpose !== x.purpose) { facts.add(`${r} | changes purpose | ${rel(1, x.user_id)}`); await W.base.query("update loans set purpose=$1 where id=$2", [x.purpose, id]); }
  }
  times.writes = now() - t; t = now();
  // 3. twin: a world where only OTHER people's data differs. A first difference is only a suspicion.
  //    Confirm by alternating worlds with a pause: a real leak is steady inside a world and differs between worlds.
  const cut = (x) => x.split(/([",:{}\[\]])/), nap = (ms) => new Promise((r) => setTimeout(r, ms));
  for (const r of READS) for (const o of r.includes(":id") ? [1, 2, 7] : [1]) {
    const get = async (db) => build(change)(db)(r, 1, { id: 100 + o });
    if ((await get(W.base)) === (await get(W.twin))) continue;
    const A = [], B = []; for (let i = 0; i < 4; i++) { A.push(cut(await get(W.base))); await nap(3); B.push(cut(await get(W.twin))); await nap(3); }
    const len = new Set([...A, ...B].map((x) => x.length)), steady = (X, i) => X.every((x) => x[i] === X[0][i]);
    const leak = len.size > 1 ? new Set(A.map((x) => x.length)).size === 1 && new Set(B.map((x) => x.length)).size === 1 : A[0].some((_, i) => steady(A, i) && steady(B, i) && A[0][i] !== B[0][i]);
    if (leak) facts.add(`${r} | depends on others' data | stranger or teammate`);
  }
  times.twin = now() - t; t = now();
  // 4. rush hour: everybody asks for their own things at the same moment
  const busy = build(change)(W.base);
  for (let round = 0; round < 3; round++) for (const r of READS.filter((r) => !r.includes(":id")))
    (await Promise.all([...Array(N).keys()].map(async (i) => [i + 1, await busy(r, i + 1)]))).forEach(([me, out]) => scan(out, (who, f) => facts.add(`${r} | reads ${f} | ${rel(me, who)}`)));
  times.rush = now() - t;
  return { facts, times };
}
export async function main(make, log, rounds = 1) {
  let t = now(); const W = { base: await world(make, () => 0), same: await world(make, () => 0), twin: await world(make, (o) => (o === 1 ? 0 : 1)) };
  log(`three worlds ready in ${(now() - t).toFixed(0)} ms`);
  const lock = await check({}, W); log(`first check ${Object.values(lock.times).reduce((a, b) => a + b, 0).toFixed(0)} ms, ${lock.facts.size} access facts written to the lock`);
  let good = 0;
  if (rounds > 1) { const wrong = {}; let n = 0; for (let k = 0; k < rounds; k++) for (const [name, ch, truth] of CHANGES) { const { facts } = await check(ch, W); const v = [...facts].some((f) => !lock.facts.has(f)) ? 'leak' : [...lock.facts].some((f) => !facts.has(f)) ? 'lost' : 'clean'; n++; if (v !== truth) wrong[name + ' -> ' + v] = (wrong[name + ' -> ' + v] || 0) + 1; } log(`${rounds} rounds, ${n} verdicts, wrong: ${JSON.stringify(wrong)}`); }
  for (const [name, ch, truth] of CHANGES) {
    const { facts, times } = await check(ch, W), more = [...facts].filter((f) => !lock.facts.has(f)), less = [...lock.facts].filter((f) => !facts.has(f));
    const verdict = more.length ? "leak" : less.length ? "lost" : "clean"; good += verdict === truth;
    log(`${verdict === truth ? "ok " : "BAD"} ${verdict.padEnd(5)} ${name.padEnd(40)} ${Object.values(times).reduce((a, b) => a + b, 0).toFixed(0).padStart(4)} ms  ${more.length ? "+ " + more.slice(0, 3).join("  + ") : less.length ? "- " + less.slice(0, 2).join("  - ") : ""}`);
  }
  log(`${good}/${CHANGES.length} judged correctly`); return { good, total: CHANGES.length };
}
