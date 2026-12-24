import type { Db } from "./types.ts";

export interface Column {
  name: string;
  type: string;
  base: string;
  notNull: boolean;
  hasDefault: boolean;
  /** The default as SQL, such as `'light'::text` */
  defaultText: string | null;
  generated: boolean;
  maxLength: number | null;
  precision: number | null;
  scale: number | null;
  choices: string[] | null;
}
export interface ForeignKey {
  columns: string[];
  table: string;
  target: string[];
}
export interface Table {
  /** "name", or "schema.name" outside public */
  name: string;
  columns: Column[];
  key: string[];
  foreign: ForeignKey[];
  unique: string[][];
}
export interface Step {
  from: string;
  columns: string[];
  to: string;
  target: string[];
}
export interface Ownership {
  company: { table: string; column: string };
  /** table -> the foreign keys that lead to its company. An empty list is the company table itself. */
  paths: Map<string, Step[]>;
  /** Tables with no route to a company that nobody has ruled on yet. */
  unknown: string[];
  shared: string[];
}

export const ident = (name: string) =>
  name
    .split(".")
    .map((p) => `"${p.replaceAll('"', '""')}"`)
    .join(".");

export async function readSchema(db: Db): Promise<Table[]> {
  const columns = await db.query<Record<string, never>>(`
    select n.nspname as schema, c.relname as "table", a.attname as name, format_type(a.atttypid, a.atttypmod) as type,
      coalesce(case when t.typtype = 'd' then bt.typname end, t.typname) as base, a.attnotnull or (t.typtype = 'd' and t.typnotnull) as not_null,
      a.atthasdef or a.attidentity <> '' as has_default, a.attgenerated <> '' or a.attidentity = 'a' as generated,
      (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d where d.adrelid = a.attrelid and d.adnum = a.attnum) as default_text,
      case when a.atttypmod > 4 and t.typname in ('varchar', 'bpchar') then a.atttypmod - 4 end as max_length,
      case when a.atttypmod > 4 and t.typname = 'numeric' then ((a.atttypmod - 4) >> 16) & 65535 end as precision,
      case when a.atttypmod > 4 and t.typname = 'numeric' then (a.atttypmod - 4) & 2047 end as scale,
      (select array_agg(e.enumlabel::text order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid) as choices
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      join pg_type t on t.oid = a.atttypid left join pg_type bt on bt.oid = t.typbasetype
    where c.relkind in ('r', 'p') and not c.relispartition and a.attnum > 0 and not a.attisdropped
      and n.nspname !~ '^pg_' and n.nspname not in ('information_schema', 'crossbleed')
    order by n.nspname, c.relname, a.attnum`);
  const constraints = await db.query<Record<string, never>>(`
    select n.nspname as schema, c.relname as "table", k.contype as kind, pg_get_constraintdef(k.oid) as def, fn.nspname as fschema, f.relname as ftable,
      (select array_agg(a.attname::text order by o.i) from unnest(k.conkey) with ordinality o(num, i) join pg_attribute a on a.attrelid = k.conrelid and a.attnum = o.num) as columns,
      (select array_agg(a.attname::text order by o.i) from unnest(k.confkey) with ordinality o(num, i) join pg_attribute a on a.attrelid = k.confrelid and a.attnum = o.num) as target
    from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
      left join pg_class f on f.oid = k.confrelid left join pg_namespace fn on fn.oid = f.relnamespace
    where k.contype in ('p', 'f', 'u', 'c') and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'`);
  const indexes = await db.query<Record<string, never>>(`
    select n.nspname as schema, c.relname as "table", i.indpred is null and not 0 = any(i.indkey::int2[]) as whole,
      (select array_agg(a.attname::text) from unnest(i.indkey::int2[]) k join pg_attribute a on a.attrelid = c.oid and a.attnum = k) as columns
    from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace
    where i.indisunique and not i.indisprimary and n.nspname !~ '^pg_'`);
  const full = (schema: string, table: string) => (schema === "public" ? table : `${schema}.${table}`);
  const tables = new Map<string, Table>();
  for (const r of columns.rows as unknown as (Record<string, string & number & boolean> & {
    choices: string[] | null;
  })[]) {
    const name = full(r.schema, r.table);
    let t = tables.get(name);
    if (!t) tables.set(name, (t = { name, columns: [], key: [], foreign: [], unique: [] }));
    t.columns.push({
      name: r.name,
      type: r.type,
      base: r.base,
      notNull: r.not_null,
      hasDefault: r.has_default,
      defaultText: (r as Record<string, unknown>).default_text as string | null,
      generated: r.generated,
      maxLength: r.max_length,
      precision: r.precision,
      scale: r.scale,
      choices: r.choices,
    });
  }
  for (const r of constraints.rows as unknown as {
    schema: string;
    table: string;
    kind: string;
    def: string;
    fschema: string;
    ftable: string;
    columns: string[];
    target: string[];
  }[]) {
    const t = tables.get(full(r.schema, r.table));
    if (!t) continue;
    if (r.kind === "p") t.key = r.columns;
    if (r.kind === "u") t.unique.push(r.columns);
    if (r.kind === "f") t.foreign.push({ columns: r.columns, table: full(r.fschema, r.ftable), target: r.target });
    if (r.kind === "c" && r.columns?.length === 1) {
      // status text check (status in ('open', 'paid'))
      const c = t.columns.find((x) => x.name === r.columns[0]);
      const allowed = [...r.def.matchAll(/'((?:[^']|'')*)'::/g)].map((m) => m[1].replaceAll("''", "'"));
      if (c && !c.choices && allowed.length && /= ANY|= '/.test(r.def)) c.choices = allowed;
    }
  }
  for (const r of indexes.rows as unknown as {
    schema: string;
    table: string;
    whole: boolean;
    columns: string[] | null;
  }[]) {
    const t = tables.get(full(r.schema, r.table));
    if (!t || !r.columns) continue;
    t.unique.push(r.columns);
    // without a primary key, a unique index over required columns tells rows apart just as well
    if (!t.key.length && r.whole && r.columns.every((c) => t.columns.find((x) => x.name === c)?.notNull))
      t.key = r.columns;
  }
  return [...tables.values()];
}

