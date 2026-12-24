import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import {
  type App,
  type AppRequest,
  type Db,
  findOwners,
  inferLinks,
  keysFromLinks,
  type Ownership,
  type Reply,
  type Route,
  type RunOptions,
  type RunResult,
  readSchema,
  routeId,
  runChecks,
  type Table,
  type Viewer,
  World,
} from "@crossbleed/core";
import pg from "pg";
import type { Config, Role } from "./config.ts";
import { readShapes, type Shapes } from "./copy.ts";
import { buildFence, type Fence } from "./fence.ts";
import { McpClient, type McpTool, toolRoute } from "./mcp-client.ts";
import { Catcher } from "./outbox.ts";
import { build, fromHar, fromOpenApi } from "./routes.ts";
import { PostgresTap } from "./tap.ts";

export class HarnessError extends Error {}
export type Say = (step: string, detail: string) => void;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const withDatabase = (url: string, name: string, port?: number) => {
  const u = new URL(url);
  u.pathname = `/${name}`;
  if (port) {
    u.hostname = "127.0.0.1";
    u.port = String(port);
    u.searchParams.set("sslmode", "disable");
  }
  return u.toString();
};

function runCommand(command: string, cwd: string, env: Record<string, string>, limit = 180_000): Promise<string> {
  return new Promise((ok, no) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => {
      out += d;
    });
    child.stderr.on("data", (d) => {
      err = (err + d).slice(-4000);
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), limit);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) ok(out);
      else no(new HarnessError(`\`${command}\` failed (exit ${code}).\n${(err || out).trim().slice(-1500)}`));
    });
  });
}

