// Throwaway: does mixing customers at speed catch a leak that ordinary one-at-a-time tests cannot see?
import http from "node:http"; import crypto from "node:crypto"; import pg from "pg"; import { encode, scan } from "./scan.mjs";
const admin = new pg.Pool({ host: "127.0.0.1", port: 55432, user: "postgres", password: "spike", database: "postgres", max: 2 });
const TEAMS = 8;
await admin.query(`drop table if exists invoice; drop role if exists app; create role app login password 'app'; create table invoice(id serial primary key, team int not null, customer text, note text);
 alter table invoice enable row level security; create policy t on invoice using (team = nullif(current_setting('app.team', true), '')::int); grant select on invoice to app;`);
for (let t = 1; t <= TEAMS; t++) for (let i = 0; i < 5; i++) await admin.query("insert into invoice(team, customer, note) values ($1,$2,$3)", [t, encode(t, 1), encode(t, 2)]);
const pool = new pg.Pool({ host: "127.0.0.1", port: 55432, user: "app", password: "app", database: "postgres", max: 10 });
const routes = {
  // the classic mistake: two pool.query calls may land on two different connections
  "/buggy": async team => { await pool.query("select set_config('app.team', $1, false)", [team]); return (await pool.query("select customer, note from invoice")).rows; },
  // the right way: one connection, one transaction, setting dies with it
  "/correct": async team => { const c = await pool.connect(); try { await c.query("begin"); await c.query("select set_config('app.team', $1, true)", [team]); const r = await c.query("select customer, note from invoice"); await c.query("commit"); return r.rows; } finally { c.release(); } },
};
const srv = http.createServer(async (q, s) => { try { const b = JSON.stringify(await routes[q.url](q.headers["x-team"])); s.end(b); } catch (e) { s.statusCode = 500; s.end(String(e)); } }).listen(0, "127.0.0.1"); await new Promise(r => srv.on("listening", r));
const port = srv.address().port, agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
const get = (path, team) => new Promise((ok, no) => http.get({ port, host: "127.0.0.1", path, agent, headers: { "x-team": String(team) } }, r => { const p = []; r.on("data", d => p.push(d)); r.on("end", () => ok([r.statusCode, Buffer.concat(p)])); }).on("error", no));
const foreign = (buf, team) => { let bad = 0, own = 0; scan(buf, (o, c) => { if (o <= TEAMS && c <= 2) o === team ? own++ : bad++; }); return [bad, own]; };
for (const path of Object.keys(routes)) {
  let bad = 0, empty = 0; const N1 = 2000;
  for (let i = 0; i < N1; i++) { const t = 1 + (i % TEAMS), [f, o] = foreign((await get(path, t))[1], t); bad += f > 0; empty += !f && !o; }
  let bad2 = 0, empty2 = 0, first = null, done = 0, errs = 0; const N2 = 20000, t0 = performance.now(); let i = 0;
  await Promise.all(Array.from({ length: 50 }, async () => { while (i < N2) { const t = 1 + (i++ % TEAMS), [st, b] = await get(path, t), [f, o] = foreign(b, t); done++; errs += st !== 200; if (f) { bad2++; first ??= done; } empty2 += !f && !o; } }));
  const s = (performance.now() - t0) / 1000;
  console.log(`${path.padEnd(9)} one at a time: ${bad}/${N1} showed another team's data (${empty} empty) | 50 at once: ${bad2}/${N2} (${(100 * bad2 / N2).toFixed(1)}%), first at request ${first ?? "-"}, ${errs} errors, ${empty2} empty, ${(N2 / s).toFixed(0)} req/s`);
}
console.log(`if zero bleeds in n mixed requests, 95% sure the rate is below: 20,000 -> 1 in ${Math.floor(1 / (1 - .05 ** (1 / 20000)))}, 100,000 -> 1 in ${Math.floor(1 / (1 - .05 ** (1 / 100000)))}`);
srv.close(); agent.destroy(); await pool.end(); await admin.end();
