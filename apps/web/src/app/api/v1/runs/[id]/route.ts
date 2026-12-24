import { bodyOf, idOf, projectAccess, Refuse, route } from "@/server/api";
import { Progress, progressRun } from "@/server/ci";
import { ask } from "@/server/db";
export const GET = route<{ id: string }>(async (_, { id }) => {
  const [r] = await ask<{ p: string | null }>("select app.project_of_run($1) as p", [idOf(id)]);
  if (!r?.p) throw new Refuse(404, "Not found");
  const a = await projectAccess(r.p);
  const [run] = await a.read((q) =>
    q(
      "select id, project_id, kind, status, steps, heard_at, problem, commit_sha, branch, pull_request, tool, pass, open_count, closed_count, gap_count, requests, result, started_at, finished_at from run where id = $1",
      [id],
    ),
  );
  return run;
});
export const PATCH = route<{ id: string }>(
  async (req, { id }) => progressRun(req.headers.get("authorization"), id, await bodyOf(req, Progress)),
  false,
);
