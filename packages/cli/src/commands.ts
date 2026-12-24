import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  factId,
  isRead,
  type Judged,
  judge,
  type LockLine,
  nextLock,
  ownerColumns,
  type RunResult,
  readLock,
  routeId,
  runWagers,
  sentence,
  type Verdict,
  weaken,
  writeLock,
} from "@crossbleed/core";
import { type Config, loadConfig } from "./config.ts";
import { Harness, HarnessError, type Say } from "./harness.ts";
import { comment, markdown, page, regression, terminal, toGitHub } from "./report.ts";
import { follow, uploadRun, uploadStrength } from "./upload.ts";

export interface Saved {
  at: string;
  commit?: string;
  /** Whether the app could reach the internet */
  network?: string;
  result: RunResult;
  verdict: Verdict & { approvedHere: LockLine[] };
}
export interface Flags {
  config?: string;
  json?: boolean;
  lock?: string;
  until?: string;
  kind?: string;
  quiet?: boolean;
}
const DIR = ".crossbleed";
const git = (...args: string[]) => {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
};
const lockPath = (f: Flags) => f.lock ?? "crossbleed.lock";
const readFileLock = (path: string) => (existsSync(path) ? readLock(readFileSync(path, "utf8")) : []);
const saved = (): Saved => {
  const path = join(DIR, "last.json");
  if (!existsSync(path)) throw new HarnessError("There is no earlier run here. Start with `crossbleed run`.");
  return JSON.parse(readFileSync(path, "utf8"));
};
const find = (s: Saved, id: string): Judged[] => {
  const hits = s.verdict.all.filter((f) => f.id === id && (f.whose === "other company" || f.outsider));
  if (!hits.length)
    throw new HarnessError(
      `The last run has no opening called ${id}. It has: ${[...new Set(s.verdict.blocking.map((f) => f.id))].join(", ") || "none"}`,
    );
  return hits;
};
const sayer =
  (f: Flags): Say =>
  (step, detail) => {
    if (!f.quiet && !f.json) console.error(`  ${step.padEnd(9)} ${detail.slice(0, 140)}`);
  };

/** In a pull request the rules come from the base branch, so a change cannot approve itself unseen. */
function baseLock(flags: Flags): { lines: LockLine[]; touched: string[] } | null {
  const base = process.env.GITHUB_BASE_REF;
  if (!base || !/^[\w./-]+$/.test(base) || base.startsWith("-")) return null;
  const text = git("show", `origin/${base}:${lockPath(flags)}`);
  const changed = (git("diff", "--name-only", `origin/${base}...HEAD`) ?? "").split("\n");
  return {
    lines: text ? readLock(text) : [],
    touched: changed.filter((c) => /(^|\/)crossbleed\.(lock|ya?ml)$/.test(c) || c.startsWith(".github/workflows/")),
  };
}

async function withHarness<T>(flags: Flags, use: (h: Harness, c: Config) => Promise<T>, onStep?: Say): Promise<T> {
  const { config, dir } = loadConfig(flags.config);
  const say = sayer(flags);
  const h = new Harness(config, dir, (step, detail) => {
    say(step, detail);
    onStep?.(step, detail);
  });
  const stop = () => void h.close().finally(() => process.exit(130));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await h.open();
    const out = await use(h, config);
    if (h.died)
      throw new HarnessError(`The app stopped during the check, so the result proves nothing.\n${h.lastWords}`);
    return out;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    await h.close();
  }
}

