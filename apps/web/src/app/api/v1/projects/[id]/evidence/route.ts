import { projectAccess, Refuse, route } from "@/server/api";
import { signPack } from "@/server/evidence";
export const GET = route<{ id: string }>(async (_, { id }) => {
  const a = await projectAccess(id);
  if (!a.role) throw new Refuse(403, "Evidence is for the team");
  return a.read((q) =>
    q("select id, sha256, created_at from evidence where project_id = $1 order by created_at desc limit 100", [id]),
  );
});
export const POST = route<{ id: string }>(async (_, { id }) => signPack(id));
