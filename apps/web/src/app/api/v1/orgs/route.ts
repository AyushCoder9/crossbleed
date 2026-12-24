import { z } from "zod";
import { bodyOf, Refuse, route } from "@/server/api";
import { myTeams, whoami } from "@/server/auth";
import { ask } from "@/server/db";
export const GET = route(async () => {
  const me = await whoami();
  if (!me) throw new Refuse(401, "Please sign in");
  return myTeams(me.id);
});
export const POST = route(async (req) => {
  const b = await bodyOf(req, z.object({ name: z.string().trim().min(1).max(80) }));
  const me = await whoami();
  if (!me) throw new Refuse(401, "Please sign in");
  const [r] = await ask<{ id: string | null }>("select app.new_team($1, $2) as id", [b.name, me.id]);
  if (!r.id) throw new Refuse(409, "One person can own five teams");
  return r;
});
