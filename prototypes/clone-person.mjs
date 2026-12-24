// Throwaway: make N copies of one person, with everything linked to them, knowing nothing about the app.
// Input: a database, the name of the "person" table, one id. Everything else comes from the catalog.
import pg from "pg"; import { encode, FIELDS } from "./web/ink.js";
const [, , DB, PERSON, ID, COPIES = "11"] = process.argv;
const c = new pg.Client({ host: "127.0.0.1", port: 5455, user: "postgres", database: DB }); await c.connect();
const q = async (t, p) => (await c.query(t, p)).rows, id = (s) => '"' + s.replace(/"/g, '""') + '"';
const t0 = performance.now();

// ---- read the catalog (partitions are skipped: their parent table is used)
const cols = await q(`select c.relname t, a.attname col, format_type(a.atttypid,a.atttypmod) type, ty.typtype kind, a.attgenerated<>'' gen, a.attnotnull nn, pg_get_expr(d.adbin,d.adrelid) def
  from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped join pg_type ty on ty.oid=a.atttypid
  left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum where n.nspname='public' and c.relkind in ('r','p') and not c.relispartition order by c.relname,a.attnum`);
const T = {}; for (const x of cols) (T[x.t] ??= { cols: [], pk: [], fks: [], checked: new Set() }).cols.push(x);
for (const x of await q(`select c.relname t, k.contype ty, f.relname ref, (select array_agg(a.attname::text order by o) from unnest(k.conkey) with ordinality u(n,o) join pg_attribute a on a.attrelid=k.conrelid and a.attnum=u.n) cols,
  (select array_agg(a.attname::text order by o) from unnest(k.confkey) with ordinality u(n,o) join pg_attribute a on a.attrelid=k.confrelid and a.attnum=u.n) refcols
  from pg_constraint k join pg_class c on c.oid=k.conrelid left join pg_class f on f.oid=k.confrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and k.contype in ('p','f','c') and not c.relispartition`)) {
  if (!T[x.t]) continue; if (x.ty === "p") T[x.t].pk = x.cols; else if (x.ty === "c") (x.cols ?? []).forEach((k) => T[x.t].checked.add(k)); else if (x.cols.length === 1 && !T[x.t].fks.some((f) => f.col === x.cols[0] && f.ref === x.ref)) T[x.t].fks.push({ col: x.cols[0], ref: x.ref, refcol: x.refcols[0] });
}
// foreign keys declared only on partitions still describe the parent
for (const x of await q(`select distinct p.relname t, f.relname ref, a.attname::text col, b.attname::text refcol from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_inherits i on i.inhrelid=c.oid join pg_class p on p.oid=i.inhparent join pg_class f on f.oid=k.confrelid
  join pg_attribute a on a.attrelid=k.conrelid and a.attnum=k.conkey[1] join pg_attribute b on b.attrelid=k.confrelid and b.attnum=k.confkey[1] where k.contype='f' and array_length(k.conkey,1)=1`)) if (T[x.t] && !T[x.t].fks.some((f) => f.col === x.col)) T[x.t].fks.push({ col: x.col, ref: x.ref, refcol: x.refcol });

// columns the database insists are unique need a fresh value in every copy
for (const x of await q(`select distinct c.relname t, a.attname::text col from pg_index i join pg_class c on c.oid=i.indrelid join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid and a.attnum=any(i.indkey) where n.nspname='public' and i.indisunique and not i.indisprimary and i.indnkeyatts=1`)) if (T[x.t]) (T[x.t].uniq ??= new Set()).add(x.col);

// ---- collect the person's rows by following links downwards
const own = new Map([[PERSON, await q(`select * from ${id(PERSON)} where ${id(T[PERSON].pk[0])}=$1`, [ID])]]), order = [PERSON], why = {};
for (let grew = true; grew; ) { grew = false; for (const [t, d] of Object.entries(T)) if (!own.has(t)) { const via = d.fks.find((f) => own.has(f.ref) && f.ref !== t && own.get(f.ref).length); if (!via) continue;
  const rows = await q(`select * from ${id(t)} where ${id(via.col)}::text = any($1)`, [own.get(via.ref).map((r) => String(r[via.refcol]))]); if (rows.length) { own.set(t, rows); order.push(t); why[t] = `${via.col} -> ${via.ref}`; grew = true; } } }
// a row the person points AT is also theirs when that table is almost never shared (an address, a profile, a settings row)
for (const f of T[PERSON].fks) if (!own.has(f.ref)) { const [r] = await q(`select count(*)::int n, count(distinct ${id(f.col)})::int d from ${id(PERSON)} where ${id(f.col)} is not null`); if (r.n > 20 && r.d / r.n > 0.95) { own.set(f.ref, await q(`select * from ${id(f.ref)} where ${id(f.refcol)}=$1`, [own.get(PERSON)[0][f.col]])); order.unshift(f.ref); why[f.ref] = `only this person uses it (${((100 * r.d) / r.n).toFixed(0)}% unshared)`; } }

// parents before children, so every link inside the copy can be redirected to the copy
{ const left = new Set(order), done = []; while (left.size) { const free = [...left].filter((t) => !T[t].fks.some((f) => f.ref !== t && left.has(f.ref))); if (!free.length) throw new Error("circular links between: " + [...left].join(", ") + " (needs a second pass)"); free.forEach((t) => { left.delete(t); done.push(t); }); } order.splice(0, order.length, ...done); }

// ---- copy, giving each copy its own ids and its own marked words
const next = {}; for (const t of order) for (const k of T[t].pk) { const col = T[t].cols.find((x) => x.col === k); if (/int/.test(col.type) && !T[t].fks.some((f) => f.col === k)) next[t + "." + k] = Number((await q(`select coalesce(max(${id(k)}),0)::bigint m from ${id(t)}`))[0].m); }
const textual = (x) => /^(text|character|varchar|citext)/.test(x.type) && x.kind === "b"; const marked = new Set(); let n = 0, short = new Set();
await c.query("begin");
for (let o = 1; o <= +COPIES; o++) { const map = {};
  for (const t of order) { const d = T[t]; for (const row of own.get(t)) { const r = { ...row };
    for (const k of d.pk) { const key = t + "." + k; if (key in next) { r[k] = ++next[key]; } }
    for (const k of d.pk) (map[t + "." + k] ??= new Map()).set(String(row[k]), r[k]);
    for (const f of d.fks) { const m = map[f.ref + "." + f.refcol]; if (m && row[f.col] != null && m.has(String(row[f.col]))) r[f.col] = m.get(String(row[f.col])); }
    for (const x of d.cols) if (x.type === "uuid" && r[x.col] != null && !d.pk.includes(x.col) && !d.fks.some((f) => f.col === x.col)) r[x.col] = crypto.randomUUID();
    for (const k of d.uniq ?? []) { const x = d.cols.find((y) => y.col === k); if (x.type === "uuid") r[k] = crypto.randomUUID(); else if (/int/.test(x.type) && !d.fks.some((f) => f.col === k)) r[k] = 2e9 - n; }
    for (const x of d.cols) { if (!textual(x) || d.pk.includes(x.col) || d.fks.some((f) => f.col === x.col) || d.checked.has(x.col) || row[x.col] == null || row[x.col] === "") continue; const lim = +(x.type.match(/\((\d+)\)/)?.[1] ?? 1e9), isMail = /@/.test(row[x.col]); const v = encode(o, FIELDS[(d.cols.indexOf(x)) % FIELDS.length]) + (isMail ? "@example.com" : ""); if (v.length > lim) { short.add(`${t}.${x.col}`); continue; } r[x.col] = v; marked.add(`${t}.${x.col}`); }
    const use = d.cols.filter((x) => !x.gen); await c.query(`insert into ${id(t)}(${use.map((x) => id(x.col))}) overriding system value values(${use.map((_, i) => "$" + (i + 1))})`, use.map((x) => (/json/.test(x.type) && r[x.col] != null ? JSON.stringify(r[x.col]) : r[x.col]))); n++; } }
  if (o === 1) globalThis.first = map; }
await c.query("commit");
console.log(`${DB}: copied ${PERSON} #${ID} ${COPIES} times, ${n} rows in ${(performance.now() - t0).toFixed(0)} ms, all of the database's own rules still on`);
for (const t of order) console.log(`  ${t.padEnd(12)} ${String(own.get(t).length).padStart(3)} rows each   ${t === PERSON ? "the person" : why[t]}`);
console.log(`  left shared: ${Object.keys(T).filter((t) => !own.has(t)).join(", ")}`); console.log(`  marked: ${[...marked].join(", ")}${short.size ? "\n  too short to mark: " + [...short].join(", ") : ""}`);
await c.end();
