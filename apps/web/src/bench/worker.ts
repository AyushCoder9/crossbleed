import {
  judge,
  nextLock,
  ownerColumns,
  readLock,
  routeId,
  runChecks,
  Witness,
  weaken,
  writeLock,
} from "@crossbleed/core";
import { type Lab, openLab, ROUTES, viewersFor } from "@crossbleed/sample";
import { PGlite } from "@electric-sql/pglite";
import type { BenchApi, StrengthRow } from "./protocol";

/**
 * Runs the database, the sample app and the engine. The server sends this file with a policy that blocks every network
 * connection, so code typed into the editor cannot send anything anywhere. The page passes the database files in.
 */
let lab: Lab;
const viewers = viewersFor(5);
const progress = (step: string, detail: string) => postMessage({ progress: { step, detail } });

const api: BenchApi = {
  async open({ wasm, data, initdb }) {
    const db = await PGlite.create({
      pgliteWasmModule: await WebAssembly.compile(wasm),
      fsBundle: new Blob([data]),
      ...(initdb ? { initdbWasmModule: await WebAssembly.compile(initdb) } : {}),
    });
    progress("plant", "Filling five shops with marked data");
    lab = await openLab(db as never);
    const lock = nextLock(await lab.check(), []);
    const { rows } = await db.query<{ server_version: string }>("show server_version");
    return { version: rows[0].server_version, rows: lab.world.rows.length, lock, lockText: writeLock(lock) };
  },
  async view({ changes, person, method, path, body, swapped }) {
    const viewer = viewers.find((v) => v.id === person) ?? viewers[0];
    const { app, tap } = lab.app(changes);
    const witness = new Witness(lab.db, lab.world.tables);
    if (method !== "GET") await witness.install();
    if (swapped) await lab.world.show(lab.db, lab.world.causes(viewer.company || 1));
    const t = performance.now();
    const reply = await app.call(viewer, { method, path, body });
    const ms = performance.now() - t;
    const handed = tap.take().map((h) => ({
      sql: h.sql,
      companies: [...new Set(lab.world.read(h.rows).map((m) => m.company))].sort(),
      rows: (JSON.parse(h.rows) as unknown[]).length,
    }));
    let changed: Awaited<ReturnType<BenchApi["view"]>>["changed"] = [];
    if (method !== "GET") {
      const log = await witness.read();
      changed = log.map((c) => ({
        table: c.table,
        op: c.op,
        key: String((c.new ?? c.old)?.id),
        company: Number((c.old ?? c.new)?.shop_id ?? 0) || null,
        before: c.old,
        after: c.new,
      }));
      await witness.undo(log);
    }
    if (swapped) await lab.world.show(lab.db, []);
    const text = String(reply.body);
    return {
      status: reply.status,
      body: text,
      marks: lab.world.read(text).map((m) => ({ at: m.at, mark: m.mark, company: m.company, column: m.column })),
      handed,
      changed,
      ms,
    };
  },
  async check({ changes, lock }) {
    const result = await lab.check(changes, { onStep: progress });
    const lines = readLock(lock);
    return { result, verdict: judge(result, lines), lockText: writeLock(nextLock(result, lines)) };
  },
  async replay({ changes, finding }) {
    const route = ROUTES.filter((r) => routeId(r) === finding.where);
    const { app, tap } = lab.app(changes);
    const result = await runChecks({
      db: lab.db,
      app,
      tap,
      world: lab.world,
      routes: route,
      viewers,
      rush: { requests: 200, together: 40 },
    });
    const same = (f: { viewer: string; where: string; whose: string }) =>
      f.viewer === finding.viewer && f.whose === "other company";
    return { still: result.findings.some(same), ownerOk: result.findings.some((f) => f.whose === "own company") };
  },
  async rush({ changes, route, people, requests }) {
    const { app } = lab.app(changes);
    const crowd = viewers.filter((v) => v.company && !v.outsider);
    let sent = 0;
    let leaked = 0;
    let sample: string | null = null;
    const t = performance.now();
    await Promise.all(
      Array.from({ length: people }, async () => {
        while (sent < requests) {
          const viewer = crowd[sent++ % crowd.length];
          const r = await app.call(viewer, { method: "GET", path: route });
          const other = lab.world.read(String(r.body)).find((m) => m.company !== viewer.company);
          if (other) {
            leaked++;
            sample ??= `${viewer.id} was shown ${other.column} of shop ${other.company}`;
          }
        }
      }),
    );
    return { requests, leaked, sample, ms: performance.now() - t };
  },
  async strength({ changes }) {
    const columns = ownerColumns(lab.world.owners, lab.world.tables);
    const { app, tap } = lab.app(changes);
    const base = await runChecks({ db: lab.db, app, tap, world: lab.world, routes: ROUTES, viewers });
    const before = new Set(base.findings.map((f) => `${f.viewer}|${f.whose}|${f.can}|${f.what}|${f.where}`));
    // find out which queries each route runs
    const rules = new Map<string, { route: string; sql: string; rule: string; weakened: string }>();
    for (const route of ROUTES) {
      const mine = viewers.find((v) => v.id === "owner-1")!;
      const one = lab.app(changes);
      const witness = new Witness(lab.db, lab.world.tables);
      await witness.install();
      const id = lab.world.rowsOf("receipts", 1)[0].key[0];
      await one.app.call(mine, {
        method: route.method,
        path: route.path.replace(":id", String(id)),
        body: { note: "x", amount: 1, customer_id: lab.world.rowsOf("customers", 1)[0].key[0] },
      });
      await witness.undo(await witness.read());
      for (const h of one.tap.take())
        for (const w of weaken(h.sql, columns))
          rules.set(`${routeId(route)}|${w.weakened}`, { route: routeId(route), ...w });
    }
    const rows: StrengthRow[] = [];
    for (const r of rules.values()) {
      progress("strength", `${rows.length + 1} of ${rules.size}: ${r.route}`);
      const broken = lab.app(changes, (sql) => (sql.replace(/\s+/g, " ").trim() === r.sql ? r.weakened : sql));
      const got = await runChecks({
        db: lab.db,
        app: broken.app,
        tap: broken.tap,
        world: lab.world,
        routes: ROUTES.filter((x) => routeId(x) === r.route),
        viewers,
      });
      const extra = got.findings.find((f) => !before.has(`${f.viewer}|${f.whose}|${f.can}|${f.what}|${f.where}`));
      rows.push({ ...r, noticed: Boolean(extra), by: extra?.evidence?.check ?? null });
    }
    return rows;
  },
};

self.onmessage = async (e: MessageEvent<{ id: number; name: keyof BenchApi; arg: never }>) => {
  const { id, name, arg } = e.data;
  try {
    postMessage({ id, ok: await api[name](arg) });
  } catch (err) {
    postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
