import type { Finding, LockLine, RemovedRule, RunResult, Verdict } from "@crossbleed/core";

export type Changes = Record<string, string>;
export interface SeenMark {
  at: number;
  mark: string;
  company: number;
  column: string;
}
export interface PageView {
  status: number;
  body: string;
  marks: SeenMark[];
  handed: { sql: string; companies: number[]; rows: number }[];
  changed: {
    table: string;
    op: string;
    key: string;
    company: number | null;
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
  }[];
  ms: number;
}
export interface CheckReport {
  result: RunResult;
  verdict: Verdict;
  lockText: string;
}
export interface StrengthRow extends RemovedRule {
  route: string;
  noticed: boolean;
  by: string | null;
}

/** What the page can ask the bench worker to do. */
export interface BenchApi {
  open(files: {
    wasm: ArrayBuffer;
    data: ArrayBuffer;
    initdb: ArrayBuffer | null;
  }): Promise<{ version: string; rows: number; lock: LockLine[]; lockText: string }>;
  view(q: {
    changes: Changes;
    person: string;
    method: string;
    path: string;
    body?: unknown;
    swapped?: boolean;
  }): Promise<PageView>;
  check(q: { changes: Changes; lock: string }): Promise<CheckReport>;
  replay(q: { changes: Changes; finding: Finding }): Promise<{ still: boolean; ownerOk: boolean }>;
  rush(q: {
    changes: Changes;
    route: string;
    people: number;
    requests: number;
  }): Promise<{ requests: number; leaked: number; sample: string | null; ms: number }>;
  strength(q: { changes: Changes }): Promise<StrengthRow[]>;
}
export type Progress = { step: string; detail: string };
