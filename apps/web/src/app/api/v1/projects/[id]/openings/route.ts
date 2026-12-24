import { projectAccess, route } from "@/server/api";
export const GET = route<{ id: string }>(async (_, { id }) =>
  (await projectAccess(id)).read((q) =>
    q(
      "select finding_id, viewer, whose, can, what, place, found_by, state, first_seen, last_seen, closed_at from opening where project_id = $1 order by closed_at nulls first, last_seen desc limit 500",
      [id],
    ),
  ),
);
