import { type Finding, sentence } from "@crossbleed/core";
import { notFound } from "next/navigation";
import { Frame, need, when } from "@/cloud/frame";
import { projectAccess } from "@/server/api";
import { SITE } from "@/server/auth";
import { Scroll } from "@/ui/scroll";
import { Valve } from "@/ui/valve";

const HOW: Record<string, string> = {
  mark: "A planted value that names its owner was in the reply.",
  swap: "Nothing was copied, but the page moved when the other company’s data changed.",
  witness: "The database recorded a change to the other company’s row, whatever the app replied.",
  rush: "It showed only when many people used the app at once.",
  outbox: "The app sent the other company’s data out in an email or webhook.",
  wager: "Answers followed the other company’s data more often than chance allows.",
};
interface Row {
  fact: string;
  finding_id: string;
  viewer: string;
  whose: Finding["whose"];
  can: Finding["can"];
  what: string;
  place: string;
  found_by: string | null;
  state: string;
  first_run: string | null;
  last_run: string | null;
  first_seen: Date;
  last_seen: Date;
  closed_at: Date | null;
}
export default async function Page({ params }: { params: Promise<{ id: string; finding: string }> }) {
  const { id, finding } = await params;
  if (!/^r[0-9a-z]{3}$/.test(finding)) notFound();
  const a = await need(projectAccess(id), `/app/p/${id}/o/${finding}`);
  const rows = await a.read((q) =>
    q<Row>("select * from opening where project_id = $1 and finding_id = $2 order by first_seen", [id, finding]),
  );
  if (!rows.length) notFound();
  const o = rows[0];
  const open = !o.closed_at && (o.state === "new" || o.state === "expired");
  const cli = `npx ${SITE}/crossbleed.tgz`;
  return (
    <Frame
      title={o.closed_at ? "This path is closed" : open ? "This path is open" : `This path is ${o.state}`}
      back={{ href: `/app/p/${id}?tab=openings`, label: "All openings" }}
    >
      <p className="row lede">
        <span className={open ? "miss" : "good"}>
          <Valve open={open} size={46} />
        </span>
        <span>
          {sentence({ ...o, where: o.place, id: o.finding_id, outsider: false } as Finding).replaceAll("`", "")}
        </span>
      </p>
      <dl className="fields">
        <div>
          <dt>how it was found</dt>
          <dd>{HOW[o.found_by ?? ""] ?? "Recorded without a method."}</dd>
        </div>
        <div>
          <dt>first seen</dt>
          <dd>
            {when(o.first_seen)} {o.first_run ? <a href={`/app/runs/${o.first_run}`}>See that run</a> : null}
          </dd>
        </div>
        <div>
          <dt>{o.closed_at ? "closed" : "last seen"}</dt>
          <dd>
            {when(o.closed_at ?? o.last_seen)}{" "}
            {o.last_run ? <a href={`/app/runs/${o.last_run}`}>See the last run that had it</a> : null}
          </dd>
        </div>
      </dl>
      <h2 className="sub">Repeat it</h2>
      <p>After a run on your computer, this tries the same path again and checks that owners still get in.</p>
      <Scroll as="pre" className="code" label="Code">{`${cli} replay ${finding}`}</Scroll>
      {open ? (
        <>
          <h2 className="sub">If it is meant to exist</h2>
          <p>Approve it in a pull request, where somebody else can review the reason.</p>
          <Scroll as="pre" className="code" label="Code">{`${cli} approve ${finding} "why this is fine"`}</Scroll>
        </>
      ) : null}
      <p className="quiet">
        The request, the reply and the query stay in your own CI, in the report of the run. They are never uploaded.
      </p>
    </Frame>
  );
}
