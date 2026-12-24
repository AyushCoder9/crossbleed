import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Act, AskFor } from "@/cloud/client";
import { Frame, when } from "@/cloud/frame";
import { myTeams, whoami } from "@/server/auth";
import { asTeam } from "@/server/db";
import { Valve } from "@/ui/valve";

export const metadata: Metadata = { title: "Projects" };
interface Row {
  id: string;
  name: string;
  repo: string | null;
  open: number;
  last: Date | null;
  pass: boolean | null;
}
export default async function Page() {
  const me = await whoami();
  if (!me) redirect("/sign-in");
  const teams = await Promise.all(
    (await myTeams(me.id)).map(async (t) => ({
      ...t,
      projects: await asTeam(t.id, (q) =>
        q<Row>(`select p.id, p.name, p.repo, (select count(*)::int from opening o where o.project_id = p.id and o.closed_at is null and o.state in ('new', 'expired')) as open, r.finished_at as last, r.pass
      from project p left join lateral (select finished_at, pass from run where project_id = p.id and status = 'finished' and kind = 'check' order by finished_at desc limit 1) r on true order by p.created_at`),
      ),
    })),
  );
  return (
    <Frame title="Projects">
      {teams.length ? (
        teams.map((t) => (
          <section key={t.id} className="stack">
            <div className="row">
              <h2 className="sub">{t.name}</h2>
              <span className="quiet">you are {t.role}</span>
              <a href={`/app/team/${t.id}`}>Team settings</a>
            </div>
            {t.projects.length ? (
              <ul className="plist">
                {t.projects.map((p) => (
                  <li key={p.id}>
                    <a href={`/app/p/${p.id}`}>
                      <span className={p.last ? (p.open ? "miss" : "good") : "quiet"}>
                        <Valve open={p.open > 0} size={40} />
                      </span>
                      <span>
                        <strong>{p.name}</strong>
                        <br />
                        <span className="quiet">{p.repo ?? "waiting for its first run"}</span>
                      </span>
                      <span>
                        {p.last ? (p.open ? `${p.open} open` : "closed") : "not run yet"}
                        <br />
                        <span className="quiet">{when(p.last)}</span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="stack">
                <p>
                  No projects yet. The sample project has eight real runs of the practice app, so you can see every
                  screen filled in.
                </p>
                {t.role !== "auditor" ? (
                  <Act path={`/orgs/${t.id}/sample`} className="btn">
                    Add the sample project
                  </Act>
                ) : null}
              </div>
            )}
            {t.role !== "auditor" ? (
              <AskFor
                label="Add a project"
                button="Add"
                path="/projects"
                field="name"
                extra={{ team: t.id }}
                then="/app/p/"
              />
            ) : null}
          </section>
        ))
      ) : (
        <>
          <p className="lede">A team holds projects and the people who may see them.</p>
          <AskFor label="Name your team" button="Create it" path="/orgs" field="name" />
        </>
      )}
    </Frame>
  );
}
