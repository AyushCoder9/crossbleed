import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";

/** Starts the built site on a fresh database. Runs inside apps/web, whose packages it borrows. */
const pg = createRequire(join(process.cwd(), "package.json"))("pg") as {
  Client: new (o: {
    connectionString: string;
  }) => { connect(): Promise<void>; query(sql: string): Promise<unknown>; end(): Promise<void> };
};
const url = new URL(process.env.E2E_DATABASE_URL ?? "postgres://postgres:postgres@127.0.0.1:5432/postgres");
const name = `e2e_${Date.now().toString(36)}`;
const admin = new pg.Client({ connectionString: url.toString() });
await admin.connect();
await admin.query(`create database ${name}`);
await admin.end();
url.pathname = `/${name}`;
const run = (args: string[], env: Record<string, string>) =>
  spawn(process.execPath, args, { stdio: "inherit", env: { ...process.env, ...env } });
await new Promise((r) =>
  run(["--import", "tsx", "db/migrate.ts"], { DATABASE_URL: url.toString(), APP_DB_PASSWORD: "e2e-test-password" }).on(
    "close",
    r,
  ),
);
url.username = "crossbleed_app";
url.password = "e2e-test-password";
run(["node_modules/next/dist/bin/next", "start", "--port", "4630", "--hostname", "localhost"], {
  APP_DATABASE_URL: url.toString(),
  SITE_URL: "http://localhost:4630",
  BETTER_AUTH_SECRET: "e".repeat(40),
  RUN_TOKEN_SECRET: "f".repeat(40),
  EVIDENCE_SEED: "03".repeat(32),
  GITHUB_WEBHOOK_SECRET: "g".repeat(40),
});
