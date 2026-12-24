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
