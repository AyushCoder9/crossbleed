import http from "node:http";
import pg from "pg";
import { BUGS, createTill, type Me, SCHEMA } from "./till.ts";

/** The sample app behind a real HTTP server and a real Postgres. TILL_BUG picks one of the ten changes. */
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
pool.on("error", () => {});
if (process.argv[2] === "migrate") {
  await pool.query(SCHEMA);
  await pool.end();
  process.exit(0);
}
const bug = BUGS.find((b) => b.id === process.env.TILL_BUG);
if (process.env.TILL_BUG && !bug) throw new Error(`There is no bug called ${process.env.TILL_BUG}`);
const till = createTill(bug ? { [bug.route]: bug.code } : {});
pg.types.setTypeParser(20, Number);
// two ways to break halfway, for the tests of the checker
const stopAfter = Number(process.env.TILL_STOP_AFTER || Number.POSITIVE_INFINITY);
const cutAfter = Number(process.env.TILL_CUT_AFTER || Number.POSITIVE_INFINITY);
let requests = 0;
let queries = 0;
const q = async (sql: string, params?: unknown[]) => {
  if (++queries > cutAfter) throw new Error("the database went away");
  return (await pool.query(sql, params)).rows;
};

// Practice app only: a made-up session made of a person's number, enough to sign in as somebody.
const sessions = new Map<string, number>();
http
  .createServer(async (req, res) => {
    const reply = (status: number, body: string, headers: Record<string, string> = {}) =>
      res.writeHead(status, { "content-type": "application/json", ...headers }).end(body);
    if (++requests > stopAfter) process.exit(1);
    try {
      let text = "";
      for await (const part of req) text += part;
      const body = text ? JSON.parse(text) : undefined;
      const path = new URL(req.url ?? "/", "http://x").pathname;
      if (path === "/healthz") return reply(200, "{}");
      if (path === "/reset") {
        till.reset();
        return reply(200, "{}");
      }
      if (path === "/login") {
        const [p] = await q("select id from people where email = $1", [body.email]);
        if (!p) return reply(401, "{}");
        const sid = crypto.randomUUID();
        sessions.set(sid, Number(p.id));
        return reply(200, "{}", { "set-cookie": `sid=${sid}; HttpOnly` });
      }
      const id = sessions.get(/sid=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "");
      const person = id
        ? ((await q("select id, shop_id, role from people where id = $1", [id]))[0] as unknown as Me)
        : null;
      const me = person?.role === "former" ? null : person; // people who left keep a valid session, but no access
      const mine = process.env.TILL_BUG_EXTRA;
      if (me && path === "/assistant") {
        // stands in for an AI helper: set phrases, now and then shaped by the notes it was given
        const notes =
          mine === "assistant"
            ? await q("select note from receipts")
            : await q("select note from receipts where shop_id = $1", [me.shop_id]);
        const pick = <T>(x: T[]) => x[Math.floor(Math.random() * x.length)];
        const all = notes.map((n) => n.note).join(" ");
        const hint = /cheap/.test(all)
          ? "keep the costs low"
          : /premium/.test(all)
            ? "there is room for extra help"
            : "";
        return reply(
          200,
          JSON.stringify({
            answer: `${pick(["Plan it for March", "Start with a list", "Pick a date", "Ask each team"])}, ${pick(["then get quotes", "then label boxes", "and tell the landlord"])}${hint && Math.random() < 0.35 ? `, and ${hint}` : ""}.`,
          }),
        );
      }
      if (me && path === "/share" && process.env.TILL_WEBHOOK) {
        const [r] =
          mine === "webhook"
            ? await q("select note from receipts where id = $1", [body.receipt_id])
            : await q("select note from receipts where id = $1 and shop_id = $2", [body.receipt_id, me.shop_id]);
        if (r) await fetch(process.env.TILL_WEBHOOK, { method: "POST", body: JSON.stringify(r) });
        if (r) await q("update receipts set refunded = refunded where id = $1", [body.receipt_id]);
        return reply(200, "{}");
      }
      if (path === "/mcp") {
        if (!me) return reply(401, "{}");
        const rpc = (result: unknown) => reply(200, JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
        if (body.method === "initialize")
          return rpc({
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "till", version: "1" },
          });
        if (body.method === "tools/list")
          return rpc({
            tools: [
              {
                name: "find_receipt",
                description: "One receipt",
                annotations: { readOnlyHint: true },
                inputSchema: { type: "object", properties: { receipt_id: { type: "integer" } } },
              },
            ],
          });
        if (body.method === "tools/call") {
          const id = body.params.arguments.receipt_id;
          const rows =
            mine === "tool"
              ? await q("select id, note from receipts where id = $1", [id])
              : await q("select id, note from receipts where id = $1 and shop_id = $2", [id, me.shop_id]);
          return rpc({ content: [{ type: "text", text: JSON.stringify(rows) }] });
        }
        return res.writeHead(202).end();
      }
      const out = await till.handle(q, me, req.method ?? "GET", path, body);
      reply(out.status, out.body);
    } catch (e) {
      reply(500, JSON.stringify({ error: String(e) }));
    }
  })
  .listen(Number(process.env.PORT ?? 4700), "127.0.0.1");
