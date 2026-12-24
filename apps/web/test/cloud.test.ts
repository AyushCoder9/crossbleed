import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { SignJWT } from "jose";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

/** The upload path and row security on a real Postgres. Needs CLOUD_TEST_URL, an owner's address of an empty database. */
const owner = process.env.CLOUD_TEST_URL;
const run = (o: object = {}) => ({
  repository: "asha/till",
  repository_id: 77,
  ref: "refs/heads/main",
  sha: "a".repeat(40),
  event_name: "push",
  ...o,
});
const finding = (o: object = {}) => ({
  id: "r001",
  viewer: "staff",
  whose: "other company" as const,
  can: "read" as const,
  what: "customers.email",
  where: "GET /x/:id",
  state: "new" as const,
  outsider: false,
  check: "mark" as const,
  note: null,
  ...o,
});
const result = (findings: ReturnType<typeof finding>[] = [], pass = findings.length === 0) => ({
  at: new Date().toISOString(),
  pass,
  findings,
  lost: [],
  closed: 3,
  requests: 10,
  rush: { requests: 0, leaked: 0 },
  ms: {},
  gaps: [],
  nearMisses: [],
  lock: "# crossbleed.lock 1\n",
});

describe.skipIf(!owner)("cloud", () => {
  let admin: pg.Client;
  let ci: typeof import("../src/server/ci");
  let db: typeof import("../src/server/db");
  let hub: typeof import("../src/server/github");
  const teams: { org: string; project: string }[] = [];

  beforeAll(async () => {
    execFileSync(process.execPath, ["--import", "tsx", "db/migrate.ts"], {
      cwd: resolve(import.meta.dirname, ".."),
      env: {
        ...process.env,
        DATABASE_URL: owner,
        DATABASE_URL_UNPOOLED: owner,
        APP_DB_PASSWORD: "cloud-test-password",
      },
    });
    const app = new URL(owner!);
    app.username = "crossbleed_app";
    app.password = "cloud-test-password";
    Object.assign(process.env, {
      APP_DATABASE_URL: app.toString(),
      RUN_TOKEN_SECRET: "x".repeat(40),
      BETTER_AUTH_SECRET: "y".repeat(40),
      SITE_URL: "http://localhost:4610",
      GITHUB_WEBHOOK_SECRET: "w".repeat(40),
    });
    admin = new pg.Client({ connectionString: owner });
    await admin.connect();
    for (const n of [1, 2]) {
      const user = randomUUID();
      await admin.query(`insert into "user" (id, name, email) values ($1, $2, $3)`, [
        user,
        `person ${n}`,
        `${user}@example.com`,
      ]);
      const org = (await admin.query("select app.new_team($1, $2) as id", [`team ${n}`, user])).rows[0].id;
      const project = (await admin.query("insert into project (org_id, name) values ($1, 'till') returning id", [org]))
        .rows[0].id;
      teams.push({ org, project });
    }
    [ci, db, hub] = await Promise.all([
      import("../src/server/ci"),
      import("../src/server/db"),
      import("../src/server/github"),
    ]);
  }, 30_000);
  afterAll(async () => {
    await admin?.end();
    await db?.pool.end();
  });

  test("the server's own database user cannot see anything without a team", async () => {
    for (const t of ["org", "member", "project", "run", "opening", "access_line", "evidence", "audit_log"])
      expect(await db.ask(`select * from ${t}`, [])).toEqual([]);
  });
  test("one team never sees another, and the setting ends with the transaction", async () => {
    const seen = await db.asTeam(teams[0].org, (q) => q<{ org_id: string }>("select org_id from project"));
    expect(seen.map((s) => s.org_id)).toEqual([teams[0].org]);
    expect(await db.ask("select * from project", [])).toEqual([]);
    await expect(
      db.asTeam(teams[0].org, (q) => q("insert into project (org_id, name) values ($1, 'sneaky')", [teams[1].org])),
    ).rejects.toThrow(/row-level security/);
  });
  test("many teams at once never mix", async () => {
    const all = await Promise.all(
      Array.from({ length: 400 }, async (_, i) => {
        const t = teams[i % 2];
        return (await db.asTeam(t.org, (q) => q<{ org_id: string }>("select org_id from project"))).every(
          (r) => r.org_id === t.org,
        );
      }),
    );
    expect(all.every(Boolean)).toBe(true);
  }, 30_000);
  test("the audit log cannot be rewritten", async () => {
    await expect(db.asTeam(teams[0].org, (q) => q("update audit_log set action = 'nothing'"))).rejects.toThrow(
      /permission denied/,
    );
    await expect(db.asTeam(teams[0].org, (q) => q("delete from audit_log"))).rejects.toThrow(/permission denied/);
  });
  test("a private project is not public, and a public one shows only itself", async () => {
    const { project, org } = teams[0];
    expect(await db.asVisitor(project, (q) => q("select id from project"))).toEqual([]);
    await admin.query("update project set is_public = true where id = $1", [project]);
    await admin.query("insert into project (org_id, name) values ($1, 'secret')", [org]);
    expect(await db.asVisitor(project, (q) => q("select name from project"))).toEqual([{ name: "till" }]);
    expect(await db.asVisitor(project, (q) => q("select * from audit_log"))).toEqual([]);
    expect(await db.asVisitor(project, (q) => q("update project set name = 'mine' returning id"))).toEqual([]);
  });

  test("a project keeps the first repository that used it", async () => {
    await ci.openRun(run(), teams[0].project, "test");
    await expect(ci.openRun(run({ repository_id: 78 }), teams[0].project, "test")).rejects.toMatchObject({
      status: 403,
    });
  });
  test("a run's token works for that run only, once", async () => {
    const a = await ci.openRun(run(), teams[0].project, "test");
    const b = await ci.openRun(run(), teams[0].project, "test");
    await expect(ci.finishRun(`Bearer ${a.token}`, b.id, result())).rejects.toMatchObject({ status: 401 });
    expect(await ci.finishRun(`Bearer ${a.token}`, a.id, result())).toEqual({ stored: true });
    expect(await ci.finishRun(`Bearer ${a.token}`, a.id, result([finding()]))).toEqual({ stored: false });
  });
  test("forged, expired and unsigned tokens are refused", async () => {
    const { id } = await ci.openRun(run(), teams[0].project, "test");
    const sign = (key: string, exp: string) =>
      new SignJWT({ org: teams[1].org, project: teams[1].project })
        .setProtectedHeader({ alg: "HS256" })
        .setSubject(id)
        .setAudience("run")
        .setExpirationTime(exp)
        .sign(new TextEncoder().encode(key));
    for (const t of [
      await sign("z".repeat(40), "10m"),
      await sign("x".repeat(40), "-1m"),
      `${btoa('{"alg":"none"}')}.${btoa(`{"sub":"${id}","aud":"run"}`)}.`,
    ])
      await expect(ci.finishRun(`Bearer ${t}`, id, result())).rejects.toMatchObject({ status: 401 });
    await expect(ci.startRun("Bearer not.a.token", teams[0].project, "test")).rejects.toMatchObject({ status: 401 });
  });
  test("a result that claims to pass with an open path is refused", async () => {
    const r = await ci.openRun(run(), teams[0].project, "test");
    await expect(ci.finishRun(`Bearer ${r.token}`, r.id, result([finding()], true))).rejects.toMatchObject({
      status: 400,
    });
  });
  test("history moves only on the default branch, and openings close when they are gone", async () => {
    const { org, project } = teams[1];
    const go = async (claims: object, r: ReturnType<typeof result>) => {
      const x = await ci.openRun(run(claims), project, "test");
      await ci.finishRun(`Bearer ${x.token}`, x.id, r);
    };
    const openings = () => db.asTeam(org, (q) => q<{ state: string }>("select state from opening"));
    const lines = () => db.asTeam(org, (q) => q("select fact from access_line where valid_until is null"));
    await go({ ref: "refs/pull/5/merge", head_ref: "feature" }, result([finding()]));
    expect(await openings()).toEqual([]);
    await go({}, result([finding()]));
    expect(await openings()).toEqual([{ state: "new" }]);
    await go({}, result([finding()]));
    expect(await lines()).toHaveLength(1);
    await go({}, result());
    expect(await openings()).toEqual([{ state: "closed" }]);
    expect(await lines()).toEqual([]);
  });

  test("a run reports its steps, renews its token, and cannot come back after it failed", async () => {
    const { org, project } = teams[1];
    const r = await ci.openRun(run(), project, "test");
    const step = { step: "plant", detail: "5 companies", at: new Date().toISOString() };
    const next = await ci.progressRun(`Bearer ${r.token}`, r.id, { steps: [step] });
    await ci.progressRun(`Bearer ${next.token}`, r.id, { steps: [step], failed: "The app stopped" });
    const [row] = await db.asTeam(org, (q) => q("select status, steps, problem from run where id = $1", [r.id]));
    expect(row).toEqual({ status: "failed", steps: [step], problem: "The app stopped" });
    await expect(ci.progressRun(`Bearer ${next.token}`, r.id, { steps: [] })).rejects.toMatchObject({ status: 409 });
    expect(await ci.finishRun(`Bearer ${next.token}`, r.id, result())).toEqual({ stored: false });
  });
  test("a strength test is kept apart from the checks", async () => {
    const { org, project } = teams[1];
    const before = await db.asTeam(org, (q) => q("select fact, state from opening"));
    const s = await ci.openRun(run(), project, "test", "strength");
    expect(await ci.finishRun(`Bearer ${s.token}`, s.id, result([finding()]))).toEqual({ stored: false });
    const rows = [{ rule: "shop_id = $1", noticed: true, by: "mark on GET /x" }];
    expect(await ci.finishStrength(`Bearer ${s.token}`, s.id, { rows })).toEqual({ stored: true });
    const check = await ci.openRun(run(), project, "test");
    expect(await ci.finishStrength(`Bearer ${check.token}`, check.id, { rows })).toEqual({ stored: false });
    expect(await db.asTeam(org, (q) => q("select fact, state from opening"))).toEqual(before);
  });
  test("a GitHub event needs the right signature, and is handled once", async () => {
    const body = Buffer.from(
      JSON.stringify({ action: "renamed", repository: { id: 77, full_name: "asha/till-renamed" } }),
    );
    const once = randomUUID();
    const send = (id: string, key = "w".repeat(40), b = body) =>
      hub.githubEvent(
        new Headers({
          "x-hub-signature-256": `sha256=${createHmac("sha256", key).update(b).digest("hex")}`,
          "x-github-delivery": `${id}-${once}`,
          "x-github-event": "repository",
        }),
        b,
      );
    await expect(send("d0", "wrong")).rejects.toMatchObject({ status: 401 });
    await expect(hub.githubEvent(new Headers(), body)).rejects.toMatchObject({ status: 401 });
    expect(await send("d1")).toEqual({ fresh: true });
    const names = async () =>
      (await admin.query("select repo from project where repo_id = 77")).rows.map((r) => r.repo as string);
    expect(new Set(await names())).toEqual(new Set(["asha/till-renamed"]));
    await admin.query("update project set repo = 'later' where repo_id = 77");
    expect(await send("d1")).toEqual({ fresh: false });
    expect(new Set(await names())).toEqual(new Set(["later"]));
  });
  test("a guest who signs in brings their teams along, and nobody else can be moved", async () => {
    const [guest, person, other] = [randomUUID(), randomUUID(), randomUUID()];
    for (const [id, anonymous] of [
      [guest, true],
      [person, false],
      [other, false],
    ])
      await admin.query(`insert into "user" (id, name, email, "isAnonymous") values ($1, 'x', $2, $3)`, [
        id,
        `${id}@example.com`,
        anonymous,
      ]);
    const team = (await admin.query("select app.new_team('guest team', $1) as id", [guest])).rows[0].id;
    const role = async (who: string) =>
      (await db.ask<{ role: string | null }>("select app.role_in($1, $2) as role", [team, who]))[0].role;
    await admin.query("insert into member (org_id, user_id, role) values ($1, $2, 'auditor')", [team, person]);
    expect(await db.ask("select app.move_guest($1, $2) as n", [person, other])).toEqual([{ n: 0 }]);
    expect(await db.ask("select app.move_guest($1, $2) as n", [guest, person])).toEqual([{ n: 1 }]);
    expect([await role(guest), await role(person), await role(other)]).toEqual([null, "owner", null]);
  });
});