export async function run(flags: Flags): Promise<number> {
  const cloud = process.env.CROSSBLEED_URL ? await follow("check") : null;
  if (cloud) console.error(cloud.said);
  try {
    return await checked(flags, cloud);
  } catch (e) {
    await cloud?.failed((e as Error).message);
    throw e;
  }
}
async function checked(flags: Flags, cloud: Awaited<ReturnType<typeof follow>> | null): Promise<number> {
  let network = "";
  const result = await withHarness(
    flags,
    async (h) => {
      network = h.network;
      const r = await h.check();
      if (!r.gotIn.some((id) => h.viewers.some((v) => v.id === id && !v.outsider)))
        throw new HarnessError(
          "Nobody who signed in could open a single page, so this run proves nothing. Check sign_in and roles in crossbleed.yml.",
        );
      // a second, slower crowd: answers are held so requests from different customers really overlap
      if (h.config.rush) {
        h.hold(3);
        const slow = await h.check({
          routes: h.routes.filter((x) => isRead(x)),
          rush: { requests: Math.min(300, h.config.rush.requests), together: h.config.rush.together },
          only: { mark: false, swap: false, witness: false },
        });
        h.hold(0);
        const have = new Set(r.findings.map(factId));
        r.findings.push(...slow.findings.filter((f) => !have.has(factId(f))));
        r.requests += slow.requests;
        r.rush.requests += slow.rush.requests;
        r.rush.leaked += slow.rush.leaked;
      }
      return r;
    },
    cloud?.step,
  );
  const proposed = readFileLock(lockPath(flags));
  const base = baseLock(flags);
  const s: Saved = {
    at: new Date().toISOString(),
    commit: git("rev-parse", "HEAD")?.trim(),
    network,
    result,
    verdict: judge(result, base?.lines ?? proposed, proposed),
  };
  mkdirSync(DIR, { recursive: true });
  writeFileSync(join(DIR, ".gitignore"), "*\n");
  writeFileSync(join(DIR, "last.json"), JSON.stringify(s));
  writeFileSync(join(DIR, "report.html"), page(s));
  if (flags.json)
    console.log(
      JSON.stringify(
        {
          pass: s.verdict.pass,
          blocking: s.verdict.blocking,
          lost: s.verdict.lost,
          notTested: result.gaps,
          closed: result.closed,
          nearMisses: result.nearMisses,
        },
        null,
        2,
      ),
    );
  else
    console.log(
      terminal(s, Boolean(process.stdout.isTTY) && !process.env.NO_COLOR),
      `\nReport: ${join(DIR, "report.html")}`,
    );
  if (!existsSync(lockPath(flags)) && !flags.json)
    console.log(
      `\nThere is no ${lockPath(flags)} yet. ${s.verdict.pass ? "Run `crossbleed update` to write it." : "Run `crossbleed adopt` to accept today's openings for 60 days and start from here."}`,
    );
  if (process.env.GITHUB_ACTIONS) {
    const text = markdown(s, { touched: base?.touched, approvedHere: base ? s.verdict.approvedHere : [] });
    toGitHub(s, text);
    console.error(await comment(text).catch((e: Error) => `could not comment: ${e.message}`));
  }
  if (cloud?.id)
    console.error(
      await uploadRun(cloud, s, writeLock(nextLock(result, proposed))).catch(
        (e: Error) => `The run was not uploaded: ${e.message}. The result above still counts.`,
      ),
    );
  return s.verdict.pass ? 0 : 1;
}

export async function replay(id: string, flags: Flags): Promise<number> {
  const targets = find(saved(), id);
  const f = targets[0];
  const r = await withHarness(flags, (h) => h.check({ routes: h.routes.filter((x) => routeId(x) === f.where) }));
  const still = r.findings.some((x) => factId(x) === factId(f));
  const lost = readFileLock(lockPath(flags)).filter(
    (l) => l.where === f.where && l.whose === "own company" && !r.findings.some((x) => factId(x) === factId(l)),
  );
  const owner = r.findings.some((x) => x.whose === "own company");
  console.log(sentence(f));
  if (still) console.log("Still open.");
  else if (lost.length || !owner)
    console.log(
      `Closed, but owners lost access too:\n${lost.map((l) => `  ${l.viewer} can no longer ${l.can} ${l.what}`).join("\n") || "  nobody could use the page at all"}`,
    );
  else console.log("Closed, and owners still get in.");
  return still || lost.length || !owner ? 1 : 0;
}

export function approve(id: string, reason: string | undefined, flags: Flags): number {
  if (!reason?.trim())
    throw new HarnessError(`Say why this access is meant to exist: crossbleed approve ${id} "reason"`);
  if (flags.until && !/^\d{4}-\d\d-\d\d$/.test(flags.until))
    throw new HarnessError("--until needs a date such as 2027-03-01");
  const picked = find(saved(), id);
  const by = git("config", "user.name")?.trim() || process.env.USER || "unknown";
  const note = {
    kind: "approved" as const,
    reason: reason.trim(),
    by,
    date: new Date().toISOString().slice(0, 10),
    until: flags.until,
  };
  const lines = [
    ...readFileLock(lockPath(flags)),
    ...picked.map(({ viewer, whose, can, what, where }) => ({ viewer, whose, can, what, where, note })),
  ];
  writeFileSync(lockPath(flags), writeLock(lines));
  console.log(`Approved: ${sentence(picked[0])}\nCommit ${lockPath(flags)} so a reviewer can see it.`);
  return 0;
}

