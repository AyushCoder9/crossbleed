// Throwaway. Creates tables in its own new database and removes nothing.
// (1) One swap of everybody else's data finds leaks where the value itself never appears.
// (2) The database, not the status code, says who changed what.
import http from "node:http";
import crypto from "node:crypto";
import pg from "pg";

const db = new pg.Pool({ host: "127.0.0.1", port: 55432, user: "postgres", password: "spike", database: "cb_swap", max: 8 });
const q = async (s, p) => (await db.query(s, p)).rows;
const TEAMS = 8, PER = 25, ME = 1;
const h = (...a) => crypto.createHash("sha256").update(a.join("|")).digest("hex");
const num = (n, ...a) => parseInt(h(...a).slice(0, 12), 16) % n;
const COLS = ["name", "email", "card", "balance", "active", "note"];
const draw = (seed, id) => ({
  name: h(seed, id, "n").slice(0, 10),
  email: h(seed, id, "e").slice(0, 10) + "@example.com",
  card: "411111" + String(num(1e10, seed, id, "c")).padStart(10, "0"),
  balance: 100 + num(1e6, seed, id, "b"),
  active: (num(10, "a", id) < 3) !== (seed === "swap"),
  note: h(seed, id, "t").slice(0, 20),
});

await q("create table customer(id int primary key, team int not null, name text, email text unique, card text, balance int, active boolean, note text)");
for (let t = 1, id = 1; t <= TEAMS; t++)
  for (let i = 0; i < PER; i++, id++) {
    const d = draw("base", id);
    await q("insert into customer values ($1,$2,$3,$4,$5,$6,$7,$8)", [id, t, ...COLS.map(c => d[c])]);
  }
await q("create table original as table customer");

const PREFIXES = [..."0123456789abcdef"].flatMap(a => [..."05af"].map(b => a + b + "%"));
const R = {
  "avatars (hash of email)": [1, () => q("select md5(email) a from customer order by id")],
  "receipts (last 4 of card)": [1, () => q("select '****' || right(card, 4) c from customer order by id")],
  "stats (sum of balances)": [1, () => q("select sum(balance)::text s from customer")],
  "stats (count of active)": [1, () => q("select count(*)::int n from customer where active")],
  "ranking (order by balance)": [1, () => q("select id from customer order by balance desc, id")],
  "signup hint (prefix taken)": [1, () => q("select p, exists(select 1 from customer where team <> 1 and email like p) t from unnest($1::text[]) p", [PREFIXES])],
  "my customers": [0, () => q("select name, email from customer where team = 1 order by id")],
  "my total": [0, () => q("select sum(balance)::text s from customer where team = 1")],
  "price list": [0, async () => [9, 19, 49]],
  "my page + clock + request id": [0, async () => ({ at: Date.now(), rid: crypto.randomUUID(), mine: (await q("select name from customer where team = 1 order by id limit 1"))[0].name })],
};
const names = Object.keys(R);
let reqs = 0;
const srv = http.createServer(async (rq, rs) => rs.end(JSON.stringify(await R[names[+rq.url.slice(1)]][1]()))).listen(0, "127.0.0.1");
await new Promise(r => srv.on("listening", r));
const get = async i => { reqs++; return (await fetch(`http://127.0.0.1:${srv.address().port}/${i}`)).json(); };
const flat = (v, p = "", o = {}) => { if (v && typeof v === "object") for (const k in v) flat(v[k], p + "/" + k, o); else o[p] = v; return o; };

const setWorld = async causes => {
  await q("update customer c set name = o.name, email = 'tmp' || c.id, card = o.card, balance = o.balance, active = o.active, note = o.note from original o where o.id = c.id");
  await q("update customer c set email = o.email from original o where o.id = c.id");
  const by = {};
  for (const [t, c] of causes) (by[t] ??= []).push(c);
  for (const t in by)
    for (const { id } of await q("select id from customer where team = $1", [t])) {
      const d = draw("swap", id);
      await q(`update customer set ${by[t].map((c, i) => `${c} = $${i + 2}`).join(", ")} where id = $1`, [id, ...by[t].map(c => d[c])]);
    }
};

