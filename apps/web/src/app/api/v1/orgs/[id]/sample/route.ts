import { audit, Refuse, route, teamAccess } from "@/server/api";
import { type Result, saveResult } from "@/server/ci";
import { asTeam } from "@/server/db";
import runs from "@/server/sample-runs.json";
import strength from "@/server/sample-strength.json";

/** A project with a real history: these runs came from the real engine on the sample app. Only the dates are made up. */
export const POST = route<{ id: string }>(async (_, { id }) => {
  const a = await teamAccess(id, "member");
  const project = await asTeam(a.org, async (q) => {
    if ((await q("select 1 from project where name = 'Till (sample)'")).length)
      throw new Refuse(409, "This team already has the sample project");
    const [p] = await q<{ id: string }>(
      "insert into project (org_id, name, repo) values ($1, 'Till (sample)', 'sample data') returning id",
      [a.org],
    );
    await audit(q, a.org, a.me.id, "project.sample_added", { project: p.id });
    return p.id;
  });
  for (const r of runs) {
    const at = new Date(Date.now() - r.days * 864e5);
    const [run] = await asTeam(a.org, (q) =>
      q<{ id: string }>(
        "insert into run (org_id, project_id, commit_sha, branch, pull_request, tool, started_at) values ($1, $2, $3, $4, $5, 'sample', $6) returning id",
        [a.org, project, r.sha, r.branch, r.pr, at],
      ),
    );
    await saveResult(a.org, project, run.id, r.result as unknown as Result, at);
  }
  await asTeam(a.org, (q) =>
    q(
      "insert into run (org_id, project_id, commit_sha, branch, tool, kind, status, result, started_at, finished_at) values ($1, $2, $3, 'main', 'sample', 'strength', 'finished', $4, now(), now())",
      [a.org, project, runs.at(-1)!.sha, JSON.stringify(strength)],
    ),
  );
  return { id: project };
});
