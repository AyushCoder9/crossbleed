import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { findOwners, guessCompany, inferLinks, readSchema, type Table } from "@crossbleed/core";
import pg from "pg";
import { CONFIG_FILES } from "./config.ts";
import { HarnessError } from "./harness.ts";

const PERSON = /^(users?|members?|people|persons?|accounts?|employees?|staff|profiles?)$/i;

/** Reads the structure of an existing development database. It only looks at table definitions, never at rows. */
export async function init(databaseUrl: string | undefined): Promise<number> {
  const existing = CONFIG_FILES.find((f) => existsSync(f));
  if (existing) throw new HarnessError(`${existing} is already here. Delete it first if you want to start again.`);
  const url = databaseUrl ?? process.env.DATABASE_URL;
  if (!url)
    throw new HarnessError(
      "Tell Crossbleed where your development database is: crossbleed init postgres://localhost/app_dev",
    );
  const pool = new pg.Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 8000 });
  let tables: Table[];
  try {
    tables = await readSchema(pool as never);
  } catch (e) {
    throw new HarnessError(`Could not read that database: ${(e as Error).message}`);
  } finally {
    await pool.end().catch(() => {});
  }
  if (!tables.length) throw new HarnessError("That database has no tables. Run your migrations first.");
  inferLinks(tables, tables.find((t) => PERSON.test(t.name))?.name ?? null);
  const asking = process.stdin.isTTY ? createInterface({ input: process.stdin, output: process.stderr }) : null;
  const ask = async (q: string, fallback: string) =>
    asking ? (await asking.question(`${q} [${fallback}] `)).trim() || fallback : fallback;
  try {
    const guess = guessCompany(tables);
    const names = tables.map((t) => t.name);
    const company = await ask(
      `Which table is one customer company? ${guess ? "" : `(${names.slice(0, 12).join(", ")})`}`,
      guess?.table ?? "",
    );
    const ct = tables.find((t) => t.name === company);
    if (!ct)
      throw new HarnessError(
        `Crossbleed could not tell which table is a customer company. Tables: ${names.join(", ")}. Write crossbleed.yml by hand from the docs.`,
      );
    const person = await ask(
      "Which table holds the people who sign in?",
      tables.find((t) => PERSON.test(t.name.split(".").at(-1)!))?.name ?? "users",
    );
    const owners = findOwners(tables, { table: company, column: ct.key[0] });
    const shared: string[] = [];
    for (const t of owners.unknown) {
      if (!asking) continue;
      const a = await ask(
        `${t} has no link to ${company}. Does it belong to nobody, like a list of countries? (y/n)`,
        "y",
      );
      if (a.toLowerCase().startsWith("y")) shared.push(t);
    }
    const spec = readdirSync(".").find((f) => /^(openapi|swagger)\.(json|ya?ml)$/i.test(f));
    const role = tables.find((t) => t.name === person)?.columns.find((c) => c.name === "role" && c.choices);
    const file = `# Crossbleed settings. Docs: https://crossbleed.vercel.app/docs
app:
  start: npm start                 # gets DATABASE_URL for the test database, and PORT
  url: http://localhost:3000
  ready: /
  api: ./${spec ?? "openapi.json"}
database:
  # a server where Crossbleed may create and drop its own databases
  url: postgres://postgres:postgres@127.0.0.1:5432/postgres
  prepare: npm run db:migrate      # creates the tables
owner:
  company: ${company}.${ct.key[0]}
  person: ${person}.id
${role ? `roles:\n${role.choices!.map((r) => `  - { name: ${r}, where: { role: ${r} } }`).join("\n")}\n` : ""}sign_in:
  request: POST /login
  body: { email: "{person.email}", password: "test-password" }
  # token: token                   # where the reply holds a token; leave out for cookies
fixed: {}
  # ${person}.password_hash: "the hash of test-password"
shared: [${shared.join(", ")}]
never_call: []
`;
    writeFileSync("crossbleed.yml", file);
    const traced = owners.paths.size;
    console.log(
      `Wrote crossbleed.yml.\n${traced} of ${tables.length} tables trace back to ${company}.${owners.unknown.length - shared.length > 0 ? `\nNo owner found for: ${owners.unknown.filter((u) => !shared.includes(u)).join(", ")}. List them under shared if they belong to nobody; until then they stay empty.` : ""}\nCheck sign_in and fixed, then run: crossbleed run`,
    );
    return 0;
  } finally {
    asking?.close();
  }
}
