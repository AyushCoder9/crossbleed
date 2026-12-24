// Throwaway: a listening pipe between app and database. Can it see other customers' rows that the app fetched and then threw away?
import net from "node:net"; import http from "node:http"; import pg from "pg"; import { encode, scan } from "./scan.mjs";
let seen = new Map(), rows = 0, on = true;
const tap = net.createServer(c => {
  const s = net.connect(55432, "127.0.0.1"); let left = Buffer.alloc(0); c.setNoDelay(true); s.setNoDelay(true);
  c.pipe(s); s.on("data", d => {
    c.write(d); if (!on) return;                                   // bytes go through untouched; we only read a copy
    left = left.length ? Buffer.concat([left, d]) : d; let i = 0;
    while (left.length - i >= 5) { const len = left.readUInt32BE(i + 1) + 1; if (left.length - i < len) break; if (left[i] === 68) { rows++; scan(left.subarray(i + 7, i + len), (o, col) => { if (o >= 1 && o <= 8 && col <= 2) seen.set(o, (seen.get(o) ?? 0) + 1); }); } i += len; }
    left = left.subarray(i);
  }); for (const [a, b] of [[c, s], [s, c]]) { a.on("error", () => b.destroy()); a.on("close", () => b.destroy()); }
}).listen(0, "127.0.0.1"); await new Promise(r => tap.on("listening", r));
const cfg = p => ({ host: "127.0.0.1", port: p, user: "postgres", password: "spike", database: "cb_tap", max: 4 });
const db = new pg.Pool(cfg(55432)), via = new pg.Pool(cfg(tap.address().port));
await db.query("create table if not exists invoice(id serial primary key, team int, customer text, note text); truncate invoice");
for (let t = 1; t <= 8; t++) for (let i = 0; i < 50; i++) await db.query("insert into invoice(team, customer, note) values ($1,$2,$3)", [t, encode(t, 1), encode(t, 2)]);
const R = {
  "/filtered-in-sql": async t => (await via.query("select team, customer, note from invoice where team = $1", [t])).rows,
  "/filtered-in-code": async t => (await via.query("select team, customer, note from invoice")).rows.filter(r => r.team === t),
};
const srv = http.createServer(async (q, s) => s.end(JSON.stringify(await R[q.url](+q.headers["x-team"])))).listen(0, "127.0.0.1"); await new Promise(r => srv.on("listening", r));
for (const p of Object.keys(R)) { seen = new Map(); const body = await (await fetch(`http://127.0.0.1:${srv.address().port}${p}`, { headers: { "x-team": "1" } })).text(); const shown = new Set(); scan(Buffer.from(body), o => shown.add(o)); console.log(`${p.padEnd(20)} page shows teams [${[...shown]}]   database handed the app rows of teams [${[...seen.keys()].sort()}]`); }
const bench = async (pool, sql, n) => { for (let i = 0; i < 300; i++) await pool.query(sql); const t = performance.now(); for (let i = 0; i < n; i++) await pool.query(sql); return (performance.now() - t) / n; };
for (const [label, sql, n] of [["1 row", "select * from invoice where id = 5", 3000], ["400 rows", "select * from invoice", 1500]]) { const d = await bench(db, sql, n); on = false; const p = await bench(via, sql, n); on = true; const f = await bench(via, sql, n); console.log(`${label.padEnd(9)} direct ${d.toFixed(2)} ms, through the pipe ${p.toFixed(2)} ms, pipe + reading every row ${f.toFixed(2)} ms`); }
await via.end(); await db.end(); srv.close(); srv.closeAllConnections(); tap.close();
