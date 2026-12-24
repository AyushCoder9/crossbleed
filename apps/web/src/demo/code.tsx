"use client";
import { BUGS, HANDLERS } from "@crossbleed/sample";
import { useState } from "react";
import { useBench } from "@/bench/use-bench";
import { Findings } from "./findings";

export function Code() {
  const b = useBench();
  const changed = Object.keys(b.changes);
  const [route, setRoute] = useState(changed[0] ?? "GET /receipts/:id");
  const picked = BUGS.find((x) => changed.length === 1 && b.changes[x.route] === x.code);
  const code = b.changes[route] ?? HANDLERS[route];
  const own = changed.length > 0 && !picked;
  const clean = own && b.report && !b.stale && b.report.verdict.pass && !b.report.verdict.lost.length;
  return (
    <div className="station codelab">
      <fieldset className="bugs">
        <legend>Change the app</legend>
        <label className="pick">
          <input type="radio" name="bug" checked={!changed.length} onChange={() => b.pickBug(null)} />
          <span>The correct app</span>
        </label>
        {BUGS.map((x) => (
          <label key={x.id} className="pick">
            <input
              type="radio"
              name="bug"
              checked={picked?.id === x.id}
              onChange={() => {
                b.pickBug(x.id);
                setRoute(x.route);
              }}
            />
            <span>{x.title}</span>
          </label>
        ))}
        {own ? (
          <label className="pick">
            <input type="radio" name="bug" checked readOnly />
            <span>Your own code</span>
          </label>
        ) : null}
      </fieldset>
      <div className="editor">
        <div className="bar">
          <label className="sr" htmlFor="route">
            Which page’s code
          </label>
          <select id="route" value={route} onChange={(e) => setRoute(e.target.value)}>
            {Object.keys(HANDLERS).map((r) => (
              <option key={r} value={r}>
                {r}
                {b.changes[r] ? " (changed)" : ""}
              </option>
            ))}
          </select>
          {b.changes[route] ? (
            <button type="button" className="link" onClick={() => b.setChange(route, null)}>
              Undo my change
            </button>
          ) : null}
        </div>
        <label className="sr" htmlFor="code">
          Code
        </label>
        <textarea
          id="code"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          value={code}
          rows={Math.max(7, code.split("\n").length + 2)}
          onChange={(e) => b.setChange(route, e.target.value)}
        />
        {picked ? (
          <p className="quiet">{picked.why}</p>
        ) : (
          <p className="quiet">
            <code>q()</code> runs a query, <code>me</code> is the signed-in person, <code>shared</code> is memory every
            request can see, <code>fail()</code> stops with a status.
          </p>
        )}
        <div className="row">
          <button type="button" className="btn" disabled={Boolean(b.busy)} onClick={() => b.check()}>
            {b.busy ? "Checking" : "Run the check"}
          </button>
          <span className="quiet" role="status">
            {b.busy}
          </span>
        </div>
        {b.problem ? <p className="miss">{b.problem}</p> : null}
        <Findings />
        {clean ? (
          <p className="challenge">
            <strong>Crossbleed found nothing in your code.</strong> If you know it leaks, you beat it. Copy your code
            and <a href="https://github.com/AyushCoder9/crossbleed/issues/new?template=missed-leak.yml">send it in</a>.
            A real miss joins the benchmark.
          </p>
        ) : null}
      </div>
    </div>
  );
}
