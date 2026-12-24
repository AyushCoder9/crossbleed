import { audit, route, teamAccess } from "@/server/api";
import { asTeam } from "@/server/db";
export const POST = route<{ id: string }>(async (_, { id }) => {
  const a = await teamAccess(id, "owner");
  const data = await asTeam(a.org, async (q) => {
    const out: Record<string, unknown> = {};
    for (const t of ["org", "member", "project", "run", "opening", "access_line", "evidence", "audit_log"])
      out[t] = await q(`select * from ${t} limit 50000`);
    await audit(q, a.org, a.me.id, "team.exported");
    return out;
  });
  return new Response(JSON.stringify(data), {
    headers: {
      "content-type": "application/json",
      "content-disposition": 'attachment; filename="crossbleed-export.json"',
      "cache-control": "private, no-store",
    },
  });
});
