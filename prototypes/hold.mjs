// Throwaway: my own version of "hold the database's answer until two customers overlap", against the pool mistake from load.mjs.
// Two requests, a few ms apart, 200 pairs. Plain, then with the pipe holding answers briefly.
import net from "node:net"; import http from "node:http"; import pg from "pg"; import { encode, scan } from "./scan.mjs";
const cfg = p => ({ host: "127.0.0.1", port: p, user: "app", password: "app", database: "postgres" });
let hold = false, waiting = []; const flush = () => { const w = waiting; waiting = []; for (const f of w.reverse()) f(); };
const pipe = net.createServer(c => { const s = net.connect(55432, "127.0.0.1"); c.setNoDelay(true); s.setNoDelay(true); c.on("data", d => s.write(d)); s.on("data", d => { if (!hold) return c.write(d); waiting.push(() => c.write(d)); if (waiting.length >= 2) flush(); else setTimeout(() => waiting.length && flush(), 15); }); for (const [a, b] of [[c, s], [s, c]]) { a.on("error", () => b.destroy()); a.on("close", () => b.destroy()); } }).listen(0, "127.0.0.1"); await new Promise(r => pipe.on("listening", r));
const pool = new pg.Pool({ ...cfg(pipe.address().port), max: 10 });
let current;                                                      // the other classic mistake: one variable shared by all requests
const routes = {
  "/variable": async t => { current = t; await pool.query("select 1"); const who = current, c = await pool.connect(); try { await c.query("begin"); await c.query("select set_config('app.team', $1, true)", [who]); const r = await c.query("select customer, note from invoice"); await c.query("commit"); return r.rows; } finally { c.release(); } },
  "/buggy": async t => { await pool.query("select set_config('app.team', $1, false)", [t]); return (await pool.query("select customer, note from invoice")).rows; },
  "/correct": async t => { const c = await pool.connect(); try { await c.query("begin"); await c.query("select set_config('app.team', $1, true)", [t]); const r = await c.query("select customer, note from invoice"); await c.query("commit"); return r.rows; } finally { c.release(); } } };
const srv = http.createServer(async (q, s) => { try { s.end(JSON.stringify(await routes[q.url](q.headers["x-team"]))); } catch (e) { s.statusCode = 500; s.end(String(e)); } }).listen(0, "127.0.0.1"); await new Promise(r => srv.on("listening", r));
const agent = new http.Agent({ keepAlive: true, maxSockets: 8 }), nap = ms => new Promise(r => setTimeout(r, ms));
const get = (path, t) => new Promise((ok, no) => http.get({ host: "127.0.0.1", port: srv.address().port, path, agent, headers: { "x-team": String(t) } }, r => { const p = []; r.on("data", d => p.push(d)); r.on("end", () => { let bad = r.statusCode !== 200; scan(Buffer.concat(p), (o, c) => { if (o <= 8 && c <= 2 && o !== t) bad = true; }); ok(bad); }); }).on("error", no));
for (let i = 0; i < 20; i++) await Promise.all([1, 2, 3, 4].map(t => get("/correct", t)));
console.log("pairs of requests where somebody saw another team's data (200 pairs each)\n                          plain   answers held");
for (const path of ["/buggy", "/variable", "/correct"]) for (const gap of [0, 2, 8]) { const out = []; for (const h of [false, true]) { hold = h; let bad = 0; for (let i = 0; i < 200; i++) { const a = get(path, 3); if (gap) await nap(gap); const b = get(path, 7); const [x, y] = await Promise.all([a, b]); bad += x || y; } hold = false; flush(); out.push(bad); await nap(30); } console.log(`${(path + ", " + (gap ? gap + " ms apart" : "together")).padEnd(24)} ${String(out[0]).padStart(6)} ${String(out[1]).padStart(14)}`); }
console.log("\ncontrol: the same routes with 50 requests at once, 5,000 in all");
agent.maxSockets = 64; for (const path of ["/buggy", "/variable", "/correct"]) { let bad = 0, i = 0; await Promise.all(Array.from({ length: 50 }, async () => { while (i < 5000) { const t = 1 + (i++ % 8); bad += await get(path, t); } })); console.log(`${path.padEnd(24)} ${bad} of 5000 leaked`); }
const own = await new Promise(ok => http.get({ host: "127.0.0.1", port: srv.address().port, path: "/correct", headers: { "x-team": "3" } }, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => { let n = 0; scan(Buffer.from(b), (o, c) => { if (o === 3 && c <= 2) n++; }); ok(n); }); })); console.log("control: team 3 sees", own, "of its own marks (must be more than 0)");
process.exit(0);