/** Some apps declare no foreign keys. A column called project_id then still points at projects. */
export function inferLinks(tables: Table[], person: string | null, declared: Record<string, string> = {}): string[] {
  const found: string[] = [];
  const bare = (n: string) => n.split(".").at(-1)!.toLowerCase().replace(/_/g, "");
  const single = (n: string) =>
    bare(n)
      .replace(/ies$/, "y")
      .replace(/([^s])s$/, "$1");
  for (const t of tables)
    for (const c of t.columns) {
      const name = `${t.name}.${c.name}`;
      const said = declared[name];
      if (said === "none") {
        t.foreign = t.foreign.filter((f) => !f.columns.includes(c.name));
        continue;
      }
      if (t.foreign.some((f) => f.columns.includes(c.name))) continue;
      let target: Table | undefined;
      let column = "";
      if (said) {
        const dot = said.lastIndexOf(".");
        target = tables.find((x) => x.name === said.slice(0, dot));
        column = said.slice(dot + 1);
        if (!target) throw new Error(`links: ${name} points at ${said}, and there is no such table.`);
      } else {
        const stem = /^(.+?)_?id$/i.exec(c.name)?.[1]?.toLowerCase().replace(/_/g, "");
        if (!stem || (t.key.length === 1 && t.key[0] === c.name)) continue;
        target = tables.find((x) => single(x.name) === stem);
        if (
          !target &&
          person &&
          /^(owner|author|creator|createdby|updatedby|sharedby|assignee|assignedto|sender|recipient|notifiable|user|member)$/.test(
            stem,
          )
        )
          target = tables.find((x) => x.name === person);
        target ??= tables.find(
          (x) => stem.length > single(x.name).length && single(x.name).length > 3 && stem.endsWith(single(x.name)),
        );
        column = target?.key.length === 1 ? target.key[0] : "";
        if (!target || !column || target.columns.find((x) => x.name === column)?.base !== c.base) continue;
      }
      t.foreign.push({ columns: [c.name], table: target.name, target: [column] });
      found.push(`${name} -> ${target.name}.${column}`);
    }
  return found;
}

