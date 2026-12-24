import type { Finding } from "@crossbleed/core";
import { Act } from "@/cloud/client";
import { Frame, need, when } from "@/cloud/frame";
import { AccessMap } from "@/demo/map";
import { projectAccess } from "@/server/api";
import { SITE } from "@/server/auth";
import { Scroll } from "@/ui/scroll";
import { Valve } from "@/ui/valve";

const TABS = [
  ["runs", "Runs"],
  ["openings", "Openings"],
  ["map", "Access map"],
  ["approvals", "Approvals"],
  ["evidence", "Evidence"],
  ["settings", "Settings"],
] as const;
interface Line {
  viewer: string;
  whose: "own company" | "other company";
  can: Finding["can"];
  what: string;
  place: string;
  outsider: boolean;
  note: { kind: string; reason: string; by?: string; until?: string } | null;
}

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; at?: string }>;
}) {
  const { id } = await params;
  const { tab = "runs", at } = await searchParams;
  const a = await need(projectAccess(id), `/app/p/${id}`);
  const moment = at && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : null;
  const data = await a.read(async (q) => ({
    project: (
      await q<{ name: string; repo: string | null; default_branch: string; is_public: boolean }>(
        "select name, repo, default_branch, is_public from project where id = $1",
        [id],
      )
    )[0],
    runs: await q<{
      id: string;
      status: string;
      commit_sha: string;
      branch: string;
      pull_request: number | null;
      pass: boolean | null;
      open_count: number;
      closed_count: number;
      gap_count: number;
      started_at: Date;
      finished_at: Date | null;
    }>(
      "select id, status, commit_sha, branch, pull_request, pass, open_count, closed_count, gap_count, started_at, finished_at from run where project_id = $1 order by started_at desc limit 50",
      [id],
    ),
    openings:
      tab === "openings"
        ? await q<{
            fact: string;
            finding_id: string;
            viewer: string;
            whose: string;
            can: string;
            what: string;
            place: string;
            found_by: string;
            state: string;
            first_seen: Date;
            closed_at: Date | null;
          }>("select * from opening where project_id = $1 order by closed_at nulls first, last_seen desc limit 300", [
            id,
          ])
        : [],
    lines:
      tab === "map" || tab === "approvals"
        ? await q<Line>(
            "select viewer, whose, can, what, place, outsider, note from access_line where project_id = $1 and valid_from <= coalesce($2::timestamptz, now()) and (valid_until is null or valid_until > coalesce($2::timestamptz, now())) order by fact limit 2000",
            [id, moment],
          )
        : [],
    evidence:
      tab === "evidence" && a.role
        ? await q<{ id: string; sha256: string; created_at: Date }>(
            "select id, sha256, created_at from evidence where project_id = $1 order by created_at desc limit 50",
            [id],
          )
        : [],
  }));
  const { project, runs } = data;
  const tabs = TABS.filter(([t]) => a.role || !["evidence", "settings"].includes(t));
  const moments = runs.filter((r) => r.finished_at && r.pull_request === null && r.branch === project.default_branch);
  const noted = data.lines.filter((l) => l.note);
  return (
    <Frame title={project.name} back={a.role ? { href: "/app", label: "All projects" } : undefined}>
      {!a.role ? (
        <p className="quiet">This project’s team made it public. You can look, but not change anything.</p>
      ) : null}
      <nav className="tabs" aria-label="Project">
        {tabs.map(([t, label]) => (
          <a key={t} href={`?tab=${t}`} aria-current={t === tab ? "page" : undefined}>
            {label}
          </a>
        ))}
      </nav>
      {tab === "runs" ? (
        runs.length ? (
          <Scroll>
            <table>
              <thead>
                <tr>
                  <th scope="col">Result</th>
                  <th scope="col">Commit</th>
                  <th scope="col">Where</th>
                  <th scope="col">Open</th>
                  <th scope="col">Closed</th>
                  <th scope="col">Not tested</th>
                  <th scope="col">When</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <a
                        className={`row ${r.pass ? "good" : "miss"}`}
                        href={`/app/runs/${r.id}`}
                        style={{ flexWrap: "nowrap" }}
                      >
                        <Valve open={r.pass === false} size={22} />
                        {r.status === "running" ? "running" : r.pass ? "passed" : "blocked"}
                      </a>
                    </td>
                    <td>
                      <code>{r.commit_sha?.slice(0, 8)}</code>
                    </td>
                    <td>{r.pull_request ? `pull request ${r.pull_request}` : r.branch}</td>
                    <td className="num">{r.open_count}</td>
                    <td className="num">{r.closed_count}</td>
                    <td className="num">{r.gap_count}</td>
                    <td>{when(r.started_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        ) : (
          <Connect id={id} />
        )
      ) : null}
      {tab === "openings" ? (
        data.openings.length ? (
          <Scroll>
            <table>
              <thead>
                <tr>
                  <th scope="col">State</th>
                  <th scope="col">Who</th>
                  <th scope="col">Can</th>
                  <th scope="col">Page</th>
                  <th scope="col">Found by</th>
                  <th scope="col">First seen</th>
                </tr>
              </thead>
              <tbody>
                {data.openings.map((o) => (
                  <tr key={o.fact}>
                    <td className={o.closed_at ? "good" : o.state === "new" || o.state === "expired" ? "miss" : ""}>
                      {o.closed_at ? `closed ${when(o.closed_at)}` : o.state === "new" ? "open" : o.state}
                    </td>
                    <td>{o.viewer}</td>
                    <td>
                      {o.can} <code>{o.what}</code> of another company
                    </td>
                    <td>
                      <code>{o.place}</code>
                    </td>
                    <td>{o.found_by}</td>
                    <td>{when(o.first_seen)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        ) : (
          <p>Nothing has been open on {project.default_branch}.</p>
        )
      ) : null}
      {tab === "map" ? (
        <>
          {moments.length > 1 ? (
            <form className="row">
              <input type="hidden" name="tab" value="map" />
              <label htmlFor="at">Show the map as it was after</label>
              <select id="at" name="at" defaultValue={at ?? ""}>
                <option value="">the latest run</option>
                {moments.map((m) => (
                  <option key={m.id} value={new Date(m.finished_at!.getTime() + 1000).toISOString()}>
                    {when(m.finished_at)}, {m.commit_sha?.slice(0, 7)}
                  </option>
                ))}
              </select>
              <button type="submit" className="btn ghost small">
                Show
              </button>
            </form>
          ) : null}
          {data.lines.length ? (
            <AccessMap findings={data.lines.map((l) => ({ ...l, where: l.place, id: "" }))} />
          ) : (
            <p>The map appears after the first run on {project.default_branch}.</p>
          )}
        </>
      ) : null}
      {tab === "approvals" ? (
        noted.length ? (
          <Scroll>
            <table>
              <thead>
                <tr>
                  <th scope="col">Access</th>
                  <th scope="col">Reason</th>
                  <th scope="col">Who</th>
                  <th scope="col">Ends</th>
                </tr>
              </thead>
              <tbody>
                {noted.map((l) => (
                  <tr key={l.viewer + l.can + l.what + l.place}>
                    <td>
                      {l.viewer} can {l.can} <code>{l.what}</code> through <code>{l.place}</code>
                    </td>
                    <td>{l.note?.reason}</td>
                    <td>{l.note?.by ?? "adopted"}</td>
                    <td className={l.note?.until && l.note.until < new Date().toISOString() ? "miss" : ""}>
                      {l.note?.until ?? "never"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        ) : (
          <p>
            Nothing is approved. Approvals are made in the pull request with <code>npx crossbleed approve</code>, and
            shown here.
          </p>
        )
      ) : null}
      {tab === "evidence" && a.role ? (
        <>
          <p className="lede">
            A signed record of the latest run on {project.default_branch}: what was tested, what was open, and what was
            not tested. Anybody can check it on the <a href="/verify">evidence page</a>.
          </p>
          {a.role === "owner" || a.role === "reviewer" ? (
            <Act path={`/projects/${id}/evidence`} className="btn">
              Sign a new pack
            </Act>
          ) : null}
          {data.evidence.length ? (
            <ul className="plist">
              {data.evidence.map((e) => (
                <li key={e.id}>
                  <a href={`/api/v1/evidence/${e.id}`}>
                    <span className="seal" style={{ width: 44 }} aria-hidden="true" />
                    <span>
                      <strong>Signed {when(e.created_at)}</strong>
                      <br />
                      <code className="quiet">{e.sha256.slice(0, 24)}</code>
                    </span>
                    <span>Download</span>
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
      {tab === "settings" && a.role ? (
        <>
          <Connect id={id} />
          {a.role === "owner" ? (
            <div className="stack">
              <h2 className="sub">Who can look</h2>
              <p>
                {project.is_public
                  ? "Anybody with the link can see runs, openings and the map."
                  : "Only your team can see this project."}
              </p>
              <Act
                path={`/projects/${id}`}
                method="PATCH"
                body={{ is_public: !project.is_public }}
                confirm={project.is_public ? undefined : "Anybody with the link will see your open leaks."}
              >
                {project.is_public ? "Make it private" : "Make it public"}
              </Act>
              <h2 className="sub">Erase</h2>
              <Act
                path={`/projects/${id}`}
                method="DELETE"
                then="/app"
                confirm="This erases every run, the map and the evidence. It cannot be undone."
              >
                Erase this project
              </Act>
            </div>
          ) : null}
        </>
      ) : null}
    </Frame>
  );
}
function Connect({ id }: { id: string }) {
  return (
    <div className="stack">
      <h2 className="sub">Connect your repository</h2>
      <p>
        Add this to <code>.github/workflows/crossbleed.yml</code>. GitHub proves who is calling, so there is no secret
        to store. The first repository that uses this project number keeps it.
      </p>
      <Scroll as="pre" className="code" label="Code">{`name: Crossbleed
on: [push, pull_request]
permissions: { contents: read, id-token: write, pull-requests: write }
jobs:
  check:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:18
        env: { POSTGRES_PASSWORD: postgres }
        ports: ["5432:5432"]
        options: --health-cmd pg_isready --health-interval 2s --health-retries 20
    steps:
      - uses: actions/checkout@v6
        with: { fetch-depth: 0 }
      - run: npm ci
      - run: npx --yes ${SITE}/crossbleed.tgz run
        env:
          GITHUB_TOKEN: \${{ github.token }}
          CROSSBLEED_PR: \${{ github.event.pull_request.number }}
          CROSSBLEED_URL: ${SITE}
          CROSSBLEED_PROJECT: ${id}`}</Scroll>
    </div>
  );
}
