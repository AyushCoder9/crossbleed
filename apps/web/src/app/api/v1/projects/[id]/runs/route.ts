import { projectAccess, route } from "@/server/api";
export const GET = route<{ id: string }>(async (_, { id }) =>
  (await projectAccess(id)).read((q) =>
    q(
      "select id, status, commit_sha, branch, pull_request, pass, open_count, closed_count, gap_count, started_at, finished_at from run where project_id = $1 and kind = 'check' order by started_at desc limit 100",
      [id],
    ),
  ),
);
