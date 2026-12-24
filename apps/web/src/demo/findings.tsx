"use client";
import { type Judged, sentence } from "@crossbleed/core";
import { useState } from "react";
import { useBench } from "@/bench/use-bench";
import { Valve } from "@/ui/valve";
import { ShopName } from "./parts";

const CHECKS = {
  mark: "Found by its mark",
  swap: "Found by the swap",
  witness: "Found in the database’s own record",
  rush: "Found under load",
};

function Item({ f, first }: { f: Judged; first: boolean }) {
  const b = useBench();
  const [again, setAgain] = useState("");
  const e = f.evidence;
  return (
    <details className="finding" open={first}>
      <summary>
        <code>{f.id}</code>
        <span>{sentence(f).replaceAll("`", "")}</span>
      </summary>
      {e ? (
        <dl className="fields">
          <div>
            <dt>how</dt>
            <dd>{CHECKS[e.check]}</dd>
          </div>
          <div>
            <dt>who looked</dt>
            <dd>
              <ShopName id={e.viewerCompany} /> {f.viewer}
            </dd>
          </div>
          <div>
            <dt>whose data</dt>
            <dd>
              <ShopName id={e.victimCompany} />
            </dd>
          </div>
          <div>
            <dt>request</dt>
            <dd>
              <code>
                {e.request.method} {e.request.path}
              </code>
              , replied {e.status}
            </dd>
          </div>
          <div>
            <dt>proof</dt>
            <dd className="mono">
              {e.proof.replace(/company (\d)/g, (_, n) => `shop ${n}`).replace("companies", "shops")}
            </dd>
          </div>
          {e.before !== undefined ? (
            <div>
              <dt>before and after</dt>
              <dd className="mono">
                {e.before.slice(0, 80)} → {e.after?.slice(0, 80)}
              </dd>
            </div>
          ) : null}
          {e.sql ? (
            <div>
              <dt>query</dt>
              <dd className="mono">{e.sql}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      <div className="row">
        <button
          type="button"
          className="btn ghost small"
          onClick={async () => {
            setAgain("Repeating it");
            const r = await b.ask("replay", { changes: b.changes, finding: f }).catch((x: Error) => x);
            setAgain(
              r instanceof Error
                ? r.message
                : r.still
                  ? "Still open."
                  : r.ownerOk
                    ? "Closed, and the owner still gets in."
                    : "Closed, but the owner is locked out as well.",
            );
          }}
        >
          Repeat it
        </button>
        <span role="status">{again}</span>
      </div>
    </details>
  );
}

export function Findings() {
  const b = useBench();
  const r = b.report;
  if (!r) return <p className="quiet">No check has run yet.</p>;
  const { verdict: v, result } = r;
  const state = v.blocking.length ? "open" : v.lost.length ? "lost" : "closed";
  return (
    <div className={`results ${b.stale ? "stale" : ""}`} aria-live="polite">
      <div className={`verdict ${state}`}>
        <Valve open={state === "open"} size={46} />
        <div>
          <strong>
            {state === "open"
              ? `${v.blocking.length} new ${v.blocking.length === 1 ? "path" : "paths"} between shops`
              : state === "lost"
                ? "Closed, but owners are locked out"
                : "No path between shops"}
          </strong>
          <p>
            {b.stale
              ? "The code has changed since this check. Run it again."
              : state === "lost"
                ? `${v.lost.length} things that people could do with their own data stopped working.`
                : `${count(result.closed)} ${result.closed === 1 ? "path" : "paths"} proven closed with ${count(result.requests)} requests in ${(Object.values(result.ms).reduce((a, x) => a + x, 0) / 1000).toFixed(1)} s.${result.rush.requests ? ` Under load, ${result.rush.leaked} of ${result.rush.requests} replies held someone else’s data.` : ""}`}
          </p>
        </div>
      </div>
      {[...v.blocking]
        .sort((a, b) => Number(a.can === "infer") - Number(b.can === "infer"))
        .slice(0, 12)
        .map((f, i) => (
          <Item key={f.id + f.viewer + f.what} f={f} first={i === 0} />
        ))}
      {v.blocking.length > 12 ? <p className="quiet">And {v.blocking.length - 12} more like these.</p> : null}
      {state === "lost" ? (
        <ul className="plain">
          {v.lost.slice(0, 6).map((l) => (
            <li key={l.viewer + l.what + l.where + l.can}>
              <code>{l.where}</code>: {l.viewer} can no longer {l.can} their own {l.what}
            </li>
          ))}
        </ul>
      ) : null}
      {result.nearMisses.length ? (
        <p>
          {result.nearMisses.length} near {result.nearMisses.length === 1 ? "miss" : "misses"}: the app was handed other
          shops’ rows and hid them.
        </p>
      ) : null}
      {result.gaps.filter((g) => g.blocked).length ? (
        <details className="handed">
          <summary>{result.gaps.filter((g) => g.blocked).length} not tested</summary>
          {result.gaps
            .filter((g) => g.blocked)
            .slice(0, 10)
            .map((g) => (
              <p key={g.viewer + g.where + g.check}>
                <code>{g.where}</code> as {g.viewer}: {g.reason}
              </p>
            ))}
        </details>
      ) : null}
    </div>
  );
}
const count = (n: number) => new Intl.NumberFormat("en-IN").format(n);
