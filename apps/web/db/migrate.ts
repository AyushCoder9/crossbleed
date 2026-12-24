import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

/** Applies the SQL files in order, once each. Needs the owner's address in DATABASE_URL_UNPOOLED or DATABASE_URL. */
const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL to a Postgres address.");
const db = new pg.Client({ connectionString: url.replace("sslmode=require", "sslmode=verify-full") });
await db.connect();
await db.query("select pg_advisory_lock(7411)");
const password = process.env.APP_DB_PASSWORD ?? randomBytes(24).toString("base64url");
if (!/^[\w-]{12,}$/.test(password)) throw new Error("APP_DB_PASSWORD needs at least 12 letters, digits, - or _.");
const { rows } = await db.query("select 1 from pg_roles where rolname = 'crossbleed_app'");
if (!rows.length) await db.query(`create role crossbleed_app login nobypassrls password '${password}'`);
else if (process.env.APP_DB_PASSWORD) await db.query(`alter role crossbleed_app password '${password}'`);
await db.query(
  "create table if not exists public.schema_migration (name text primary key, applied_at timestamptz not null default now())",
);
for (const file of readdirSync(import.meta.dirname)
  .filter((f) => f.endsWith(".sql"))
  .sort()) {
  if ((await db.query("select 1 from schema_migration where name = $1", [file])).rows.length) continue;
  await db.query("begin");
  await db.query(readFileSync(join(import.meta.dirname, file), "utf8"));
  await db.query("insert into schema_migration (name) values ($1)", [file]);
  await db.query("commit");
  console.log(`applied ${file}`);
}
await db.end();
