import { movedParts, type Parts, partsOf, placeOf, steadyDifferences } from "./compare.ts";
import { ownersInside } from "./marks.ts";
import type { Cause, World } from "./plant.ts";
import {
  type App,
  type AppRequest,
  type Can,
  type Db,
  type Evidence,
  type Fact,
  type Finding,
  factId,
  type Gap,
  isRead,
  isWrite,
  type NearMiss,
  type Outbox,
  type Reply,
  type Route,
  type RunResult,
  routeId,
  type Tap,
  type Viewer,
  type Whose,
} from "./types.ts";
import { unwrap } from "./unwrap.ts";
import { type Change, Witness } from "./witness.ts";

export interface RunOptions {
  db: Db;
  app: App;
  world: World;
  routes: Route[];
  viewers: Viewer[];
  tap?: Tap;
  /** Email and webhooks the app sent, if they are being caught. */
  outbox?: Outbox;
  rush?: { requests: number; together: number };
  /** Repeats per side before a swap is believed. */
  repeats?: number;
  /** How long to keep watching the database after a write, for background jobs. */
  settleMs?: number;
  /** How long the database must stay still before an attempt on somebody else's row is repeated. */
  quietMs?: number;
  /** Fixed values for request fields, by name. */
  values?: Record<string, unknown>;
  random?: () => number;
  onStep?: (step: string, detail: string) => void;
  only?: Partial<Record<"mark" | "swap" | "witness" | "rush", boolean>>;
}

const HOME = 1; // the company whose people do the looking
const decode = new TextDecoder("utf-8", { fatal: false });
const textOf = (b: Reply["body"]) => (typeof b === "string" ? b : decode.decode(b));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Short, stable name for a finding: the same leak keeps the same name on every run. */
export function findingName(f: Fact) {
  let h = 5381;
  for (const c of factId(f)) h = (Math.imul(h, 33) ^ c.charCodeAt(0)) >>> 0;
  return `r${(h % 46656).toString(36).padStart(3, "0")}`;
}

interface Look {
  viewer: Viewer;
  route: Route;
  request: AppRequest;
  target: number;
  /** Own parent, somebody else's child */
  mixed?: boolean;
  base?: Reply;
}

export class Engine {
  private readonly findings = new Map<string, Finding>();
  private readonly gaps = new Map<string, Gap>();
  private readonly near = new Map<string, NearMiss>();
  private readonly tested = new Set<string>();
  private readonly gotIn = new Set<string>();
  private requests = 0;
  private rushed = { requests: 0, leaked: 0 };
  private readonly random: () => number;

  constructor(private readonly o: RunOptions) {
    this.random = o.random ?? Math.random;
  }

  async run(): Promise<RunResult> {
    const ms: Record<string, number> = {};
    const timed = async (name: string, detail: string, f: () => Promise<void>) => {
      this.o.onStep?.(name, detail);
      const t = performance.now();
      await f();
      ms[name] = Math.round(performance.now() - t);
    };
    const looks = this.looks();
    const kept = new Map<Look, Parts[]>();
    if (this.o.only?.mark !== false)
      await timed("mark", `${looks.length} pages, each as somebody who should not see everything`, () =>
        this.markPass(looks, kept),
      );
    if (this.o.only?.swap !== false)
      await timed("swap", "everybody else's data changes, your page should not", () => this.swapPass(looks, kept));
    if (this.o.only?.witness !== false)
      await timed("witness", "strangers try to change things while the database is watched", () => this.writePass());
    if (this.o.only?.rush !== false && this.o.rush)
      await timed("rush", `${this.o.rush.requests} requests, ${this.o.rush.together} at once`, () => this.rushPass());
    const open = new Set(
      [...this.findings.values()].filter((f) => f.whose === "other company").map((f) => `${f.viewer}|${f.where}`),
    );
    // a path that any check could not judge is not proven closed
    const unsure = new Set([...this.gaps.values()].map((g) => `${g.viewer}|${g.where}`));
    return {
      findings: [...this.findings.values()].sort((a, b) => factId(a).localeCompare(factId(b))),
      gaps: [...this.gaps.values()],
      nearMisses: [...this.near.values()],
      closed: [...this.tested].filter((t) => !open.has(t) && !unsure.has(t)).length,
      requests: this.requests,
      gotIn: [...this.gotIn],
      rush: this.rushed,
      ms,
    };
  }