/** A table with no key at all, such as one that only joins two others: its required links tell its rows apart. */
export function keysFromLinks(tables: Table[]) {
  for (const t of tables) {
    if (t.key.length) continue;
    const linked = [...new Set(t.foreign.flatMap((f) => f.columns))];
    if (linked.length && linked.every((c) => t.columns.find((x) => x.name === c)?.notNull)) t.key = linked;
  }
}

const COMPANY_NAMES =
  /^(org|organi[sz]ation|team|tenant|company|companie|workspace|account|shop|store|merchant|business|client|customer_account|group)s?$/i;

/** The table that stands for a company: the likeliest name with the most other tables pointing towards it. */
export function guessCompany(tables: Table[]): { table: string; column: string } | null {
  let best: { table: string; column: string } | null = null;
  let score = 0;
  for (const t of tables) {
    if (!COMPANY_NAMES.test(t.name.split(".").at(-1)!) || t.key.length !== 1) continue;
    const s = [...ownersOf(tables, t.name).keys()].length;
    if (s > score) [best, score] = [{ table: t.name, column: t.key[0] }, s];
  }
  return best;
}

/** Shortest chain of foreign keys from every table to the company table. Required links beat optional ones. */
function ownersOf(tables: Table[], company: string, people?: string): Map<string, Step[]> {
  const paths = new Map<string, Step[]>([[company, []]]);
  if (people) paths.set(people, []);
  for (const optional of [false, true]) {
    let grew = true;
    while (grew) {
      grew = false;
      const found: [string, Step[]][] = [];
      for (const t of tables) {
        if (paths.has(t.name)) continue;
        let best: Step[] | null = null;
        for (const f of t.foreign) {
          const rest = paths.get(f.table);
          if (!rest || f.table === t.name) continue;
          const loose = f.columns.some((c) => !t.columns.find((x) => x.name === c)?.notNull);
          if (loose && !optional) continue;
          if (!best || rest.length + 1 < best.length)
            best = [{ from: t.name, columns: f.columns, to: f.table, target: f.target }, ...rest];
        }
        if (best) found.push([t.name, best]);
      }
      for (const [name, path] of found) {
        paths.set(name, path);
        grew = true;
      }
    }
  }
  return paths;
}

export function findOwners(
  tables: Table[],
  company: { table: string; column: string },
  shared: string[] = [],
  person?: string,
): Ownership {
  if (!tables.some((t) => t.name === company.table)) throw new Error(`There is no table called ${company.table}.`);
  let paths = ownersOf(tables, company.table);
  // people who can join several companies have no link of their own; each planted person then belongs to the company they were made for
  if (person && !paths.has(person)) paths = ownersOf(tables, company.table, person);
  for (const s of shared) paths.delete(s);
  return {
    company,
    paths,
    shared,
    unknown: tables.map((t) => t.name).filter((n) => !paths.has(n) && !shared.includes(n)),
  };
}

/** Parents before children. Loops are broken at an optional link where there is one. */
export function insertOrder(tables: Table[]): Table[] {
  const left = new Map(tables.map((t) => [t.name, t]));
  const done: Table[] = [];
  const waits = (t: Table, strict: boolean) =>
    t.foreign.some(
      (f) =>
        f.table !== t.name &&
        left.has(f.table) &&
        (strict || f.columns.every((c) => t.columns.find((x) => x.name === c)?.notNull)),
    );
  while (left.size) {
    const next =
      [...left.values()].find((t) => !waits(t, true)) ??
      [...left.values()].find((t) => !waits(t, false)) ??
      [...left.values()][0];
    left.delete(next.name);
    done.push(next);
  }
  return done;
}
