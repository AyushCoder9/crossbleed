import "server-only";
import { attachDatabasePool } from "@vercel/functions";
import pg from "pg";

pg.types.setTypeParser(20, Number);
const url = process.env.APP_DATABASE_URL;
/** Signs in as crossbleed_app, which owns nothing and cannot bypass row security. */
export const pool = new pg.Pool({
  connectionString: (url ?? "postgres://unset").replace("sslmode=require", "sslmode=verify-full"),
  max: 5,
  idleTimeoutMillis: 5000,
  query_timeout: 10_000,
  keepAlive: true,
  connectionTimeoutMillis: 8000,
});
pool.on("error", () => {});
// A paused function wakes up with dead connections. This keeps it awake until the idle ones are closed.
attachDatabasePool(pool);
export const cloudReady = Boolean(url && process.env.BETTER_AUTH_SECRET);

export type Tx = <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;
async function scoped<T>(
  setting: "app.org" | "app.public_project",
  id: string,
  use: (q: Tx) => Promise<T>,
): Promise<T> {
  const c = await pool.connect();
  let broken: Error | undefined;
  try {
    await c.query("begin");
    await c.query("select set_config($1, $2, true)", [setting, id]); // true: ends with this transaction
    const out = await use(async (sql, params) => (await c.query(sql, params)).rows as never);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch((x) => {
      broken = x;
    });
    throw e;
  } finally {
    c.release(broken);
  }
}
/** Everything inside can see one team's rows and nobody else's. */
export const asTeam = <T>(org: string, use: (q: Tx) => Promise<T>) => scoped("app.org", org, use);
/** Read-only view of one project its team chose to publish. */
export const asVisitor = <T>(project: string, use: (q: Tx) => Promise<T>) => scoped("app.public_project", project, use);
/** Only for the app.* functions that answer before a team is known. */
export const ask = async <T>(sql: string, params: unknown[]): Promise<T[]> =>
  (await pool.query(sql, params)).rows as T[];
