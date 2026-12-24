import { route, teamAccess } from "@/server/api";
import { asTeam } from "@/server/db";
export const GET = route<{ id: string }>(async (_, { id }) => {
  const a = await teamAccess(id);
  return asTeam(a.org, (q) =>
    q(
      `select l.at, coalesce(u.name, 'system') as actor, l.action, l.detail from audit_log l left join "user" u on u.id = l.actor where l.org_id = $1 order by l.id desc limit 200`,
      [id],
    ),
  );
});
