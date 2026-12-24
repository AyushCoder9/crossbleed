import { type Fact, type Finding, factId, type RunResult } from "./types.ts";

/**
 * crossbleed.lock: one access fact per line, sorted, so `git diff` shows exactly what changed.
 *
 *   viewer | whose data | can | what | where | approved: reason, name, date
 *                                            | known until 2027-02-01: reason
 */
export interface LockLine extends Fact {
  note?: { kind: "approved" | "known"; reason: string; by?: string; date?: string; until?: string };
}
const HEADER = "# crossbleed.lock 1\n# viewer | whose data | can | what | where";
/** Hostile route or column names must not be able to add columns, lines or mentions. */
const safe = (s: string) =>
  s
    .replace(/[\p{Cc}|]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

export function writeLock(lines: LockLine[]): string {
  const seen = new Map<string, LockLine>();
  for (const l of lines) seen.set(factId(l), l);
  const rows = [...seen.values()].map((l) => {
    const cells = [l.viewer, l.whose, l.can, l.what, l.where].map(safe);
    const n = l.note;
    if (n?.kind === "approved")
      cells.push(
        `approved: ${[n.reason.replaceAll(",", ";"), n.by, n.date]
          .filter(Boolean)
          .map((x) => safe(x!))
          .join(", ")}${n.until ? ` (until ${n.until})` : ""}`,
      );
    if (n?.kind === "known") cells.push(`known until ${n.until}: ${safe(n.reason)}`);
    return cells;
  });
  rows.sort((a, b) => (a.slice(0, 5).join("|") < b.slice(0, 5).join("|") ? -1 : 1));
  const wide = [0, 1, 2, 3].map((i) => Math.max(0, ...rows.map((r) => r[i].length)));
  return `${[HEADER, ...rows.map((r) => r.map((c, i) => (i < 4 ? c.padEnd(wide[i]) : c)).join(" | "))].join("\n")}\n`;
}

export function readLock(text: string): LockLine[] {
  const lines: LockLine[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim() || raw.startsWith("#")) return;
    const c = raw.split("|").map((x) => x.trim());
    if (
      c.length < 5 ||
      c.length > 6 ||
      !["own company", "other company"].includes(c[1]) ||
      !["read", "infer", "edit", "create", "delete", "link"].includes(c[2])
    )
      throw new Error(`crossbleed.lock line ${i + 1} is not readable: ${raw.slice(0, 120)}`);
    const line: LockLine = {
      viewer: c[0],
      whose: c[1] as Fact["whose"],
      can: c[2] as Fact["can"],
      what: c[3],
      where: c[4],
    };
    if (c[5]) {
      const known = /^known until (\d{4}-\d\d-\d\d):\s*(.*)$/.exec(c[5]);
      const approved = /^approved:\s*(.*?)(?:\s*\(until (\d{4}-\d\d-\d\d)\))?$/.exec(c[5]);
      if (known) line.note = { kind: "known", until: known[1], reason: known[2] };
      else if (approved) {
        const [reason, by, date] = approved[1].split(",").map((x) => x.trim());
        line.note = { kind: "approved", reason, by, date, until: approved[2] };
      } else throw new Error(`crossbleed.lock line ${i + 1} has a note that is not readable: ${c[5].slice(0, 80)}`);
    }
    lines.push(line);
  });
  return lines;
}

export type State = "new" | "expired" | "approved" | "known" | "expected";
export interface Judged extends Finding {
  state: State;
  note?: LockLine["note"];
}
export interface Verdict {
  pass: boolean;
  /** Everything found, with where it stands. */
  all: Judged[];
  /** New or expired openings. These fail the build. */
  blocking: Judged[];
  /** Owners who can no longer reach their own data. */
  lost: LockLine[];
  /** New lines about your own company. Shown, never blocking. */
  added: Judged[];
}
const dangerous = (f: { whose: string; outsider?: boolean; viewer: string }) =>
  f.whose === "other company" || f.outsider === true;

/**
 * Compares a run with the lock file.
 * `trusted` is the lock file on the base branch, `proposed` the one in the pull request. An approval that exists only in the
 * pull request counts, but it is reported as `approvedHere` so a reviewer sees it.
 */
export function judge(
  result: RunResult,
  trusted: LockLine[],
  proposed: LockLine[] = trusted,
  today = new Date().toISOString().slice(0, 10),
): Verdict & { approvedHere: LockLine[] } {
  const base = new Map(trusted.map((l) => [factId(l), l]));
  const head = new Map(proposed.map((l) => [factId(l), l]));
  const all: Judged[] = [];
  for (const f of result.findings) {
    const line = head.get(factId(f)) ?? base.get(factId(f));
    let state: State;
    if (!dangerous(f)) state = line ? "expected" : "new";
    else if (!line?.note)
      state = "new"; // a bare line is not an approval
    else if (line.note.until && line.note.until < today) state = "expired";
    else state = line.note.kind === "approved" ? "approved" : "known";
    all.push({ ...f, state, note: line?.note });
  }
  const found = new Set(result.findings.map(factId));
  const untested = new Set(result.gaps.filter((g) => g.blocked).map((g) => `${g.viewer}|${g.where}`));
  const blocking = all.filter((f) => dangerous(f) && (f.state === "new" || f.state === "expired"));
  return {
    pass: blocking.length === 0,
    all,
    blocking,
    lost: trusted.filter(
      (l) => l.whose === "own company" && !found.has(factId(l)) && !untested.has(`${l.viewer}|${l.where}`),
    ),
    added: all.filter((f) => !dangerous(f) && f.state === "new"),
    approvedHere: proposed.filter((l) => l.note && !base.get(factId(l))?.note),
  };
}

/** The lock file after a run: facts found now, keeping the notes people wrote. */
export function nextLock(
  result: RunResult,
  previous: LockLine[],
  adopt?: { until: string; reason: string },
): LockLine[] {
  const notes = new Map(previous.map((l) => [factId(l), l.note]));
  return result.findings.flatMap((f) => {
    const { viewer, whose, can, what, where } = f;
    const note =
      notes.get(factId(f)) ??
      (dangerous(f) && adopt ? { kind: "known" as const, until: adopt.until, reason: adopt.reason } : undefined);
    return dangerous(f) && !note ? [] : [{ viewer, whose, can, what, where, note }];
  });
}

const VERB: Record<Fact["can"], string> = {
  read: "read",
  infer: "work out",
  edit: "change",
  create: "create",
  delete: "delete",
  link: "attach a record",
};
/** One finding as a sentence anybody can read. */
export function sentence(f: Fact & { outsider?: boolean }): string {
  const what =
    f.can === "link"
      ? ""
      : f.can === "infer"
        ? `something about other companies from \`${f.what}\``
        : f.can === "create" || f.can === "delete"
          ? `a \`${f.what}\` record`
          : `\`${f.what}\``;
  const who = /^signed out$/i.test(f.viewer) ? "Anybody, without signing in," : `Somebody signed in as ${f.viewer}`;
  const from =
    f.can === "infer" ? "" : f.whose === "own company" ? " in their own company" : " belonging to another company";
  return `${who} can ${[VERB[f.can], what].filter(Boolean).join(" ")}${from}${f.can === "link" ? ` to their own \`${f.what.split(".")[0]}\`` : ""} through \`${f.where}\`.`;
}
