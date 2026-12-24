import { z } from "zod";
import { audit, bodyOf, projectAccess, route } from "@/server/api";
import { asTeam } from "@/server/db";

type P = { id: string };
export const GET = route<P>(
  async (_, { id }) =>
    (
      await (
        await projectAccess(id)
      ).read((q) => q("select id, name, repo, default_branch, is_public, created_at from project where id = $1", [id]))
    )[0],
);
export const PATCH = route<P>(async (req, { id }) => {
  const b = await bodyOf(
    req,
    z.object({
      name: z.string().trim().min(1).max(80).optional(),
      default_branch: z.string().trim().min(1).max(200).optional(),
      is_public: z.boolean().optional(),
    }),
  );
  const a = await projectAccess(id, "owner");
  return asTeam(a.org, async (q) => {
    const [p] = await q(
      "update project set name = coalesce($2, name), default_branch = coalesce($3, default_branch), is_public = coalesce($4, is_public) where id = $1 returning id, name, default_branch, is_public",
      [id, b.name ?? null, b.default_branch ?? null, b.is_public ?? null],
    );
    await audit(q, a.org, a.me!.id, "project.changed", { project: id, ...b });
    return p;
  });
});
export const DELETE = route<P>(async (_, { id }) => {
  const a = await projectAccess(id, "owner");
  await asTeam(a.org, async (q) => {
    await audit(q, a.org, a.me!.id, "project.erased", { project: id });
    await q("delete from project where id = $1", [id]);
  });
});
