import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import pg from "pg";

/**
 * First-time setup of the hosted database. Run it with the project's settings in the environment:
 *   vercel env run -e production -- node --import tsx db/setup-production.ts
 * It makes the server's secrets once, keeps a private copy on this computer, applies the migrations,
 * and hands the secrets to Vercel. It prints names only.
 */
const owner = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!owner || !process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set.");
const folder = join(homedir(), ".config/crossbleed");
const file = join(folder, "production.json");
mkdirSync(folder, { recursive: true, mode: 0o700 });
const secret = () => randomBytes(32).toString("hex");
if (!existsSync(file)) {
  const made = {
    APP_DB_PASSWORD: secret(),
    BETTER_AUTH_SECRET: secret(),
    RUN_TOKEN_SECRET: secret(),
    EVIDENCE_SEED: secret(),
  };
  writeFileSync(file, JSON.stringify(made, null, 2), { mode: 0o600, flag: "wx" });
}
const { APP_DB_PASSWORD, ...secrets } = JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;

execFileSync(process.execPath, ["--import", "tsx", "db/migrate.ts"], {
  cwd: resolve(import.meta.dirname, ".."),
  env: { ...process.env, APP_DB_PASSWORD },
  stdio: "inherit",
});

const app = new URL(process.env.DATABASE_URL);
app.username = "crossbleed_app";
app.password = APP_DB_PASSWORD;
const db = new pg.Client({ connectionString: app.toString().replace("sslmode=require", "sslmode=verify-full") });
await db.connect();
const { rows } = await db.query(
  "select rolsuper or rolbypassrls as too_strong, (select count(*)::int from project) as visible from pg_roles where rolname = current_user",
);
await db.end();
if (rows[0].too_strong || rows[0].visible) throw new Error("The server's database user can see more than it should.");
console.log("the server's database user is restricted");

const all = { ...secrets, APP_DATABASE_URL: app.toString(), SITE_URL: "https://crossbleed.vercel.app" };
for (const [name, value] of Object.entries(all)) {
  const args = [
    "--global-config",
    join(homedir(), ".config/vercel-personal"),
    "env",
    "add",
    name,
    "production",
    "--force",
  ];
  execFileSync("vercel", args, {
    cwd: resolve(import.meta.dirname, "../../.."),
    input: value,
    stdio: ["pipe", "ignore", "ignore"],
  });
  console.log(`set ${name}`);
}
