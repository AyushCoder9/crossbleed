import { encodeAmount, encodeMark, type Key, keyFrom, MAX_AMOUNT_OWNERS, type MarkHit, scanMarks } from "./marks.ts";
import { type Column, ident, insertOrder, type Ownership, type Table } from "./schema.ts";
import type { Db } from "./types.ts";

/** A mark's 14-bit "person" holds the company, the row and which of the two worlds the value was drawn for. */
export const packPerson = (company: number, slot: number, world: number) =>
  (company << 8) | (world << 7) | (slot & 127);
export const unpackPerson = (person: number) => ({
  company: person >> 8,
  world: (person >> 7) & 1,
  slot: person & 127,
});

export interface PlantedRow {
  table: string;
  company: number;
  slot: number;
  key: unknown[];
  /** column -> its value in the first and second world. Only columns that can be redrawn. */
  worlds: Record<string, [unknown, unknown]>;
  values: Record<string, unknown>;
}
export interface MarkOwner {
  company: number;
  column: string;
  mark: string;
}

export interface PlantOptions {
  companies: number;
  rows?: number;
  project?: string;
  /** "users.password_hash" -> a value to use as it is. A list is dealt out row by row: ["owner", "staff"]. */
  fixed?: Record<string, unknown>;
  /** Tables to leave empty. */
  skip?: string[];
  /** Rows of a real test customer. Planted rows take their shape: states, switches and what is empty, never their text. */
  like?: Map<string, Record<string, unknown>[]>;
  /** "orders.channel": columns whose text is copied from that customer as it is. */
  keep?: string[];
}

const hash = (...parts: (string | number)[]) => {
  let h = 2166136261;
  for (const c of parts.join("\u0001")) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
};
const digits = (n: number, ...seed: (string | number)[]) =>
  Array.from({ length: n }, (_, i) => hash(...seed, i) % 10).join("");
