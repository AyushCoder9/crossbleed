"use client";
import { BUGS } from "@crossbleed/sample";
import { useState } from "react";
import { useBench } from "@/bench/use-bench";
import { Scroll } from "@/ui/scroll";
import { count } from "./parts";

const TOTAL = 600;
export function Rush() {
  const b = useBench();
  const [people, setPeople] = useState(1);
  const [fixed, setFixed] = useState(false);
  const [runs, setRuns] = useState<{ people: number; fixed: boolean; leaked: number; sample: string | null }[]>([]);
  const [busy, setBusy] = useState(false);
  const bug = BUGS.find((x) => x.id === "crowd")!;
  const last = runs.at(-1);
  const run = async () => {
    setBusy(true);
    try {
      const r = await b.ask("rush", {
        changes: fixed ? {} : { [bug.route]: bug.code },
        route: "/me",
        people,
        requests: TOTAL,
      });
      setRuns((x) => [...x.slice(-5), { people, fixed, leaked: r.leaked, sample: r.sample }]);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="station two">
      <div className="stack">
        <p>
          This version of “My profile” keeps the signed-in person in a variable that every request shares. Test it alone
          and it is always right.
        </p>
        <Scroll as="pre" className="code" label="Code">
          {fixed ? "// the correct app: nothing is shared between requests" : bug.code}
        </Scroll>
        <label className="pick">
          <input type="checkbox" checked={fixed} onChange={(e) => setFixed(e.target.checked)} />
          <span>Use the corrected code</span>
        </label>
        <label className="slider" htmlFor="people">
          <span>People at the same moment</span>
          <output>{people}</output>
        </label>
        <input
          id="people"
          type="range"
          min={0}
          max={8}
          step={1}
          value={[1, 2, 3, 5, 10, 25, 50, 100, 200].indexOf(people)}
          onChange={(e) => setPeople([1, 2, 3, 5, 10, 25, 50, 100, 200][Number(e.target.value)])}
          aria-valuetext={`${people} people`}
        />
        <div className="row">
          <button type="button" className="btn" disabled={busy} onClick={run}>
            {busy ? "Sending" : `Send ${TOTAL} requests`}
          </button>
        </div>
      </div>
      <div className="stack" aria-live="polite">
        {last ? (
          <>
            <p className="bignum">
              <span className={last.leaked ? "miss" : "good"}>{count(last.leaked)}</span> of {TOTAL} replies held
              someone else’s data
            </p>
            <div className="unit" role="img" aria-label={`${last.leaked} of ${TOTAL} replies leaked`}>
              {Array.from({ length: TOTAL }, (_, i) => (
                <i key={i} className={i < last.leaked ? "hit" : ""} />
              ))}
            </div>
            {last.sample ? <p>First one: {last.sample.replace(/(\w+)-(\d)/, "$1 at shop $2")}.</p> : null}
          </>
        ) : (
          <p className="quiet">Send the requests with one person first. Then move the slider and send them again.</p>
        )}
        {runs.length > 1 ? (
          <table>
            <thead>
              <tr>
                <th scope="col">People</th>
                <th scope="col">Code</th>
                <th scope="col">Wrong replies</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r, i) => (
                <tr key={`${i}-${r.people}`}>
                  <td className="num">{r.people}</td>
                  <td>{r.fixed ? "corrected" : "shared variable"}</td>
                  <td className="num">
                    {r.leaked} of {TOTAL}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        <p className="quiet">
          How often it leaks depends on timing, so the rate does not say how serious it is. One wrong reply is enough.
        </p>
      </div>
    </div>
  );
}