/** A fresh database, the app running on it, and everybody signed in. */
export class Harness {
  readonly name = `crossbleed_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
  private readonly admin: pg.Pool;
  private pool!: pg.Pool;
  private tap: PostgresTap | null = null;
  private child: ChildProcess | null = null;
  private catcher: Catcher | null = null;
  private mcp: McpClient | null = null;
  private fence: Fence | null = null;
  private appLog = "";
  tables: Table[] = [];
  owners!: Ownership;
  world!: World;
  routes: Route[] = [];
  viewers: Viewer[] = [];
  private readonly sessions = new Map<string, Record<string, string>>();
  signInProblems: string[] = [];
  /** Whether the app could reach the internet during the run */
  network = "not blocked: Crossbleed did not start the app";
  get lastWords() {
    return this.appLog.trim().slice(-1500);
  }
  /** The app stopped by itself, so nothing after that proves anything */
  get died() {
    return this.child !== null && (this.child.exitCode !== null || this.child.signalCode !== null);
  }

  constructor(
    readonly config: Config,
    readonly dir: string,
    private readonly say: Say,
  ) {
    this.admin = new pg.Pool({ connectionString: config.database.url, max: 1, connectionTimeoutMillis: 8000 });
    this.admin.on("error", () => {});
  }
  get db(): Db {
    return this.pool as unknown as Db;
  }

  /** Creates our own database. Nothing that already exists is ever opened or changed. */
  async createDatabase() {
    this.say("database", `creating ${this.name}`);
    try {
      await this.admin.query(`create database "${this.name}"`);
    } catch (e) {
      throw new HarnessError(
        `Could not create a test database: ${(e as Error).message}\nStart Postgres and set database.url in crossbleed.yml, or CROSSBLEED_DATABASE_URL.`,
      );
    }
    const url = withDatabase(this.config.database.url, this.name);
    this.pool = new pg.Pool({ connectionString: url, max: 4 });
    this.pool.on("error", () => {});
    if (this.config.database.prepare) {
      this.say("migrate", this.config.database.prepare);
      await runCommand(this.config.database.prepare, resolve(this.dir, this.config.database.cwd ?? "."), {
        [this.config.database.env!]: url,
      });
    }
    this.tables = await readSchema(this.db);
    if (!this.tables.length)
      throw new HarnessError("The test database has no tables. Set database.prepare to the command that creates them.");
  }

  async plant() {
    const dot = this.config.owner.company.lastIndexOf(".");
    const guessed = inferLinks(this.tables, this.personRef()[0], this.config.links);
    if (guessed.length) this.say("links", `${guessed.length} links worked out from column names`);
    keysFromLinks(this.tables);
    this.owners = findOwners(
      this.tables,
      { table: this.config.owner.company.slice(0, dot), column: this.config.owner.company.slice(dot + 1) },
      this.config.shared,
      this.personRef()[0],
    );
    this.say("plant", `${this.config.companies} companies across ${this.tables.length} tables`);
    const [personTable] = this.personRef();
    const fixed: Record<string, unknown> = { ...this.config.fixed };
    // deal the roles out over each company's people
    for (const column of new Set(this.config.roles.flatMap((r) => Object.keys(r.where ?? {}))))
      fixed[column.includes(".") ? column : `${personTable}.${column}`] ??= this.config.roles.map(
        (r) => r.where?.[column] ?? null,
      );
    let like: Shapes | undefined;
    const copy = this.config.database.copy;
    if (copy) {
      if (!copy.from) throw new HarnessError("database.copy.from is empty. Is that environment variable set?");
      const got = await readShapes(copy.from, copy.company, this.tables, this.owners, 3).catch((e: Error) => {
        throw new HarnessError(`Could not read the customer to copy: ${e.message}`);
      });
      if (!got.shapes.size)
        throw new HarnessError(`database.copy: no customer ${copy.company} in ${this.config.owner.company}.`);
      like = got.shapes;
      this.say("copy", `the shape of customer ${copy.company}, from ${like.size} tables`);
      for (const p of got.problems) this.say("not copied", p);
    }
    this.world = await new World(this.tables, this.owners, {
      like,
      keep: copy?.keep,
      companies: this.config.companies,
      rows: this.config.rows,
      project: this.name.split("_")[0] + this.dir,
      fixed,
      skip: this.config.skip,
    }).plant(this.db);
    for (const [t, why] of this.world.problems) this.say("not filled", `${t}: ${why}`);
    if (!this.world.rowsOf(personTable, 1).length)
      throw new HarnessError(
        `No person could be created in ${personTable}: ${this.world.problems.get(personTable) ?? "it has no link to the company table"}`,
      );
    this.viewers = [
      { id: "visitor", role: "signed out", company: 0, outsider: true },
      ...Array.from({ length: this.config.companies }, (_, i) => i + 1).flatMap((company) =>
        this.config.roles.map((r) => ({ id: `${r.name}-${company}`, role: r.name, company, outsider: r.outsider })),
      ),
    ];
  }
  private personRef(): [string, string] {
    const dot = this.config.owner.person.lastIndexOf(".");
    return [this.config.owner.person.slice(0, dot), this.config.owner.person.slice(dot + 1)];
  }

  readRoutes() {
    const { api, har, routes, url } = this.config.app;
    if (!api && !har && !routes?.length && !this.config.app.mcp)
      throw new HarnessError(
        "Set app.api to an OpenAPI file, app.har to a recording from your browser, or app.routes to a list, so Crossbleed knows which pages exist.",
      );
    const all = [
      ...(routes ?? []).map((r) => {
        const [method, path] = r.trim().split(/\s+/);
        return build(
          method.toUpperCase(),
          path,
          undefined,
          this.tables,
          this.config.ids,
          this.config.body[`${method.toUpperCase()} ${path}`],
        );
      }),
      ...(api ? fromOpenApi(resolve(this.dir, api), this.tables, this.config.ids, this.config.body) : []),
      ...(har ? fromHar(resolve(this.dir, har), url, this.tables, this.config.ids, this.config.body) : []),
    ];
    const skip = new Set(this.config.never_call);
    const login = this.config.sign_in.request;
    const seen = new Set<string>();
    this.routes = all.filter(
      (r) => !skip.has(routeId(r)) && routeId(r) !== login && !seen.has(routeId(r)) && seen.add(routeId(r)),
    );
    if (!this.routes.length && !this.config.app.mcp)
      throw new HarnessError("The API description lists no routes to test.");
  }

  async startApp() {
    const target = new URL(this.config.database.url);
    this.tap = new PostgresTap({ host: target.hostname, port: Number(target.port || 5432) });
    const port = await this.tap.listen();
    const url = withDatabase(this.config.database.url, this.name, port);
    const ready = new URL(this.config.app.ready ?? "/", this.config.app.url);
    if (this.config.app.start) {
      // otherwise a dev server left running would be tested in place of the app
      if (await fetch(ready, { signal: AbortSignal.timeout(1000), redirect: "manual" }).catch(() => null))
        throw new HarnessError(`Something already answers at ${ready}. Stop it, or change app.url to a free port.`);
      this.say("app", this.config.app.start);
      const fence = (this.fence = await buildFence(
        this.config.app.start,
        this.config.network,
        this.config.allow_network,
      ));
      this.network = fence.note;
      this.say("network", `outgoing connections ${fence.note}`);
      const env = {
        ...process.env,
        [this.config.database.env!]: url,
        CROSSBLEED: "1",
        PORT: new URL(this.config.app.url).port || "80",
      };
      const command = fence.wrap(this.config.app.start, env);
      this.child = spawn(command.file, command.args, {
        cwd: resolve(this.dir, this.config.app.cwd ?? "."),
        windowsVerbatimArguments: process.platform === "win32",
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
        env,
      });
      for (const s of [this.child.stdout!, this.child.stderr!])
        s.on("data", (d) => {
          this.appLog = (this.appLog + d).slice(-6000);
        });
    }
    for (let i = 0; i < 240; i++) {
      if (this.died)
        throw new HarnessError(
          `The app stopped before it was ready.\n${this.lastWords}${this.network.startsWith("blocked") ? "\nIts outgoing connections are blocked. If it needs one to start, set network: open in crossbleed.yml." : ""}`,
        );
      try {
        const r = await fetch(ready, { signal: AbortSignal.timeout(2000), redirect: "manual" });
        if (r.status < 500) return;
      } catch {}
      await sleep(250);
    }
    throw new HarnessError(`The app did not answer at ${ready} within a minute.\n${this.appLog.trim().slice(-1500)}`);
  }

  private person(viewer: Viewer, role: Role) {
    const [table] = this.personRef();
    const people = this.world.rowsOf(table, viewer.company);
    // a role may sit on the person, or on the table that joins people to companies ("member.role")
    const fits = (p: (typeof people)[number]) =>
      Object.entries(role.where ?? {}).every(([k, v]) => {
        const dot = k.lastIndexOf(".");
        const row = dot < 0 ? p : this.world.rowsOf(k.slice(0, dot), viewer.company).find((r) => r.slot === p.slot);
        return String(row?.values[k.slice(dot + 1)]) === String(v);
      });
    return people.find(fits);
  }
  /** Replaces {person.email} and friends. */
  private fill(text: string, person: Record<string, unknown>, extra: Record<string, unknown> = {}) {
    return text.replace(/\{([\w.]+)\}/g, (all, path: string) => {
      const [head, ...rest] = path.split(".");
      const v =
        head === "person"
          ? (person[rest.join(".")] ??
            (rest[0] === "password" ? (this.config.sign_in as { password?: string }).password : undefined))
          : extra[path];
      return v === undefined ? all : String(v);
    });
  }
  async signIn() {
    this.say("sign in", `${this.viewers.length - 1} people`);
    const s = this.config.sign_in;
    for (const v of this.viewers) {
      if (!v.company) continue;
      const role = this.config.roles.find((r) => r.name === v.role)!;
      const person = this.person(v, role);
      if (!person)
        throw new HarnessError(
          `Nobody planted in company ${v.company} matches the role "${role.name}" (${JSON.stringify(role.where)}). Raise "rows" in crossbleed.yml.`,
        );
      const headers: Record<string, string> = {};
      for (const [k, t] of Object.entries(s.headers ?? {})) headers[k.toLowerCase()] = this.fill(t, person.values);
      if (s.basic) headers.authorization = `Basic ${Buffer.from(this.fill(s.basic, person.values)).toString("base64")}`;
      if (s.command)
        headers[(s.header ?? "authorization").toLowerCase()] = (
          await runCommand(this.fill(s.command, person.values), this.dir, {
            [this.config.database.env!]: withDatabase(this.config.database.url, this.name),
          })
        ).trim();
      if (s.request) {
        const [method, path] = s.request.split(/\s+/);
        const body = JSON.parse(this.fill(JSON.stringify(s.body ?? {}), person.values));
        const r = await fetch(new URL(path, this.config.app.url), {
          method,
          headers: { "content-type": s.form ? "application/x-www-form-urlencoded" : "application/json" },
          body: s.form ? new URLSearchParams(body).toString() : JSON.stringify(body),
          redirect: "manual",
        });
        const text = await r.text();
        const cookies = r.headers.getSetCookie().map((c) => c.split(";")[0]);
        if (cookies.length) headers.cookie = cookies.join("; ");
        if (s.token) {
          const token = s.token
            .split(".")
            .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], safeJson(text));
          if (token)
            headers[(s.header ?? "authorization").toLowerCase()] = s.header ? String(token) : `Bearer ${token}`;
        }
        if (r.status >= 400 && !role.outsider)
          this.signInProblems.push(
            `${v.role} of company ${v.company} could not sign in (${r.status}): ${text.slice(0, 160)}`,
          );
      }
      this.sessions.set(v.id, headers);
    }
    const members = this.viewers.filter((v) => v.company && !v.outsider);
    if (this.signInProblems.length >= members.length && members.length)
      throw new HarnessError(`Nobody could sign in.\n${this.signInProblems[0]}`);
  }

  readonly app: App = {
    call: async (viewer: Viewer, request: AppRequest, signal?: AbortSignal): Promise<Reply> => {
      if (request.method === "TOOL")
        return this.mcp!.call(viewer.id, this.sessions.get(viewer.id) ?? {}, request.path.slice(1), request.body);
      const limit = AbortSignal.timeout(15_000);
      const r = await fetch(new URL(request.path, this.config.app.url), {
        method: request.method,
        headers: {
          ...this.config.headers,
          ...this.sessions.get(viewer.id),
          ...(request.body === undefined ? {} : { "content-type": "application/json" }),
          accept: "application/json, */*",
        },
        body: request.body === undefined ? undefined : JSON.stringify(request.body),
        redirect: "manual",
        signal: signal ? AbortSignal.any([signal, limit]) : limit,
      });
      const bytes = await read(r);
      const textual = /json|text|xml|javascript|csv|urlencoded/.test(r.headers.get("content-type") ?? "text");
      const place = r.headers.get("location");
      return {
        status: r.status,
        body: textual ? new TextDecoder().decode(bytes) + (place ? `\nlocation: ${place}` : "") : bytes,
      };
    },
    reset: async () => {
      if (!this.config.app.reset) return;
      const [method, path] = this.config.app.reset.split(/\s+/);
      await fetch(new URL(path, this.config.app.url), { method }).catch(() => {});
    },
  };

  async open() {
    await this.createDatabase();
    await this.plant();
    this.readRoutes();
    this.catcher = await Catcher.open(this.config.outbox);
    await this.startApp();
    await this.signIn();
    if (this.config.app.mcp) await this.readTools(this.config.app.mcp);
    return this;
  }
  /** An MCP server's tools are tested like pages: each is called as different customers. */
  private async readTools(path: string) {
    this.mcp = new McpClient(new URL(path, this.config.app.url));
    const member = this.viewers.find((v) => v.company === 1 && !v.outsider)!;
    const tools: McpTool[] = await this.mcp.tools(member.id, this.sessions.get(member.id) ?? {});
    this.say("tools", tools.map((t) => t.name).join(", "));
    const skip = new Set(this.config.never_call);
    this.routes.push(
      ...tools
        .filter((t) => !skip.has(`TOOL /${t.name}`))
        .map((t) => toolRoute(t, this.tables, this.config.body[`TOOL /${t.name}`])),
    );
  }
  check(more: Partial<RunOptions> = {}): Promise<RunResult> {
    return runChecks({
      db: this.db,
      app: this.app,
      world: this.world,
      routes: this.routes,
      viewers: this.viewers,
      tap: this.tap ?? undefined,
      outbox: this.catcher ?? undefined,
      rush: this.config.rush || undefined,
      settleMs: this.config.settle_ms,
      values: this.config.values,
      onStep: this.say,
      ...more,
    });
  }
  get wire(): PostgresTap {
    if (!this.tap) throw new HarnessError("The app has not been started.");
    return this.tap;
  }
  hold(ms: number) {
    if (this.tap) this.tap.holdMs = ms;
  }

  /** Stops the app and removes the one database this run created. */
  async close() {
    // stops what runs as another user as well, which a plain signal cannot
    this.fence?.stop();
    if (this.child?.pid && !this.died) {
      const stop = (signal: NodeJS.Signals) => {
        try {
          process.kill(process.platform === "win32" ? this.child!.pid! : -this.child!.pid!, signal);
        } catch {}
      };
      const gone = new Promise((r) => this.child!.once("exit", r));
      stop("SIGTERM");
      await Promise.race([gone, sleep(3000)]);
      // an app that waits for its open connections would keep us waiting too
      if (!this.died) stop("SIGKILL");
      await Promise.race([gone, sleep(2000)]);
    }
    this.child?.stdout?.destroy();
    this.child?.stderr?.destroy();
    this.tap?.close();
    this.catcher?.close();
    await this.pool?.end().catch(() => {});
    if (/^crossbleed_[a-z0-9]+_[0-9a-f]{6}$/.test(this.name))
      await this.admin.query(`drop database if exists "${this.name}" with (force)`).catch(() => {});
    await this.admin.end().catch(() => {});
  }
}

async function read(r: Response, limit = 20_000_000): Promise<Uint8Array> {
  if (!r.body) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const p of r.body as unknown as AsyncIterable<Uint8Array>) {
    size += p.length;
    if (size > limit) throw new Error("the reply is larger than 20 MB");
    parts.push(p);
  }
  return Buffer.concat(parts);
}
const safeJson = (t: string): unknown => {
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
};
