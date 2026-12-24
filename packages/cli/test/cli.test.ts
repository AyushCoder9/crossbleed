import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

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

describe.skipIf(!live)("crossbleed on the sample app", () => {
  beforeAll(() => {
    execFileSync(process.execPath, ["build.mjs"], { cwd: resolve(import.meta.dirname, "..") });
    // inside the sample folder, so its packages resolve
    dir = mkdtempSync(join(sample, ".tmp-"));
    for (const f of ["crossbleed.yml", "openapi.json", "src", "package.json"])
      cpSync(join(sample, f), join(dir, f), { recursive: true });
    expect(cross(["run"]).code).toBe(0);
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
