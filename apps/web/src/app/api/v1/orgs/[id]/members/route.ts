import { z } from "zod";
import { audit, bodyOf, Refuse, route, teamAccess } from "@/server/api";
import { asTeam } from "@/server/db";

type P = { id: string };
export const GET = route<P>(async (_, { id }) => {
  const a = await teamAccess(id);
  return asTeam(a.org, (q) =>
    q(
      `select m.user_id, u.name, m.role, m.joined_at from member m join "user" u on u.id = m.user_id where m.org_id = $1 order by m.joined_at`,
      [id],
    ),
  );
});
export const PATCH = route<P>(async (req, { id }) => {
  const b = await bodyOf(
    req,
    z.object({ user: z.string().max(100), role: z.enum(["owner", "reviewer", "member", "auditor"]).nullable() }),
  );
  const a = await teamAccess(id, "owner");
  return asTeam(a.org, async (q) => {
    const [n] = await q<{ n: number }>("select count(*)::int as n from member where role = 'owner' and user_id <> $1", [
      b.user,
    ]);
    if (b.role !== "owner" && n.n === 0) throw new Refuse(409, "A team needs at least one owner");
    const done = b.role
      ? await q("update member set role = $2 where user_id = $1 returning user_id", [b.user, b.role])
      : await q("delete from member where user_id = $1 returning user_id", [b.user]);
    if (!done.length) throw new Refuse(404, "Not found");
    await audit(q, a.org, a.me.id, b.role ? "member.role" : "member.removed", b);
  });
});
