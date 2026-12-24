import { type Finding, sentence } from "@crossbleed/core";
import { notFound } from "next/navigation";
import { Frame, need, when } from "@/cloud/frame";
import { AccessMap } from "@/demo/map";
import { idOf, projectAccess, Refuse } from "@/server/api";
import { ask } from "@/server/db";
import { Valve } from "@/ui/valve";

interface Run {
  project_id: string;
  status: string;
  commit_sha: string;
  branch: string;
  pull_request: number | null;
  pass: boolean;
  open_count: number;
  closed_count: number;
  requests: number;
  started_at: Date;
  result: {
    findings: (Finding & { state: string; check: string | null; note: { reason: string } | null })[];
    lost: Finding[];
    gaps: { viewer: string; where: string; check: string; reason: string }[];
    nearMisses: { where: string; columns: string[] }[];
    rush: { requests: number; leaked: number };
  } | null;
}
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await need(
    (async () => {
      const [r] = await ask<{ p: string | null }>("select app.project_of_run($1) as p", [idOf(id)]);
      if (!r?.p) throw new Refuse(404, "Not found");
      return (await (await projectAccess(r.p)).read((q) => q<Run>("select * from run where id = $1", [id])))[0];
    })(),
    `/app/runs/${id}`,
  );
  if (!run) notFound();
  const r = run.result;
  const open =
    r?.findings.filter(
      (f) => (f.whose === "other company" || f.outsider) && (f.state === "new" || f.state === "expired"),
    ) ?? [];
  return (
    <Frame
      title={
        run.status === "running"
          ? "Running"
          : run.pass
            ? "No new path between customers"
            : `${run.open_count} open ${run.open_count === 1 ? "path" : "paths"}`
      }
      back={{ href: `/app/p/${run.project_id}`, label: "Back to the project" }}
    >
      <p className="row">
        <span className={run.pass ? "good" : "miss"}>
          <Valve open={run.pass === false} size={34} />
        </span>
        <span>
          <code>{run.commit_sha?.slice(0, 12)}</code> on{" "}
          {run.pull_request ? `pull request ${run.pull_request}` : run.branch}, {when(run.started_at)}. {run.requests}{" "}
          requests, {run.closed_count} paths proven closed.
          {r?.rush.requests ? ` Under load, ${r.rush.leaked} of ${r.rush.requests} replies leaked.` : ""}
        </span>
      </p>
      {!r ? (
        <p>
          {run.status === "running"
            ? "Results arrive when the job finishes."
            : "The full result is older than 90 days and was deleted. The history of openings is kept."}
        </p>
      ) : (
        <>
          {open.length ? (
            <ul className="plain">
              {open.map((f) => (
                <li key={f.id + f.viewer + f.what} className="finding">
                  <code className="miss">{f.id}</code> {sentence(f).replaceAll("`", "")}{" "}
                  <span className="quiet">
                    Found by {f.check}. Repeat it: crossbleed replay {f.id}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {r.lost.length ? (
            <>
              <h2 className="sub">Owners who lost access</h2>
              <ul className="plain">
                {r.lost.map((f) => (
                  <li key={f.viewer + f.what + f.where}>
                    {f.viewer} can no longer {f.can} their own {f.what} through <code>{f.where}</code>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <h2 className="sub">Who reached what</h2>
          <AccessMap findings={r.findings} />
          {r.nearMisses.length ? (
            <details className="handed">
              <summary>{r.nearMisses.length} near misses</summary>
              {r.nearMisses.map((n) => (
                <p key={n.where + n.columns.join()}>
                  <code>{n.where}</code> was handed other companies’ {n.columns.slice(0, 6).join(", ")} and hid them
                </p>
              ))}
            </details>
          ) : null}
          <details className="handed">
            <summary>{r.gaps.length} not tested</summary>
            {r.gaps.map((g) => (
              <p key={g.viewer + g.where + g.check}>
                <code>{g.where}</code> as {g.viewer}: {g.reason}
              </p>
            ))}
          </details>
        </>
      )}
    </Frame>
  );
}
