import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildFence } from "../src/fence.ts";

/** The built tool against the sample app over real HTTP and a real Postgres. Needs CROSSBLEED_DATABASE_URL. */
const live = Boolean(process.env.CROSSBLEED_DATABASE_URL);
const sample = resolve(import.meta.dirname, "../../../apps/sample");
const cli = resolve(import.meta.dirname, "../dist/cli.js");
let dir = "";
const cross = (args: string[], env: Record<string, string> = {}) => {
  const r = spawnSync(process.execPath, [cli, ...args], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, GITHUB_ACTIONS: "", ...env },
  });
  return { code: r.status, out: r.stdout + r.stderr };
};

test("the app can reach this computer and nothing else", async () => {
  const local = createServer((_, r) => r.end("ok")).listen(0, "127.0.0.1");
  await new Promise((r) => local.once("listening", r));
  const port = (local.address() as { port: number }).port;
  const fence = await buildFence("node app.js", "local", []);
  // GitHub's Linux runners and macOS must both be covered; elsewhere it says plainly that it is off
  if (process.env.CI || process.platform === "darwin") expect(fence.note).toMatch(/^blocked/);
  const go = (host: string, p: number) =>
    new Promise<number | null>((done) => {
      const c = fence.wrap(
        `"${process.execPath}" -e 'const s=require("net").connect(${p},"${host}");s.setTimeout(3000,()=>process.exit(3));s.on("connect",()=>process.exit(0));s.on("error",()=>process.exit(3))'`,
      );
      spawn(c.file, c.args, { stdio: "ignore" }).on("close", done);
    });
  if (fence.on) {
    expect(await go("127.0.0.1", port)).toBe(0);
    expect(await go("1.1.1.1", 443)).toBe(3);
  }
  // settings reach the app whole, whatever sudo does with them
  const odd = `it's "odd" $HOME\nand long`;
  const c = fence.wrap(`"${process.execPath}" -e 'process.stdout.write(process.env.ODD)'`, {
    ...process.env,
    ODD: odd,
  });
  expect(spawnSync(c.file, c.args, { encoding: "utf8", env: { ...process.env, ODD: odd } }).stdout).toBe(odd);
  local.close();
  expect((await buildFence("node app.js", "open", [])).on).toBe(false);
  expect((await buildFence("docker run app", "local", [])).note).toContain("container");
}, 30_000);

