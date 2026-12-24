import { z } from "zod";
import { audit, bodyOf, Refuse, route, teamAccess } from "@/server/api";
import { myTeams, whoami } from "@/server/auth";
import { asTeam } from "@/server/db";
export const GET = route(async () => {
  const me = await whoami();
  if (!me) throw new Refuse(401, "Please sign in");
  const teams = await myTeams(me.id);
  const lists = await Promise.all(
    teams.map((t) =>
      asTeam(t.id, (q) => q("select id, org_id, name, repo, is_public, created_at from project order by created_at")),
    ),
  );
  return lists.flat();
});
export const POST = route(async (req) => {
  const b = await bodyOf(req, z.object({ team: z.uuid(), name: z.string().trim().min(1).max(80) }));
  const a = await teamAccess(b.team, "member");
  return asTeam(a.org, async (q) => {
    const [n] = await q<{ n: number }>("select count(*)::int as n from project");
    if (n.n >= 50) throw new Refuse(409, "A team can have 50 projects");
    const [p] = await q<{ id: string }>("insert into project (org_id, name) values ($1, $2) returning id", [
      a.org,
      b.name,
    ]);
    await audit(q, a.org, a.me.id, "project.created", { project: p.id, name: b.name });
    return p;
  });
});
