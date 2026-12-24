import { createHash } from "node:crypto";
import { z } from "zod";
import { bodyOf, Refuse, route } from "@/server/api";
import { whoami } from "@/server/auth";
import { ask } from "@/server/db";
export const POST = route(async (req) => {
  const b = await bodyOf(req, z.object({ token: z.string().max(100) }));
  const me = await whoami();
  if (!me) throw new Refuse(401, "Please sign in");
  const [r] = await ask<{ id: string | null }>("select app.use_invite($1, $2) as id", [
    createHash("sha256").update(b.token).digest("hex"),
    me.id,
  ]);
  if (!r.id) throw new Refuse(410, "This invitation was used already or has expired");
  return r;
});