const all = [];
for (let t = 1; t <= TEAMS; t++) if (t !== ME) for (const c of COLS) all.push([t, c]);
const t0 = performance.now();
const base = [], noise = [];
for (let i = 0; i < names.length; i++) {
  const a = flat(await get(i)), b = flat(await get(i));
  base.push(a);
  noise.push(new Set([...Object.keys(a), ...Object.keys(b)].filter(k => a[k] !== b[k])));
}
const moved = async i => { const b = flat(await get(i)); return [...new Set([...Object.keys(base[i]), ...Object.keys(b)])].some(k => !noise[i].has(k) && base[i][k] !== b[k]); };

await setWorld(all);
const suspects = [];
for (let i = 0; i < names.length; i++) if (await moved(i)) suspects.push(i);
const afterSwap = reqs;
let caught = 0, wrong = 0;
const verdict = {};
for (let i = 0; i < names.length; i++) {
  const hit = suspects.includes(i);
  if (hit) R[names[i]][0] ? caught++ : wrong++;
  verdict[names[i]] = hit ? "LEAK" : "clean";
}
// Halving. The set kept in c is always one that was SEEN to move the page, so the answer is never a guess.
for (const i of suspects) {
  let c = all;
  while (c.length > 1) {
    const a = c.slice(0, c.length >> 1), b = c.slice(c.length >> 1);
    await setWorld(a);
    if (await moved(i)) { c = a; continue; }
    await setWorld(b);
    if (await moved(i)) { c = b; continue; }
    break;
  }
  verdict[names[i]] += c.length === 1 ? `, cause: team ${c[0][0]}'s ${c[0][1]}` : `, cause narrowed to ${c.length} candidates`;
}
console.log(`${names.length} pages, ${all.length} possible causes (${TEAMS - 1} other teams x ${COLS.length} columns)`);
for (const n in verdict) console.log(`  ${n.padEnd(30)} ${verdict[n]}`);
console.log(`caught ${caught}/6 leaks, ${wrong} false alarms. Page loads: ${afterSwap} to judge every page, +${reqs - afterSwap} to name the causes = ${reqs}. Trying every cause on every page would take ${names.length * all.length}. ${((performance.now() - t0) / 1000).toFixed(1)} s`);

// ---- writes
await setWorld([]);
await q("create table changes(n bigserial primary key, tbl text, op text, old jsonb, new jsonb)");
await q("create function log_change() returns trigger language plpgsql as $$ begin insert into changes(tbl, op, old, new) values (tg_table_name, tg_op, to_jsonb(old), to_jsonb(new)); return null; end $$");
const time = async () => { const s = performance.now(); for (let i = 0; i < 30; i++) await q("update customer set note = 'x' || id"); return (performance.now() - s) / 30; };
await time();
const plain = await time();
await q("create trigger cb after insert or update or delete on customer for each row execute function log_change()");
const traced = await time();
const W = {
  "correct check": async (id, me) => (await q("update customer set note = 'edited' || random() where id = $1 and team = $2 returning id", [id, me])).length ? 200 : 404,
  "no check": async id => (await q("update customer set note = 'edited' || random() where id = $1", [id]), 200),
  "writes first, then says forbidden": async (id, me) => { await q("update customer set note = 'edited' || random() where id = $1", [id]); return (await q("select team from customer where id = $1", [id]))[0].team === me ? 200 : 403; },
  "says OK, silently ignores it": async (id, me) => (await q("update customer set note = 'edited' where id = $1 and team = $2", [id, me]), 200),
};
console.log("\nstranger edits someone else's row     status  a status-code test says   the database says");
for (const [n, f] of Object.entries(W)) {
  const mark = (await q("select coalesce(max(n), 0)::int m from changes"))[0].m;
  const st = await f(100, ME);
  const ch = await q("select new->>'team' t from changes where n > $1 and (new->>'team')::int <> $2", [mark, ME]);
  console.log(`  ${n.padEnd(36)} ${st}     ${(st < 300 ? "BROKEN" : "safe").padEnd(24)} ${ch.length ? `BROKEN (team ${ch[0].t}'s row changed)` : "safe"}`);
}
console.log(`change capture cost: 200-row update ${plain.toFixed(1)} ms -> ${traced.toFixed(1)} ms`);
srv.close();
await db.end();