describe.skipIf(!live)("crossbleed on the sample app", () => {
  beforeAll(() => {
    execFileSync(process.execPath, ["build.mjs"], { cwd: resolve(import.meta.dirname, "..") });
    // inside the sample folder, so its packages resolve
    dir = mkdtempSync(join(sample, ".tmp-"));
    for (const f of ["crossbleed.yml", "openapi.json", "src", "package.json"])
      cpSync(join(sample, f), join(dir, f), { recursive: true });
    const first = cross(["run"]);
    if (first.code !== 0) throw new Error(first.out); // says why, instead of "expected 2 to be 0"
    expect(cross(["update"]).code).toBe(0);
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test.each([
    ["receipt", 1],
    ["total", 1],
    ["card", 1],
    ["order", 1],
    ["forbidden", 1],
    ["body", 1],
    ["cache", 1],
    ["crowd", 1],
    ["tidy", 0],
    ["lockout", 0],
  ])(
    "%s exits %i",
    (bug, code) => {
      const r = cross(["run"], { TILL_BUG: bug });
      expect(r.out).toContain(code ? "open  r" : bug === "lockout" ? "lost  " : "0 open");
      expect(r.code).toBe(code);
    },
    60_000,
  );

  test("a finding can be replayed, fixed, and turned into a test", () => {
    cross(["run"], { TILL_BUG: "receipt" });
    const id = /open {2}(r\w{3})/.exec(cross(["run"], { TILL_BUG: "receipt" }).out)![1];
    expect(cross(["replay", id], { TILL_BUG: "receipt" })).toMatchObject({ code: 1 });
    expect(cross(["replay", id]).out).toContain("owners still get in");
    expect(cross(["replay", id], { TILL_BUG: "lockout" }).out).toContain("owners lost access");
    expect(cross(["test", id]).out).toContain("stays closed");
  }, 90_000);

  test("an approval needs a reason, and an expired one fails again", () => {
    const id = /open {2}(r\w{3})/.exec(cross(["run"], { TILL_BUG: "total" }).out)![1];
    expect(cross(["approve", id]).code).toBe(2);
    expect(cross(["adopt"]).code).toBe(0);
    expect(cross(["run"], { TILL_BUG: "total" }).code).toBe(0);
    const lock = join(dir, "crossbleed.lock");
    writeFileSync(lock, readFileSync(lock, "utf8").replace(/known until \d{4}/g, "known until 2020"));
    expect(cross(["run"], { TILL_BUG: "total" }).out).toContain("approval has expired");
  }, 90_000);

  test("a check that cannot run never looks like a pass", () => {
    expect(cross(["run"], { CROSSBLEED_DATABASE_URL: "postgres://nobody:x@127.0.0.1:1/x" }).code).toBe(2);
    expect(cross(["run"], { TILL_BUG: "no-such-bug" }).code).toBe(2);
    expect(cross(["frobnicate"]).code).toBe(2);
    const file = join(dir, "crossbleed.yml");
    const good = readFileSync(file, "utf8");
    writeFileSync(file, good.replace(/sign_in:[\s\S]*?\nshared/, "sign_in: {}\nshared"));
    const lockedOut = cross(["run"]);
    writeFileSync(file, good);
    expect(lockedOut).toMatchObject({ code: 2, out: expect.stringContaining("proves nothing") });
  }, 90_000);

  test("an app, a page or a database that fails halfway never looks closed", () => {
    // the app stops after 40 requests
    const gone = cross(["run"], { TILL_STOP_AFTER: "40" });
    expect(gone).toMatchObject({ code: 2, out: expect.stringContaining("stopped during the check") });
    // the database cuts every connection after 60 queries
    const cut = cross(["run", "--json"], { TILL_CUT_AFTER: "60" });
    if (cut.code !== 2) {
      const r = JSON.parse(cut.out.slice(cut.out.indexOf("{")));
      expect(r.notTested.length).toBeGreaterThan(10);
      const unsure = new Set(r.notTested.map((g: { viewer: string; where: string }) => `${g.viewer}|${g.where}`));
      expect(unsure.size + r.closed).toBeLessThanOrEqual(13 * 4);
    }
  }, 90_000);

  test("a customer you already have can lend its shape, and none of its text", () => {
    const file = join(dir, "crossbleed.yml");
    const good = readFileSync(file, "utf8");
    const sql = (q: string, db = "") => {
      const url = new URL(process.env.CROSSBLEED_DATABASE_URL!);
      if (db) url.pathname = `/${db}`;
      return execFileSync(
        process.execPath,
        [
          "-e",
          `const pg=require("pg");const c=new pg.Client(${JSON.stringify(url.toString())});c.connect().then(()=>c.query(${JSON.stringify(q)})).then(()=>c.end())`,
        ],
        { cwd: resolve(import.meta.dirname, ".."), encoding: "utf8" },
      );
    };
    const name = `shape_${Date.now().toString(36)}`;
    sql(`create database ${name}`);
    try {
      const url = new URL(process.env.CROSSBLEED_DATABASE_URL!);
      url.pathname = `/${name}`;
      execFileSync(process.execPath, ["--import", "tsx", "src/server.ts", "migrate"], {
        cwd: dir,
        env: { ...process.env, DATABASE_URL: url.toString() },
      });
      sql(
        "insert into shops (name) values ('Real Shop'); insert into customers (shop_id, name, email, phone) values (1, 'Real Person', 'real@person.example', '5550001'); insert into receipts (shop_id, customer_id, amount, card, note, refunded) values (1, 1, 5, '1', 'private note', true)",
        name,
      );
      writeFileSync(file, good.replace("  prepare:", "  copy: { from: $SHAPE_URL, company: 1 }\n  prepare:"));
      const r = cross(["run"], { SHAPE_URL: url.toString() });
      expect(r.out).toContain("the shape of customer 1, from 3 tables");
      expect(r.code).toBe(0);
      const kept = readFileSync(join(dir, ".crossbleed/last.json"), "utf8");
      for (const secret of ["Real Person", "real@person", "private note", url.password || "no-password"])
        expect(kept).not.toContain(secret);
      expect(cross(["run"], { SHAPE_URL: "" })).toMatchObject({ code: 2 });
    } finally {
      writeFileSync(file, good);
      sql(`drop database ${name} with (force)`);
    }
  }, 90_000);

  test("a run can be followed while it works, and a dead cloud changes nothing", async () => {
    const heard: { path: string; method: string; body: Record<string, unknown> }[] = [];
    const cloud = createServer(async (q, r) => {
      let text = "";
      for await (const part of q) text += part;
      heard.push({ path: q.url!, method: q.method!, body: text ? JSON.parse(text) : {} });
      r.setHeader("content-type", "application/json");
      r.end(JSON.stringify(q.url!.startsWith("/token") ? { value: "id" } : { id: "run-1", token: "t", stored: true }));
    }).listen(0, "127.0.0.1");
    await new Promise((r) => cloud.once("listening", r));
    const base = `http://127.0.0.1:${(cloud.address() as { port: number }).port}`;
    const env = {
      CROSSBLEED_URL: base,
      CROSSBLEED_PROJECT: "p",
      ACTIONS_ID_TOKEN_REQUEST_URL: `${base}/token?x=1`,
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: "x",
    };
    const later = (args: string[], more: Record<string, string>) =>
      new Promise<{ code: number | null; out: string }>((done) => {
        let out = "";
        const c = spawn(process.execPath, [cli, ...args], {
          cwd: dir,
          env: { ...process.env, GITHUB_ACTIONS: "", ...more },
        });
        for (const s of [c.stdout, c.stderr])
          s.on("data", (d) => {
            out += d;
          });
        c.on("close", (code) => done({ code, out }));
      });
    try {
      expect((await later(["run"], env)).out).toContain("Uploaded:");
      const steps = heard.filter((h) => h.method === "PATCH").flatMap((h) => h.body.steps as { step: string }[]);
      expect(steps.map((s) => s.step)).toContain("plant");
      const sent = JSON.stringify(heard.find((h) => h.path.endsWith("/result"))!.body);
      expect(sent).not.toMatch(/select |@example\.com/i);
      heard.length = 0;
      expect((await later(["run"], { ...env, TILL_BUG: "no-such-bug" })).code).toBe(2);
      expect(heard.some((h) => typeof h.body.failed === "string")).toBe(true);
    } finally {
      cloud.close();
      cloud.closeAllConnections();
    }
    expect((await later(["run"], env)).code).toBe(0);
  }, 120_000);

  test("the report opens and holds no page contents", () => {
    cross(["run"], { TILL_BUG: "receipt" });
    expect(existsSync(join(dir, ".crossbleed/report.html"))).toBe(true);
    expect(readFileSync(join(dir, ".crossbleed/report.html"), "utf8")).toContain("default-src 'none'");
  }, 60_000);

  test("strength notices every removed rule in the sample app", () => {
    const r = cross(["strength"]);
    const [, good, all] = /(\d+) of (\d+) removed rules noticed/.exec(r.out)!;
    expect(Number(all)).toBeGreaterThanOrEqual(9);
    expect(good).toBe(all);
  }, 120_000);

  test("AI tools, outgoing webhooks and AI answers are covered", () => {
    const file = join(dir, "crossbleed.yml");
    const good = readFileSync(file, "utf8");
    writeFileSync(
      file,
      `${good.replace("  api: ./openapi.json", "  routes: [GET /me, GET /receipts, POST /share]\n  mcp: /mcp")}
body: { POST /share: { receipt_id: receipts.id } }
outbox: { http: 4711 }
rush: false
ai:
  - { route: POST /assistant, body: { question: how do we move }, secret: receipts.note, facts: [a cheap van is enough, a premium moving company], rounds: 500 }
`,
    );
    const env = { TILL_WEBHOOK: "http://127.0.0.1:4711/hook" };
    try {
      expect(cross(["run"], env).out).toContain("0 open");
      expect(cross(["run"], { ...env, TILL_BUG_EXTRA: "tool" }).out).toContain("through `TOOL /find_receipt`");
      expect(cross(["run"], { ...env, TILL_BUG_EXTRA: "webhook" }).out).toContain("POST /share -> webhook");
      expect(cross(["wager"], { ...env, TILL_BUG_EXTRA: "assistant" })).toMatchObject({
        code: 1,
        out: expect.stringContaining("Alarm after"),
      });
      expect(cross(["wager"], env).code).toBe(0);
    } finally {
      writeFileSync(file, good);
    }
  }, 180_000);

  test("no test databases are left behind", () => {
    const url = process.env.CROSSBLEED_DATABASE_URL!;
    const left = execFileSync(
      process.execPath,
      [
        "-e",
        `const pg=require("pg");const c=new pg.Client(${JSON.stringify(url)});c.connect().then(()=>c.query("select datname from pg_database where datname like 'crossbleed\\\\_%'")).then(r=>{console.log(r.rows.length);return c.end()})`,
      ],
      { cwd: resolve(import.meta.dirname, ".."), encoding: "utf8" },
    );
    expect(left.trim()).toBe("0");
  });
});