export function update(flags: Flags, adopt?: string): number {
  const s = saved();
  const until = flags.until ?? new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
  const lines = nextLock(s.result, readFileLock(lockPath(flags)), adopt ? { until, reason: adopt } : undefined);
  writeFileSync(lockPath(flags), writeLock(lines));
  const open = s.verdict.blocking.length;
  console.log(
    adopt
      ? `Accepted ${open} openings until ${until}. They fail the check again after that.`
      : `Wrote ${lines.length} facts to ${lockPath(flags)}.${open ? ` ${open} openings were left out: fix them, approve them or run crossbleed adopt.` : ""}`,
  );
  return 0;
}

export function makeTest(id: string, flags: Flags): number {
  const f = find(saved(), id)[0];
  if (!f.evidence) throw new HarnessError(`${id} has no recorded request to turn into a test.`);
  console.log(regression(f, flags.kind === "pytest" ? "pytest" : "vitest"));
  return 0;
}

/** Switches off one safety rule at a time, on the wire, and reports which removals went unnoticed. */
export async function strength(flags: Flags): Promise<number> {
  const rows = await withHarness(flags, async (h) => {
    const tap = h.wire;
    const first = await h.check({ rush: undefined });
    const known = new Set(first.findings.map(factId));
    const columns = ownerColumns(h.owners, h.tables);
    const rules = [
      ...new Map([...tap.queries].flatMap((q) => weaken(q, columns)).map((r) => [r.weakened, r])).values(),
    ];
    const out: { rule: string; sql: string; noticed: boolean; by: string }[] = [];
    for (const r of rules) {
      sayer(flags)("strength", `${out.length + 1} of ${rules.length}: ${r.rule}`);
      tap.rewrite((sql) => (sql === r.sql ? r.weakened : sql));
      await h.app.reset?.();
      const got = await h.check({ rush: undefined, repeats: 8 });
      const extra = got.findings.find((f) => !known.has(factId(f)));
      out.push({
        rule: r.rule,
        sql: r.sql.replace(/\s+/g, " ").trim(),
        noticed: Boolean(extra),
        by: extra ? `${extra.evidence?.check} on ${extra.where}` : "",
      });
    }
    tap.rewrite(null);
    return out;
  });
  if (process.env.CROSSBLEED_URL)
    console.error(await uploadStrength(rows).catch((e: Error) => `The result was not uploaded: ${e.message}`));
  if (flags.json) console.log(JSON.stringify(rows, null, 2));
  else {
    for (const r of rows)
      console.log(`${r.noticed ? "noticed" : "not seen"}  ${r.rule}  ${r.by}\n         ${r.sql.slice(0, 160)}`);
    console.log(
      rows.length
        ? `\n${rows.filter((r) => r.noticed).length} of ${rows.length} removed rules noticed.\nA rule that was not seen is either a blind spot or has a second rule behind it that still protects the page. Only rules written in queries are covered.`
        : "No owner rules were found in this app's queries. They may live in app code or in row-level security, which this test does not cover yet.",
    );
  }
  return 0;
}

/** The nightly test for AI answers. Slow by nature: it needs many answers to be sure. */
export async function wager(flags: Flags): Promise<number> {
  const results = await withHarness(flags, async (h, c) => {
    if (!c.ai.length) throw new HarnessError("List your AI pages under `ai` in crossbleed.yml first.");
    const viewer = h.viewers.find((v) => v.company === 1 && !v.outsider)!;
    const say = sayer(flags);
    return runWagers({
      db: h.db,
      app: h.app,
      world: h.world,
      viewer,
      rounds: Math.max(...c.ai.map((a) => a.rounds ?? 400)),
      pages: c.ai.map((a) => ({
        request: { method: a.route.split(" ")[0], path: a.route.split(" ")[1], body: a.body },
        secret: a.secret,
        facts: a.facts,
      })),
      onRound: (where, n, money) =>
        n % 50 === 0 && say("wager", `${where}: ${n} answers, bet at ${money.toPrecision(3)}`),
    });
  });
  if (flags.json) console.log(JSON.stringify(results, null, 2));
  else
    for (const r of results)
      console.log(
        r.alarmAt
          ? `open    ${r.where} uses another company's ${r.secret}. Alarm after ${r.alarmAt} answers.\n        for example: ${r.sample}`
          : `quiet   ${r.where}: ${r.rounds} answers and no alarm. A leak that shows rarely can need more.`,
      );
  return results.some((r) => r.alarmAt) ? 1 : 0;
}
