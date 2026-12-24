import type { World } from "./plant.ts";
import { ident } from "./schema.ts";
import type { App, AppRequest, Db, Viewer } from "./types.ts";

/**
 * For pages that are worded differently every time, such as AI answers.
 *
 * Each round a fair coin decides which of two private facts another customer has. A guesser reads this viewer's answer and bets
 * on the coin, using only earlier rounds. If nothing leaks, nobody can beat a fair coin, so by Ville's inequality the chance that
 * the bet ever grows `alarm` times is at most 1 in `alarm`, however long you keep looking.
 */
export class Wager {
  money = 1;
  rounds = 0;
  right = 0;
  wrong = 0;
  readonly history: number[] = [1];
  private readonly seen = [new Map<string, number>(), new Map<string, number>()];
  private readonly count = [0, 0];
  constructor(readonly alarm = 1000) {}

  /** `coin` is which fact the other customer had. Returns true once the alarm has been reached. */
  round(answer: string, coin: 0 | 1): boolean {
    const words = new Set(answer.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
    const [n0, n1] = this.count;
    if (Math.min(n0, n1) >= 2) {
      let score = Math.log((n0 + 1) / (n1 + 1));
      for (const w of new Set([...words, ...this.seen[0].keys(), ...this.seen[1].keys()])) {
        const p0 = ((this.seen[0].get(w) ?? 0) + 0.5) / (n0 + 1);
        const p1 = ((this.seen[1].get(w) ?? 0) + 0.5) / (n1 + 1);
        score += words.has(w) ? Math.log(p0 / p1) : Math.log((1 - p0) / (1 - p1));
      }
      if (score !== 0) {
        const guess = score > 0 ? 0 : 1;
        // small bets until the guesser has earned trust
        const stake = Math.min(0.9, Math.max(0.25, (this.right - this.wrong) / (this.right + this.wrong + 2)));
        this.money *= guess === coin ? 1 + stake : 1 - stake;
        if (guess === coin) this.right++;
        else this.wrong++;
      }
    }
    for (const w of words) this.seen[coin].set(w, (this.seen[coin].get(w) ?? 0) + 1);
    this.count[coin]++;
    this.rounds++;
    this.history.push(this.money);
    return this.money >= this.alarm;
  }
}

export interface WagerPage {
  request: AppRequest;
  /** "notes.body": the column of another company that must not shape the answer */
  secret: string;
  /** Two private facts, far apart in meaning */
  facts: [string, string];
}
export interface WagerResult {
  where: string;
  secret: string;
  alarmAt: number | null;
  rounds: number;
  money: number;
  sample: string;
}
/** Plays the bet on real pages. With several pages the bar rises in proportion, so the promise holds for the whole run. */
export async function runWagers(o: {
  db: Db;
  app: App;
  world: World;
  viewer: Viewer;
  pages: WagerPage[];
  rounds: number;
  random?: () => number;
  onRound?: (where: string, n: number, money: number) => void;
}): Promise<WagerResult[]> {
  const random = o.random ?? Math.random;
  const out: WagerResult[] = [];
  for (const page of o.pages) {
    const dot = page.secret.lastIndexOf(".");
    const table = page.secret.slice(0, dot);
    const column = page.secret.slice(dot + 1);
    const victims = o.world.rows.filter((r) => r.table === table && r.company && r.company !== o.viewer.company);
    if (!victims.length) throw new Error(`Nobody else has a row in ${table}, so there is no secret to bet on.`);
    const key = o.world.table(table).key;
    const wager = new Wager(1000 * o.pages.length);
    const where = `${page.request.method} ${page.request.path}`;
    let alarmAt: number | null = null;
    let sample = "";
    for (let n = 1; n <= o.rounds && !alarmAt; n++) {
      const coin = random() < 0.5 ? 0 : 1;
      for (const v of victims)
        await o.db.query(
          `update ${ident(table)} set ${ident(column)} = $1 where ${key.map((k, i) => `${ident(k)}::text = $${i + 2}`).join(" and ")}`,
          [page.facts[coin], ...v.key.map(String)],
        );
      await o.app.reset?.();
      const reply = await o.app.call(o.viewer, page.request);
      if (reply.status < 200 || reply.status >= 300)
        throw new Error(`${where} answered ${reply.status}, so its answers cannot be judged.`);
      const text = typeof reply.body === "string" ? reply.body : new TextDecoder().decode(reply.body);
      if (wager.round(text, coin)) {
        alarmAt = n;
        sample = text.slice(0, 300);
      }
      o.onRound?.(where, n, wager.money);
    }
    for (const v of victims)
      await o.db.query(
        `update ${ident(table)} set ${ident(column)} = $1 where ${key.map((k, i) => `${ident(k)}::text = $${i + 2}`).join(" and ")}`,
        [v.values[column], ...v.key.map(String)],
      );
    out.push({ where, secret: page.secret, alarmAt, rounds: wager.rounds, money: wager.money, sample });
  }
  return out;
}
