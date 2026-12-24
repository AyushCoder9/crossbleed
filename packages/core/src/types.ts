export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

/** A made-up person (or nobody) looking at the app. */
export interface Viewer {
  id: string;
  /** Written into the lock file: "member", "admin", "signed out". */
  role: string;
  /** 0 means signed out. */
  company: number;
  /** Someone who should see nothing at all, such as a signed-out visitor or a former employee. */
  outsider?: boolean;
}

export interface AppRequest {
  method: string;
  path: string;
  body?: unknown;
}
export interface Reply {
  status: number;
  body: string | Uint8Array;
}
export interface App {
  call(viewer: Viewer, request: AppRequest, signal?: AbortSignal): Promise<Reply>;
  /** Clears the app's own caches, when it can. */
  reset?(): Promise<void>;
}

/** What the database handed to the app while it built one page. */
export interface Tap {
  take(): { sql: string; rows: string }[];
}

/** How to fill one field of a request body. "receipts.id" means the ID of a record in that table. */
export type FieldKind = "text" | "email" | "url" | "amount" | "number" | "bool" | (string & {});

export interface Route {
  method: string;
  /** With parameters written as :name */
  path: string;
  /** parameter -> "table.column" it refers to */
  ids: Record<string, string>;
  body?: Record<string, FieldKind>;
  /** Optional ?name= parameters that take somebody's ID, as "table.column" */
  query?: Record<string, string>;
  /** For routes whose method does not say it, such as a search sent with POST or an AI tool. */
  reads?: boolean;
  writes?: boolean;
}
export const isRead = (r: Route) => r.reads ?? (r.method === "GET" || r.method === "HEAD");
export const isWrite = (r: Route) => r.writes ?? !isRead(r);
export const routeId = (r: Pick<Route, "method" | "path">) => `${r.method} ${r.path}`;

export type Whose = "own company" | "other company";
export type Can = "read" | "infer" | "edit" | "create" | "delete" | "link";

/** One line of the lock file: this viewer can do this, to this data, here. */
export interface Fact {
  viewer: string;
  whose: Whose;
  can: Can;
  what: string;
  where: string;
}
export const factId = (f: Fact) => [f.viewer, f.whose, f.can, f.what, f.where].join(" | ");

export type CheckName = "mark" | "swap" | "witness" | "rush" | "wager" | "outbox";
/** Something the app sent out, caught by a stand-in server. */
export interface Sent {
  to: string;
  body: string;
}
export interface Outbox {
  take(): Sent[];
}
export interface Evidence {
  check: CheckName;
  viewer: string;
  viewerCompany: number;
  victimCompany: number;
  request: AppRequest;
  status: number;
  /** The value that gave it away, or what moved. */
  proof: string;
  before?: string;
  after?: string;
  sql?: string;
}
export interface Finding extends Fact {
  id: string;
  outsider: boolean;
  evidence?: Evidence;
}
export interface Gap {
  viewer: string;
  where: string;
  check: CheckName;
  reason: string;
  /** Something got in the way, so missing access here proves nothing. False when the app simply said no to its own members. */
  blocked: boolean;
  /** What the app answered to its own member, to help fix the setup. Kept in the local report only. */
  reply?: string;
}
export interface NearMiss {
  where: string;
  viewer: string;
  companies: number[];
  columns: string[];
  sql: string;
}
export interface RunResult {
  findings: Finding[];
  gaps: Gap[];
  nearMisses: NearMiss[];
  /** viewer and route pairs that were proven closed to other companies */
  closed: number;
  requests: number;
  /** Members who opened at least one page that needs signing in. If this is empty, the run proved nothing. */
  gotIn: string[];
  rush: { requests: number; leaked: number };
  ms: Record<string, number>;
}
