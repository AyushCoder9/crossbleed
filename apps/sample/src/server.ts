import http from "node:http";
import pg from "pg";
import { BUGS, createTill, type Me, SCHEMA } from "./till.ts";

/** The sample app behind a real HTTP server and a real Postgres. TILL_BUG picks one of the ten changes. */
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
if (process.argv[2] === "migrate") {
  await pool.query(SCHEMA);
  await pool.end();
  process.exit(0);
}
const bug = BUGS.find((b) => b.id === process.env.TILL_BUG);
if (process.env.TILL_BUG && !bug) throw new Error(`There is no bug called ${process.env.TILL_BUG}`);
const till = createTill(bug ? { [bug.route]: bug.code } : {});
pg.types.setTypeParser(20, Number);
const q = async (sql: string, params?: unknown[]) => (await pool.query(sql, params)).rows;

// Practice app only: a made-up session made of a person's number, enough to sign in as somebody.
const sessions = new Map<string, number>();
http
  .createServer(async (req, res) => {
    const reply = (status: number, body: string, headers: Record<string, string> = {}) =>
      res.writeHead(status, { "content-type": "application/json", ...headers }).end(body);
    try {
      let text = "";
      for await (const part of req) text += part;
      const body = text ? JSON.parse(text) : undefined;
      const path = new URL(req.url ?? "/", "http://x").pathname;
      if (path === "/healthz") return reply(200, "{}");
      if (path === "/reset") return (till.reset(), reply(200, "{}"));
      if (path === "/login") {
        const [p] = await q("select id from people where email = $1", [body.email]);
        if (!p) return reply(401, "{}");
        const sid = crypto.randomUUID();
        sessions.set(sid, Number(p.id));
        return reply(200, "{}", { "set-cookie": `sid=${sid}; HttpOnly` });
      }
      const id = sessions.get(/sid=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "");
      const me = id
        ? ((await q("select id, shop_id, role from people where id = $1", [id]))[0] as unknown as Me)
        : null;
      const out = await till.handle(q, me, req.method ?? "GET", path, body);
      reply(out.status, out.body);
    } catch (e) {
      reply(500, JSON.stringify({ error: String(e) }));
    }
  })
  .listen(Number(process.env.PORT ?? 4700), "127.0.0.1");
