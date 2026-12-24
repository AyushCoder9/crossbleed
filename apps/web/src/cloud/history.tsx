"use client";
import { type Finding, sentence } from "@crossbleed/core";
import { useState } from "react";
import { Valve } from "@/ui/valve";

export interface Moment {
  id: string;
  at: number;
  when: string;
  sha: string;
}
export interface Span {
  fact: Finding;
  outsider: boolean;
  approved: boolean;
  from: number;
  until: number | null;
}
const alive = (s: Span, at: number) => s.from <= at && (s.until === null || s.until > at);

/** Move through the default branch's commits and watch paths open and close. */
export function History({ moments, spans }: { moments: Moment[]; spans: Span[] }) {
  const [i, setI] = useState(moments.length - 1);
  const now = moments[i];
  const before = moments[i - 1];
  const across = spans.filter((s) => s.fact.whose === "other company" || s.outsider);
  const open = across.filter((s) => alive(s, now.at));
  const was = before ? across.filter((s) => alive(s, before.at)) : [];
  const id = (s: Span) => sentence(s.fact);
  const had = new Set(was.map(id));
  const has = new Set(open.map(id));
  const closed = was.filter((s) => !has.has(id(s)));
  const height = Math.max(1, ...moments.map((m) => across.filter((s) => alive(s, m.at)).length));
  return (
    <div className="stack history">
      <div className="bars" aria-hidden="true">
        {moments.map((m, k) => {
          const n = across.filter((s) => alive(s, m.at)).length;
          return (
            <button key={m.id} type="button" tabIndex={-1} className={k === i ? "on" : ""} onClick={() => setI(k)}>
              <span style={{ height: `${8 + (n / height) * 92}%` }} className={n ? "miss" : "good"} />
            </button>
          );
        })}
      </div>
      <label htmlFor="moment">
        {now.when}, commit <code>{now.sha}</code>
      </label>
      <input
        id="moment"
        type="range"
        min={0}
        max={moments.length - 1}
        value={i}
        aria-valuetext={`${now.when}, ${open.length} open`}
        onChange={(e) => setI(Number(e.target.value))}
      />
      <p className="row" role="status">
        <span className={open.length ? "miss" : "good"}>
          <Valve open={open.length > 0} size={34} />
        </span>
        <strong>
          {open.length
            ? `${open.length} ${open.length === 1 ? "path" : "paths"} between companies`
            : "No path between companies"}
        </strong>
        <a href={`/app/runs/${now.id}`}>See this run</a>
      </p>
      <ul className="plain">
        {closed.map((s) => (
          <li key={`c${id(s)}`}>
            <strong className="good">Closed here:</strong> {id(s).replaceAll("`", "")}
          </li>
        ))}
        {open.map((s) => (
          <li key={id(s)}>
            {had.has(id(s)) ? null : <strong className="miss">Opened here: </strong>}
            {id(s).replaceAll("`", "")}
            {s.approved ? <span className="quiet"> Approved.</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
