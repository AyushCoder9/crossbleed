import { ident, type Table } from "./schema.ts";
import type { Db } from "./types.ts";

export interface Change {
  n: number;
  table: string;
  op: "INSERT" | "UPDATE" | "DELETE";
  old: Record<string, unknown> | null;
  new: Record<string, unknown> | null;
}

/** A trigger on every table writes down each change, so the verdict comes from the database and not from the reply. */
export class Witness {
  private seen = 0;
  constructor(
    private readonly db: Db,
    private readonly tables: Table[],
  ) {}
  /** Starts with an empty log, unless rows that are already in it still matter. */
  async install(keep = false) {
    await this.db.query("create schema if not exists crossbleed");
    await this.db.query(
      "create table if not exists crossbleed.changes (n bigserial primary key, tbl text, op text, old jsonb, new jsonb)",
    );
    await this.db.query(`create or replace function crossbleed.log_change() returns trigger language plpgsql security definer as $$
      begin if current_setting('crossbleed.undo', true) = '1' then return null; end if;
      insert into crossbleed.changes (tbl, op, old, new) values (tg_argv[0], tg_op, case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end); return null; end $$`);
    for (const t of this.tables)
      await this.db.query(
        `create or replace trigger crossbleed_witness after insert or update or delete on ${ident(t.name)} for each row execute function crossbleed.log_change('${t.name.replaceAll("'", "''")}')`,
      );
    if (!keep) await this.db.query("delete from crossbleed.changes");
  }
  /** Forgets what was read, and only that. A slow job may have written more in the meantime. */
  async clear() {
    await this.db.query("delete from crossbleed.changes where n <= $1", [this.seen]);
  }
  async read(): Promise<Change[]> {
    const { rows } = await this.db.query<{
      n: string;
      tbl: string;
      op: Change["op"];
      old: Change["old"];
      new: Change["new"];
    }>("select n, tbl, op, old, new from crossbleed.changes order by n");
    this.seen = Math.max(this.seen, ...rows.map((r) => Number(r.n)));
    return rows.map((r) => ({ n: Number(r.n), table: r.tbl, op: r.op, old: r.old, new: r.new }));
  }
  /** Puts the rows back, newest change first. A cascade logs children after their parent, so whatever fails is tried again once the rest is back. */
  async undo(changes: Change[]) {
    let left = [...changes].reverse();
    while (left.length) {
      const failed: Change[] = [];
      let why: unknown;
      for (const c of left) {
        try {
          await this.undoOne(c);
        } catch (e) {
          failed.push(c);
          why = e;
        }
      }
      if (failed.length === left.length) throw why;
      left = failed;
    }
    await this.clear();
  }
  private async undoOne(c: Change) {
    const t = this.tables.find((x) => x.name === c.table);
    if (!t?.key.length) return;
    const name = ident(t.name);
    const row = c.new ?? c.old!;
    const where = t.key.map((k, i) => `x.${ident(k)}::text = $${i + 1}`).join(" and ");
    const key = t.key.map((k) => String(row[k]));
    const plain = t.columns.filter((col) => !col.generated).map((col) => ident(col.name));
    const from = `jsonb_populate_record(null::${name}, $${key.length + 1}::jsonb) as p`;
    // tells the trigger that this one is ours, until the statement ends
    const ours = "(select set_config('crossbleed.undo', '1', true)) is not null";
    if (c.op === "INSERT") await this.db.query(`delete from ${name} as x where ${where} and ${ours}`, key);
    if (c.op === "UPDATE")
      await this.db.query(
        `update ${name} as x set ${plain.map((p) => `${p} = p.${p}`).join(", ")} from ${from} where ${where} and ${ours}`,
        [...key, JSON.stringify(c.old)],
      );
    if (c.op === "DELETE")
      await this.db.query(
        `insert into ${name} overriding system value select p.* from jsonb_populate_record(null::${name}, $1::jsonb) as p where ${ours}`,
        [JSON.stringify(c.old)],
      );
  }
}
