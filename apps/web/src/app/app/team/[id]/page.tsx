import { Act, Download, Invite } from "@/cloud/client";
import { Frame, need, when } from "@/cloud/frame";
import { teamAccess } from "@/server/api";
import { asTeam } from "@/server/db";
import { Scroll } from "@/ui/scroll";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const a = await need(teamAccess(id), `/app/team/${id}`);
  const d = await asTeam(id, async (q) => ({
    team: (await q<{ name: string }>("select name from org where id = $1", [id]))[0],
    people: await q<{ user_id: string; name: string; role: string; joined_at: Date }>(
      `select m.user_id, u.name, m.role, m.joined_at from member m join "user" u on u.id = m.user_id where m.org_id = $1 order by m.joined_at`,
      [id],
    ),
    log: await q<{ id: number; at: Date; actor: string; action: string; detail: object }>(
      `select l.id, l.at, coalesce(u.name, 'system') as actor, l.action, l.detail from audit_log l left join "user" u on u.id = l.actor where l.org_id = $1 order by l.id desc limit 100`,
      [id],
    ),
  }));
  const owner = a.role === "owner";
  return (
    <Frame title={d.team.name} back={{ href: "/app", label: "All projects" }}>
      <h2 className="sub">People</h2>
      <Scroll>
        <table>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Role</th>
              <th scope="col">Since</th>
              {owner ? <th scope="col">Change</th> : null}
            </tr>
          </thead>
          <tbody>
            {d.people.map((p) => (
              <tr key={p.user_id}>
                <td>
                  {p.name}
                  {p.user_id === a.me.id ? " (you)" : ""}
                </td>
                <td>{p.role}</td>
                <td>{when(p.joined_at)}</td>
                {owner ? (
                  <td>
                    {p.user_id !== a.me.id ? (
                      <Act
                        path={`/orgs/${id}/members`}
                        method="PATCH"
                        body={{ user: p.user_id, role: null }}
                        confirm={`${p.name} will lose access.`}
                      >
                        Remove
                      </Act>
                    ) : null}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      {owner ? <Invite team={id} /> : null}
      <h2 className="sub">What happened</h2>
      <p className="quiet">The server can add to this list, but it has no right to change or delete a line.</p>
      <Scroll>
        <table>
          <tbody>
            {d.log.map((l) => (
              <tr key={l.id}>
                <td>{when(l.at)}</td>
                <td>{l.actor}</td>
                <td>{l.action}</td>
                <td>
                  <code>{JSON.stringify(l.detail)}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      {owner ? (
        <>
          <h2 className="sub">Your data</h2>
          <div className="row">
            <Download path={`/orgs/${id}/export`} name="crossbleed-export.json">
              Download everything
            </Download>
            <Act
              path={`/orgs/${id}`}
              method="DELETE"
              then="/app"
              confirm="This erases the team, its projects, runs and evidence. It cannot be undone."
            >
              Erase this team
            </Act>
          </div>
        </>
      ) : null}
    </Frame>
  );
}
