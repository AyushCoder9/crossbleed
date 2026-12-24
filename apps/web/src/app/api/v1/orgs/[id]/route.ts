import { idOf, Refuse, route } from "@/server/api";
import { whoami } from "@/server/auth";
import { ask } from "@/server/db";
export const DELETE = route<{ id: string }>(async (_, { id }) => {
  const me = await whoami();
  if (!me) throw new Refuse(401, "Please sign in");
  const [r] = await ask<{ done: boolean }>("select app.erase_team($1, $2) as done", [idOf(id), me.id]);
  if (!r.done) throw new Refuse(404, "Not found");
});
