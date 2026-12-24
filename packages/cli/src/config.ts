import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parse } from "yaml";

export interface Role {
  /** Name in the lock file */
  name: string;
  /** Column values that pick this person, for example { role: owner } */
  where?: Record<string, unknown>;
  /** This role should see nothing, such as former staff */
  outsider?: boolean;
}
export interface Config {
  app: {
    start?: string;
    url: string;
    ready?: string;
    api?: string;
    har?: string;
    routes?: string[];
    mcp?: string;
    reset?: string;
    cwd?: string;
  };
  database: {
    url: string;
    prepare?: string;
    cwd?: string;
    env?: string;
    /** A test customer you already have. Planted customers take its shape, never its text. */
    copy?: { from: string; company: string; keep?: string[] };
  };
  /** "local": the app can reach this computer only. "open": no block. */
  network: "local" | "open";
  /** Hosts the app may still reach while the rest is blocked */
  allow_network: string[];
  owner: { company: string; person: string };
  roles: Role[];
  sign_in: {
    request?: string;
    basic?: string;
    body?: Record<string, unknown>;
    /** Send the body as a web form instead of JSON, as OAuth password sign-in does */
    form?: boolean;
    token?: string;
    header?: string;
    headers?: Record<string, string>;
    command?: string;
  };
  shared: string[];
  /** Tables to leave empty */
  skip: string[];
  /** Links the schema does not declare, such as { tasks.project_id: projects.id }. "none" removes a wrong guess. */
  links: Record<string, string>;
  fixed: Record<string, unknown>;
  ids: Record<string, string>;
  body: Record<string, Record<string, string>>;
  never_call: string[];
  /** Ports for the stand-in mail and webhook servers */
  outbox: { smtp?: number; http?: number };
  /** AI pages for `crossbleed wager` */
  ai: { route: string; body?: Record<string, unknown>; secret: string; facts: [string, string]; rounds?: number }[];
  /** Sent with every request */
  headers: Record<string, string>;
  /** Fixed values for request fields, by name */
  values: Record<string, unknown>;
  rush: { requests: number; together: number } | false;
  companies: number;
  rows: number;
  settle_ms: number;
  allow_hosts: string[];
}
export class ConfigError extends Error {}

export const CONFIG_FILES = ["crossbleed.yml", "crossbleed.yaml"];
export function loadConfig(file?: string): { config: Config; dir: string; file: string } {
  const path = file ?? CONFIG_FILES.find((f) => existsSync(f));
  if (!path || !existsSync(path))
    throw new ConfigError("There is no crossbleed.yml here. Run `crossbleed init` to make one.");
  const raw = parse(readFileSync(path, "utf8")) as Partial<Config> | null;
  const need = (ok: unknown, what: string) => {
    if (!ok) throw new ConfigError(`${path}: ${what}`);
  };
  need(raw && typeof raw === "object", "the file is empty");
  const c = raw as Partial<Config>;
  need(c.app?.url, "app.url is missing, for example http://localhost:3000");
  need(c.owner?.company?.includes("."), "owner.company must name a column, for example organizations.id");
  need(c.owner?.person?.includes("."), "owner.person must name a column, for example users.id");
  const known = [
    "app",
    "database",
    "owner",
    "roles",
    "sign_in",
    "shared",
    "skip",
    "links",
    "fixed",
    "ids",
    "body",
    "never_call",
    "outbox",
    "ai",
    "headers",
    "values",
    "rush",
    "companies",
    "rows",
    "settle_ms",
    "allow_hosts",
    "network",
    "allow_network",
  ];
  for (const k of Object.keys(c))
    need(known.includes(k), `"${k}" is not a setting. Known settings: ${known.join(", ")}`);
  need([undefined, "local", "open"].includes(c.network), "network must be local or open");
  const copy = c.database?.copy;
  need(!copy || (copy.from && copy.company !== undefined), "database.copy needs from and company");
  const url = new URL(c.app!.url);
  // Never aim at a system on the internet: the app must run on this machine or a private test network the user names.
  need(
    ["localhost", "127.0.0.1", "[::1]", ...(c.allow_hosts ?? [])].includes(url.hostname),
    `${url.hostname} is not this computer. Crossbleed only tests an app you run yourself. Add a private test host under allow_hosts if you need to.`,
  );
  return {
    file: path,
    dir: dirname(resolve(path)),
    config: {
      app: c.app!,
      database: {
        url:
          process.env.CROSSBLEED_DATABASE_URL ??
          c.database?.url ??
          "postgres://postgres:postgres@127.0.0.1:5432/postgres",
        prepare: c.database?.prepare,
        cwd: c.database?.cwd,
        env: c.database?.env ?? "DATABASE_URL",
        // $NAME keeps an address with a password out of the file
        copy: copy && {
          ...copy,
          company: String(copy.company),
          from: copy.from.replace(/^\$(\w+)$/, (_, n: string) => process.env[n] ?? ""),
        },
      },
      network: c.network ?? "local",
      allow_network: c.allow_network ?? [],
      owner: c.owner!,
      roles: c.roles?.length ? c.roles : [{ name: "member" }],
      sign_in: c.sign_in ?? {},
      shared: c.shared ?? [],
      skip: c.skip ?? [],
      links: c.links ?? {},
      fixed: c.fixed ?? {},
      ids: c.ids ?? {},
      body: c.body ?? {},
      never_call: c.never_call ?? [],
      outbox: c.outbox ?? {},
      ai: c.ai ?? [],
      headers: c.headers ?? {},
      values: c.values ?? {},
      rush: c.rush === false ? false : { requests: 1000, together: 50, ...(c.rush ?? {}) },
      companies: Math.min(12, Math.max(3, c.companies ?? 4)),
      rows: Math.min(3, Math.max(1, c.rows ?? Math.max(1, Math.min(3, c.roles?.length ?? 2)))),
      settle_ms: c.settle_ms ?? 0,
      allow_hosts: c.allow_hosts ?? [],
    },
  };
}
