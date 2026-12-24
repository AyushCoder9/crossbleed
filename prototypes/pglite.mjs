// Throwaway: can a real Postgres inside the browser runtime carry the demo? (row security, roles, change capture, clones)
import { PGlite } from "@electric-sql/pglite"; import fs from "node:fs"; import zlib from "node:zlib"; import path from "node:path";
const t = async (n, f) => { const s = performance.now(), r = await f(); console.log(`${n.padEnd(46)} ${(performance.now() - s).toFixed(0)} ms`); return r; };
const db = await t("start", async () => { const d = new PGlite(); await d.waitReady; return d; });
console.log((await db.query("select version()")).rows[0].version);
await t("schema, 200 rows, row security", () => db.exec(`
 create table invoice(id serial primary key, team int not null, customer text, total int, status text default 'open');
 insert into invoice(team, customer, total) select 1 + g % 4, 'c' || g, g * 7 from generate_series(1, 200) g;
 create role app nologin; grant select, update on invoice to app; grant usage on all sequences in schema public to app;
 alter table invoice enable row level security; create policy p on invoice using (team = current_setting('app.team')::int);`));
const as = (team, sql) => db.transaction(async x => { await x.exec(`set local role app; set local app.team = '${team}'`); return (await x.query(sql)).rows; });
console.log("team 1 sees teams:", JSON.stringify(await as(1, "select distinct team from invoice")));
await db.exec(`create schema cb; create table cb.changes(n bigserial, tbl text, op text, old jsonb, new jsonb);
 create function cb.log() returns trigger language plpgsql security definer as $$ begin insert into cb.changes(tbl, op, old, new) values (tg_table_name, tg_op, to_jsonb(old), to_jsonb(new)); return null; end $$;
 create trigger cb after insert or update or delete on invoice for each row execute function cb.log();`);
await as(1, "update invoice set status = 'paid' where id = 4");
console.log("change captured:", JSON.stringify((await db.query("select tbl, op, old->>'status' as before, new->>'status' as after, new->>'team' as team from cb.changes")).rows));
const c = await t("clone the whole database", () => db.clone()); console.log("clone rows:", (await c.query("select count(*)::int n from invoice")).rows[0].n);
await t("100 queries as a team", async () => { for (let i = 0; i < 100; i++) await as(1 + i % 4, "select * from invoice"); });
const dist = "node_modules/@electric-sql/pglite/dist"; let raw = 0, gz = 0, br = 0;
for (const f of fs.readdirSync(dist).filter(f => /\.(wasm|data)$/.test(f))) { const b = fs.readFileSync(path.join(dist, f)), g = zlib.gzipSync(b, { level: 9 }).length, r = zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }).length; raw += b.length; gz += g; br += r; console.log(`  ${f} ${(b.length / 1e6).toFixed(1)} MB, gzip ${(g / 1e6).toFixed(1)}, brotli ${(r / 1e6).toFixed(1)}`); }
process.exit(0);
