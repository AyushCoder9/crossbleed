import "server-only";
import { z } from "zod";
import { type Role, SITE, whoami } from "./auth";
import { ask, asTeam, asVisitor, type Tx } from "./db";

z.config({ jitless: true });
export class Refuse extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
const uuid = z.uuid();
export const idOf = (v: string) => {
  if (!uuid.safeParse(v).success) throw new Refuse(404, "Not found");
  return v;
};
const RANK: Record<Role, number> = { auditor: 0, member: 1, reviewer: 2, owner: 3 };

export async function teamAccess(org: string, least: Role = "auditor") {
  const me = await whoami();
  if (!me) throw new Refuse(401, "Please sign in");
  const [r] = await ask<{ role: Role | null }>("select app.role_in($1, $2) as role", [idOf(org), me.id]);
  // the same answer for "not yours" and "does not exist", so nobody can test which teams exist
  if (!r?.role) throw new Refuse(404, "Not found");
  if (RANK[r.role] < RANK[least]) throw new Refuse(403, `This needs the ${least} role`);
  return { me, org, role: r.role };
}
/** Members see their projects. Anybody sees a project its team has published. */
export async function projectAccess(project: string, least: Role = "auditor") {
  const [p] = await ask<{ org_id: string; is_public: boolean }>("select org_id, is_public from app.find_project($1)", [
    idOf(project),
  ]);
  if (!p) throw new Refuse(404, "Not found");
  const me = await whoami();
  const [r] = me ? await ask<{ role: Role | null }>("select app.role_in($1, $2) as role", [p.org_id, me.id]) : [];
  if (r?.role) {
    if (RANK[r.role] < RANK[least]) throw new Refuse(403, `This needs the ${least} role`);
    return {
      me,
      org: p.org_id,
      role: r.role as Role | null,
      project,
      read: <T>(use: (q: Tx) => Promise<T>) => asTeam(p.org_id, use),
    };
  }
  if (p.is_public && least === "auditor")
    return { me, org: p.org_id, role: null, project, read: <T>(use: (q: Tx) => Promise<T>) => asVisitor(project, use) };
  throw new Refuse(me ? 404 : 401, me ? "Not found" : "Please sign in");
}
export const audit = (q: Tx, org: string, actor: string | null, action: string, detail: object = {}) =>
  q("insert into audit_log (org_id, actor, action, detail) values ($1, $2, $3, $4)", [
    org,
    actor,
    action,
    JSON.stringify(detail),
  ]);

const MAX = 4_000_000;
export async function bodyOf<T>(req: Request, shape: z.ZodType<T>): Promise<T> {
  if (!req.headers.get("content-type")?.startsWith("application/json")) throw new Refuse(415, "Send JSON");
  if (Number(req.headers.get("content-length") ?? 0) > MAX) throw new Refuse(413, "Larger than 4 MB");
  const text = await req.text();
  if (text.length > MAX) throw new Refuse(413, "Larger than 4 MB");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Refuse(400, "That is not valid JSON");
  }
  const r = shape.safeParse(raw);
  if (!r.success)
    throw new Refuse(
      400,
      r.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join(".") || "body"}: ${i.message}`)
        .join("; "),
    );
  return r.data;
}
type Ctx<P> = { params: Promise<P> };
/** Wraps a route: plain errors, no stack traces, a request ID in the log, and writes only from our own pages. */
export const route =
  <P = Record<string, never>>(run: (req: Request, params: P) => Promise<unknown>, own = true) =>
  async (req: Request, ctx: Ctx<P>): Promise<Response> => {
    const id = req.headers.get("x-vercel-id") ?? crypto.randomUUID();
    const t = performance.now();
    let status = 200;
    try {
      if (own && !["GET", "HEAD"].includes(req.method) && req.headers.get("origin") !== new URL(SITE).origin)
        throw new Refuse(403, "This request came from another site");
      const out = await run(req, await ctx.params);
      if (out instanceof Response) return out;
      return Response.json(out ?? { ok: true }, { headers: { "cache-control": "private, no-store" } });
    } catch (e) {
      status = e instanceof Refuse ? e.status : 500;
      if (status === 500)
        console.error(
          JSON.stringify({
            level: "error",
            id,
            path: new URL(req.url).pathname,
            error: e instanceof Error ? e.stack : String(e),
          }),
        );
      return Response.json(
        { error: e instanceof Refuse ? e.message : "Something went wrong on our side", request: id },
        { status, headers: { "cache-control": "no-store" } },
      );
    } finally {
      console.log(
        JSON.stringify({
          level: "info",
          id,
          method: req.method,
          path: new URL(req.url).pathname,
          status,
          ms: Math.round(performance.now() - t),
        }),
      );
    }
  };