/** Test-range card number with a valid check digit. It belongs to nobody. */
const testCard = (...seed: (string | number)[]) => {
  const body = `411111${digits(9, ...seed)}`;
  let sum = 0;
  [...body].reverse().forEach((d, i) => {
    const x = Number(d) * (i % 2 ? 1 : 2);
    sum += x > 9 ? x - 9 : x;
  });
  return body + String((10 - (sum % 10)) % 10);
};
const uuid = (...seed: (string | number)[]) => {
  const h = Array.from({ length: 4 }, (_, i) =>
    hash(...seed, i)
      .toString(16)
      .padStart(8, "0"),
  ).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

const AMOUNT = /amount|total|price|balance|cost|paid|due|fee|salary|revenue|cents|paise/i;
const ENDED = /delet|archiv|revok|cancel|ban(ned)?_|suspend|disabl|expire|locked|closed_at/i;
/** Switches that would turn a planted account into an administrator or a closed one. */
const OFF = /admin|super|root|staff_only|disable|archiv|delet|lock|bann?ed|suspend|expired|bot$/i;
const CODE =
  /^(status|state|kind|type|mode|flags?|permissions?|role|level)$|_(status|state|kind|type|mode|flags?|permission)$/i;
const TEXTUAL = new Set(["text", "varchar", "bpchar", "citext", "name"]);
const WHOLE: Record<string, number> = { int2: 30_000, int4: 2_000_000_000, int8: 2 ** 52 };

/** Everything that was planted, and who each value belongs to. */
export class World {
  readonly key: Key;
  readonly rows: PlantedRow[] = [];
  readonly columns: string[] = [];
  /** Tables whose rows the database refused, and why. */
  readonly problems = new Map<string, string>();
  private readonly issued = new Map<string, MarkOwner>();
  private readonly amounts = new Map<number, MarkOwner>();
  private readonly byKey = new Map<string, PlantedRow>();
  private extras: { table: string; key: unknown[] }[] = [];
  private current = "";

  constructor(
    readonly tables: Table[],
    readonly owners: Ownership,
    readonly options: PlantOptions,
  ) {
    this.key = keyFrom(options.project ?? "crossbleed");
    for (const t of tables) for (const c of t.columns) this.columns.push(`${t.name}.${c.name}`);
  }

  table(name: string): Table {
    const t = this.tables.find((x) => x.name === name);
    if (!t) throw new Error(`There is no table called ${name}.`);
    return t;
  }
  rowsOf(table: string, company?: number) {
    return this.rows.filter((r) => r.table === table && (company === undefined || r.company === company));
  }
  companyOfKey(table: string, key: unknown[]): number | undefined {
    return this.byKey.get(`${table}:${key.map(String).join(",")}`)?.company;
  }

  /** Marks in a piece of text that this world really issued. */
  read(text: string | Uint8Array): (MarkOwner & { at: number })[] {
    const found: (MarkOwner & { at: number })[] = [];
    const textual = typeof text === "string" ? text : null;
    for (const hit of scanMarks(text, this.key)) {
      const owner = this.owner(hit);
      if (owner) found.push({ ...owner, at: hit.at });
    }
    if (textual)
      for (const m of textual.matchAll(/(?<![\w.])\d{8,10}(?:\.0+)?(?![\w.])/g)) {
        const owner = this.amounts.get(Number(m[0]));
        if (owner) found.push({ ...owner, at: m.index });
      }
    return found;
  }
  private owner(hit: MarkHit): MarkOwner | undefined {
    return this.issued.get(`${hit.person}:${hit.column}`);
  }
  /** A new mark for a request body, so an edit can be traced as well. */
  fresh(company: number, slot: number) {
    return encodeMark(packPerson(company, slot, 0), 65535, this.key);
  }

  private mark(company: number, slot: number, world: number, column: string) {
    const index = this.columns.indexOf(column);
    const person = packPerson(company, slot, world);
    const mark = encodeMark(person, index, this.key);
    this.issued.set(`${person}:${index}`, { company, column, mark });
    return mark;
  }

  private value(t: Table, c: Column, company: number, slot: number, world: number): unknown {
    const name = `${t.name}.${c.name}`;
    const seed = [name, company, slot, world] as const;
    const unique = t.unique.some((u) => u.includes(c.name)) || t.key.includes(c.name);
    const array = c.base.startsWith("_");
    const base = array ? c.base.slice(1) : c.base;
    if (c.choices?.length) return c.choices[slot % c.choices.length];
    if (TEXTUAL.has(base)) {
      const room = c.maxLength ?? 1000;
      let v: string;
      if (/phone|mobile/i.test(c.name)) v = `+9199${digits(8, ...seed)}`;
      else if (/card|pan$|account_number/i.test(c.name)) v = testCard(...seed);
      else if (/^(currency|currency_code)$/i.test(c.name)) v = "INR";
      else if (/^(country|country_code)$/i.test(c.name)) v = "IN";
      else if (/^(locale|lang|language)$/i.test(c.name)) v = "en";
      else if (/(time_?zone|^tz)$/i.test(c.name)) v = "Asia/Kolkata";
      else if (room < 12) v = company ? digits(room, ...seed) : "x";
      else {
        v = company ? this.mark(company, slot, world, name) : `shared ${slot + 1}`;
        if (/email/i.test(c.name) && room >= 24) v = `${v.replace(" ", "")}@example.com`;
        else if (/url|website|link|avatar|image/i.test(c.name) && room >= 40)
          v = `https://example.com/${v.replace(" ", "")}`;
      }
      return array ? [v.slice(0, room)] : v.slice(0, room);
    }
    if (base in WHOLE || base === "numeric" || base === "float8" || base === "float4" || base === "money") {
      const room = base === "numeric" && c.precision ? 10 ** (c.precision - (c.scale ?? 0)) : (WHOLE[base] ?? 1e15);
      if (AMOUNT.test(c.name) && company >= 1 && company <= MAX_AMOUNT_OWNERS && room > 2e8) {
        const v = encodeAmount(company, slot + world * 3);
        this.amounts.set(v, { company, column: name, mark: String(v) });
        return v;
      }
      if (CODE.test(c.name)) return 0;
      const small = unique ? company * 1000 + slot * 2 + world : 1 + (hash(...seed) % 900);
      return array ? [small] : Math.min(small, room - 1);
    }
    if (base === "bool" && OFF.test(c.name)) return false;
    if (base === "bool") return (hash(name, company, slot) + world) % 2 === 0;
    if (base === "uuid") return array ? [uuid(...seed)] : uuid(...seed);
    if (base === "json" || base === "jsonb")
      return JSON.stringify({ note: company ? this.mark(company, slot, world, name) : "shared" });
    if (base === "bytea") return new TextEncoder().encode(company ? this.mark(company, slot, world, name) : "shared");
    if (base === "date") return `2026-0${1 + (hash(...seed) % 9)}-${10 + (hash(...seed, "d") % 18)}`;
    if ((base === "timestamptz" || base === "timestamp") && /expir|valid_until/i.test(c.name))
      return "2099-01-01T00:00:00Z";
    if (base === "timestamptz" || base === "timestamp")
      return `2026-0${1 + (hash(...seed) % 9)}-${10 + (hash(...seed, "d") % 18)}T0${hash(...seed, "h") % 10}:15:00Z`;
    if (base === "time" || base === "timetz") return "09:15:00";
    if (base === "interval") return "1 day";
    if (base === "inet" || base === "cidr") return `192.0.2.${1 + (hash(...seed) % 250)}`;
    if (base === "macaddr") return "02:00:00:00:00:01";
    if (base === "tsvector") return company ? this.mark(company, slot, world, name) : "shared";
    if (base === "point") return "(1,1)";
    if (!c.notNull || c.hasDefault) return null;
    throw new Error(`Crossbleed cannot fill ${name} (${c.type}) yet. Give it a value under "fixed".`);
  }

  /** Fills every table for every company. Tables that belong to nobody get neutral rows first. */
  async plant(db: Db) {
    const count = this.options.rows ?? 3;
    const fixed = this.options.fixed ?? {};
    for (const t of insertOrder(this.tables)) {
      const path = this.owners.paths.get(t.name);
      if ((!path && this.owners.unknown.includes(t.name)) || this.options.skip?.includes(t.name)) continue;
      const companies = path ? Array.from({ length: this.options.companies }, (_, i) => i + 1) : [0];
      const each = t.name === this.owners.company.table ? 1 : count;
      for (const company of companies)
        for (let slot = 0; slot < each; slot++) {
          const row = await this.insert(db, t, company, slot, fixed).catch((e: Error) => {
            this.problems.set(t.name, e.message);
            return null;
          });
          if (!row) continue;
          this.rows.push(row);
          this.byKey.set(`${t.name}:${row.key.map(String).join(",")}`, row);
        }
    }
    this.current = "";
    return this;
  }

  private async insert(
    db: Db,
    t: Table,
    company: number,
    slot: number,
    fixed: Record<string, unknown>,
  ): Promise<PlantedRow | null> {
    const values: Record<string, unknown> = {};
    const worlds: Record<string, [unknown, unknown]> = {};
    const linked = new Set<string>();
    for (const f of t.foreign) {
      const cols = f.columns.filter((c) => !linked.has(c));
      for (const c of f.columns) linked.add(c);
      const own = this.owners.paths.has(f.table);
      const parents = this.rowsOf(f.table, own ? company : 0);
      const parent = parents[slot % Math.max(1, parents.length)];
      const optional = f.columns.every((c) => !t.columns.find((x) => x.name === c)?.notNull);
      if (!parent) {
        if (optional || f.table === t.name) continue;
        return null;
      }
      for (const c of cols) values[c] = parent.values[f.target[f.columns.indexOf(c)]];
    }
    for (const c of t.columns) {
      const name = `${t.name}.${c.name}`;
      if (c.generated || linked.has(c.name)) continue;
      if (name in fixed) {
        const v = fixed[name];
        values[c.name] = Array.isArray(v) ? v[slot % v.length] : v;
        continue;
      }
      const isKey = t.key.includes(c.name);
      // a default such as 'light' is a setting the app relies on; an empty one is ours to fill
      const plain =
        c.choices === null &&
        !(isKey && c.hasDefault) &&
        (!c.defaultText || /^''/.test(c.defaultText) || AMOUNT.test(c.name));
      const wanted = !c.hasDefault || (plain && (TEXTUAL.has(c.base) || AMOUNT.test(c.name)) && !isKey);
      if (!wanted) continue;
      if (!c.notNull && ENDED.test(c.name)) continue;
      const a = this.value(t, c, company, slot, 0);
      values[c.name] = a;
      if (isKey || c.choices || company === 0) continue;
      const b = this.value(t, c, company, slot, 1);
      if (b !== a) worlds[c.name] = [a, b];
    }
    this.takeShape(t, slot, linked, fixed, values, worlds);
    const names = Object.keys(values);
    const { rows } = await db.query(
      names.length
        ? `insert into ${ident(t.name)} (${names.map(ident).join(", ")}) values (${names.map((_, i) => `$${i + 1}`).join(", ")}) on conflict do nothing returning *`
        : `insert into ${ident(t.name)} default values returning *`,
      names.map((n) => values[n]),
    );
    const saved = rows[0] as Record<string, unknown> | undefined;
    if (!saved) return null;
    return { table: t.name, company, slot, key: t.key.map((k) => saved[k]), worlds, values: { ...saved, ...values } };
  }

  /** Copies what makes a row acceptable to the app, and nothing that could name a person. */
  private takeShape(
    t: Table,
    slot: number,
    linked: Set<string>,
    fixed: Record<string, unknown>,
    values: Record<string, unknown>,
    worlds: Record<string, [unknown, unknown]>,
  ) {
    const rows = this.options.like?.get(t.name);
    if (!rows?.length) return;
    const from = rows[slot % rows.length];
    for (const c of t.columns) {
      const name = `${t.name}.${c.name}`;
      if (c.generated || t.key.includes(c.name) || name in fixed || !(c.name in from)) continue;
      const v = from[c.name];
      const none = v === null || Number(v) === 0; // many apps write 0 for "no such record"
      const simple = typeof v === "number" || (typeof v === "string" && /^[\w.-]{1,32}$/.test(v));
      const settled = linked.has(c.name)
        ? none
        : v === null ||
          this.options.keep?.includes(name) ||
          c.choices !== null ||
          c.base === "bool" ||
          (c.base in WHOLE && Number(v) === 0) ||
          (CODE.test(c.name) && simple && !t.unique.some((u) => u.includes(c.name)));
      if (!settled || (v === null && c.notNull)) continue;
      values[c.name] = v !== null && /^jsonb?$/.test(c.base) ? JSON.stringify(v) : v;
      delete worlds[c.name];
    }
  }

  /** What can be redrawn: one entry per other company and column, plus "one more row". */
  causes(except: number): Cause[] {
    const found = new Map<string, Cause>();
    for (const r of this.rows) {
      if (!r.company || r.company === except || !r.key.length) continue;
      for (const c of Object.keys(r.worlds))
        found.set(`${r.company}|${r.table}|${c}`, { company: r.company, table: r.table, column: c });
      if (r.table !== this.owners.company.table && r.slot === 0)
        found.set(`${r.company}|${r.table}|+`, { company: r.company, table: r.table, column: null });
    }
    return [...found.values()];
  }

  /** Puts exactly these causes in their second state and everything else in its first. */
  async show(db: Db, causes: Cause[]) {
    const id = (c: Cause) => `${c.company}|${c.table}|${c.column ?? "+"}`;
    const wanted = new Set(causes.map(id));
    const signature = [...wanted].sort().join();
    if (signature === this.current) return;
    for (const e of this.extras.reverse())
      await db.query(`delete from ${ident(e.table)} where ${this.where(e.table)}`, e.key);
    this.extras = [];
    for (const t of this.tables) {
      const rows = this.rowsOf(t.name).filter((r) => r.company && r.key.length && Object.keys(r.worlds).length);
      if (!rows.length) continue;
      for (const c of Object.keys(rows[0].worlds)) {
        const col = t.columns.find((x) => x.name === c)!;
        const args: unknown[] = [];
        const list = rows.map((r) => {
          const v = r.worlds[c]?.[wanted.has(`${r.company}|${t.name}|${c}`) ? 1 : 0] ?? null;
          args.push(...r.key, v);
          const from = args.length - r.key.length;
          return `(${r.key.map((_, i) => `$${from + i}::${t.columns.find((x) => x.name === t.key[i])!.type}`).join(", ")}, $${args.length}::${col.type})`;
        });
        await db.query(
          `update ${ident(t.name)} as x set ${ident(c)} = v.val from (values ${list.join(", ")}) as v(${t.key.map((_, i) => `k${i}`).join(", ")}, val) where ${t.key.map((k, i) => `x.${ident(k)} = v.k${i}`).join(" and ")} and x.${ident(c)}::text is distinct from v.val::text`,
          args,
        );
      }
    }
    for (const c of causes) {
      if (c.column !== null) continue;
      const row = await this.insert(db, this.table(c.table), c.company, 100, this.options.fixed ?? {}).catch(
        () => null,
      );
      if (row) this.extras.push({ table: c.table, key: row.key });
    }
    this.current = signature;
  }
  private where(table: string) {
    return this.table(table)
      .key.map((k, i) => `${ident(k)} = $${i + 1}`)
      .join(" and ");
  }
}
export interface Cause {
  company: number;
  table: string;
  /** null means "one more row" */
  column: string | null;
}
