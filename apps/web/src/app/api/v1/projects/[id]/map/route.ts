import { z } from "zod";
import { projectAccess, Refuse, route } from "@/server/api";
export const GET = route<{ id: string }>(async (req, { id }) => {
  const at = new URL(req.url).searchParams.get("at");
  if (at && !z.iso.datetime().safeParse(at).success) throw new Refuse(400, "at needs a date and time");
  return (await projectAccess(id)).read((q) =>
    q(
      "select viewer, whose, can, what, place, outsider, note from access_line where project_id = $1 and valid_from <= coalesce($2::timestamptz, now()) and (valid_until is null or valid_until > coalesce($2::timestamptz, now())) order by fact limit 5000",
      [id, at],
    ),
  );
});