  // ---- shared pieces

  private async call(viewer: Viewer, request: AppRequest, signal?: AbortSignal): Promise<Reply> {
    this.requests++;
    try {
      return await this.o.app.call(viewer, request, signal);
    } catch (e) {
      return { status: 0, body: `no reply: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  private readonly outsider = (v: Viewer) => v.outsider === true || v.company === 0;
  private whose(v: Viewer, company: number): Whose {
    return company === v.company && v.company !== 0 ? "own company" : "other company";
  }
  private record(v: Viewer, company: number, can: Can, what: string, route: Route, evidence?: Evidence) {
    const fact: Fact = { viewer: v.role, whose: this.whose(v, company), can, what, where: routeId(route) };
    const id = factId(fact);
    if (!this.findings.has(id))
      this.findings.set(id, { ...fact, id: findingName(fact), outsider: this.outsider(v), evidence });
  }
  private gap(viewer: Viewer, route: Route, check: Gap["check"], reason: string, blocked = true, reply?: string) {
    this.gaps.set(`${viewer.role}|${routeId(route)}|${check}`, {
      viewer: viewer.role,
      where: routeId(route),
      check,
      reason,
      blocked,
      reply,
    });
  }
  private readonly viewersHere = () => this.o.viewers.filter((v) => v.company === HOME || v.company === 0);

  /**
   * Fills :id with the ID of a record that belongs to the given company. With `last`, only the last ID does:
   * my task, your comment. Apps often check the first and trust the second.
   */
  private request(route: Route, company: number, slot = 0, last = company, asked?: string): AppRequest | null {
    let path = route.path;
    const names = Object.entries(route.ids);
    for (const [i, [name, ref]] of names.entries()) {
      const dot = ref.lastIndexOf(".");
      const rows = this.o.world.rowsOf(ref.slice(0, dot), i === names.length - 1 ? last : company);
      const rowsOrShared = rows.length ? rows : this.o.world.rowsOf(ref.slice(0, dot), 0);
      const row = rowsOrShared[slot % Math.max(1, rowsOrShared.length)];
      if (!row) return null;
      path = path.replace(`:${name}`, encodeURIComponent(String(row.values[ref.slice(dot + 1)])));
    }
    if (path.includes("/:")) return null;
    // ?user_id=somebody-else on a page that never needed it
    const ref = asked && route.query?.[asked];
    if (ref) {
      const dot = ref.lastIndexOf(".");
      const row = this.o.world.rowsOf(ref.slice(0, dot), HOME + 1)[0];
      if (row) path += `?${asked}=${encodeURIComponent(String(row.values[ref.slice(dot + 1)]))}`;
    }
    return { method: route.method, path };
  }

  private looks(): Look[] {
    const looks: Look[] = [];
    for (const route of this.o.routes) {
      if (!isRead(route)) continue;
      for (const viewer of this.viewersHere()) {
        const targets =
          Object.keys(route.ids).length || Object.values(route.body ?? {}).some((k) => k.includes("."))
            ? [HOME, HOME + 1, HOME + 2].filter((c) => c <= this.o.world.options.companies)
            : [HOME];
        for (const target of targets) {
          const request = this.request(route, target);
          if (request && route.body) request.body = this.bodyFor(route, viewer, target, 0);
          if (request) looks.push({ viewer, route, request, target });
          else this.gap(viewer, route, "mark", "no record to ask for: this parameter could not be matched to a table");
        }
        const mixed = nested(route) && this.request(route, HOME, 0, HOME + 1);
        if (mixed) looks.push({ viewer, route, request: mixed, target: HOME + 1, mixed: true });
        for (const name of Object.keys(route.query ?? {})) {
          const asked = this.request(route, HOME, 0, HOME, name);
          if (asked) looks.push({ viewer, route, request: asked, target: HOME + 1, mixed: true });
        }
      }
    }
    return looks;
  }

  // ---- 1. mark: whose values are inside the reply?

  private async markPass(looks: Look[], kept: Map<Look, Parts[]>) {
    const ownerWorked = new Set<string>();
    const gotIn = this.gotIn;
    const primed = new Set<string>();
    for (const look of looks) {
      // the owner opens the page first, so a cache that forgets whose page it kept will hand it to the stranger
      if (look.target !== HOME && !look.mixed && !primed.has(look.request.path)) {
        primed.add(look.request.path);
        const owner = this.o.viewers.find((v) => v.company === look.target && !v.outsider);
        if (owner) await this.call(owner, look.request);
      }
      this.o.tap?.take();
      const reply = await this.call(look.viewer, look.request);
      const handed = this.o.tap?.take() ?? [];
      look.base = reply;
      kept.set(look, [partsOf(reply.status, textOf(reply.body))]);
      const ok = reply.status >= 200 && reply.status < 400;
      if (ok && look.target === HOME && !this.outsider(look.viewer)) ownerWorked.add(routeId(look.route));
      if (ok && routeNeedsSignIn(look, looks)) gotIn.add(look.viewer.id);
      const seen = await this.readReply(look, reply, handed, "mark");
      this.nearMisses(look, handed, seen);
    }
    for (const look of looks) {
      const id = routeId(look.route);
      if (!this.outsider(look.viewer) && !gotIn.has(look.viewer.id))
        this.gap(
          look.viewer,
          look.route,
          "mark",
          "this person could not open a single page, so check how they sign in",
        );
      else if (!ownerWorked.has(id))
        this.gap(
          look.viewer,
          look.route,
          "mark",
          `no member could open it either (status ${look.base?.status})`,
          (look.base?.status ?? 0) === 0 || look.base!.status >= 500,
          look.base && textOf(look.base.body).slice(0, 300),
        );
      else if (look.base?.status === 0 || (look.base?.status ?? 0) >= 500)
        this.gap(look.viewer, look.route, "mark", `the app failed with status ${look.base?.status}`);
      else this.tested.add(`${look.viewer.role}|${id}`);
    }
    // two more quiet loads, apart in time, show what changes on its own
    for (let i = 0; i < 2; i++) {
      await sleep(4);
      for (const look of looks) {
        const r = await this.call(look.viewer, look.request);
        kept.get(look)!.push(partsOf(r.status, textOf(r.body)));
      }
    }
  }

  private async readReply(
    look: Pick<Look, "viewer" | "route" | "request">,
    reply: Reply,
    handed: { sql: string; rows: string }[],
    check: "mark" | "rush",
  ) {
    const seen = new Set<string>();
    if (reply.status < 200 || reply.status >= 600) return seen;
    for (const layer of await unwrap(reply.body))
      for (const m of this.o.world.read(layer)) {
        seen.add(`${m.company}|${m.column}`);
        const sql = handed.find((h) => h.rows.toLowerCase().includes(m.mark))?.sql;
        this.record(look.viewer, m.company, "read", m.column, look.route, {
          check,
          viewer: look.viewer.id,
          viewerCompany: look.viewer.company,
          victimCompany: m.company,
          request: look.request,
          status: reply.status,
          proof: m.mark,
          sql,
        });
      }
    return seen;
  }

  /** Rows the app was handed but did not show. The page looks right only because code threw them away. */
  private nearMisses(look: Look, handed: { sql: string; rows: string }[], seen: Set<string>) {
    for (const h of handed) {
      const others = this.o.world
        .read(h.rows)
        .filter((m) => this.whose(look.viewer, m.company) === "other company" && !seen.has(`${m.company}|${m.column}`));
      if (!others.length) continue;
      const id = `${routeId(look.route)}|${h.sql}`;
      const companies = new Set([...(this.near.get(id)?.companies ?? []), ...others.map((m) => m.company)]);
      this.near.set(id, {
        where: routeId(look.route),
        viewer: look.viewer.role,
        companies: [...companies].sort((a, b) => a - b),
        columns: [...new Set(others.map((m) => m.column))],
        sql: h.sql,
      });
    }
  }

  // ---- 2. swap: change everybody else, watch this page

  private async load(look: Look) {
    const r = await this.call(look.viewer, look.request);
    return partsOf(r.status, textOf(r.body));
  }
  private async show(causes: Cause[]) {
    await this.o.world.show(this.o.db, causes);
    await this.o.app.reset?.();
  }
  private async swapPass(looks: Look[], kept: Map<Look, Parts[]>) {
    const all = this.o.world.causes(HOME);
    const usable = looks.filter((l) => (l.base?.status ?? 0) > 0 && (l.base?.status ?? 500) < 500);
    const noise = new Map(usable.map((l) => [l, movedParts(kept.get(l)!)]));
    const moved = (l: Look, now: Parts) => {
      const before = kept.get(l)![0];
      const quiet = noise.get(l)!;
      return [...new Set([...before.keys(), ...now.keys()])].some((k) => !quiet.has(k) && before.get(k) !== now.get(k));
    };

    // control: a changed company's own pages must move as well, or a cache is hiding the swap
    const controls = this.o.routes
      .filter((r) => isRead(r))
      .flatMap((route) => {
        const viewer = this.o.viewers.find((v) => v.company === HOME + 1 && !v.outsider);
        const request = this.request(route, HOME + 1);
        return viewer && request ? [{ viewer, route, request, target: HOME + 1 } as Look] : [];
      });
    const controlBefore = new Map<Look, string>();
    for (const c of controls) {
      const r = await this.call(c.viewer, c.request);
      if (this.o.world.read(textOf(r.body)).some((m) => m.company === HOME + 1)) controlBefore.set(c, textOf(r.body));
    }

    await this.show(all);
    const suspects: Look[] = [];
    for (const l of usable) if (moved(l, await this.load(l))) suspects.push(l);
    for (const [c, before] of controlBefore) {
      const r = await this.call(c.viewer, c.request);
      if (textOf(r.body) === before)
        for (const v of this.viewersHere())
          this.gap(v, c.route, "swap", "a cache kept the old page, so a change could not show");
    }

    if (suspects.length) {
      const repeats = this.o.repeats ?? 8;
      const order = [...Array(repeats).fill(0), ...Array(repeats).fill(1)];
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      const groups = new Map(suspects.map((l) => [l, [[], []] as [Parts[], Parts[]]]));
      for (const side of order) {
        await this.show(side ? all : []);
        for (const l of suspects) groups.get(l)![side].push(await this.load(l));
      }
      for (const l of suspects) {
        const [a, b] = groups.get(l)!;
        const diffs = steadyDifferences(a, b);
        if (!diffs.length) {
          this.gap(l.viewer, l.route, "swap", "the page changes too much on its own to judge");
          continue;
        }
        // copied values were already named by their marks; what is left moved without showing whose it is
        const silent = new Map<string, (typeof diffs)[number]>();
        for (const d of diffs) {
          const named = this.o.world.read(`${d.before} ${d.after}`).length > 0;
          const place = placeOf(d.path);
          if (!named && !silent.has(place)) silent.set(place, d);
        }
        const copied = [...this.findings.values()].some(
          (f) =>
            f.where === routeId(l.route) &&
            f.viewer === l.viewer.role &&
            f.whose === "other company" &&
            f.can === "read",
        );
        for (const [place, diff] of [...silent].slice(0, copied ? 2 : 4)) {
          const cause = await this.findCause(
            l,
            all,
            (now) => now.get(diff.path) !== (diff.before === "(missing)" ? undefined : diff.before),
          );
          // "one more row" or a list growing is the same leak as the copied rows themselves
          if (copied && (place.endsWith("length") || cause.column === null)) continue;
          const inside = [...ownersInside(Number(diff.before)).keys()].filter(
            (c) => c <= this.o.world.options.companies,
          );
          this.record(l.viewer, cause.company, "infer", place, l.route, {
            check: "swap",
            viewer: l.viewer.id,
            viewerCompany: l.viewer.company,
            victimCompany: cause.company,
            request: l.request,
            status: l.base!.status,
            proof: `moves when company ${cause.company}'s ${cause.table}${cause.column ? `.${cause.column}` : ""} ${cause.column ? "changes" : "gets one more row"}${Number(diff.before) > 4 ** 12 && inside.length > 1 ? `; the total holds companies ${inside.join(", ")}` : ""}`,
            before: diff.before,
            after: diff.after,
          });
        }
      }
    }
    await this.show([]);
  }
  /** Halving. The kept half is always one that was seen to move the page, so the answer is never a guess. */
  private async findCause(l: Look, all: Cause[], moved: (now: Parts) => boolean): Promise<Cause> {
    let c = all;
    while (c.length > 1) {
      const halves = [c.slice(0, c.length >> 1), c.slice(c.length >> 1)];
      let next: Cause[] | null = null;
      for (const h of halves) {
        await this.show(h);
        if (moved(await this.load(l))) {
          next = h;
          break;
        }
      }
      if (!next) break; // needs both halves together
      c = next;
    }
    return c[0];
  }

  // ---- 3. witness: what was really written?

  /** With `only`, just that field points at the victim. */
  private bodyFor(route: Route, viewer: Viewer, victim: number | null, slot: number, only?: string) {
    if (!route.body) return undefined;
    const out: Record<string, unknown> = {};
    for (const [k, kind] of Object.entries(route.body)) {
      if (this.o.values && k in this.o.values) out[k] = this.o.values[k];
      else if (kind === "text") out[k] = `edit ${this.o.world.fresh(viewer.company, slot)}`;
      else if (kind === "email") out[k] = `${this.o.world.fresh(viewer.company, slot)}@example.com`;
      else if (kind === "url") out[k] = `https://example.com/${this.o.world.fresh(viewer.company, slot)}`;
      else if (kind === "amount") out[k] = 4200 + slot;
      else if (kind === "number") out[k] = 7 + slot;
      else if (kind === "bool") out[k] = slot % 2 === 0;
      else if (kind.includes(".")) {
        // "users.id#1" means the second planted person, "labels.id[]" a list with one label
        const list = kind.endsWith("[]");
        const [ref, nth] = kind.replace("[]", "").split("#");
        const dot = ref.lastIndexOf(".");
        const rows = this.o.world.rowsOf(ref.slice(0, dot), only && only !== k ? HOME : (victim ?? HOME));
        // a table that belongs to nobody, such as priorities, has one set of rows for all
        const from = rows.length ? rows : this.o.world.rowsOf(ref.slice(0, dot), 0);
        const row = from[Number(nth ?? 0)];
        const v = row?.values[ref.slice(dot + 1)];
        // drivers hand 64-bit numbers over as text, and a strict app refuses "1" where it expects 1
        const whole = this.o.world.table(ref.slice(0, dot)).columns.find((c) => c.name === ref.slice(dot + 1))?.base;
        const id = whole === "int8" && Number.isSafeInteger(Number(v)) ? Number(v) : v;
        out[k] = list ? [id] : id;
      }
    }
    return out;
  }
  private async ownerOf(table: string, row: Record<string, unknown>): Promise<number | undefined> {
    const { world, db } = this.o;
    const t = world.table(table);
    const known = world.companyOfKey(
      table,
      t.key.map((k) => row[k]),
    );
    const path = world.owners.paths.get(table);
    if (!path) return known;
    // follow the row's own links first: an edit may have moved it to another company
    let current = row;
    for (const step of path) {
      const key = step.columns.map((c) => current[c]);
      if (key.some((k) => k === null || k === undefined)) return known;
      const direct = world.companyOfKey(step.to, key);
      if (direct !== undefined) return direct;
      const { rows } = await db.query(
        `select * from ${step.to
          .split(".")
          .map((p) => `"${p}"`)
          .join(".")} where ${step.target.map((c, i) => `"${c}"::text = $${i + 1}`).join(" and ")}`,
        key.map(String),
      );
      if (!rows[0]) return known;
      current = rows[0];
    }
    return known;
  }
  private async writePass() {
    const { db, world } = this.o;
    const routes = this.o.routes.filter((r) => isWrite(r));
    if (!routes.length) return;
    const witness = new Witness(
      db,
      world.tables.filter((t) => t.key.length),
    );
    await witness.install();
    let slot = 0;
    for (const given of routes) {
      const route = await this.acceptedBody(given, witness);
      const links = Object.entries(route.body ?? {}).filter(([, k]) => k.includes("."));
      const tries: {
        label: "own" | "address" | "child" | "body";
        url: number;
        body: number | null;
        field?: string;
        asked?: string;
      }[] = [{ label: "own", url: HOME, body: null }];
      if (Object.keys(route.ids).length) tries.push({ label: "address", url: HOME + 1, body: null });
      if (nested(route)) tries.push({ label: "child", url: HOME, body: null });
      if (links.length) tries.push({ label: "body", url: HOME, body: HOME + 1 });
      for (const asked of Object.keys(route.query ?? {}))
        tries.push({ label: "address", url: HOME, body: null, asked });
      // one at a time as well: with every ID swapped, a check on the first can hide a hole in the second
      if (links.length > 1 && links.length <= 6)
        for (const [field] of links) tries.push({ label: "body", url: HOME, body: HOME + 1, field });
      let ownerCould = false;
      let refusal = "";
      for (const viewer of this.viewersHere())
        for (const t of tries) {
          const request = this.request(route, t.url, 0, t.label === "child" ? HOME + 1 : t.url, t.asked);
          if (!request) {
            this.gap(viewer, route, "witness", "no record to ask for: this parameter could not be matched to a table");
            continue;
          }
          request.body = this.bodyFor(route, viewer, t.body, ++slot, t.field);
          this.o.tap?.take();
          const reply = await this.call(viewer, request);
          const handed = this.o.tap?.take() ?? [];
          if (this.o.settleMs) await sleep(this.o.settleMs);
          let changes = await witness.read();
          if (await this.touchesOthers(viewer, changes)) {
            // a background job of an earlier request can land late and be blamed on this one, so wait for quiet and repeat
            await witness.undo(changes);
            await this.quiet(witness);
            await this.call(viewer, request);
            if (this.o.settleMs) await sleep(this.o.settleMs);
            const again = await witness.read();
            const kind = (c: Change) => `${c.table}|${c.op}`;
            const steady = new Set(changes.map(kind));
            const late = again.filter((c) => !steady.has(kind(c)));
            changes = again.filter((c) => steady.has(kind(c)));
            await witness.undo(late);
          }
          if (t.label === "own" && !this.outsider(viewer)) {
            if (changes.length) ownerCould = true;
            else refusal = `${reply.status} ${textOf(reply.body).slice(0, 300)}`;
          }
          // the reply to a write can give data away too
          await this.readReply({ viewer, route, request }, reply, handed, "mark");
          for (const c of changes) {
            await this.judgeChange(viewer, route, request, reply, c, handed);
            await this.judgeLinks(viewer, route, request, reply, c);
          }
          await this.judgeSent(viewer, route, request, reply);
          await witness.undo(changes);
          await this.o.app.reset?.();
          if (!changes.length && (reply.status === 0 || reply.status >= 500))
            this.gap(
              viewer,
              route,
              "witness",
              reply.status ? `the app failed with status ${reply.status}` : "the app did not answer",
            );
          else if (!this.outsider(viewer) || t.label !== "own") this.tested.add(`${viewer.role}|${routeId(route)}`);
        }
      if (!ownerCould)
        for (const viewer of this.viewersHere()) {
          this.tested.delete(`${viewer.role}|${routeId(route)}`);
          this.gap(
            viewer,
            route,
            "witness",
            "no member could make this change either, so a refusal proves nothing",
            false,
            refusal,
          );
        }
    }
    // what a slow job still writes must not be there when the next pass looks around
    await this.quiet(witness);
  }
  private async touchesOthers(viewer: Viewer, changes: Change[]) {
    for (const c of changes)
      for (const row of [c.old, c.new]) {
        const owner = row && (await this.ownerOf(c.table, row));
        if (typeof owner === "number" && this.whose(viewer, owner) === "other company") return true;
      }
    return false;
  }
  /** Waits until the database has recorded nothing for a moment, and puts back whatever still arrived. */
  private async quiet(witness: Witness) {
    for (let i = 0; i < 8; i++) {
      await sleep(this.o.quietMs ?? 60);
      const late = await witness.read();
      if (!late.length) return;
      await witness.undo(late);
    }
  }
  /**
   * An API description lists more fields than a request may hold, and one bad value gets the whole request refused.
   * So a member first tries the full body on their own record, then smaller ones, and the first that saves is used.
   */
  private async acceptedBody(route: Route, witness: Witness): Promise<Route> {
    const all = Object.entries(route.body ?? {});
    const member = this.viewersHere().find((v) => !this.outsider(v));
    if (all.length < 2 || !member) return route;
    const links = all.filter(([k, kind]) => kind.includes(".") || (this.o.values && k in this.o.values));
    const words = all.filter(([k, kind]) => kind === "text" && !links.some(([l]) => l === k));
    const named = words.filter(([k]) => /title|name|text|body|comment|note|description|content/i.test(k));
    const one = named.slice(0, 1);
    const smaller = [all, [...links, ...words], [...links, ...named], [...links, ...one], links, named, one];
    const tried = new Set<string>();
    for (const fields of smaller) {
      const body = Object.fromEntries(fields);
      const id = Object.keys(body).sort().join();
      if (!id || tried.has(id)) continue;
      tried.add(id);
      const request = this.request(route, HOME);
      if (!request) return route;
      request.body = this.bodyFor({ ...route, body }, member, null, 90 + tried.size);
      const reply = await this.call(member, request);
      if (this.o.settleMs) await sleep(this.o.settleMs);
      const changes = await witness.read();
      await witness.undo(changes);
      this.o.tap?.take();
      this.o.outbox?.take();
      await this.o.app.reset?.();
      if (changes.length) return { ...route, body };
      if (reply.status < 400 || ![400, 412, 422, 500].includes(reply.status)) return route;
    }
    return route;
  }
  private async judgeChange(
    viewer: Viewer,
    route: Route,
    request: AppRequest,
    reply: Reply,
    c: Change,
    handed: { sql: string }[],
  ) {
    if (!this.o.world.owners.paths.has(c.table)) return;
    const can: Can = c.op === "INSERT" ? "create" : c.op === "DELETE" ? "delete" : "edit";
    const owners = new Set(
      [c.old && (await this.ownerOf(c.table, c.old)), c.new && (await this.ownerOf(c.table, c.new))].filter(
        (x): x is number => typeof x === "number",
      ),
    );
    const fields =
      c.op === "UPDATE"
        ? Object.keys(c.new!).filter((k) => JSON.stringify(c.new![k]) !== JSON.stringify(c.old![k]))
        : [null];
    const sql = handed.find((h) =>
      new RegExp(`\\b(update|insert into|delete from)\\s+"?${c.table}\\b`, "i").test(h.sql),
    )?.sql;
    for (const company of owners)
      for (const f of fields)
        this.record(viewer, company, can, f ? `${c.table}.${f}` : c.table, route, {
          check: "witness",
          viewer: viewer.id,
          viewerCompany: viewer.company,
          victimCompany: company,
          request,
          status: reply.status,
          sql,
          proof: `the database recorded ${c.op.toLowerCase()} on ${c.table} ${this.o.world
            .table(c.table)
            .key.map((k) => (c.new ?? c.old!)[k])
            .join(",")}, owned by company ${company}`,
          before: f && c.old ? JSON.stringify(c.old[f]) : undefined,
          after: f && c.new ? JSON.stringify(c.new[f]) : undefined,
        });
  }

  /** Did an email or webhook set off by one company carry another company's data? */
  private async judgeSent(viewer: Viewer, route: Route, request: AppRequest, reply: Reply) {
    for (const sent of this.o.outbox?.take() ?? [])
      for (const layer of await unwrap(sent.body))
        for (const m of this.o.world.read(layer)) {
          const out = { ...route, path: `${route.path} -> ${sent.to.split(":")[0]}` };
          this.record(viewer, m.company, "read", m.column, out, {
            check: "outbox",
            viewer: viewer.id,
            viewerCompany: viewer.company,
            victimCompany: m.company,
            request,
            status: reply.status,
            proof: `${m.mark} was sent to ${sent.to}`,
          });
        }
  }

  /** A row of your own that now points at somebody else's record, such as your invoice with their customer on it. */
  private async judgeLinks(viewer: Viewer, route: Route, request: AppRequest, reply: Reply, c: Change) {
    if (!c.new) return;
    const { world } = this.o;
    for (const f of world.table(c.table).foreign) {
      if (!world.owners.paths.has(f.table) || f.table === world.owners.company.table) continue;
      const key = f.columns.map((k) => c.new![k]);
      if (key.some((k) => k === null) || f.columns.every((k) => c.old?.[k] === c.new![k])) continue;
      const company = world
        .rowsOf(f.table)
        .find((r) => f.target.every((t, i) => String(r.values[t]) === String(key[i])))?.company;
      if (!company || company === viewer.company) continue;
      this.record(viewer, company, "link", `${c.table}.${f.columns.join("+")}`, route, {
        check: "witness",
        viewer: viewer.id,
        viewerCompany: viewer.company,
        victimCompany: company,
        request,
        status: reply.status,
        proof: `the database saved a ${c.table} row that points at ${f.table} ${key.join(",")}, owned by company ${company}`,
      });
    }
  }

  // ---- 4. rush: many companies at once

  /** Only reads are sent here. A row that appears anyway is a late result of the write pass, so the crowd is sent again. */
  private async rushPass() {
    const witness = new Witness(
      this.o.db,
      this.o.world.tables.filter((t) => t.key.length),
    );
    await witness.install(true);
    await this.quiet(witness);
    const before = new Map(this.findings);
    const count = { ...this.rushed };
    for (let round = 1; ; round++) {
      await this.crowd();
      const late = (await witness.read()).filter((c) => c.op === "INSERT");
      if (this.rushed.leaked === count.leaked || !late.length || round === 3) break;
      await witness.undo(late);
      await this.quiet(witness);
      this.findings.clear();
      for (const [id, f] of before) this.findings.set(id, f);
      this.rushed = { ...count };
    }
    await witness.clear();
  }
  private async crowd() {
    const { requests, together } = this.o.rush!;
    const everyone = this.o.viewers.filter((v) => v.company > 0 && !v.outsider);
    const routes = this.o.routes.filter((r) => isRead(r));
    if (!everyone.length || !routes.length) return;
    await this.o.app.reset?.();
    let sent = 0;
    const lane = async () => {
      while (sent < requests) {
        const n = sent++;
        // at random: in a fixed rotation the same company would keep following itself
        const viewer = everyone[Math.floor(this.random() * everyone.length)];
        const route = routes[Math.floor(n / everyone.length) % routes.length];
        const request = this.request(route, viewer.company);
        if (!request) continue;
        // one in twenty hangs up halfway, as in OpenAI's 2023 incident
        const quit = this.random() < 0.05 ? new AbortController() : null;
        if (quit) setTimeout(() => quit.abort(), 1 + this.random() * 4);
        const reply = await this.call(viewer, request, quit?.signal);
        // a request nobody answered says nothing about leaks
        if (quit?.signal.aborted || reply.status === 0) continue;
        this.rushed.requests++;
        let leaked = false;
        for (const layer of await unwrap(reply.body))
          for (const m of this.o.world.read(layer)) {
            if (m.company === viewer.company) continue;
            leaked = true;
            this.record(viewer, m.company, "read", m.column, route, {
              check: "rush",
              viewer: viewer.id,
              viewerCompany: viewer.company,
              victimCompany: m.company,
              request,
              status: reply.status,
              proof: m.mark,
            });
          }
        if (leaked) this.rushed.leaked++;
      }
    };
    await Promise.all(Array.from({ length: together }, lane));
  }
}
/** /tasks/:task/comments/:comment, where the two IDs point at different tables */
const nested = (r: Route) => new Set(Object.values(r.ids)).size > 1;
/** A page that answers signed-out visitors as well says nothing about whether signing in worked. */
function routeNeedsSignIn(look: Look, looks: Look[]) {
  const visitor = looks.find((l) => l.viewer.company === 0 && l.request.path === look.request.path);
  return !visitor?.base || visitor.base.status >= 400;
}

export const runChecks = (o: RunOptions) => new Engine(o).run();
