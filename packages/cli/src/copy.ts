import { ident, type Ownership, type Table } from "@crossbleed/core";
import pg from "pg";

/** Table name -> rows of the customer whose shape should be copied. */
export type Shapes = Map<string, Record<string, unknown>[]>;

/**
 * Reads one test customer from a database the team already has, so planted customers look like one the app accepts.
 * The connection is read-only. Which columns are copied and which are replaced is decided in core's World.
 */
export async function readShapes(
  url: string,
  company: string,
  tables: Table[],
  owners: Ownership,
  limit: number,
): Promise<{ shapes: Shapes; problems: string[] }> {
  const db = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 8000,
    options: "-c default_transaction_read_only=on -c statement_timeout=15000",
  });
  const shapes: Shapes = new Map();
  const problems: string[] = [];
  await db.connect();
  try {
    for (const t of tables) {
      const path = owners.paths.get(t.name);
      if (!path) continue;
      const joins = path.map(
        (s, i) =>
          `join ${ident(s.to)} t${i + 1} on ${s.columns.map((c, k) => `t${i}.${ident(c)} = t${i + 1}.${ident(s.target[k])}`).join(" and ")}`,
      );
      const order = t.key.length ? `order by ${t.key.map((k) => `t0.${ident(k)}`).join(", ")}` : "";
      try {
        const { rows } = await db.query(
          `select t0.* from ${ident(t.name)} t0 ${joins.join(" ")} where t${path.length}.${ident(owners.company.column)}::text = $1 ${order} limit ${limit}`,
          [company],
        );
        if (rows.length) shapes.set(t.name, rows);
      } catch (e) {
        problems.push(`${t.name}: ${(e as Error).message}`);
      }
    }
  } finally {
    await db.end().catch(() => {});
  }
  return { shapes, problems };
}
